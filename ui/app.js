import {
 createElement, ArrowLeftRight, History, UsersRound, Settings, CircleHelp, FolderDown, PencilLine,
 QrCode, Copy, ArrowUpRight, ArrowDownLeft, Bell, ShieldCheck, UserRound, ClipboardPaste, Files,
 Type, Plus, X, Check, CircleCheck, Search, Trash2, FolderOpen, ChevronRight,
 ChevronLeft, UserRoundPlus, Inbox, File, Info, RefreshCw,
 BookUser, ArrowRight, Globe, Download, Send
} from 'lucide'
import QR from 'qrcode'

const {call} = window.nwb
const $ = s => document.querySelector(s)
const esc = s => String(s ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const ic = (icon,size=19) => createElement(icon,{width:size,height:size,'aria-hidden':'true','stroke-width':1.85}).outerHTML
const btn = (act, label, icon, data='', extra='') => `<button type="button" class="icon ${extra}" title="${label}" aria-label="${label}" data-act="${act}" data-value="${esc(data)}">${ic(icon)}</button>`
const action = (act, label, icon=null, cls='secondary',data='')=>`<button type="button" class="${cls}" data-act="${act}" data-value="${esc(data)}">${icon?ic(icon,17):''}${esc(label)}</button>`
const short = id=>id ? id.slice(0,6)+'…'+id.slice(-6) : ''
const clean = v => v.toLowerCase().replace(/[\s-]/g,'')
const valid = v=>/^[0-9a-f]{64}$/.test(clean(v))
const byteSize = size => {
  const scale = size ? Math.max(0,Math.min(4,Math.floor(Math.log(size)/Math.log(1024)))) : 0
  return (size/1024**scale).toLocaleString('ru-RU',{maximumFractionDigits:1})+' '+['Б','КБ','МБ','ГБ','ТБ'][scale]
}
const countFiles = n => `${n} ${n%10===1 && n%100!==11?'файл':[2,3,4].includes(n%10) && ![12,13,14].includes(n%100)?'файла':'файлов'}`
const stamp = t=>new Date(t).toLocaleString('ru-RU',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',...(new Date(t).getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{})})
const avatar = (nick,id)=>`<span class="avatar tone${parseInt(id[0],16)%4}">${esc(Array.from(nick)[0]?.toUpperCase())}</span>`
const titles = {transfer:'Передача',history:'История',contacts:'Контакты',settings:'Настройки',help:'Помощь'}
const labels = {failed:'Ошибка',declined:'Отклонено',cancelled:'Отменено',done:'Доставлено'}
const dialog = $('dialog')
const draft = {kind:'files',files:[],target:'',message:''}
let data, contacts=[], page='transfer', search='', direction='', offset=0, toastTimer, settingsFolder, sending=false
let renderVersion = 0, dialogMode='', latestRequest=''
const toast = (message, fail=false)=>{
  clearTimeout(toastTimer)
  const box=$('#toast')
  if(box.matches(':popover-open'))box.hidePopover()
  $('#toast').innerHTML = ic(fail?Info:CircleCheck,19)+'<span>'+esc(message)+'</span>'
  $('#toast').className=fail?'show fail':'show'
  box.showPopover()
  toastTimer=setTimeout(()=>{box.hidePopover();box.className=''},fail?5200:2700)
}
const copy = async (value, label='ID скопирован полностью')=>{await call('copy',value);toast(label)}
function modal(mode,title,html,small=false){
  dialogMode=mode
  dialog.className=small?'small':''
  dialog.innerHTML=`<div class="modal-head"><h2>${esc(title)}</h2>${btn('close','Закрыть',X)}</div>${html}`
  if(!dialog.open) dialog.showModal()
  dialog.scrollTop=0
}
function sidebar(){
  const p = data.profile
  const nav = (id,icon)=>`<button class="nav ${page===id?'active':''}" data-act="nav" data-value="${id}">${ic(icon,20)}${titles[id]}</button>`
  $('#side').innerHTML=`<div class="logo"><img alt="" src="mark.svg"><div>NWB<span>FILE TRANSFER</span></div></div>
    <nav>${nav('transfer',ArrowLeftRight)}${nav('history',History)}${nav('contacts',UsersRound)}</nav>
    <div id="recentPeople"></div>
    <div class="bottom">
      <button class="nav" data-act="folder" title="Открыть папку полученных файлов">${ic(FolderDown,20)}Загрузки</button>
      ${nav('help',CircleHelp)}${nav('settings',Settings)}
    </div>
    <button class="profile" data-act="editNick" title="Изменить ник">
      ${avatar(p.nick,p.id)}<span class="column"><b>${esc(p.nick)}</b><small>Мой профиль</small></span>${ic(PencilLine,16)}
    </button>`
  recentPeople()
}
function recentPeople(){
  $('#recentPeople').innerHTML=contacts.length?`<h4>Недавние</h4>${contacts.slice(0,4).map(c=>`<button class="person" data-act="target" data-value="${c.id}">${avatar(c.nick,c.id)}<span>${esc(c.nick)}</span></button>`).join('')}`:''
}
function networkStatus(){
  if(!$('#netState'))return
  const {state,url}=data.status
  $('#netState').textContent=state==='online' ? 'Подключено к '+new URL(url).host.replace(/\.$/,'') :
    state==='connecting' ? 'Подключение к ретранслятору…' : 'Нет связи с ретранслятором. Проверьте интернет или выберите другой узел.'
}
function header(){
  networkStatus()
  const state = data.status.state
  const count = data.jobs.filter(j=>j.phase==='request').length
  $('header').innerHTML=`<h1>${titles[page]}</h1><button class="status ${state}" data-act="network"><i></i>${{online:'В сети',connecting:'Подключение',offline:'Нет связи'}[state]}</button>
    <span class="divider"></span><button aria-label="Входящие запросы" title="Входящие запросы" data-act="inbox" class="bell icon">${ic(Bell,21)}${count?`<strong>${count}</strong>`:''}</button>`
}
function activity(){
  const active = $('#activity')
  if(!data.jobs.length) { active.innerHTML='';return }
  active.innerHTML=data.jobs.map(j=>{
    const incoming = j.direction==='in'
    const title = j.kind==='text'?'Текст': j.files.length===1 ? j.files[0].name : countFiles(j.files.length)
    const phase = {request:'Входящий запрос',dial:'Подключение…',waiting:'Ждём принятия…',transfer:incoming?'Получение':'Отправка'}[j.phase]
    return `<article class="job panel"><div class="flex">
      <span class="symbol">${ic(incoming?ArrowDownLeft:ArrowUpRight,21)}</span>
      <span class="column"><b>${esc(title)} · ${byteSize(j.size)}</b><small>${phase} · ${esc(j.nick||short(j.peer))}${j.route?' · '+j.route:''}</small></span>
      ${j.phase==='request'?action('request','Посмотреть',ArrowRight,'primary',j.id):btn('cancel','Отменить передачу',X,j.id)}
      </div>${j.phase==='transfer'?`<progress value="${j.bytes}" max="${j.size||1}"></progress><small>${byteSize(j.bytes)} из ${byteSize(j.size)}</small>`:''}</article>`
  }).join('')
}
function recipient(){
  const who = contacts.find(c=>c.id===clean(draft.target))
  return `<label for="recipient">Получатель</label>
    <div class="address">
      <div class="inputIcon">
        ${who ? `<button class="selected" data-act="unselect" title="Сменить получателя">${avatar(who.nick,who.id)}<b>${esc(who.nick)}</b><small>${short(who.id)}</small>${ic(X,16)}</button>` :
        `${ic(UserRound,18)}<input id="recipient" placeholder="Введите ID получателя" autocomplete="off" maxlength="128" value="${esc(draft.target)}">${btn('paste','Вставить ID',ClipboardPaste)}`}
      </div>
      ${action('pick','Контакты',BookUser)}
    </div>`
}
function form(){
  const isFile=draft.kind==='files'
  const tab=(v,title,icon)=>`<button class="tab ${v===draft.kind?'active':''}" data-act="kind" data-value="${v}">${ic(icon,19)}${title}</button>`
  return `<div class="tabs">${tab('files','Файлы',Files)}${tab('text','Текст',Type)}
    <div class="safe" title="Соединение защищено протоколом QUIC с TLS 1.3">${ic(ShieldCheck,17)}Сквозное шифрование</div></div>
    <div class="body">
      <div id="address">${recipient()}</div>
      ${isFile?fileInput():`<textarea id="message" maxlength="1048576" placeholder="Введите или вставьте текст…" aria-label="Текст для отправки">${esc(draft.message)}</textarea>`}
      <div class="actions">
        <small id="summary">${summary()}</small>
        <button class="primary send" data-act="send">${ic(Send,18)}Отправить</button>
      </div>
    </div>`
}
function fileInput(){
  if(!draft.files.length) return `<button class="drop" data-act="choose"><img src="folder.svg" alt="">
    <b>Перетащите файлы сюда</b><span>или <em>выберите на компьютере</em></span></button>`
  return `<div class="drop populated"><div class="filelist">${draft.files.map(f=>fileItem(f,btn('release','Убрать файл',X,f.key))).join('')}</div>
    <div class="flex">${action('choose','Добавить',Plus,'link')}${action('clearFiles','Убрать все',null,'link muted')}</div></div>`
}
function fileItem(f,control=''){
  return `<div class="file">${ic(File,18)}<b title="${esc(f.name)}">${esc(f.name)}</b><small>${byteSize(f.size)}</small>${control}</div>`
}
function summary(){
  return draft.kind==='text'? `${draft.message.length.toLocaleString('ru-RU')} симв. · ${byteSize(new TextEncoder().encode(draft.message).length)}`:
    draft.files.length?countFiles(draft.files.length)+' · '+byteSize(draft.files.reduce((a,f)=>a+f.size,0)):'Файлы не выбраны'
}
function transfer(){
  const id=data.profile.id.toUpperCase()
  return `<section class="banner panel">
    <div class="idTitle">Ваш ID</div>
    <div class="identifier"><button data-act="showId" title="Показать ID полностью">${id.slice(0,4)} ${id.slice(4,8)} <span>••••</span> ${id.slice(-8,-4)} ${id.slice(-4)}</button>
    ${btn('myId','Скопировать полный ID',Copy)}${btn('showId','QR-код и полный ID',QrCode)}</div>
    <p>Поделитесь ID, чтобы получать файлы и текст</p>
  </section>
  <section class="compose panel">${form()}</section>
  <section class="recent"><div class="sectionHead"><h2>Последние передачи</h2><button class="link" data-act="nav" data-value="history">Вся история ${ic(ArrowRight,16)}</button></div><div id="recent"></div></section>`
}
function historyRow(row){
  const incoming=row.direction==='in'
  const title=row.kind==='text'?row.preview || 'Текст':row.files.length>1 ? countFiles(row.files.length) : row.files[0]?.name
  const status = row.status==='done' && incoming ? 'Получено' : labels[row.status]
  return `<button class="historyRow" data-act="detail" data-value="${row.id}">
    <span class="symbol ${incoming?'':'out'}">${ic(incoming?ArrowDownLeft:ArrowUpRight,21)}</span>
    <span class="column"><b>${esc(title)}</b><small>${incoming?'От':'Кому'} · ${esc(row.nick||short(row.peer))} · ${byteSize(row.size)}</small></span>
    <span class="chip ${row.status}">${row.status==='done'?ic(Check,15):''}${status}</span>
    <small>${stamp(row.time)}</small>${ic(ChevronRight,17)}
  </button>`
}
const empty = (icon,text)=>`<div class="empty">${ic(icon,22)}${text}</div>`
const searchBox = label=>`<div class="inputIcon">${ic(Search,18)}<input id="search" value="${esc(search)}" placeholder="${label}" aria-label="${label}"></div>`
function history(){
  return `<div class="toolbar">${searchBox('Поиск по имени файла, нику или ID')}${action('clearHistory','Очистить',Trash2)}</div>
    <div class="filters">${[['','Все'],['in','Полученные'],['out','Отправленные']].map(([v,label])=>action('filter',label,null,'pill '+(direction===v?'active':''),v)).join('')}</div>
    <section class="panel" id="list"></section>`
}
function people(pick=false){
  const rows=contacts.filter(c=>(c.nick+' '+c.id).toLowerCase().includes(search.trim().toLowerCase()))
  return rows.length?rows.map(c=>`<div class="contact">
    <button data-act="target" data-value="${c.id}" title="Выбрать получателя">${avatar(c.nick,c.id)}
    <span class="column"><b>${esc(c.nick)}</b><small class="mono">${short(c.id)}</small></span></button>
    ${pick?btn('target','Выбрать',ChevronRight,c.id):
      btn('copy','Скопировать ID',Copy,c.id)+btn('forget','Удалить контакт',Trash2,c.id)+action('target','Отправить',Send,'secondary',c.id)}
  </div>`).join(''):empty(UsersRound,search?'Контакты не найдены':'После первой передачи здесь появится контакт')
}
async function lists(){
  const ver=++renderVersion
  const result=await call('history',page==='history'?{direction,search,offset}:{})
  contacts=await call('contacts')
  if(ver!==renderVersion) return
  recentPeople()
  if($('#recent')) $('#recent').innerHTML = result.rows.length ? `<div class="panel">${result.rows.slice(0,3).map(historyRow).join('')}</div>` : empty(History,'Здесь появятся отправленные и полученные файлы и текст')
  if($('#list')) $('#list').innerHTML = (result.rows.map(historyRow).join('') || empty(History,search?'Ничего не найдено':'Передач пока нет'))+
    (offset||result.more?`<div class="pages">${offset?action('prev','Назад',ChevronLeft):''}${result.more?action('next','Далее',ChevronRight):''}</div>`:'')
  if($('#people')) $('#people').innerHTML = people()
}

function settings(){
  const p=data.profile
  settingsFolder=p.folder
  const custom=p.relay && p.relay!==p.europe
  return `<section class="panel prefs">
    <h2>Профиль</h2>
    <label for="nick">Ник</label><input id="nick" value="${esc(p.nick)}" maxlength="32" autocomplete="off">
    <label>Постоянный ID</label><div class="fullId">${esc(p.id)}${btn('myId','Скопировать ID',Copy)}</div>
    <hr><h2>Получение</h2>
    <label>Папка для файлов</label><div class="flex"><span id="folder">${esc(p.folder)}</span>${action('chooseFolder','Изменить',FolderOpen)}</div>
    <label class="checkbox"><input type="checkbox" id="notify" ${p.notify?'checked':''}>Показывать системные уведомления</label>
    <hr><h2 id="netTitle">Сеть</h2>
    <p id="netState"></p><label for="relay">Ретранслятор Iroh</label>
    <select id="relay">
      <option value="auto" ${!p.relay?'selected':''}>Автоматически</option>
      <option value="eu" ${p.relay===p.europe?'selected':''}>Европа · общий узел Iroh</option>
      <option value="custom" ${custom?'selected':''}>Свой сервер</option>
    </select>
    <input id="url" aria-label="Адрес ретранслятора" placeholder="https://relay.example.org" value="${custom?esc(p.relay):''}" ${custom?'':'hidden'}>
    <p>Если связь нестабильна, выберите на обоих компьютерах «Европа» или укажите один и тот же доступный HTTPS-сервер Iroh.</p>
    <div class="actions">${action('retry','Переподключиться',RefreshCw,'link')}${action('save','Сохранить',Check,'primary')}</div>
  </section>`
}
function help(){
  return `<div class="panel guide">
    <h2>Как передать файлы или текст</h2>
    <ol>
      <li>Запустите NWB FIle Transfer на обоих компьютерах. В настройках можно изменить автоматически выбранный ник.</li>
      <li>Получатель копирует полный ID кнопкой рядом с ним и отправляет его вам по доверенному каналу. ID состоит из 64 символов и связан с ключом профиля.</li>
      <li>Вставьте ID в поле «Получатель» или выберите контакт. Добавьте до 100 файлов общим размером до 1 ТБ или текст до 1 МБ. Нажмите «Отправить».</li>
      <li>У получателя есть две минуты, чтобы принять запрос. Дождитесь статуса «Доставлено». Чтобы прочесть текст или найти полученный файл, откройте запись в истории.</li>
    </ol>
    <h2>Если соединение не устанавливается</h2>
    <p>Проверьте, что оба приложения запущены и в сети. В автоматическом режиме Iroh ищет получателя по ID. При проблемах с маршрутом укажите на обоих компьютерах один и тот же ретранслятор в разделе «Настройки» → «Сеть». Публичные узлы могут ограничивать скорость или быть недоступны.</p>
    ${action('network','Настройки сети',Globe,'link')}
    <hr><h2>Безопасность</h2>
    <p>Содержимое защищено сквозным шифрованием. Программа может соединяться напрямую, поэтому собеседнику может быть виден ваш IP-адрес. Ник можно сменить. Сверяйте полный ID, особенно перед приёмом от нового человека.</p>
    <p>История хранится локально, в том числе отправленный и принятый текст. Очистка истории оставляет файлы в папке загрузок. После обрыва отправку нужно начать заново.</p>
    <small>NWB FIle Transfer · 1.0.0</small>
  </div>`
}
function navigate(id,reset=true){
  if(dialog.open)dialog.close()
  page=id
  if(reset){search='';offset=0;direction=''}
  sidebar()
  header()
  activity()
  $('#page').innerHTML=({transfer,history,settings,help,contacts:()=>`<div class="toolbar">${searchBox('Поиск по нику или ID')}${action('add','Добавить',UserRoundPlus,'primary')}</div>
    <section class="panel" id="people">${people()}</section>`})[id]()
  networkStatus()
  $('main').scrollTop=0
  lists()
}
function rerenderForm(){
  if($('.compose'))$('.compose').innerHTML=form()
}
function showRequest(id){
  const j=data.jobs.find(j=>j.id===id && j.phase==='request')
  if(!j)return
  latestRequest = id
  const known=contacts.find(c=>c.id===j.peer)
  modal('request','Входящая передача',`
    <div class="identity">${avatar(j.nick,j.peer)}<b>${esc(j.nick)}</b></div>
    <div class="fullId">${j.peer}${btn('copy','Скопировать ID',Copy,j.peer)}</div>
    <p>${known?known.nick===j.nick?'Пользователь есть в контактах.':'Контакт ранее использовал ник «'+esc(known.nick)+'».':'Новый пользователь. Сверьте ID перед приёмом.'}</p>
    <h3>${j.kind==='text'?'Текст':countFiles(j.files.length)} · ${byteSize(j.size)}</h3>
    <div class="filelist">${j.files.map(f=>fileItem(f)).join('')}</div>
    <div class="actions">${action('decline','Отклонить',X,'secondary',id)}${action('accept','Принять',Download,'primary',id)}</div>`)
}
async function detail(id) {
  const row=await call('detail',id)
  const incoming=row.direction==='in'
  modal('detail',incoming?'Получение':'Отправка',`
    <div class="sectionHead"><span class="chip ${row.status}">${incoming&&row.status==='done'?'Получено':labels[row.status]}</span><small>${stamp(row.time)} · ${byteSize(row.size)}</small></div>
    <div class="identity">${avatar(row.nick||'?',row.peer)}<b>${esc(row.nick||'Неизвестный пользователь')}</b></div>
    <div class="fullId">${row.peer}${btn('copy','Скопировать ID',Copy,row.peer)}</div>
    ${row.note?`<p>${esc(row.note)}</p>`:''}
    ${row.message?`<pre>${esc(row.message)}</pre>${action('copyText','Копировать текст',Copy,'link',id)}`:''}
    <div class="filelist">${row.files.map((f,i)=>fileItem(f,f.path?btn('reveal','Показать в папке',FolderOpen,id+','+i):'')).join('')}</div>
    <div class="actions">${btn('remove','Удалить запись',Trash2,id)}${action('target','Новая передача',Send,'secondary',row.peer)}</div>`)
}
function confirmAction(title,text,next,value=''){
  modal('confirm',title,`<p>${esc(text)}</p><div class="actions">${action('close','Отмена')}${action(next,'Удалить',Trash2,'danger',value)}</div>`,true)
}
async function addFiles(files){
  if(!files.length)return
  if(files.length+draft.files.length>100) {
    await call('release',files.map(f=>f.key))
    return toast('За один раз можно передать до 100 файлов',true)
  }
  draft.kind='files'
  draft.files.push(...files)
  rerenderForm()
}
function release(keys){
  draft.files=draft.files.filter(f=>!keys.includes(f.key))
  call('release',keys)
  rerenderForm()
}
async function send(){
  if(sending)return
  if(!valid(draft.target)) {
    $('#recipient')?.focus()
    return toast(draft.target?'Вставьте полный ID из 64 символов':'Укажите ID получателя',true)
  }
  if(clean(draft.target)===data.profile.id)return toast('Это ваш собственный ID',true)
  if(draft.kind==='files' && !draft.files.length)return toast('Сначала выберите файлы',true)
  if(draft.kind==='text' && !draft.message.trim()){
    $('#message').focus()
    return toast('Введите текст для отправки',true)
  }
  sending=true
  try {
    await call('send',{kind:draft.kind,target:draft.target,keys:draft.files.map(f=>f.key),message:draft.message})
    if(draft.kind==='files')release(draft.files.map(f=>f.key))
    else {draft.message='';rerenderForm()}
    $('main').scrollTop=0
  }finally{sending=false}
}
const actions={
  nav:navigate,
  close:()=>dialog.close(),
  kind:v=>{draft.kind=v;rerenderForm();$('#message')?.focus()},
  myId:()=>copy(data.profile.id),
  copy:v=>copy(v),
  copyText:async id=>copy((await call('detail',id)).message,'Текст скопирован'),
  paste:async()=>{
    const v=await call('paste')
    if(!v)return toast('Буфер обмена пуст',true)
    draft.target=v
    $('#address').innerHTML=recipient()
    if(!valid(v))toast('В буфере обмена нет полного ID',true)
  },
  showId:async()=>{
    const id=data.profile.id
    const code=await QR.toDataURL(id,{width:224,margin:3})
    modal('myid','Ваш ID',`<img class="qr" src="${code}" alt="QR-код с вашим ID"><div class="fullId">${id}</div><div class="center">${action('myId','Скопировать ID',Copy,'primary')}</div>`,true)
  },
  editNick:()=>{navigate('settings');$('#nick').focus();$('#nick').select()},
  network:()=>{navigate('settings');$('#netTitle').scrollIntoView()},
  retry:async()=>{await call('retry');toast('Повторное подключение запущено')},
  pick:()=>{
    search=''
    modal('pick','Выбрать получателя',searchBox('Поиск по нику или ID')+'<div id="pick">'+people(true)+'</div>'+action('add','Добавить контакт',UserRoundPlus,'link'))
    $('#search').focus()
  },
  target:id=>{draft.target=id;navigate('transfer')},
  unselect:()=>{draft.target='';$('#address').innerHTML=recipient();$('#recipient').focus()},
  choose:async()=>addFiles(await call('choose')),
  release:key=>release([key]),
  clearFiles:()=>release(draft.files.map(f=>f.key)),
  folder:()=>call('folder'),
  chooseFolder:async()=>{const v=await call('chooseFolder');if(v){settingsFolder=v;$('#folder').textContent=v}},
  save:async()=>{
    const v=$('#relay').value
    const relay=v==='auto'?'':v==='eu'?data.profile.europe:$('#url').value.trim()
    if(v==='custom'&&!relay)return toast('Введите адрес сервера',true)
    data=await call('settings',{folder:settingsFolder,nick:$('#nick').value,relay,notify:$('#notify').checked})
    sidebar()
    toast('Настройки сохранены')
  },
  inbox:()=>{
    const incoming=data.jobs.filter(j=>j.phase==='request')
    if(incoming.length===1)return showRequest(incoming[0].id)
    modal('inbox','Входящие запросы',incoming.length?incoming.map(j=>action('request',j.nick+' · '+byteSize(j.size),Inbox,'secondary wide',j.id)).join(''):empty(Inbox,'Новых запросов нет'),true)
  },
  request:showRequest,
  accept:async id=>{await call('answer',{id,accept:true});dialog.close()},
  decline:async id=>{await call('answer',{id,accept:false});dialog.close()},
  cancel:id=>call('cancel',id),
  send,
  detail,
  reveal:v=>{const [id,i]=v.split(',');return call('reveal',{id,index:Number(i)})},
  filter:v=>{direction=v;offset=0;navigate('history',false)},
  prev:()=>{offset-=50;navigate('history',false)},
  next:()=>{offset+=50;navigate('history',false)},
  remove:id=>confirmAction('Удалить запись?','Сохранённые файлы останутся на компьютере.','removeNow',id),
  clearHistory:()=>confirmAction('Очистить историю?','Все завершённые записи, включая тексты, будут удалены. Контакты и файлы сохранятся.','removeNow','all'),
  removeNow:async id=>{await call('remove',id);offset=0;dialog.close();await lists();toast('История обновлена')},
  add:()=>{
    modal('add','Новый контакт',`<label for="newNick">Ник</label><input id="newNick" maxlength="32" autocomplete="off" placeholder="Введите ник">
      <label for="newId">ID пользователя</label>
      <input id="newId" maxlength="128" placeholder="Полный ID из 64 символов" value="${valid(draft.target)?esc(draft.target):''}">
      <p>При первой успешной передаче ник обновится автоматически.</p>
      <div class="actions">${action('close','Отмена')}${action('addNow','Добавить',UserRoundPlus,'primary')}</div>`)
    $('#newNick').focus()
  },
  addNow:async()=>{
    const id=clean($('#newId').value)
    await call('add',{id,nick:$('#newNick').value})
    search=''
    dialog.close()
    if(page==='transfer')draft.target=id
    contacts=await call('contacts')
    navigate(page)
    toast('Контакт сохранён')
  },
  forget:id=>confirmAction('Удалить контакт?','История передач сохранится.','forgetNow',id),
  forgetNow:async id=>{await call('forget',id);dialog.close();await lists();toast('Контакт удалён')}
}
document.addEventListener('click',async e=>{
  const button=e.target.closest('button[data-act]')
  if (!button)return
  try {await actions[button.dataset.act]?.(button.dataset.value)}
  catch(e){toast(e.message,true)}
})
document.addEventListener('input',e=>{
  const t=e.target
  if(t.id==='recipient') {
    draft.target=t.value
    if(contacts.some(c=>c.id===clean(t.value)))$('#address').innerHTML=recipient()
  }
  if(t.id==='message'){draft.message=t.value;$('#summary').textContent=summary()}
  if(t.id==='relay')$('#url').hidden=t.value!=='custom'
  if(t.id==='search') {
    search=t.value;offset=0
    if($('#pick'))$('#pick').innerHTML=people(true)
    else if($('#people'))$('#people').innerHTML=people()
    else lists()
  }
})
dialog.addEventListener('close',()=>{if(!dialog.open){dialogMode='';dialog.innerHTML=''}})
document.addEventListener('dragover',e=>{
  e.preventDefault()
  if(!dialog.open && page==='transfer' && e.dataTransfer.types.includes('Files'))$('.drop')?.classList.add('over')
})
document.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('.drop')?.classList.remove('over')})
document.addEventListener('drop',async e=>{
  e.preventDefault()
  $('.drop')?.classList.remove('over')
  if(page!=='transfer'||dialog.open)return
  try{await addFiles(await window.nwb.drop([...e.dataTransfer.files]))}catch(e){toast(e.message,true)}
})
async function init(){
  data=await call('state')
  contacts=await call('contacts')
  navigate('transfer')
  window.nwb.listen(async (event,payload)=>{
    if(event==='state'){
      data=payload
      header()
      activity()
      if(dialogMode==='request' && !data.jobs.some(j=>j.id===latestRequest&&j.phase==='request'))dialog.close()
    }
    if(event==='request'&&!dialog.open){
      const request=data.jobs.find(j=>j.phase==='request')
      if(request)showRequest(request.id)
    }
    if(event==='finish'){
      await lists()
      if($('#address') && document.activeElement!==$('#recipient'))$('#address').innerHTML=recipient()
      if(payload.status==='done'){
        if(payload.direction==='in' && payload.kind==='text' && !dialog.open)await detail(payload.id)
        else toast(payload.direction==='in'?'Файлы сохранены':'Доставка подтверждена')
      } else toast(payload.note,payload.status==='failed')
    }
    if(event==='error')toast(payload,true)
  })
  data=await call('state')
  header()
  activity()
}
init().catch(err=>toast(err.message,true))
