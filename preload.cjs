const { contextBridge, ipcRenderer, webUtils } = require('electron')
const allowed = new Set(['state','contacts','history','detail','remove','add','forget',
  'choose','release','chooseFolder','reveal','folder','send','answer','cancel','settings','retry','copy','paste'])
async function call(type, arg) {
  const result = await ipcRenderer.invoke('action',type,arg)
  if (result.error) throw Error(result.error)
  return result.value
}
contextBridge.exposeInMainWorld('nwb',{
  call:(type,arg)=>{if (allowed.has(type)) return call(type,arg)},
  drop:files=>call('drop',files.map(f=>webUtils.getPathForFile(f))),
  listen:fn=>ipcRenderer.on('update',(_,type,arg)=>fn(type,arg))
})
