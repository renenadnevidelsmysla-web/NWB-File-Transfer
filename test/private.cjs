// Exercise the packaged relay locally with explicit V3 handshake and a two-ID allowlist.
const fs = require('node:fs')
const {join,resolve} = require('node:path')
const {spawn} = require('node:child_process')
const {setTimeout:pause} = require('node:timers/promises')
const {once} = require('node:events')
const assert = require('node:assert/strict')
const {Store} = require('../storage.cjs')
const {Engine} = require('../engine.cjs')

async function test(){
  const root=fs.mkdtempSync(resolve('.test-private-'))
  const url='http://127.0.0.1:3343/'
  const clients=['First','Second','Third'].map(nick=>{
    const store=new Store(join(root,nick),join(root,nick,'downloads'))
    store.update({nick,folder:store.profile.folder,relay:url})
    return new Engine(store)
  })
  const [a,b,x]=clients
  const allowed=[a.store.profile.id,b.store.profile.id]
  const config=fs.readFileSync('relay/relay.toml','utf8').split('[tls]')[0]
    .replace('FIRST_FULL_ID',allowed[0]).replace('SECOND_FULL_ID',allowed[1])
    .replace('127.0.0.1:3340','127.0.0.1:3343') + '\nrelay_urls = ["'+url+'"]\n'
  fs.writeFileSync(join(root,'local.toml'),config)
  const server=spawn(resolve(process.argv[2]),['--dev','--config-path',join(root,'local.toml')],{cwd:root,stdio:'inherit'})
  try{
    await pause(500)
    assert.equal(server.exitCode,null)
    await Promise.all(clients.map(c=>c.start()))
    for(let i=0;i<20&&clients.slice(0,2).some(c=>c.status.state!=='online');i++)await pause(600)
    assert.equal(a.status.state,'online')
    assert.equal(b.status.state,'online')
    assert.ok(!x.ep.homeRelayStatus().some(r=>r.isConnected))
    const result=Promise.all([once(a,'finish'),once(b,'finish')])
    b.once('request',j=>b.answer(j.id,true))
    await a.send({kind:'text',target:allowed[1],message:'Private relay'})
    const [[sent],[got]]=await result
    assert.equal(sent.status,'done')
    assert.equal(got.status,'done')
    assert.equal(b.store.detail(got.id).message,'Private relay')
    await pause(1200)
    assert.ok(!x.ep.homeRelayStatus().some(r=>r.isConnected))
    console.log('Private V3 relay passed. Two approved clients connected, third did not.')
  } finally{
    await Promise.all(clients.map(c=>c.stop()))
    for(const c of clients)c.store.close()
    server.kill('SIGINT')
    fs.rmSync(root,{recursive:true,force:true})
  }
}
test().catch(err=>{console.error(err);process.exitCode=1})
