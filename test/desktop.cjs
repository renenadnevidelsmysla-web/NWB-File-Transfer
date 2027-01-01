// End-to-end smoke test for Electron. No public traffic is needed for the transfer.
const { _electron } = require('playwright')
const { mkdtemp, mkdir, writeFile, readFile, rm } = require('node:fs/promises')
const { resolve, join } = require('node:path')
const { randomBytes } = require('node:crypto')
const assert = require('node:assert/strict')
const relay = process.env.NWB_TEST_RELAY
assert.ok(relay,'Start iroh-relay --dev and set NWB_TEST_RELAY')
const apps=[]
const errors=[]
async function launch(dir,nick){
  const home=join(dir,nick)
  await mkdir(home)
  const app = await _electron.launch({
    executablePath:process.env.NWB_EXE || require('electron'),
    args:['--ozone-platform=headless','--disable-gpu','--user-data-dir='+home,...(process.env.NWB_EXE?[]:[resolve('.')])],
    env:{...process.env,HOME:home},timeout:15000
  })
  apps.push(app)
  const page=await app.firstWindow({timeout:8000})
  page.setDefaultTimeout(16000)
  page.on('pageerror',err=>errors.push(err.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  await page.setViewportSize({width:1200,height:910})
  const click=act=>page.locator('[data-act="'+act+'"]').first().click()
  const nav=v=>page.locator('aside [data-value="'+v+'"]').click()
  await nav('settings')
  await page.fill('#nick',nick)
  await page.selectOption('#relay','custom')
  await page.fill('#url',relay)
  await click('save')
  await page.locator('.status.online').waitFor()
  await nav('transfer')
  await click('showId')
  const id=await page.locator('dialog .fullId').innerText()
  assert.match(id,/^[a-f0-9]{64}$/)
  await click('close')
  return {app,page,id,click,nav}
}
;(async()=>{
  const dir=await mkdtemp(resolve('.test-ui-'))
  try{
    const [a,b]=await Promise.all([launch(dir,'Никита'),launch(dir,'Оксана')])
    assert.notEqual(a.id,b.id)
    if(process.env.NWB_CAPTURE)await a.page.screenshot({path:join(process.env.NWB_CAPTURE,'NWB.png')})
    const msg='Вітаю! Привет! <b>текст</b> 🦊'
    await a.page.fill('#recipient',b.id)
    await a.page.click('[data-value=text]')
    await a.page.fill('#message',msg)
    await a.click('send')
    await b.click('accept')
    await b.page.waitForSelector('dialog pre')
    assert.equal(await b.page.locator('dialog pre').innerText(),msg)
    await b.click('close')
    await a.page.waitForSelector('.historyRow .done')
    await b.nav('contacts')
    await b.page.click('#people [data-act=target]')
    const bytes=randomBytes(1024*1024+15)
    const source=join(dir,'проверка.bin')
    await writeFile(source,bytes)
    await b.app.evaluate(({dialog},source)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[source]})
    },source)
    await b.click('choose')
    await b.page.waitForSelector('.filelist .file')
    await b.click('send')
    await a.click('accept')
    await a.page.locator('.historyRow .done').nth(1).waitFor()
    const out=await a.page.evaluate(async()=>{
      const rows=(await window.nwb.call('history')).rows
      return rows.find(r=>r.direction==='in').files[0].path
    })
    assert.deepEqual(await readFile(out),bytes)
    await a.page.waitForTimeout(3000)
    if(process.env.NWB_CAPTURE)await a.page.screenshot({path:join(process.env.NWB_CAPTURE,'NWB-history.png')})
    await a.nav('history')
    await a.page.click('[data-act=filter][data-value=in]')
    await a.page.fill('#search','ПРОВЕРКА')
    await a.page.waitForSelector('.historyRow')
    assert.equal(await a.page.locator('.historyRow').count(),1)
    await a.click('detail')
    await a.click('remove')
    await a.click('removeNow')
    await a.page.waitForSelector('#list .empty')
    assert.deepEqual(await readFile(out),bytes)
    await b.nav('transfer')
    await b.page.click('[data-value=text]')
    await b.page.fill('#message','Отказ')
    await b.click('send')
    await a.click('decline')
    await b.page.waitForSelector('.declined')
    assert.deepEqual(errors,[])
    console.log('Electron UI passed: two isolated profiles, relay, QR, text, file, contacts, history, decline.')
  } finally{
    for (const app of apps) {
      await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1}).catch(()=>{})
      await app.close().catch(()=>{})
    }
    await rm(dir,{recursive:true,force:true})
  }
})().catch(err=>{console.error(err);process.exit(1)})
