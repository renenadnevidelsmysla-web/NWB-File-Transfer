const { Endpoint, EndpointId, EndpointAddr, RelayMode } = require('@number0/iroh')
const { EventEmitter } = require('node:events')
const { randomUUID } = require('node:crypto')
const { cleanId, nickname, check } = require('./storage.cjs')
const { ALPN, describe, sendBody, receiveBody, parseOffer, readJSON, writeJSON } = require('./protocol.cjs')

function close(conn) {
  try { conn?.close(0n, Buffer.from('finish')) } catch {}
}
async function withTimeout(promise, seconds) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Время ожидания истекло')), seconds * 1000)
    })])
  } finally { clearTimeout(timer) }
}
function errorText(err, phase) {
  if (err.code === 'ENOSPC') return 'Недостаточно места на диске'
  if (['EACCES','EPERM'].includes(err.code)) return 'Нет прав доступа к файлу или папке'
  if (err.code === 'ENOENT') return 'Файл или папка недоступны'
  if (/^[А-ЯЁ]/.test(err.message)) return err.message
  return phase === 'dial'
    ? 'Нет связи. Проверьте ID, настройки сети и запуск программы у получателя.'
    : 'Связь прервана. Доставка не подтверждена.'
}

class Engine extends EventEmitter {
  constructor(store) {
    super()
    this.store = store
    this.jobs = new Map()
    this.pending = 0
    this.tasks = new Set()
    this.status = { state:'connecting' }
  }
  async start() {
    this.status = {state:'connecting'}
    this.emit('change')
    const builder = Endpoint.builder()
    const {relay} = this.store.profile
    if (relay) {
      // Both peers dial the same known relay. No public DNS discovery is needed.
      builder.applyMinimal()
      builder.relayMode(RelayMode.customFromUrls([relay]))
    } else builder.applyN0()
    builder.secretKey(this.store.key.toBytes())
    builder.alpns([ALPN])
    try {
      this.ep = await builder.bind()
      this.listen(this.ep).catch(() => this.setStatus({state:'offline'}))
      const start = Date.now()
      this.poll = setInterval(() => {
        const relays = this.ep.homeRelayStatus()
        const active = relays.find(x => x.isConnected)
        this.setStatus(active ? {state:'online', url:active.url} :
          {state:Date.now()-start < 16000 ? 'connecting' : 'offline'})
      }, 1000)
    } catch (e) {
      this.setStatus({state:'offline'})
      throw e
    }
  }
  setStatus(status) {
    if (status.state === this.status.state && status.url === this.status.url) return
    this.status = status
    this.emit('change')
  }
  track(task) {
    this.tasks.add(task)
    task.catch(e => console.warn('NWB:', e.message)).finally(() => this.tasks.delete(task))
  }
  async stop() {
    clearInterval(this.poll)
    const ep = this.ep
    this.ep = null
    for (const j of this.jobs.values()) this.cancel(j.id)
    await ep?.close()
    await Promise.allSettled([...this.tasks])
  }
  async listen(ep) {
    while (this.ep === ep) {
      const incoming = await ep.acceptNext()
      if (!incoming || this.ep !== ep) break
      if (this.pending >= 8 || this.jobs.size >= 6) {
        await incoming.refuse().catch(()=>{})
        continue
      }
      ++this.pending
      this.track(this.receive(incoming, ep).finally(()=>{ --this.pending }))
    }
  }
  current() {
    return {profile: this.store.profile, status: this.status,
      jobs:[...this.jobs.values()].map(({id,peer,nick,direction,kind,size,files,phase,bytes,time,conn})=>{
        const route = conn?.paths().find(p => p.isSelected)
        return {id,peer,nick,direction,kind,size,files,phase,bytes,time,
          route: route?.isRelay ? 'Ретранслятор' : route?.isIp ? 'Прямое соединение' : ''}
      })}
  }
  job(fields) {
    const j = {...fields, id:randomUUID(), time:Date.now(), bytes:0, last:0}
    j.advance = n => {
      if (j.cancelled) throw Error('Передача отменена')
      j.bytes += n
      j.activity = Date.now()
      if (j.activity-j.last > 120 || j.bytes === j.size) {
        j.last = j.activity
        this.emit('change')
      }
    }
    this.store.record(j, 'active')
    this.jobs.set(j.id,j)
    this.emit('change')
    return j
  }
  transferring(j) {
    j.phase = 'transfer'
    j.advance(0)
    j.watchdog = setInterval(()=>{
      if (Date.now() - j.activity > 90000) close(j.conn)
    }, 5000)
  }
  finish(j, status, note) {
    clearInterval(j.watchdog)
    this.jobs.delete(j.id)
    this.store.record(j, status, note)
    if (status === 'done') this.store.remember(j.peer, j.nick)
    this.emit('finish', {id:j.id, direction:j.direction, status, kind:j.kind, nick:j.nick, note})
    this.emit('change')
  }
  fail(j, err) {
    this.finish(j, j.cancelled ? 'cancelled' : 'failed', j.cancelled ? 'Передача отменена' : errorText(err, j.phase))
  }
  answer(id, value) {
    const j = this.jobs.get(id)
    check(j && j.phase === 'request' && j.reply, 'Запрос уже закрыт')
    j.reply(value === true)
    j.reply = null
  }
  cancel(id) {
    const j = this.jobs.get(id)
    if (j) {
      j.cancelled = true
      j.reply?.(false)
      j.abort?.()
      close(j.conn)
    }
  }
  async send({target, kind, paths, message}) {
    const peer = cleanId(target)
    const {id,nick} = this.store.profile
    check(id !== peer, 'Это ваш ID. Укажите ID получателя.')
    const meta = parseOffer({version:1, nick, kind,
      ...(kind === 'files' ? {files:await describe(paths)} : { size:Buffer.byteLength(message) })})
    check(this.ep, 'Нет подключения к сети Iroh')
    check(this.jobs.size < 6, 'Уже выполняются 6 передач')
    const old = this.store.contacts().find(c=>c.id === peer)
    const j = this.job({...meta, nick:old?.nick || '', direction:'out', peer, phase:'dial',
      message:kind === 'text' ? message : ''})
    this.track(this.outgoing(j, {...meta,version:1}, paths))
    return j.id
  }
  async outgoing(j, offer, paths) {
    try {
      const addr = new EndpointAddr(EndpointId.fromString(j.peer), this.store.profile.relay || null)
      const pending = this.ep.connect(addr, ALPN)
      const aborted = new Promise((_, reject) => { j.abort = () => reject(Error('Передача отменена')) })
      try {
        j.conn = await withTimeout(Promise.race([pending, aborted]), 35)
      } catch (e) {
        pending.then(close,()=>{})
        throw e
      }
      check(j.conn.remoteId().toString() === j.peer)
      const {send,recv} = await withTimeout(j.conn.openBi(), 10)
      await withTimeout(writeJSON(send, offer), 15)
      j.phase = 'waiting'
      this.emit('change')
      const answer = await withTimeout(readJSON(recv), 135)
      if (answer?.action === 'decline') {
        return this.finish(j, 'declined', 'Получатель отклонил запрос или не ответил')
      }
      check(answer?.action === 'accept')
      j.nick = nickname(answer.nick)
      this.transferring(j)
      await sendBody(j,send,paths)
      await send.finish()
      const result = await readJSON(recv)
      check(result?.action === 'done', 'Получатель не подтвердил сохранение')
      this.finish(j, 'done', '')
    } catch (e) { this.fail(j,e) }
    finally { close(j.conn) }
  }
  async receive(incoming, ep) {
    let conn, j
    try {
      this.emit('incomingPath', (await incoming.remoteAddr()).kind)
      const handshake = await withTimeout(incoming.accept(), 10)
      conn = await withTimeout(handshake.connect(), 15)
      const peer = conn.remoteId().toString()
      check(peer !== this.store.profile.id && Buffer.from(conn.alpn()).equals(ALPN))
      const {send, recv} = await withTimeout(conn.acceptBi(), 10)
      const meta = parseOffer(await withTimeout(readJSON(recv), 10))
      check(this.ep === ep && this.jobs.size < 6 && ![...this.jobs.values()].some(t=>t.peer===peer && t.phase==='request'))
      j = this.job({...meta, peer, direction:'in', phase:'request', conn})
      const decision = new Promise(resolve => { j.reply = resolve })
      this.emit('request', {nick:j.nick, id:j.id})
      const accepted = await withTimeout(Promise.race([decision, conn.closed().then(()=>{throw Error('Соединение закрыто')})]), 120)
        .catch(err => { if (err.message.includes('Время ожидания')) return false; throw err })
      if (!accepted) {
        await writeJSON(send, {action:'decline'})
        await send.finish()
        await withTimeout(send.stopped(),5).catch(()=>{})
        return this.finish(j, 'declined', 'Запрос отклонён или истекло время ожидания')
      }
      this.transferring(j)
      await writeJSON(send, {action:'accept', nick:this.store.profile.nick})
      await receiveBody(j, recv, this.store.profile.folder)
      // Only acknowledge after the history entry and files are on disk.
      this.finish(j, 'done', '')
      j = null
      await withTimeout(writeJSON(send, {action:'done'}), 10)
      await send.finish()
      await withTimeout(send.stopped(),5).catch(()=>{})
    } catch (e) {
      if (j) this.fail(j,e)
    } finally { close(conn) }
  }
}
module.exports = {Engine}
