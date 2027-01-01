const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { check, nickname } = require('./storage.cjs')

const ALPN = Buffer.from('nwb/file-transfer/1')
const BLOCK = 256 * 1024
const MAX_TEXT = 1024 * 1024
const MAX_META = 128 * 1024
const MAX_FILES = 100
const MAX_SIZE = 1024 ** 4

// Fixed-length framing. Never trust a length sent by a remote endpoint.
async function writeJSON(send, data) {
  const b = Buffer.from(JSON.stringify(data))
  check(b.length <= MAX_META)
  const head = Buffer.alloc(4)
  head.writeUInt32BE(b.length)
  await send.writeAll(Buffer.concat([head, b]))
}
async function readJSON(recv) {
  const n = Buffer.from(await recv.readExact(4)).readUInt32BE()
  check(n > 0 && n <= MAX_META)
  return JSON.parse(Buffer.from(await recv.readExact(n)).toString())
}

function safeName(raw) {
  check(typeof raw === 'string' && raw.length && raw.length <= 512, 'Недопустимое имя файла')
  let name = raw.normalize('NFC').replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]/gu, '_')
    .trim().replace(/^[.]+|[. ]+$/g, '') || 'file'
  if (/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(name)) name = '_' + name
  // Leave room for duplicate suffixes on both NTFS and ext4.
  const ext = path.extname(name)
  const suffix = Buffer.byteLength(ext) < 48 ? ext : ''
  let base = name.slice(0, name.length - suffix.length)
  while (Buffer.byteLength(base + suffix) > 210) base = Array.from(base).slice(0, -1).join('')
  name = (base + suffix).replace(/[. ]+$/g, '') || 'file'
  // Received files must not create OS launchers or folder control files.
  if (/\.(desktop|lnk|url|scf|library-ms|search-ms|local|website|settingcontent-ms|pif)$/i.test(name)
      || /^(desktop\.ini|autorun\.inf)$/i.test(name)) name += '.download'
  return name
}
function parseOffer(m) {
  check(m?.version === 1 && (m.kind === 'text' || m.kind === 'files'))
  const nick = nickname(m.nick)
  if (m.kind === 'text') {
    check(Number.isSafeInteger(m.size) && m.size > 0 && m.size <= MAX_TEXT, 'Текст должен занимать от 1 байта до 1 МБ')
    return {kind: 'text', files: [], size: m.size, nick}
  }
  check(Array.isArray(m.files) && m.files.length && m.files.length <= MAX_FILES, 'Выберите от 1 до 100 файлов')
  let total = 0
  const files = m.files.map(f => {
    check(Number.isSafeInteger(f.size) && f.size >= 0 && (total += f.size) <= MAX_SIZE, 'Максимальный размер передачи — 1 ТБ')
    return {name: safeName(f.name), size: f.size}
  })
  return {kind: 'files', files, size: total, nick}
}
async function describe(paths) {
  check(Array.isArray(paths) && paths.length <= MAX_FILES, 'Можно выбрать до 100 файлов')
  return Promise.all(paths.map(async p => {
    const stat = await fs.stat(p)
    check(stat.isFile(), 'Добавляйте отдельные файлы. Папку можно упаковать в архив.')
    return {name: path.basename(p), size: stat.size}
  }))
}
async function sendBody(job, send, paths) {
  if (job.kind === 'text') {
    const buf = Buffer.from(job.message)
    await send.writeAll(buf)
    await send.writeAll(createHash('sha256').update(buf).digest())
    job.advance(buf.length)
    return
  }
  const buf = Buffer.alloc(BLOCK)
  for (const [i, file] of job.files.entries()) {
    const input = await fs.open(paths[i], 'r')
    try {
      const before = await input.stat()
      check(before.isFile() && before.size === file.size, 'Исходный файл изменился')
      const hash = createHash('sha256')
      let left = file.size
      while (left) {
        const {bytesRead} = await input.read(buf, 0, Math.min(left, BLOCK))
        check(bytesRead > 0, 'Не удалось прочитать весь файл')
        const chunk = buf.subarray(0, bytesRead)
        hash.update(chunk)
        await send.writeAll(chunk)
        left -= bytesRead
        job.advance(bytesRead)
      }
      check((await input.stat()).mtimeMs === before.mtimeMs, 'Исходный файл изменился')
      await send.writeAll(hash.digest())
    } finally { await input.close() }
  }
}

async function publish(tmp, folder, name) {
  const {name: base, ext} = path.parse(name)
  for (let i = 0; i < 10000; ++i) {
    const dest = path.join(folder, i ? base + ' (' + i + ')' + ext : name)
    try {
      // Exclusive publication, including on filesystems without hardlinks.
      try { await fs.link(tmp, dest) }
      catch (err) {
        if (!['EPERM','ENOTSUP','EOPNOTSUPP','EXDEV','ENOSYS'].includes(err.code)) throw err
        await fs.copyFile(tmp, dest, fs.constants.COPYFILE_EXCL)
      }
      return dest
    } catch (e) { if (e.code !== 'EEXIST') throw e }
  }
  throw Error('Слишком много одноимённых файлов')
}
async function verify(hash, recv) {
  check(hash.digest().equals(await recv.readExact(32)), 'Не совпадает контрольная сумма SHA-256')
}
async function receiveBody(job, recv, folder) {
  if (job.kind === 'text') {
    const buf = await recv.readExact(job.size)
    await verify(createHash('sha256').update(buf), recv)
    job.advance(buf.length)
    job.message = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf)
    return
  }
  await fs.mkdir(folder, {recursive: true, mode: 0o700})
  for (const file of job.files) {
    const tmp = path.join(folder, '.nwb-' + randomUUID() + '.part')
    const handle = await fs.open(tmp, 'wx', 0o600)
    try {
      try {
        const hash = createHash('sha256')
        for (let left = file.size; left > 0;) {
          const chunk = await recv.readExact(Math.min(BLOCK, left))
          hash.update(chunk)
          await handle.writeFile(chunk)
          left -= chunk.length
          job.advance(chunk.length)
        }
        await verify(hash, recv)
        await handle.sync()
      } finally { await handle.close() }
      job.advance(0)
      file.path = await publish(tmp, folder, file.name)
      file.name = path.basename(file.path)
      // Mark files from the internet on Windows volumes supporting alternate data streams.
      if (process.platform === 'win32') {
        await fs.writeFile(file.path + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {})
      }
    } finally { await fs.unlink(tmp).catch(() => {}) }
  }
}
module.exports = { ALPN, describe, sendBody, receiveBody, parseOffer, safeName, readJSON, writeJSON }
