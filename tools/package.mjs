import {execFileSync} from 'node:child_process'
import {existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, copyFileSync, cpSync, renameSync, unlinkSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import * as ResEdit from 'resedit'

const run = (cmd,argv,opts={})=>execFileSync(cmd,argv,{stdio:'inherit',...opts})
const sha = path=>createHash('sha256').update(readFileSync(path)).digest('hex')
const cache = resolve('.cache')
const output = resolve('dist')
mkdirSync(cache,{recursive:true})
mkdirSync(output,{recursive:true})
const staging=mkdtempSync(join(cache,'release-'))
const version='45.8.3'
const appName='NWB FIle Transfer'
const sums={
  win32:'ecd177071a451c969516cc945187ea1c9dcd5c95804c852081e8d36a994c7600',
  linux:'274b637d90afc70e027efac2423161769b4ccc953c3af248d0287af6e6fe5d4c'
}

function fetchFile(file,url,hash){
  const archive=join(cache,file)
  if(!existsSync(archive) || sha(archive)!==hash)
    run('curl',['--fail','-sSL','--retry','2',url,'-o',archive])
  if(sha(archive)!==hash)throw Error('Checksum mismatch for '+file)
  return archive
}
function windowsResources(dir) {
  const file=join(dir,'electron.exe')
  const pe=ResEdit.NtExecutable.from(readFileSync(file))
  const res=ResEdit.NtExecutableResource.from(pe)
  const ico=ResEdit.Data.IconFile.from(readFileSync('build/icon.ico'))
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries,1,1033,ico.icons.map(i=>i.data))
  const vi=ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0]
  vi.setFileVersion(1,0,0,0,1033)
  vi.setProductVersion(1,0,0,0,1033)
  vi.setStringValues({lang:1033,codepage:1200},{
    FileDescription:appName,ProductName:appName,CompanyName:'NWB',InternalName:'nwb-transfer',
    OriginalFilename:appName+'.exe'
  })
  vi.outputToResourceEntries(res.entries)
  res.outputResource(pe)
  writeFileSync(join(dir,appName+'.exe'),Buffer.from(pe.generate()))
  unlinkSync(file)
}

const notices = [
  'Iroh and iroh-ffi\n'+readFileSync('tools/IROH-LICENSE.txt'),
  ...['lucide/LICENSE','@fontsource-variable/inter/LICENSE','@fontsource/jetbrains-mono/LICENSE',
      'qrcode/license','dijkstrajs/LICENSE.md','world-atlas/LICENSE'].map(f=>f+'\n'+readFileSync('node_modules/'+f))
].join('\n\n')
const manifest=[]
function archive(folder,name,isZip=false){
  const out=join(output,name)
  if(isZip){
    run('zip',['-qr','-5',join(staging,name),folder],{cwd:staging})
    renameSync(join(staging,name),out)
  } else run('tar',['-czf',out,folder],{cwd:staging})
  manifest.push(sha(out)+'  '+name)
}
for (const os of ['linux','win32']) {
  const dir=join(staging,os,appName)
  const file='electron-v'+version+'-'+os+'-x64.zip'
  const zip=fetchFile(file,'https://github.com/electron/electron/releases/download/v'+version+'/'+file,sums[os])
  mkdirSync(dir,{recursive:true})
  run('unzip',['-q',zip,'-d',dir])
  unlinkSync(join(dir,'resources/default_app.asar'))
  const dest=join(dir,'resources','app')
  const addon=join(dest,'node_modules/@number0/iroh')
  mkdirSync(addon,{recursive:true})
  for(const name of ['package.json','index.js'])copyFileSync('node_modules/@number0/iroh/'+name,join(addon,name))
  if(os==='linux') {
    renameSync(join(dir,'electron'),join(dir,'nwb-transfer'))
    const binary='iroh.linux-x64-gnu.node'
    copyFileSync('node_modules/@number0/iroh-linux-x64-gnu/'+binary,join(addon,binary))
  }else{
    windowsResources(dir)
    const pkg=fetchFile('number0-iroh-win32-x64-msvc-2.0.0.tgz',
      'https://registry.npmjs.org/@number0/iroh-win32-x64-msvc/-/iroh-win32-x64-msvc-2.0.0.tgz',
      '9d794b399fdbaf8a6d0a729aceeaa26f2dd0d966833b825b2ba9765c88355d18')
    run('tar',['-xzf',pkg,'-C',addon,'--strip-components=1','package/iroh.win32-x64-msvc.node'])
  }
  for(const f of ['main.cjs','preload.cjs','storage.cjs','protocol.cjs','engine.cjs','package.json'])
    copyFileSync(f,join(dest,f))
  cpSync('build',join(dest,'build'),{recursive:true})
  copyFileSync('README.md',join(dir,'README.txt'))
  writeFileSync(join(dir,'ThirdPartyNotices.txt'),notices)
  const folder='NWB-'+(os==='linux'?'Linux':'Windows')+'-x64'
  renameSync(dir,join(staging,folder))
  console.log('Packaging '+folder)
  archive(folder,folder+(os==='linux'?'.tar.gz':'.zip'),os==='win32')
}
const relay=fetchFile('iroh-relay.tar.gz',
  'https://github.com/n0-computer/iroh/releases/download/v1.7.0/iroh-relay-v1.7.0-x86_64-unknown-linux-gnu.tar.gz',
  '15e01332b48af012904863495af7ba096ca5d44cc2972ec33228b86b298d2a0a')
cpSync('relay',join(staging,'NWB-Relay'),{recursive:true})
copyFileSync('tools/IROH-LICENSE.txt',join(staging,'NWB-Relay/LICENSE'))
run('tar',['-xzf',relay,'-C',join(staging,'NWB-Relay')])
archive('NWB-Relay','NWB-Relay-Linux-x64.tar.gz')
writeFileSync(join(output,'SHA256SUMS.txt'),manifest.join('\n')+'\n')
console.log('Staged at '+staging)
