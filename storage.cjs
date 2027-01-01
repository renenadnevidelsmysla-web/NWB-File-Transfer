const { DatabaseSync } = require('node:sqlite')
const { SecretKey, EndpointId, RelayMode } = require('@number0/iroh')
const { mkdirSync } = require('node:fs')
const { join } = require('node:path')
const { randomInt } = require('node:crypto')

function check(condition, message = 'Некорректные данные передачи') {
  if (!condition) throw new Error(message)
}

function cleanId(raw) {
  const id = String(raw).toLowerCase().replace(/[\s-]/g, '')
  try {
    if (/^[0-9a-f]{64}$/.test(id)) return EndpointId.fromString(id).toString()
  } catch {}
  throw new Error('Вставьте полный ID из 64 символов')
}

function nickname(value) {
  check(typeof value === 'string' && value.trim() && value.length <= 32 &&
    !/[\p{Cc}\p{Cf}]/u.test(value), 'Ник должен содержать от 1 до 32 символов без спецзнаков форматирования')
  return value.trim()
}

const europe = RelayMode.defaultMode().relayMap().urls().find(s => s.includes('euc1'))
function relayURL(value) {
  if (!value) return ''
  let url
  try { url = new URL(value) } catch { throw Error('Укажите HTTPS-адрес ретранслятора Iroh') }
  check((url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) &&
    !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash && url.href.length < 512,
    'Нужен адрес вида https://relay.example.org')
  return url.href
}

class Store {
  constructor(dir, downloads) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(join(dir, 'nwb.sqlite'))
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS profile (
        slot INTEGER PRIMARY KEY CHECK(slot=1), secret BLOB NOT NULL,
        nick TEXT NOT NULL, folder TEXT NOT NULL, relay TEXT NOT NULL, notify INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS contacts (id TEXT PRIMARY KEY, nick TEXT NOT NULL, seen INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS history (
        id TEXT PRIMARY KEY, peer TEXT NOT NULL, nick TEXT NOT NULL, direction TEXT NOT NULL,
        time INTEGER NOT NULL, size INTEGER NOT NULL, kind TEXT NOT NULL, files TEXT NOT NULL,
        status TEXT NOT NULL, note TEXT NOT NULL, message TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS history_time ON history(time DESC);
      UPDATE history SET status='failed', note='Программа была закрыта' WHERE status='active';
    `)
    if (!this.db.prepare('SELECT slot FROM profile').get()) {
      const names = ['Орион','Комета','Сатурн','Вега','Плутон','Атлас','Космос','Луна']
      this.db.prepare("INSERT INTO profile VALUES(1,?,?,?,'',1)").run(
        SecretKey.generate().toBytes(), names[randomInt(names.length)] + '_' + randomInt(100, 1000), downloads)
    }
    const {secret, ...prefs} = this.db.prepare('SELECT secret,nick,folder,relay,notify FROM profile').get()
    this.key = SecretKey.fromBytes(secret)
    this.profile = {...prefs, id: this.key.public().toString(), europe}
  }

  update({nick, folder, relay, notify}) {
    const next = {nick: nickname(nick), folder, relay: relayURL(relay), notify: Number(!!notify)}
    this.db.prepare('UPDATE profile SET nick=?,folder=?,relay=?,notify=?')
      .run(next.nick, next.folder, next.relay, next.notify)
    Object.assign(this.profile, next)
  }
  contacts() {
    return this.db.prepare('SELECT * FROM contacts ORDER BY seen DESC').all()
  }
  remember(id, nick) {
    check(id !== this.profile.id, 'Это ваш собственный ID')
    this.db.prepare('INSERT OR REPLACE INTO contacts VALUES(?,?,?)').run(cleanId(id), nickname(nick), Date.now())
  }
  forget(id) { this.db.prepare('DELETE FROM contacts WHERE id=?').run(id) }
  record(j, status, note = '') {
    this.db.prepare('INSERT OR REPLACE INTO history VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(
      j.id, j.peer, j.nick, j.direction, j.time, j.size, j.kind, JSON.stringify(j.files), status, note, j.message || '')
  }
  history({direction = '', search = '', offset = 0} = {}) {
    const needle = String(search).trim().toLowerCase().slice(0, 100)
    const result = []
    let skip = Math.min(Math.max(0, Number(offset) || 0), 1e7)
    // JS case folding also covers Cyrillic, unlike SQLite's built-in lower().
    const query = this.db.prepare(`SELECT id,peer,nick,direction,time,size,kind,files,status,note,
      substr(message,1,160) preview FROM history
      WHERE status!='active' AND (?='' OR direction=?) ORDER BY time DESC`)
    for (const row of query.iterate(direction, direction)) {
      row.files = JSON.parse(row.files)
      if (needle && ![row.nick, row.peer, row.preview, ...row.files.map(f=>f.name)]
        .some(str => str.toLowerCase().includes(needle))) continue
      if (skip-- > 0) continue
      result.push(row)
      if (result.length === 51) break
    }
    return {rows: result.slice(0, 50), more: result.length > 50}
  }
  detail(id) {
    const row = this.db.prepare("SELECT * FROM history WHERE id=? AND status!='active'").get(id)
    check(row, 'Запись не найдена')
    return {...row, files: JSON.parse(row.files)}
  }
  remove(id) {
    this.db.prepare("DELETE FROM history WHERE status!='active' AND (?='all' OR id=?)").run(id, id)
  }
  close() { this.db.close() }
}
module.exports = { Store, check, cleanId, nickname, relayURL }
