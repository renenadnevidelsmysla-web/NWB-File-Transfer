import {build} from 'esbuild'
import {copyFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {Resvg} from '@resvg/resvg-js'
import {globe} from './globe.mjs'
import pngToIco from 'png-to-ico'
mkdirSync('build',{recursive:true})
for (const f of ['index.html','style.css','folder.svg','mark.svg']) copyFileSync('ui/'+f, 'build/'+f)
for (const set of ['latin','cyrillic']) copyFileSync('node_modules/@fontsource-variable/inter/files/inter-'+set+'-wght-normal.woff2','build/'+set+'.woff2')
copyFileSync('node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-600-normal.woff2','build/mono.woff2')
const logo=readFileSync('ui/mark.svg','utf8').replace('viewBox=', 'x="7" y="9" width="50" height="46" viewBox=')
const icon = '<svg width="64" height="64" xmlns="http://www.w3.org/2000/svg"><rect fill="#171c1b" width="64" height="64" rx="14"/>'+logo+'</svg>'
const sizes = [256,64,48,32,16].map(width=>new Resvg(icon,{fitTo:{mode:'width',value:width}}).render().asPng())
writeFileSync('build/icon.png',sizes[0])
writeFileSync('build/icon.ico',await pngToIco(sizes))
writeFileSync('build/globe.png',globe())
await build({entryPoints:['ui/app.js'], outfile:'build/ui.js',bundle:true, minify:true, platform:'browser', target:'chrome125'})
