const { app, BrowserWindow, ipcMain, dialog, shell, Notification, clipboard, nativeTheme, Menu } = require('electron')
const { join } = require('node:path')
const { mkdir, access } = require('node:fs/promises')
const { randomUUID } = require('node:crypto')
const { Store, check, cleanId } = require('./storage.cjs')
const { Engine } = require('./engine.cjs')
const { describe } = require('./protocol.cjs')

const title = 'NWB FIle Transfer'
app.setName(title)
app.setAppUserModelId('io.nwb.transfer')
const icon = join(__dirname, 'build', 'icon.png')
let win, store, network, closing = false, choosing = false, configuring = false, newFolder
const sources = new Map()
const push = (type, payload) => {
  if (win && !win.isDestroyed()) win.webContents.send('update', type, payload)
}
function focus() {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}
function notify(body) {
  if (store.profile.notify && !win.isFocused() && Notification.isSupported()) {
    const n = new Notification({title,body,icon})
    n.on('click',focus)
    n.show()
  }
}
async function addSources(paths) {
  const info = await describe(paths)
  return info.map((f,i)=>{
    const key = randomUUID()
    sources.set(key, paths[i])
    return {...f, key}
  })
}
async function invoke(type, arg) {
  switch (type) {
    case 'state': return network.current()
    case 'contacts': return store.contacts()
    case 'history': return store.history(arg)
    case 'detail': return store.detail(arg)
    case 'remove': return store.remove(arg)
    case 'add': return store.remember(cleanId(arg.id),arg.nick)
    case 'forget': return store.forget(arg)
    case 'choose': {
      if (choosing) return []
      choosing = true
      try {
        const {filePaths} = await dialog.showOpenDialog(win, {title:'Выберите файлы',properties:['openFile','multiSelections']})
        return await addSources(filePaths)
      } finally { choosing = false }
    }
    case 'drop': return addSources(arg)
    case 'release': for (const k of arg) sources.delete(k); return
    case 'chooseFolder': {
      const result = await dialog.showOpenDialog(win, {title:'Папка для полученных файлов',properties:['openDirectory','createDirectory']})
      if (!result.canceled) newFolder = result.filePaths[0]
      return result.filePaths[0]
    }
    case 'reveal': {
      const p = store.detail(arg.id).files[arg.index]?.path
      check(p, 'Файл не сохранён')
      await access(p)
      shell.showItemInFolder(p)
      return
    }
    case 'folder': {
      const dir = store.profile.folder
      await mkdir(dir,{recursive:true})
      const error = await shell.openPath(dir)
      check(!error,'Не удалось открыть папку')
      return
    }
    case 'send': {
      check(!configuring,'Обновляются настройки сети')
      const paths = (arg.keys || []).map(k=>{
        check(sources.has(k),'Повторно выберите файлы')
        return sources.get(k)
      })
      return network.send({target:arg.target,kind:arg.kind,paths,message:arg.message})
    }
    case 'answer': return network.answer(arg.id,arg.accept)
    case 'cancel': return network.cancel(arg)
    case 'settings': {
      check(!configuring && !network.jobs.size,'Дождитесь окончания передач')
      check(arg.folder && (arg.folder === store.profile.folder || arg.folder === newFolder))
      const restart = store.profile.relay !== arg.relay || !network.ep
      store.update(arg)
      if (restart) {
        configuring = true
        try { await network.stop(); await network.start() }
        finally { configuring = false }
      }
      return network.current()
    }
    case 'retry': {
      check(!configuring && !network.jobs.size,'Дождитесь окончания передач')
      configuring = true
      try {
        await network.stop()
        await network.start()
      } finally { configuring = false }
      return
    }
    case 'copy': clipboard.writeText(arg); return
    case 'paste': return clipboard.readText().trim().slice(0,128)
    default: throw Error('Неизвестная команда')
  }
}
async function run() {
  Menu.setApplicationMenu(null)
  nativeTheme.themeSource = 'dark'
  store = new Store(join(app.getPath('userData'), 'profile'),join(app.getPath('downloads'),'NWB'))
  network = new Engine(store)
  win = new BrowserWindow({
    title, icon, width:1190, height:855, minWidth:860, minHeight:640,
    backgroundColor:'#101114', show:false,
    webPreferences:{preload:join(__dirname,'preload.cjs'), nodeIntegration:false, contextIsolation:true, sandbox:true,
      spellcheck:false, webSecurity:true}
  })
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate', e=>e.preventDefault())
  win.webContents.session.setPermissionRequestHandler((_,__,cb)=>cb(false))
  win.webContents.on('did-start-loading',()=>sources.clear())
  win.once('ready-to-show',()=>win.show())
  win.on('close', e=>{
    if (closing) return
    e.preventDefault()
    if (network.jobs.size && dialog.showMessageBoxSync(win, {
      type:'question',buttons:['Продолжить работу','Завершить'],cancelId:0,defaultId:0,
      message:'Закрыть программу и прервать текущие передачи?'
    }) !== 1) return
    closing = true
    win.hide()
    network.stop().finally(()=>{store.close();app.quit()})
  })
  ipcMain.handle('action', async(event,type,arg)=>{
    if (event.senderFrame !== win.webContents.mainFrame || closing) return {error:'Окно закрывается'}
    try { return {value:await invoke(type,arg)} }
    catch (e) {
      return {error:e.code === 'ENOENT' ? 'Файл был перемещён или удалён' : e.message || 'Ошибка операции'}
    }
  })
  network.on('change',()=>push('state',network.current()))
  network.on('request',({nick})=>{
    notify(nick + ' хочет отправить вам данные')
    push('request')
  })
  network.on('finish',res=>{
    if (res.direction === 'in' && res.status === 'done') notify('Получено от ' + res.nick)
    push('finish',res)
  })
  await win.loadFile(join(__dirname,'build','index.html'))
  await network.start().catch(e=>push('error',e.message))
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', focus)
  app.whenReady().then(run).catch(e=>{
    dialog.showErrorBox(title, e.message)
    app.quit()
  })
}
