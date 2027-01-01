import {feature} from 'topojson-client'
import {readFileSync} from 'node:fs'
import {Resvg} from '@resvg/resvg-js'

// Orthographic projection, with land sampled at near-uniform intervals on the sphere.
export function globe() {
  const geo = JSON.parse(readFileSync('node_modules/world-atlas/land-50m.json'))
  const land = feature(geo,geo.objects.land).features[0].geometry.coordinates
  const rad = Math.PI/180
  const cx = 372, cy = 196, r = 170
  const project = (lon,lat) => {
    const l = (lon-38)*rad, a=lat*rad, b=31*rad, t=-19*rad
    const x = Math.cos(a)*Math.sin(l)
    const y = Math.cos(b)*Math.sin(a)-Math.sin(b)*Math.cos(a)*Math.cos(l)
    const z = Math.sin(b)*Math.sin(a)+Math.cos(b)*Math.cos(a)*Math.cos(l)
    return [cx+r*(x*Math.cos(t)-y*Math.sin(t)),cy-r*(x*Math.sin(t)+y*Math.cos(t)),z]
  }
  let seed = 41
  const rnd=()=>((seed=seed*16807%2147483647)/2147483647)
  const pos=n=>n.toFixed(2)
  const dot=(x,y,r,color,alpha=1)=>'<circle cx="'+pos(x)+'" cy="'+pos(y)+'" r="'+pos(r)+'" fill="'+color+'" opacity="'+pos(alpha)+'"/>'
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="180" viewBox="0 0 640 180">
  <defs>
   <radialGradient id="shine"><stop stop-color="#c0ff7b" stop-opacity=".85"/><stop offset=".28" stop-color="#98ff4d" stop-opacity=".28"/><stop offset="1" stop-color="#98ff4d" stop-opacity="0"/></radialGradient>
   <radialGradient id="haze"><stop stop-color="#93f053" stop-opacity=".24"/><stop offset="1" stop-color="#93f053" stop-opacity="0"/></radialGradient>
   <radialGradient id="earth" cx=".62" cy=".58" r=".58"><stop stop-color="#11231c"/><stop offset=".8" stop-color="#1a3325"/><stop offset=".97" stop-color="#376329"/><stop offset="1" stop-color="#83bd42"/></radialGradient>
   <linearGradient id="flight"><stop stop-color="#91eb3b" stop-opacity="0"/><stop offset=".38" stop-color="#d5ff96"/><stop offset=".82" stop-color="#a7f455" stop-opacity=".66"/><stop offset="1" stop-color="#71de2c" stop-opacity="0"/></linearGradient>
  </defs>`
  svg+=dot(cx,cy-40,280,'url(#haze)')
  for(let i=0;i<380;i++)svg+=dot(35+rnd()*605,rnd()*180,.2+rnd()*.8,'#ceff88',rnd()*.65)
  for(const rr of [174,182,202,234,276,330,388])svg+='<circle cx="372" cy="196" r="'+rr+'" stroke="#b6ff78" stroke-width=".65" opacity=".17" fill="none"/>'
  svg+=dot(cx,cy,r,'url(#earth)')
  for(let k=0;k<57;k++){
    let d=''
    for(let i=0;i<=180;i++){
      const [x,y,z]=k<36?project(k*10,i-90):project(i*2,k*9-405)
      d+=z>0?(d && !d.endsWith(' ')?'L':'M')+pos(x)+','+pos(y):' '
    }
    svg+='<path d="'+d.trim()+'" stroke="#a9fa64" opacity=".19" stroke-width=".6" fill="none"/>'
  }
  const rings=land.flat().map(pts=>({pts,min:Math.min(...pts.map(p=>p[1])),max:Math.max(...pts.map(p=>p[1]))}))
  for(let lat=-29;lat<89;lat+=1.38){
    const cuts=[]
    for(const {pts,min,max} of rings) {
      if(min>lat||max<lat) continue
      for(let j=1;j<pts.length;j++){
        const [x1,y1]=pts[j-1],[x2,y2]=pts[j]
        if((y1>lat)!==(y2>lat))cuts.push(x1+(x2-x1)*(lat-y1)/(y2-y1))
      }
    }
    cuts.sort((a,b)=>a-b)
    const spacing=1.38/Math.cos(lat*rad)
    let cut=0
    for(let lon=-180;lon<180;lon+=spacing){
      while(cuts[cut]<lon)cut++
      const [x,y,z]=project(lon,lat)
      if(z<=0||y>185)continue
      if(cut%2)svg+=dot(x,y,.72+.68*z,'#b1fd63',(.34+.6*rnd())*(.62+z*.48))
      else if(rnd()<.42)svg+=dot(x,y,.58,'#b6ff80',.18)
    }
  }
  const arcs=[
    'M-10 164 Q122 183 263 93 T588 41','M74 182 Q173 51 346 111 T655 79',
    'M123 200 Q255 192 381 73 T615 24','M61 130 Q203 207 457 91 T630 7',
    'M206 182 Q307 -21 457 91 T647 77','M178 8 Q240 144 361 157 T649 19',
    'M245 200 Q284 106 381 73 T640 134'
  ]
  for (const [i,d] of arcs.entries())svg+='<path d="'+d+'" stroke="url(#flight)" stroke-width="'+(i%3===0?1.5:.85)+'" opacity="'+(i<4?.98:.58)+'" fill="none"/>'
  for(const [x,y,size] of [[263,93,4],[457,91,4],[381,73,3],[346,111,3.8],[361,157,2.4],[518,36,2.2],[207,84,1.8],[535,138,3.2],[195,160,1.5]]){
    svg+=dot(x,y,size*6,'url(#shine)')+dot(x,y,size,'#daff9d')+dot(x,y,size*.55,'white')
    svg+='<circle cx="'+x+'" cy="'+y+'" r="'+(size*2)+'" fill="none" stroke="#c6ff7f" opacity=".55" stroke-width=".6"/>'
  }
  return new Resvg(svg+'</svg>',{fitTo:{mode:'zoom',value:2}}).render().asPng()
}
