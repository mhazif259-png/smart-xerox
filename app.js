
const $=s=>document.querySelector(s),esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let D={shop:{name:'Demo Xerox Point',owner:'Shop owner',phone:'Add phone',address:'Add address',city:'Add city',pin:''},price:{bw:2,colour:10,duplex:1.6,a3:2,staple:5,bind:40},orders:[],printers:[{n:'Sample laser printer',t:'USB',for:'Black & white'},{n:'Sample colour printer',t:'Wi-Fi',for:'Colour'}]};
try{D=Object.assign(D,JSON.parse(localStorage.getItem('sx'))||{})}catch(e){}
const save=()=>{try{localStorage.setItem('sx',JSON.stringify(D))}catch(e){}};
const rs=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(n);
let q='',view=['order','dash','printers','setup','payments'].includes(location.hash.slice(1))?location.hash.slice(1):'order',files=[],o={service:'Xerox / Photocopy',colour:'Black & white',side:'Single side',size:'A4',orient:'Portrait',copies:1,extra:'None',range:'All',note:'',pay:'Cash at counter'},done='';
const S=[['📠','Xerox / Photocopy'],['📄','Black & White Printing'],['🎨','Colour Printing'],['1️⃣','Single-Side Printing'],['🔁','Double-Side Printing'],['🔍','Document Scanning'],['🖼️','Photo Printing'],['📕','PDF Printing'],['🪪','ID Card Copy'],['📝','Document Printing'],['✨','Custom Service']];
const pages=()=>files.reduce((a,f)=>a+f.p,0);
function cost(){const p=D.price,n=pages(),c=o.copies;let rate=o.colour=='Colour'?p.colour:p.bw;if(o.size=='A3')rate*=p.a3;
let print=o.side=='Double side'?files.reduce((a,f)=>a+Math.floor(f.p/2)*rate*p.duplex+(f.p%2)*rate,0)*c:n*c*rate;
let ex=o.extra=='Stapling'?p.staple*c*files.length:o.extra=='Binding'?p.bind*c:0;return{print,ex,total:print+ex}}
try{Object.assign(o,JSON.parse(localStorage.getItem('sx-draft'))||{})}catch(e){}
const sel=(k,l,a)=>`<label>${l}<select data-o="${k}">${a.map(x=>`<option ${o[k]==x?'selected':''}>${x}</option>`).join('')}</select></label>`;
const U=()=>D.upi||(D.upi={id:'',name:'',note:'',qr:'',on:false});
const link=x=>`upi://pay?pa=${encodeURIComponent(U().id)}&pn=${encodeURIComponent(U().name||D.shop.name)}&am=${x.amt.toFixed(2)}&cu=INR&tn=${encodeURIComponent(x.id)}`;
function payBox(x){if(!x)return'';const u=U(),head=`<b>${esc(D.shop.name)}</b><div class="total">${rs(x.amt)}</div>Order ${esc(x.id)}, ${esc(x.pay)}, payment ${esc(x.ps)}`;
if(x.pay!='UPI')return`<div class="card">${head}<p>Pay at the counter when you collect.</p></div>`;
return`<div class="card">${head}<p>UPI ID: ${esc(u.id)}<br>${esc(u.note)}</p><p><a class="btn go" href="${link(x)}">Open UPI app</a> <button data-c="${esc(u.id)}">Copy UPI ID</button> <button data-c="${x.amt.toFixed(2)}">Copy amount</button></p>
${u.qr?`<details><summary>Show payment QR</summary><img src="${u.qr}" alt="Shop UPI QR" style="max-width:100%"><br>Press and hold the image to save it.</details>`:''}
<label>UPI transaction reference<input data-ref="${x.id}" value="${esc(x.ref||'')}"></label><label>Screenshot (optional)<input type="file" id="shot" data-id="${x.id}" accept="image/png,image/jpeg"></label><p class="mute">Opening a UPI app does not confirm payment. The shop checks and verifies it.</p></div>`}
function img(file,cb){if(!file||!/^image\/(png|jpeg)$/.test(file.type))return toast('Choose a PNG or JPG image');const i=new Image();i.onload=()=>{const k=Math.min(1,600/Math.max(i.width,i.height)),c=document.createElement('canvas');c.width=i.width*k;c.height=i.height*k;c.getContext('2d').drawImage(i,0,0,c.width,c.height);URL.revokeObjectURL(i.src);cb(c.toDataURL('image/png'));save();draw()};i.src=URL.createObjectURL(file)}
let dev='';const say=m=>{dev=m;view=='printers'&&draw()};
async function scan(k){if(k=='wifi')return say('A web page cannot search Wi-Fi. Open your phone’s Settings, tap Wi-Fi and join the printer’s network. In-app search needs the Android app.');try{if(k=='bt'){if(!navigator.bluetooth)throw Error('This browser cannot scan Bluetooth.');say('Searching for nearby Bluetooth devices...');const d=await navigator.bluetooth.requestDevice({acceptAllDevices:true});say('Selected: '+(d.name||'unnamed device')+'. Not connected for printing.')}
else{if(!navigator.usb)throw Error('This browser cannot read USB devices.');say('Waiting for USB printer connection...');const d=await navigator.usb.requestDevice({filters:[{classCode:7}]});say('USB printer detected: '+(d.productName||'unnamed')+'. Test print needs the Android app.')}}
catch(e){say(e.name=='SecurityError'||/permissions policy/i.test(e.message)?'This preview blocks device access. Put the app on your own https web address and open it in Chrome on Android.':e.name=='NotFoundError'?(k=='usb'?'No USB printer detected. Connect a supported printer using USB OTG.':'No Bluetooth device selected.'):e.message)}}
if(navigator.usb){navigator.usb.addEventListener('connect',()=>{toast('USB device connected');say('USB device connected.')});navigator.usb.addEventListener('disconnect',()=>{toast('USB device disconnected');say('USB device disconnected.')})}
const V={
payments(){const u=U();return`<h2>UPI settings</h2><div class="card"><label>UPI ID<input data-u="id" value="${esc(u.id)}" placeholder="name@bank"></label><label>Account name<input data-u="name" value="${esc(u.name)}"></label><label>Instructions<input data-u="note" value="${esc(u.note)}"></label><label>Your payment QR (PNG or JPG)<input type="file" id="upiqr" accept="image/png,image/jpeg"></label>${u.qr?`<img src="${u.qr}" alt="Payment QR" width="160"><br><button id="delqr">Delete QR</button>`:''}<p><button id="upion" class="${u.on?'on':''}">UPI payment: ${u.on?'enabled':'disabled'}</button></p></div>
<h2>Payment history</h2>${D.orders.length?D.orders.map((x,i)=>`<div class="card"><b>${esc(x.id)}</b> ${rs(x.amt)}, ${esc(x.pay||'Cash')}, ${esc(x.ps||'Pending')}<br>${x.ref?'Reference: '+esc(x.ref):''}${x.shot?`<br><img src="${x.shot}" alt="Payment screenshot" style="max-width:100%">`:''}<div class="row">${x.pay=='UPI'?`<button data-ps="Verified" data-i="${i}">Verify UPI</button><button data-ps="Failed" data-i="${i}">Mark failed</button>`:`<button data-ps="Paid" data-i="${i}">Cash received</button>`}</div></div>`).join(''):'<div class="card">No payments yet.</div>'}`},
order(){const s=D.shop,c=cost();return`<section class="hero"><div class="scan"></div><h1>Upload here.<br>Collect at the counter.</h1><div>${esc(s.name)}, ${esc(s.owner)}<br>${esc(s.address)}, ${esc(s.city)} ${esc(s.pin)}<br>${esc(s.phone)}</div></section>
${done?`<div class="card" role="status"><b>Order ${done} submitted.</b> Status: ${esc((D.orders.find(x=>x.id==done)||{}).st||'')}</div>${payBox(D.orders.find(x=>x.id==done))}`:''}
<h2>Choose a service</h2><div class="grid rv">${S.map(x=>`<button class="svc ${o.service==x[1]?'on':''}" data-s="${x[1]}"><i>${x[0]}</i>${x[1]}</button>`).join('')}</div>
<p class="mute">Pick a service, add files, check the price, then submit.</p><h2 id="up">Add your documents</h2><div class="card rv" id="drop"><div class="row"><label>Files (PDF, image, Word, up to 20 MB)<input type="file" id="f" multiple accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"></label><label>Use camera<input type="file" id="cam" accept="image/*" capture="environment"></label></div>
${files.map((f,i)=>`<div class="row"><span>${f.u?`<img src="${f.u}" alt="" width="40">`:'📄'} ${esc(f.n)} (${f.kb} KB)</span><label>Pages<input type="number" min="1" value="${f.p}" data-p="${i}" style="width:80px"></label><button data-x="${i}">Remove</button></div>`).join('')}</div>
<h2>Print options</h2><div class="card grid rv">${sel('colour','Colour',['Black & white','Colour'])}${sel('side','Sides',['Single side','Double side'])}${sel('size','Paper',['A4','A3','A5','Legal'])}${sel('pay','Payment',U().on&&U().id?['Cash at counter','Online / UPI']:['Cash at counter'])}${sel('orient','Orientation',['Portrait','Landscape'])}${sel('extra','Finishing',['None','Stapling','Binding'])}<label>Copies<input type="number" min="1" data-o="copies" value="${o.copies}"></label><label>Which pages<input data-o="range" value="${esc(o.range)}"></label><label>Instructions<input data-o="note" value="${esc(o.note)}"></label></div>
${err?`<p class="err" role="alert">${err}</p>`:''}<div class="card row"><div><div class="total">${rs(c.total)}</div><span class="mute">Estimate: printing ${rs(c.print)}, extras ${rs(c.ex)}, ${pages()} page(s) × ${o.copies}</span></div><button class="go" id="send" >Submit order</button></div>`},
dash(){const a=D.orders,n=s=>a.filter(x=>x.st==s).length,t=new Date().toDateString(),td=a.filter(x=>x.day==t);return`<h2>Today</h2><div class="grid">${[['Orders',td.length],['New',n('New')],['Processing',n('Processing')],['Completed',n('Completed')],['Cancelled',n('Cancelled')],['Revenue','₹'+td.filter(x=>x.st=='Completed').reduce((s,x)=>s+x.amt,0).toFixed(0)]].map(x=>`<div class="card"><div class="total">${x[1]}</div>${x[0]}</div>`).join('')}</div>
<h2>Orders</h2><label>Search order number, file or status<input id="q" value="${esc(q)}"></label><p><button id="bulk" title="Marks every new order as accepted">Accept all new</button></p>${a.length?a.map((x,i)=>q&&!(x.id+x.files+x.st).toLowerCase().includes(q.toLowerCase())?'':`<div class="card rv"><b>${esc(x.id)}</b>, ${esc(x.info)}<br><span class="mute">${esc(x.files)}, ${esc(x.day)}</span><div class="row"><label>Amount ₹<input type="number" data-a="${i}" value="${x.amt}"></label><label>Status<select data-st="${i}">${['New','Accepted','Processing','Completed','Rejected','Cancelled'].map(s=>`<option ${x.st==s?'selected':''}>${esc(s)}</option>`).join('')}</select></label></div></div>`).join(''):'<div class="card">No orders yet. Place one from the Order tab.</div>'}`},
printers(){return`<h2>Find a printer</h2><div class="card"><b>Wi-Fi / Wi-Fi Direct</b><p>Browsers cannot list Wi-Fi networks or search for printers. Connect in your phone’s Wi-Fi settings and print with your printer maker’s app or Mopria.</p><button data-scan="wifi">Search Wi-Fi</button></div><div class="card"><b>Bluetooth</b><p>Shows real nearby low-energy devices in Chrome. Many printers use classic Bluetooth and will not appear.</p><button data-scan="bt">Search Bluetooth</button></div><div class="card"><b>USB OTG</b><p>Connect the printer, then search.</p><button data-scan="usb">Search USB printer</button></div>${dev?`<div class="card" role="status">${esc(dev)}</div>`:''}`},
setup(){const L={bw:'B&W per page',colour:'Colour per page',duplex:'Double-side sheet (× page rate)',a3:'A3 multiplier',staple:'Stapling',bind:'Binding'};return`<h2>Shop details</h2><div class="card grid">${Object.keys(D.shop).map(k=>`<label>${k[0].toUpperCase()+k.slice(1)}<input data-sh="${k}" value="${esc(D.shop[k])}"></label>`).join('')}</div>
<h2>Prices (₹)</h2><div class="card grid">${Object.keys(L).map(k=>`<label>${L[k]}<input type="number" step="0.1" min="0" data-pr="${k}" value="${D.price[k]}"></label>`).join('')}</div>
<h2>Counter QR</h2><div class="card"><div id="qr" style="background:#fff;padding:14px;width:max-content"></div><p class="mute">Demo code. It holds the shop name only and will open the order page once the app is hosted.</p></div>
<h2>Saved data</h2><div class="card"><p>This demo keeps shop details, orders, UPI ID and payment screenshots in this browser only. There is no login and no server copy.</p><button id="wipe">Delete my saved data</button></div>`}};
let io,tt,err='';
const FLAGS={undo:true,darkMode:true};
function toast(m,undo){const t=$('#toast');t.innerHTML=`<div class="toast"><span>${esc(m)}</span>${undo&&FLAGS.undo?'<button id="undo">Undo</button>':''}</div>`;if(undo&&FLAGS.undo)$('#undo').onclick=()=>{undo();t.innerHTML='';save();draw()};clearTimeout(tt);tt=setTimeout(()=>t.innerHTML='',5000)}
addEventListener('error',e=>{try{const l=JSON.parse(localStorage.getItem('sx-errors'))||[];l.push({m:e.message,at:new Date().toISOString()});localStorage.setItem('sx-errors',JSON.stringify(l.slice(-20)))}catch(x){}toast('Something went wrong. Reload the page.')});
const th=t=>document.documentElement.dataset.theme=t;try{const t=localStorage.getItem('sx-theme');t&&th(t)}catch(e){}
$('#theme').hidden=!FLAGS.darkMode;
$('#theme').onclick=()=>{const c=document.documentElement.dataset.theme||(matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'),n=c=='dark'?'light':'dark';th(n);try{localStorage.setItem('sx-theme',n)}catch(e){}};
function draw(anim){$('#app').innerHTML=V[view]();document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('on',b.dataset.v==view));
io&&io.disconnect();io=new IntersectionObserver(e=>e.forEach(x=>x.isIntersecting&&x.target.classList.add('in')));
document.querySelectorAll('.rv').forEach(e=>anim?io.observe(e):e.classList.add('in'));
if(view=='setup'&&window.QRCode)new QRCode($('#qr'),{text:'SMARTXEROX:'+D.shop.name,width:170,height:170})}
function add(list){for(const f of list){if(f.size>2e7||!/\.(pdf|jpe?g|png|docx?)$/i.test(f.name)){toast(f.name+': use PDF, JPG, PNG or Word under 20 MB');continue}err='';const x={n:f.name,kb:Math.ceil(f.size/1024),p:1,u:f.type.startsWith('image/')?URL.createObjectURL(f):''};files.push(x);
if(/pdf$/i.test(f.name))f.text().then(t=>{x.p=(t.match(/\/Type\s*\/Page\b/g)||[1]).length;draw()})}draw()}
document.addEventListener('pointerdown',e=>{const b=e.target.closest('button');if(!b)return;const r=b.getBoundingClientRect(),s=document.createElement('span');s.className='rip';s.style.left=e.clientX-r.left+'px';s.style.top=e.clientY-r.top+'px';b.append(s);setTimeout(()=>s.remove(),500)});
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const d=b.dataset;
if(d.scan)scan(d.scan);
else if(d.c!==undefined){Promise.resolve(navigator.clipboard&&navigator.clipboard.writeText(d.c)).then(()=>toast('Copied: '+d.c),()=>toast('Could not copy'))}
else if(b.id=='delqr'){U().qr='';save();draw()}
else if(b.id=='wipe'){if(confirm('Delete all saved shop, order and payment data from this browser?')){['sx','sx-draft','sx-errors','sx-theme'].forEach(k=>{try{localStorage.removeItem(k)}catch(x){}});location.reload()}}
else if(b.id=='upion'){const u=U();if(!u.on&&!/^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(u.id))return toast('Enter a valid UPI ID first');u.on=!u.on;save();draw()}
else if(d.ps){const x=D.orders[d.i],old=x.ps;x.ps=d.ps;save();draw();toast(x.id+' payment '+d.ps,()=>x.ps=old)}
else if(b.id=='bulk'){const l=D.orders.filter(x=>x.st=='New');l.forEach(x=>x.st='Accepted');save();draw();toast(l.length+' order(s) accepted',()=>l.forEach(x=>x.st='New'))}
else if(d.v){history.replaceState(null,'','#'+d.v);view=d.v;draw(1);scrollTo(0,0)}
else if(d.s){o.service=d.s;if(/Colour/.test(d.s))o.colour='Colour';if(/Black/.test(d.s))o.colour='Black & white';if(/Double/.test(d.s))o.side='Double side';if(/Single/.test(d.s))o.side='Single side';draw();$('#up').scrollIntoView({behavior:'smooth'})}
else if(d.x){const i=+d.x,[g]=files.splice(i,1);draw();toast('File removed',()=>files.splice(i,0,g))}
else if(b.id=='send'){err=!files.length?'Add at least one document before submitting.':o.range!='All'&&!/^\s*\d+(\s*-\s*\d+)?(\s*,\s*\d+(\s*-\s*\d+)?)*\s*$/.test(o.range)?'Which pages: type All, or numbers like 1-3, 5.':'';if(err){draw();return}done='SX-'+Date.now().toString().slice(-6);D.orders.unshift({id:done,day:new Date().toDateString(),st:'New',pay:o.pay=='Online / UPI'&&U().on?'UPI':'Cash',ps:'Pending',amt:+cost().total.toFixed(2),info:`${o.service}, ${o.colour}, ${o.side}, ${o.size}, ${o.orient}, ${o.copies} copies, ${o.extra}, pages: ${o.range}, ${o.pay}. ${o.note}`,files:files.map(f=>f.n).join(', ')});files=[];save();draw();toast('Order submitted');scrollTo({top:0,behavior:'smooth'})}});
document.addEventListener('change',e=>{const t=e.target,d=t.dataset,v=t.value;
if(t.id=='upiqr')return img(t.files[0],u=>U().qr=u);
if(t.id=='shot'){const x=D.orders.find(y=>y.id==d.id);return img(t.files[0],u=>{x.shot=u;x.ps='Submitted'})}
if(t.type=='file')return add(t.files);
if(d.u){U()[d.u]=v.trim();if(d.u=='id')U().on=false}
if(d.ref){const x=D.orders.find(y=>y.id==d.ref);x.ref=v.trim();if(x.ref)x.ps='Submitted'}
if(t.id=='q'){q=v;draw();return}
if(d.o)o[d.o]=d.o=='copies'?Math.max(1,parseInt(v)||1):v;
if(d.p)files[d.p].p=Math.max(1,parseInt(v)||1);
if(d.sh)D.shop[d.sh]=v;if(d.pr)D.price[d.pr]=Math.max(0,+v||0);
if(d.a)D.orders[d.a].amt=Math.max(0,+v||0);if(d.st){const x=D.orders[d.st],old=x.st;x.st=v;toast(x.id+' marked '+v,()=>x.st=old)}
try{localStorage.setItem('sx-draft',JSON.stringify(o))}catch(x){}
save();draw()});
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('drop',e=>{e.preventDefault();if(view=='order')add(e.dataTransfer.files)});
draw(1);
