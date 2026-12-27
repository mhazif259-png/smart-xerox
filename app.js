// Smart Xerox frontend. Admin panel at /, customer ordering panel at /s/<shop-code>.
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(n) || 0);
const ICONS = { 'Xerox / Photocopy': '📠', 'Black & White Printing': '📄', 'Colour Printing': '🎨', 'Single-Side Printing': '1️⃣', 'Double-Side Printing': '🔁', 'Document Scanning': '🔍', 'Photo Printing': '🖼️', 'PDF Printing': '📕', 'ID Card Copy': '🪪', 'Document Printing': '📝', 'Custom Service': '✨' };
const ORDER_STATUSES = ['New', 'Accepted', 'Processing', 'Completed', 'Rejected', 'Cancelled'];
const PAYMENT_STATUSES = ['Pending', 'Submitted', 'Verified', 'Failed', 'Paid'];
const UPI_RX = /^[\w.\-]{2,}@[a-zA-Z]{2,}$/;
const PRICE_LABELS = { bw: 'B&W per page (Rs)', colour: 'Colour per page (Rs)', duplex: 'Double-side sheet factor', a3: 'A3 multiplier', staple: 'Stapling per copy (Rs)', bind: 'Binding per copy (Rs)' };

const pathname = location.pathname;
const isCustomerRoute = pathname.startsWith('/s/');
const custSlugMatch = isCustomerRoute ? pathname.match(/^\/s\/([^/]+)\/?$/) : null;
const custSlug = custSlugMatch ? decodeURIComponent(custSlugMatch[1]) : '';

let admin = null, shop = null, orders = [], view = 'orders', edit = null, editErr = '', loadErr = '', busy = false, q = '';
let adminSeenOrderIds = new Set(), adminPollTimer = null;
let setupData = { name: '', owner: '', phone: '', address: '', city: '', pin: '' };
let setupErr = '', restoreData = { slug: '', token: '' }, restoreErr = '';
let cLoading = true, cErr = '', shopC = null, cFiles = [], cOrder = null, cRecent = [], cPending = [], cUploadErr = '', cPlacing = false, cPlaceErr = '';
let cService = '', cPayView = false, cPayMode = '', cTxView = false;
let cPrinterModal = false, cPrinterType = '', cPrinterScanning = false, cPrinterConnected = '', cPrinterDevices = [];
let aPrinterModal = false, aPrinterType = '', aPrinterScanning = false, aPrinterConnected = '', aPrinterName = '', aPrinterNote = '';
let o = { service: '', colour: 'Black & white', side: 'Single side', size: 'A4', orient: 'Portrait', copies: 1, extra: 'None', range: 'All', note: '', pay: 'Cash at counter', name: '', phone: '' };

try { localStorage.removeItem('sx'); localStorage.removeItem('sx-errors'); } catch (e) {}
try { const a = JSON.parse(localStorage.getItem('sx-admin') || 'null'); if (a && /^[a-f0-9]{12}$/.test(a.slug) && typeof a.token === 'string' && a.token) admin = a; } catch (e) {}
try { const t = localStorage.getItem('sx-theme'); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
$('#theme').hidden = false;
$('#theme').onclick = () => { const c = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light'); const n = c === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = n; try { localStorage.setItem('sx-theme', n); } catch (e) {} };

const getJSON = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
const setJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

const api = async (method, path, body, headers) => {
  const h = Object.assign({}, headers || {});
  let payload = body;
  if (body !== undefined && !(body instanceof Blob)) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  let r;
  try { r = await fetch('/api' + path, { method, headers: h, body: payload }); }
  catch (e) { const err = new Error('Network error. Check your connection.'); err.network = true; throw err; }
  let j = null; try { j = await r.json(); } catch (e) {}
  if (!r.ok) { const e = new Error((j && j.error) || ('Request failed (' + r.status + ')')); e.status = r.status; throw e; }
  return j;
};

function toast(m) {
  const t = $('#toast'); t.innerHTML = `<div class="toast"><span>${esc(m)}</span></div>`;
  clearTimeout(window.__tt); window.__tt = setTimeout(() => t.innerHTML = '', 5000);
}

function cCost() {
  const p = Object.assign({ bw: 2, colour: 10, duplex: 1.6, a3: 2, staple: 5, bind: 40 }, shopC && shopC.price ? shopC.price : {});
  const pagesArr = cFiles.map(f => f.pages);
  const copies = Math.max(1, Math.min(100, parseInt(o.copies) || 1));
  const rate = (o.colour === 'Colour' ? Number(p.colour) : Number(p.bw)) * (o.size === 'A3' ? Number(p.a3) : 1);
  let print;
  if (o.side === 'Double side') print = pagesArr.reduce((s, n) => s + Math.floor(n / 2) * rate * Number(p.duplex) + (n % 2) * rate, 0) * copies;
  else print = pagesArr.reduce((s, n) => s + n, 0) * copies * rate;
  const ex = o.extra === 'Stapling' ? Number(p.staple) * copies * pagesArr.length : o.extra === 'Binding' ? Number(p.bind) * copies : 0;
  return { print, ex, total: Math.round((print + ex) * 100) / 100 };
}
function totalNote(c) { return `Estimate: printing ${rs(c.print)}, extras ${rs(c.ex)}, ${cFiles.reduce((s, f) => s + f.pages, 0)} page(s) x ${Math.max(1, parseInt(o.copies) || 1)}`; }
function optSummary(x) {
  const q = x.options || {};
  return [q.colour, q.side, q.size, (q.copies || 1) + ' copies', q.orient, (q.extra && q.extra !== 'None') ? q.extra : '', 'pages: ' + (q.range || 'All'), q.note].filter(Boolean).join(', ');
}
function badges(x) { return `<span class="pill">${esc(x.status)}</span> <span class="pill">${esc(x.pay)} - ${esc(x.paymentStatus)}</span>`; }

function setupView() {
  const d = setupData;
  return `<h1>Set up your shop</h1>
  <div class="card">
    <p class="mute">Create your shop to get a QR code. Customers scan the QR to open your ordering page, upload documents and place orders.</p>
    <label>Shop name *<input id="s-name" maxlength="80" value="${esc(d.name)}"></label>
    <label>Owner name<input id="s-owner" maxlength="80" value="${esc(d.owner)}"></label>
    <label>Phone<input id="s-phone" maxlength="20" inputmode="tel" value="${esc(d.phone)}"></label>
    <label>Address<input id="s-address" maxlength="200" value="${esc(d.address)}"></label>
    <label>City<input id="s-city" maxlength="60" value="${esc(d.city)}"></label>
    <label>PIN code<input id="s-pin" maxlength="6" inputmode="numeric" value="${esc(d.pin)}"></label>
    ${setupErr ? `<p class="err" role="alert">${esc(setupErr)}</p>` : ''}
    <p><button class="go" id="create-shop" ${busy ? 'disabled' : ''}>${busy ? 'Creating...' : 'Create shop'}</button></p>
  </div>
  <details class="card"><summary>Restore admin access on this device</summary>
    <p class="mute">Use the shop code and admin key from the device where you created the shop.</p>
    <label>Shop code<input id="r-slug" maxlength="12" value="${esc(restoreData.slug)}" placeholder="12 characters"></label>
    <label>Admin key<input id="r-token" value="${esc(restoreData.token)}"></label>
    ${restoreErr ? `<p class="err">${esc(restoreErr)}</p>` : ''}
    <p><button id="restore-admin" ${busy ? 'disabled' : ''}>Restore</button></p>
  </details>`;
}

function customerView() {
  if (cLoading) return '<div class="card">Loading shop...</div>';
  if (cErr) return `<section class="hero"><div class="scan"></div><h1>Shop not found</h1></section><div class="card"><p class="err">${esc(cErr)}</p><p class="mute">Check the QR code, or ask the shop for the correct link.</p></div>`;
  const s = shopC;
  let base;
  if (cTxView) base = customerTransactionsView();
  else if (cOrder && cPayView) base = customerPaymentView();
  else if (cOrder) base = customerTrackView();
  else if (cService) base = customerServiceView();
  else base = customerServicesView();
  if (cPrinterModal) base += customerPrinterModal();
  return base;
}
function customerPrinterModal() {
  const printers = (shopC && shopC.printers) ? shopC.printers : [];
  const filtered = cPrinterType ? printers.filter(p => (p.connection || 'Wi-Fi') === cPrinterType) : printers;
  const list = cPrinterScanning ? (filtered.length ? filtered.map(p => `<div class="card"><div class="row"><b>${esc(p.name)}</b><button data-printer-connect="${esc(p.name)}" ${cPrinterConnected === p.name ? 'disabled' : ''}>${cPrinterConnected === p.name ? 'Connected' : 'Connect'}</button></div><div class="mute">${esc(p.type)} - ${esc(p.connection || 'Wi-Fi')}</div></div>`).join('') : '<div class="card mute">No printers found for this connection. Ask the shop to add printers in admin.</div>') : '';
  const types = ['Wi-Fi', 'Bluetooth', 'USB'];
  return `<div class="card" style="position:fixed;inset:14px auto auto 14px;right:14px;z-index:20;background:var(--card);border:2px solid var(--blue);max-height:80vh;overflow:auto">
    <h2 style="margin-top:0">Connect a printer</h2>
    <p class="mute">Choose how to connect, then scan for nearby shop printers.</p>
    <div class="row">${types.map(t => `<button data-printer-type="${esc(t)}" class="${cPrinterType === t ? 'go' : ''}">${esc(t)}</button>`).join('')}</div>
    ${cPrinterType ? `<p><button id="scan-printers" ${cPrinterScanning ? 'disabled' : ''}>${cPrinterScanning ? 'Scanning...' : 'Scan nearby printers'}</button></p>` : ''}
    ${cPrinterScanning ? (cPrinterConnected ? `<p class="mute">Connected to <b>${esc(cPrinterConnected)}</b>. Ready to print.</p>` : '') + list : ''}
    <div class="row" style="margin-top:8px"><button id="printer-done" class="go">Done</button><button id="printer-skip">Skip</button></div>
  </div>`;
}
function customerServicesView() {
  const s = shopC;
  const svcBtns = s.services.map(name => `<button class="svc" data-s="${esc(name)}"><i>${ICONS[name] || '✨'}</i>${esc(name)}</button>`).join('');
  return `<section class="hero"><div class="scan"></div><h1>${esc(s.name)}</h1><div>${[s.owner, [s.address, s.city, s.pin].filter(Boolean).join(', '), s.phone].filter(Boolean).map(esc).join('<br>') || 'Upload here. Collect at the counter.'}</div></section>
  <p><button id="cust-tx">Transactions</button></p>
  <h2>Choose a service</h2><div class="grid rv">${svcBtns || '<p class="mute">No services listed yet.</p>'}</div>
  <p class="mute">Tap a service to upload documents and set print options.</p>`;
}
function customerServiceView() {
  const s = shopC, c = cCost();
  if (!shopC.services.includes(cService)) { cService = ''; return customerServicesView(); }
  o.service = cService;
  if (o.colour === '' ) o.colour = /Colour/i.test(cService) ? 'Colour' : 'Black & white';
  const rates = s.price || {};
  return `<section class="hero"><div class="scan"></div><h1>${esc(s.name)}</h1><p class="mute">Service: <b>${esc(cService)}</b></p></section>
  <p><button id="back-services">Back to services</button></p>
  <h2>Add your documents</h2><div class="card rv" id="drop">
    <div class="row">
      <label>Files (PDF, image, Word, 4 MB each)<input type="file" id="f" multiple accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"></label>
      <label>Use camera<input type="file" id="cam" accept="image/*" capture="environment"></label>
    </div>
    ${cFiles.map((f, i) => `<div class="row"><span>${f.preview ? `<img src="${f.preview}" alt="" width="40">` : '📄'} ${esc(f.name)} (${f.kb} KB)</span><label>Pages<input type="number" min="1" max="500" value="${f.pages}" data-p="${i}" style="width:80px"></label><button data-x="${i}">Remove</button></div>`).join('')}
  </div>
  <h2>Print options</h2><div class="card grid rv">
    ${sel('colour', 'Colour', ['Black & white', 'Colour'])}
    ${sel('side', 'Sides', ['Single side', 'Double side'])}
    ${sel('size', 'Paper', ['A4', 'A3', 'A5', 'Legal'])}
    ${sel('orient', 'Orientation', ['Portrait', 'Landscape'])}
    ${sel('extra', 'Finishing', ['None', 'Stapling', 'Binding'])}
    <label>Copies<input type="number" min="1" max="100" data-o="copies" value="${esc(o.copies)}"></label>
    <label>Which pages<input data-o="range" maxlength="60" value="${esc(o.range)}" placeholder="All or 1-3, 5"></label>
    <label>Instructions<input data-o="note" maxlength="300" value="${esc(o.note)}"></label>
    <label>Your name (optional)<input data-o="name" maxlength="80" value="${esc(o.name)}"></label>
    <label>Your phone (optional)<input data-o="phone" maxlength="20" value="${esc(o.phone)}"></label>
  </div>
  ${cPlaceErr ? `<p class="err" role="alert">${esc(cPlaceErr)}</p>` : ''}
  <div class="card row"><div><div class="total" id="total">${rs(c.total)}</div><span class="mute" id="total-note">${esc(totalNote(c))}</span></div>
    <button class="go" id="send" ${cPlacing ? 'disabled' : ''}>${cPlacing ? 'Placing order...' : 'Submit order'}</button></div>
  <p class="mute">Rates: B&W ${rs(rates.bw || 0)}/page - Colour ${rs(rates.colour || 0)}/page - A3 x${rates.a3 || 1} - Double side sheet factor x${rates.duplex || 1}</p>`;
}
function customerPaymentView() {
  const x = cOrder, s = shopC, u = s.upi || {};
  const hasUpi = !!(u.on && u.id);
  return `<section class="hero"><div class="scan"></div><h1>Payment</h1><p>Order ${esc(x.code)} - ${rs(x.amount)}</p></section>
  <div class="card"><p class="mute">Choose how you want to pay.</p>
    <div class="row">
      <button class="go" id="pay-cash" ${busy ? 'disabled' : ''}>Pay cash at counter</button>
      ${hasUpi ? '<button id="pay-upi" ' + (busy ? 'disabled' : '') + '>Pay online (UPI / GPay)</button>' : '<p class="mute">Online payment is not available for this shop.</p>'}
    </div>
  </div>
  ${cPayMode === 'upi' ? renderUpiPayBlock() : ''}`;
}
function renderUpiPayBlock() {
  const x = cOrder, s = shopC, u = s.upi || {};
  const link = `upi://pay?pa=${encodeURIComponent(u.id || '')}&pn=${encodeURIComponent(u.name || s.name)}&am=${Number(x.amount).toFixed(2)}&cu=INR&tn=${encodeURIComponent(x.code)}`;
  return `<div class="card"><b>UPI payment</b><p>UPI ID: ${esc(u.id)}${u.note ? `<br>${esc(u.note)}` : ''}</p>
    <div class="total">${rs(x.amount)}</div>
    <p><a class="btn go" href="${esc(link)}">Open UPI app</a> <button data-c="${esc(u.id)}">Copy UPI ID</button> <button data-c="${esc(Number(x.amount).toFixed(2))}">Copy amount</button></p>
    ${u.qr ? `<details open><summary>Payment QR</summary><img src="${esc(u.qr)}" alt="Shop UPI payment QR" style="max-width:100%"><br><span class="mute">Press and hold the image to save it.</span></details>` : ''}
    <label>UPI transaction reference<input data-ref maxlength="80" value="${esc(x.txnRef || '')}" placeholder="UTR / reference number"></label>
    <button data-save-ref>${x.txnRef ? 'Update reference' : 'Send reference'}</button>
    <p><button id="payment-done" ${busy ? 'disabled' : ''}>Done, track my order</button></p>
    <p class="mute">Opening a UPI app does not confirm payment. The shop checks and verifies it. Payment: ${esc(x.paymentStatus)}.</p></div>`;
}
function customerTrackView() {
  return `<section class="hero"><div class="scan"></div><h1>${esc(shopC.name)}</h1></section>
  ${renderOrderDetails()}`;
}
function sel(k, l, a) { return `<label>${l}<select data-o="${k}">${a.map(x => `<option ${o[k] == x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>`; }
function renderOrderDetails() {
  if (!cOrder) return '';
  const x = cOrder, pending = cPending.length;
  const u = shopC.upi || {};
  let payHtml = '';
  if (x.pay === 'UPI') {
    const link = `upi://pay?pa=${encodeURIComponent(u.id || '')}&pn=${encodeURIComponent(u.name || shopC.name)}&am=${Number(x.amount).toFixed(2)}&cu=INR&tn=${encodeURIComponent(x.code)}`;
    payHtml = `<div class="card"><b>UPI payment</b><p>UPI ID: ${esc(u.id)}${u.note ? `<br>${esc(u.note)}` : ''}</p>
      <div class="total">${rs(x.amount)}</div>
      <p><a class="btn go" href="${esc(link)}">Open UPI app</a> <button data-c="${esc(u.id)}">Copy UPI ID</button> <button data-c="${esc(Number(x.amount).toFixed(2))}">Copy amount</button></p>
      ${u.qr ? `<details><summary>Show payment QR</summary><img src="${esc(u.qr)}" alt="Shop UPI payment QR" style="max-width:100%"><br><span class="mute">Press and hold the image to save it.</span></details>` : ''}
      <label>UPI transaction reference<input data-ref maxlength="80" value="${esc(x.txnRef || '')}" placeholder="UTR / reference number"></label>
      <button data-save-ref>${x.txnRef ? 'Update reference' : 'Send reference'}</button>
      <p class="mute">Opening a UPI app does not confirm payment. The shop checks and verifies it. Payment: ${esc(x.paymentStatus)}.</p></div>`;
  } else {
    payHtml = `<p>Pay ${rs(x.amount)} at the counter when you collect. Payment: ${esc(x.paymentStatus)}.</p>`;
  }
  return `<div class="card" role="status">
    <div class="row"><b>Order ${esc(x.code)}</b> <span class="pill">${esc(x.status)}</span></div>
    <p class="mute">${esc(x.service)} - ${esc(optSummary(x))}</p>
    <p class="mute">Files: ${(x.files || []).map(f => esc(f.name) + (f.uploaded ? ' (uploaded)' : ' (uploading)')).join(', ')}</p>
    ${pending ? `<p class="err">Uploading documents... ${pending} left.</p>` : ''}
    ${cUploadErr ? `<p class="err">${esc(cUploadErr)}</p><button data-retry-upload>Retry upload</button>` : ''}
    ${payHtml}
    <div class="row"><button data-refresh-order>Refresh status</button><button data-clear-order>Start a new order</button></div>
  </div>`;
}
function renderRecent() {
  return `<h2>Your orders</h2>` + cRecent.filter(x => !cOrder || x.code !== cOrder.code).map(x => `<div class="card"><div class="row"><b>${esc(x.code)}</b> <span class="pill">${esc(x.status)}</span></div><div class="mute">${esc(x.service)} - ${rs(x.amount)} - ${esc(x.pay)}</div><button data-show-order="${esc(x.code)}">View details</button></div>`).join('');
}
function customerTransactionsView() {
  const shopName = shopC ? shopC.name : 'Shop';
  const owner = shopC ? (shopC.owner || shopC.name) : 'Shopkeeper';
  const list = cRecent.slice();
  const rows = list.map(x => `<div class="card rv in">
    <div class="row"><b>${esc(x.code)}</b> <span class="pill">${esc(x.pay)}</span></div>
    <div class="mute">Paid to: ${esc(owner)} (${esc(shopName)})</div>
    <div class="mute">Method: ${esc(x.pay)} - Status: ${esc(x.paymentStatus)}</div>
    <div class="total">${rs(x.amount)}</div>
    <div class="mute">${x.createdAt ? new Date(x.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''}</div>
  </div>`).join('');
  return `<section class="hero"><div class="scan"></div><h1>Transactions</h1><p>${esc(shopName)}</p></section>
  <p><button id="back-services">Back to services</button></p>
  ${list.length ? rows : '<div class="card">No transactions yet.</div>'}`;
}
function adminView() {
  if (!admin) return setupView();
  if (loadErr) return `<h1>Admin panel</h1><div class="card"><p class="err">${esc(loadErr)}</p><p><button id="reload-admin">Try again</button> <button id="forget-admin">Use another shop</button></p></div>`;
  if (!shop) return '<div class="card">Loading...</div>';
  const fn = { orders: adminOrders, payments: adminPayments, transactions: adminTransactions, shop: adminShopView, qr: adminQrView, printers: adminPrinters }[view] || adminOrders;
  return fn();
}
function adminOrders() {
  const td = orders.filter(x => new Date(x.createdAt).toDateString() === new Date().toDateString());
  const cnt = s => orders.filter(x => x.status === s).length;
  const stats = [['Today', td.length], ['New', cnt('New')], ['Accepted', cnt('Accepted')], ['Processing', cnt('Processing')], ['Completed', cnt('Completed')], ['Revenue today', rs(td.filter(x => x.status === 'Completed').reduce((s, x) => s + Number(x.amount), 0))]];
  return `<h2>Dashboard</h2><div class="grid">${stats.map(x => `<div class="card"><div class="total">${esc(x[1])}</div>${esc(x[0])}</div>`).join('')}</div>
  <h2>Orders</h2>
  <label>Search order number, service, file, status<input id="q" value="${esc(q)}" placeholder="Search"></label>
  <p><button id="bulk" ${busy ? 'disabled' : ''}>Accept all new</button></p>
  <div id="order-list">${orderListHtml()}</div>`;
}
function orderListHtml() {
  if (!orders.length) return '<div class="card">No orders yet. Share your QR code so customers can place orders.</div>';
  const list = orders.filter(x => !q || (x.code + ' ' + x.service + ' ' + x.status + ' ' + (x.customerName || '') + ' ' + (x.files || []).map(f => f.name).join(' ')).toLowerCase().includes(q.toLowerCase()));
  if (!list.length) return '<div class="card">No orders match your search.</div>';
  return list.map(orderCard).join('');
}
function orderCard(x) {
  const ed = edit && edit.type === 'order' && edit.id === x.id;
  if (ed) {
    return `<div class="card rv in"><b>${esc(x.code)}</b> - edit
      <label>Amount (Rs)<input type="number" min="0" step="0.01" data-eo="amount" value="${esc(ed.data.amount)}"></label>
      <label>Order status<select data-eo="status">${ORDER_STATUSES.map(s => `<option ${ed.data.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      <label>Payment status<select data-eo="paymentStatus">${PAYMENT_STATUSES.map(s => `<option ${ed.data.paymentStatus === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      <label>Payment reference<input data-eo="txnRef" maxlength="80" value="${esc(ed.data.txnRef)}"></label>
      ${editErr ? `<p class="err" role="alert">${esc(editErr)}</p>` : ''}
      <div class="row"><button class="go" data-save="order" ${busy ? 'disabled' : ''}>Save</button><button data-cancel>Cancel</button></div>
    </div>`;
  }
  const when = x.createdAt ? new Date(x.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const files = (x.files || []).map((f, i) => `<button data-dl="${esc(x.id)}:${i}" style="margin:2px 0">Download ${esc(f.name)}</button>`).join(' ');
  return `<div class="card rv in">
    <div class="row"><b>${esc(x.code)}</b> ${badges(x)}</div>
    <div>${esc(x.service)} - ${esc(optSummary(x))}</div>
    ${x.customerName || x.customerPhone ? `<div class="mute">Customer: ${esc(x.customerName)} ${esc(x.customerPhone)}</div>` : ''}
    ${x.txnRef ? `<div class="mute">Payment ref: ${esc(x.txnRef)}</div>` : ''}
    <div class="mute">${esc(when)} - ${(x.files || []).length} file(s)</div>
    <div class="row" style="margin-top:6px;gap:4px">${files}</div>
    <div class="total">${rs(x.amount)}</div>
    <div class="row">
      ${x.pay === 'UPI'
        ? `<button data-pay="${esc(x.id)}" data-ps="Verified" ${busy ? 'disabled' : ''}>Verify UPI</button><button data-pay="${esc(x.id)}" data-ps="Failed" ${busy ? 'disabled' : ''}>Mark failed</button>`
        : `<button data-pay="${esc(x.id)}" data-ps="Paid" ${busy ? 'disabled' : ''}>Cash received</button>`}
      <span><button data-edit-order="${esc(x.id)}" ${busy ? 'disabled' : ''}>Edit</button> <button data-del-order="${esc(x.id)}" ${busy ? 'disabled' : ''}>Delete</button></span>
    </div>
  </div>`;
}
function adminPayments() {
  const u = shop.upi || {};
  const ed = edit && edit.type === 'upi';
  const upiCard = ed ? `
    <div class="card">
      <label>UPI ID<input data-eupi="id" maxlength="80" value="${esc(ed.data.id)}" placeholder="name@bank"></label>
      <label>Account name<input data-eupi="name" maxlength="80" value="${esc(ed.data.name)}"></label>
      <label>Instructions for customers<input data-eupi="note" maxlength="200" value="${esc(ed.data.note)}"></label>
      <label>Your UPI payment QR (PNG or JPG)<input type="file" id="upiqr" accept="image/png,image/jpeg"></label>
      ${ed.data.qr ? `<img src="${esc(ed.data.qr)}" alt="Payment QR preview" width="160"><br><button data-del-upiqr>Delete payment QR</button>` : '<p class="mute">No payment QR added.</p>'}
      <p class="mute">This is your UPI payment QR. It is separate from the shop ordering QR in the QR code tab.</p>
      ${editErr ? `<p class="err" role="alert">${esc(editErr)}</p>` : ''}
      <div class="row"><button class="go" data-save="upi" ${busy ? 'disabled' : ''}>Save</button><button data-cancel ${busy ? 'disabled' : ''}>Cancel</button></div>
    </div>` : `
    <div class="card">
      <p><b>UPI ID:</b> ${esc(u.id) || 'Not added'}</p>
      <p><b>Account name:</b> ${esc(u.name) || '-'}</p>
      <p><b>Instructions:</b> ${esc(u.note) || '-'}</p>
      ${u.qr ? `<img src="${esc(u.qr)}" alt="Shop UPI payment QR" width="160"><br><button data-del-upiqr-confirm ${busy ? 'disabled' : ''}>Delete payment QR</button>` : '<p class="mute">No payment QR added.</p>'}
      <p class="mute">This is your UPI payment QR. It is separate from the shop ordering QR in the QR code tab.</p>
      <div class="row"><button data-edit="upi" ${busy ? 'disabled' : ''}>Edit</button><button data-upi-enable ${busy ? 'disabled' : ''} ${u.on ? 'disabled' : ''}>Enable UPI</button><button data-upi-disable ${busy ? 'disabled' : ''} ${!u.on ? 'disabled' : ''}>Disable UPI</button></div>
    </div>`;
  const hist = orders.map(x => `<div class="card rv in"><div class="row"><b>${esc(x.code)}</b> ${badges(x)}</div><div>${rs(x.amount)} - ${esc(x.pay)} - ${esc(x.paymentStatus)}</div>${x.txnRef ? `<div class="mute">Reference: ${esc(x.txnRef)}</div>` : ''}${x.customerName || x.customerPhone ? `<div class="mute">${esc(x.customerName)} ${esc(x.customerPhone)}</div>` : ''}<div class="row">${x.pay === 'UPI' ? `<button data-pay="${esc(x.id)}" data-ps="Verified" ${busy ? 'disabled' : ''}>Verify UPI</button><button data-pay="${esc(x.id)}" data-ps="Failed" ${busy ? 'disabled' : ''}>Mark failed</button>` : `<button data-pay="${esc(x.id)}" data-ps="Paid" ${busy ? 'disabled' : ''}>Cash received</button>`}</div></div>`).join('');
  return `<h2>UPI settings</h2>${upiCard}
  <h2>Payment history</h2>${orders.length ? hist : '<div class="card">No payments yet.</div>'}`;
}
function adminTransactions() {
  const received = orders.filter(x => x.paymentStatus === 'Paid' || x.paymentStatus === 'Verified' || x.paymentStatus === 'Submitted');
  const total = received.reduce((s, x) => s + Number(x.amount), 0);
  const rows = received.map(x => `<div class="card rv in">
    <div class="row"><b>${esc(x.code)}</b> <span class="pill">${esc(x.pay)}</span></div>
    <div>${esc(x.customerName || 'Customer')} ${x.customerPhone ? '- ' + esc(x.customerPhone) : ''}</div>
    <div class="mute">${esc(x.service)} - ${rs(x.amount)} - ${esc(x.paymentStatus)}</div>
    <div class="mute">${x.createdAt ? new Date(x.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''}</div>
  </div>`).join('');
  return `<h2>Transactions</h2>
  <div class="card"><div class="total">${rs(total)}</div><span class="mute">Received from ${received.length} payment(s)</span></div>
  ${received.length ? rows : '<div class="card">No received payments yet.</div>'}`;
}
function adminShopView() {
  const ed = edit && edit.type === 'shop';
  const details = ed ? `
    <div class="card">
      <label>Shop name *<input data-es="name" maxlength="80" value="${esc(ed.data.name)}"></label>
      <label>Owner name<input data-es="owner" maxlength="80" value="${esc(ed.data.owner)}"></label>
      <label>Phone<input data-es="phone" maxlength="20" value="${esc(ed.data.phone)}"></label>
      <label>Address<input data-es="address" maxlength="200" value="${esc(ed.data.address)}"></label>
      <label>City<input data-es="city" maxlength="60" value="${esc(ed.data.city)}"></label>
      <label>PIN code<input data-es="pin" maxlength="6" value="${esc(ed.data.pin)}"></label>
      ${editErr ? `<p class="err" role="alert">${esc(editErr)}</p>` : ''}
      <div class="row"><button class="go" data-save="shop" ${busy ? 'disabled' : ''}>Save</button><button data-cancel ${busy ? 'disabled' : ''}>Cancel</button></div>
    </div>` : `
    <div class="card">
      <p><b>${esc(shop.name)}</b></p>
      <p>Owner: ${esc(shop.owner) || '-'}<br>Phone: ${esc(shop.phone) || '-'}<br>Address: ${esc([shop.address, shop.city, shop.pin].filter(Boolean).join(', ')) || '-'}</p>
      <button data-edit="shop" ${busy ? 'disabled' : ''}>Edit</button>
    </div>`;
  const ped = edit && edit.type === 'price';
  const prices = ped ? `
    <div class="card grid">
      ${Object.keys(PRICE_LABELS).map(k => `<label>${PRICE_LABELS[k]}<input type="number" min="0" step="0.1" data-epr="${k}" value="${esc(ped.data[k])}"></label>`).join('')}
      ${editErr ? `<p class="err" role="alert">${esc(editErr)}</p>` : ''}
      <div class="row"><button class="go" data-save="price" ${busy ? 'disabled' : ''}>Save</button><button data-cancel ${busy ? 'disabled' : ''}>Cancel</button></div>
    </div>` : `
    <div class="card">
      ${Object.keys(PRICE_LABELS).map(k => `<p>${esc(PRICE_LABELS[k])}: <b>${esc(shop.price[k])}</b></p>`).join('')}
      <button data-edit="price" ${busy ? 'disabled' : ''}>Edit</button>
    </div>`;
  const svcEd = edit && edit.type === 'service';
  const svcList = (shop.services || []).map((s, i) => {
    if (svcEd && svcEd.idx === i) {
      return `<div class="row" style="margin:6px 0"><input data-esvc maxlength="60" value="${esc(svcEd.name)}"><button class="go" data-save="service" ${busy ? 'disabled' : ''}>Save</button><button data-cancel ${busy ? 'disabled' : ''}>Cancel</button></div>`;
    }
    return `<div class="row" style="margin:6px 0"><span>${ICONS[s] || '✨'} ${esc(s)}</span><span><button data-edit-svc="${i}" ${busy ? 'disabled' : ''}>Edit</button> <button data-del-svc="${i}" ${busy ? 'disabled' : ''}>Delete</button></span></div>`;
  }).join('');
  const addSvc = svcEd && svcEd.idx === -1
    ? `<div class="row" style="margin:6px 0"><input data-esvc maxlength="60" value="${esc(svcEd.name)}" placeholder="New service name"><button class="go" data-save="service" ${busy ? 'disabled' : ''}>Save</button><button data-cancel ${busy ? 'disabled' : ''}>Cancel</button></div>`
    : `<button data-edit-svc="-1" ${busy ? 'disabled' : ''}>Add service</button>`;
  const services = `<div class="card">
    <h2 style="margin-top:0">Services</h2>
    ${svcList || '<p class="mute">No services.</p>'}
    ${editErr && svcEd ? `<p class="err" role="alert">${esc(editErr)}</p>` : ''}
    ${addSvc}
  </div>`;
  const adminKey = admin.token;
  return `<h2>Shop details</h2>${details}
  <h2>Prices</h2>${prices}
  ${services}
  <div class="card"><h2 style="margin-top:0">Customer QR link</h2><p class="mute">Open the QR code tab to download, share or print your shop QR.</p><button data-v="qr">Open QR code tab</button></div>
  <div class="card"><h2 style="margin-top:0">Admin access</h2>
    <p class="mute">Shop code: <b>${esc(admin.slug)}</b></p>
    <p class="mute">Admin key: <b style="word-break:break-all">${esc(adminKey)}</b></p>
    <div class="row"><button data-copy="${esc(admin.slug)}">Copy shop code</button><button data-copy="${esc(adminKey)}">Copy admin key</button><button id="sign-out" ${busy ? 'disabled' : ''}>Sign out this browser</button></div>
    <p class="mute">Admin access is stored only in this browser. Copy the shop code and admin key if you need them on another device.</p>
  </div>`;
}
function adminQrView() {
  return `<h2>Shop QR code</h2>
  <div class="card" style="text-align:center">
    <b>${esc(shop.name)}</b>
    <div id="qr" style="background:#fff;padding:14px;width:max-content;margin:10px auto"></div>
    <p class="mute" style="word-break:break-all">${esc(shopUrl())}</p>
    <div class="row" style="justify-content:center">
      <button class="go" id="dl-qr" ${busy ? 'disabled' : ''}>Download QR</button>
      <button id="share-qr" ${busy ? 'disabled' : ''}>Share QR</button>
      <button id="print-qr" ${busy ? 'disabled' : ''}>Print QR</button>
    </div>
    <p class="mute">Customers scan this QR to open your ordering page, upload documents and place orders.</p>
    <p class="mute">This is the shop ordering QR. It is not your UPI payment QR (set that in Payments).</p>
    <button id="new-link" ${busy ? 'disabled' : ''}>Generate new QR link</button>
  </div>`;
}
function shopUrl() { return location.origin + '/s/' + shop.slug; }
function adminPrinters() {
  const CONN = ['Wi-Fi', 'Bluetooth', 'USB', 'Cable'];
  const connSel = (val) => `<label>Connection<select data-eprn="connection">${CONN.map(c => `<option ${val === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>`;
  const ped = edit && edit.type === 'printer';
  const list = (shop.printers || []).map((p, i) => {
    if (ped && ped.idx === i) {
      return `<div class="card"><label>Printer name<input data-eprn="name" maxlength="60" value="${esc(ped.data.name)}"></label>
        <label>Type (for example Colour laser, A3)<input data-eprn="type" maxlength="40" value="${esc(ped.data.type)}"></label>
        ${connSel(ped.data.connection || 'Wi-Fi')}
        <label>Note<input data-eprn="note" maxlength="120" value="${esc(ped.data.note)}"></label>
        ${editErr ? `<p class="err" role="alert">${esc(editErr)}</p>` : ''}
        <div class="row"><button class="go" data-save="printer" ${busy ? 'disabled' : ''}>Save</button><button data-cancel ${busy ? 'disabled' : ''}>Cancel</button></div>
      </div>`;
    }
    return `<div class="card"><div class="row"><b>${esc(p.name)}</b><span><button data-edit-prn="${i}" ${busy ? 'disabled' : ''}>Edit</button> <button data-del-prn="${i}" ${busy ? 'disabled' : ''}>Delete</button></span></div><div class="mute">${esc(p.type)}${p.type ? ' - ' : ''}${esc(p.connection || 'Wi-Fi')}${p.note ? ' - ' + esc(p.note) : ''}</div></div>`;
  }).join('');
  const add = aPrinterModal ? '' : `<button id="admin-add-printer" ${busy ? 'disabled' : ''}>Add printer (scan & connect)</button>`;
  const modal = aPrinterModal ? `<div class="card"><h3>Add printer</h3>
    <p><button data-aptype="Wi-Fi" ${aPrinterType === 'Wi-Fi' ? 'disabled' : ''}>Wi-Fi</button> <button data-aptype="Bluetooth" ${aPrinterType === 'Bluetooth' ? 'disabled' : ''}>Bluetooth</button> <button data-aptype="USB" ${aPrinterType === 'USB' ? 'disabled' : ''}>USB</button> <button data-aptype="Cable" ${aPrinterType === 'Cable' ? 'disabled' : ''}>Cable</button></p>
    ${aPrinterType ? `<p><button id="admin-scan-printers" ${aPrinterScanning ? 'disabled' : ''}>${aPrinterScanning ? 'Scanning...' : 'Scan nearby ' + esc(aPrinterType) + ' printers'}</button></p>` : ''}
    ${aPrinterScanning ? (aPrinterConnected ? '' : `<div class="card mute">Searching for ${esc(aPrinterType)} printers...</div>`) : ''}
    ${aPrinterScanning && !aPrinterConnected ? `<div class="card"><div class="row"><b>Shop ${esc(aPrinterType)} Printer</b><button data-apconnect="Shop ${esc(aPrinterType)} Printer">Connect</button></div><div class="mute">${esc(aPrinterType)}</div></div>` : ''}
    ${aPrinterConnected ? `<p class="mute">Connected to ${esc(aPrinterConnected)}</p>
      <label>Printer name<input id="ap-name" maxlength="60" value="${esc(aPrinterConnected)}"></label>
      <label>Type<input id="ap-type" maxlength="40" placeholder="Colour laser, A3"></label>
      <label>Note<input id="ap-note" maxlength="120" placeholder="Optional"></label>
      <div class="row"><button class="go" id="admin-save-printer">Add printer</button><button id="admin-cancel-printer">Cancel</button></div>` : ''}
  </div>` : '';
  return `<h2>Printers</h2><p class="mute">Keep a list of your shop printers, so customers and staff know what is available. This page does not print directly from the browser.</p>${list || '<div class="card">No printers added yet.</div>'}${add}${modal}`;
}

function updateTotal() { const c = cCost(), t = $('#total'), n = $('#total-note'); if (t) t.textContent = rs(c.total); if (n) n.textContent = totalNote(c); }
function draw() {
  try { document.querySelectorAll('.rv').forEach(e => e.classList.add('in')); } catch (e) {}
  if (isCustomerRoute) {
    document.title = shopC ? shopC.name + ' - Smart Xerox' : 'Smart Xerox';
    $('#tabs').hidden = true;
    $('#app').innerHTML = customerView();
  } else {
    document.title = 'Admin - Smart Xerox';
    $('#tabs').hidden = !(admin && shop && !loadErr);
    $('#app').innerHTML = adminView();
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === view));
    if (admin && shop && !loadErr && view === 'qr' && $('#qr')) makeQR($('#qr'), shopUrl(), 240);
  }
  try { document.querySelectorAll('.rv').forEach(e => e.classList.add('in')); } catch (e) {}
}
function makeQR(el, url, size) {
  el.innerHTML = '';
  if (!window.QRCode) { el.textContent = 'QR library not loaded'; return; }
  new QRCode(el, { text: url, width: size, height: size, correctLevel: QRCode.CorrectLevel.M });
}
function qrDataURL(text, size) {
  return new Promise(resolve => {
    const box = document.createElement('div'); makeQR(box, text, size);
    setTimeout(() => {
      const cv = box.querySelector('canvas');
      if (cv) return resolve(cv.toDataURL('image/png'));
      const im = box.querySelector('img');
      resolve(im ? im.src : '');
    }, 50);
  });
}

async function loadCustomer() {
  cLoading = true; cErr = ''; draw();
  try {
    if (!custSlug || !/^[a-f0-9]{12}$/.test(custSlug)) throw new Error('This link is not valid.');
    const res = await api('GET', '/shops/' + custSlug);
    shopC = res.shop;
    try { const saved = getJSON('sx-draft:' + custSlug) || {}; for (const k in o) if (Object.prototype.hasOwnProperty.call(saved, k)) o[k] = saved[k]; } catch (e) {}
    if (!shopC.services.includes(o.service)) o.service = shopC.services[0] || '';
    if (!(shopC.upi && shopC.upi.on && shopC.upi.id)) o.pay = 'Cash at counter';
    cLoading = false; draw();
    await loadRecentOrders();
  } catch (e) {
    cLoading = false; cErr = e.status === 404 ? 'This shop link does not exist or was replaced.' : (e.message || 'Could not load the shop.');
    draw();
  }
}
async function loadRecentOrders() {
  if (!custSlug) return;
  const saved = getJSON('sx-orders:' + custSlug) || [];
  const list = [];
  for (const it of saved.slice(0, 5)) {
    try { const r = await api('GET', `/shops/${custSlug}/orders/${encodeURIComponent(it.code)}`, undefined, { 'x-order-token': it.token }); const ord = r.order; ord.token = it.token; list.push(ord); }
    catch (e) { if (e.status === 404 || e.status === 401) { setJSON('sx-orders:' + custSlug, (getJSON('sx-orders:' + custSlug) || []).filter(x => x.code !== it.code)); } }
  }
  cRecent = list;
  if (!cOrder && list.length) cOrder = list[0];
  draw();
}
function saveOrderToken(code, token) { const k = 'sx-orders:' + custSlug; const list = getJSON(k) || []; const i = list.findIndex(x => x.code === code); if (i >= 0) list[i] = { code, token, at: Date.now() }; else list.unshift({ code, token, at: Date.now() }); setJSON(k, list.slice(0, 10)); }
function saveDraft() { try { localStorage.setItem('sx-draft:' + custSlug, JSON.stringify(o)); } catch (e) {} }

function addFiles(list) {
  for (const f of list) {
    if (f.size > 4 * 1024 * 1024) { toast(f.name + ': file is larger than 4 MB'); continue; }
    if (!/\.(pdf|jpe?g|png|docx?)$/i.test(f.name)) { toast(f.name + ': use PDF, JPG, PNG or Word files'); continue; }
    if (cFiles.length >= 10) { toast('You can add up to 10 files in one order'); break; }
    const x = { file: f, name: f.name, size: f.size, kb: Math.ceil(f.size / 1024), pages: 1, preview: '' };
    cFiles.push(x);
    if (f.type.startsWith('image/')) {
      const img = new Image(); const url = URL.createObjectURL(f);
      img.onload = () => { const k = Math.min(1, 120 / Math.max(img.width, img.height)); const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(img.width * k)); cv.height = Math.max(1, Math.round(img.height * k)); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); try { x.preview = cv.toDataURL('image/png'); } catch (e) {} URL.revokeObjectURL(url); draw(); };
      img.onerror = () => URL.revokeObjectURL(url);
      img.src = url;
    }
    if (/pdf$/i.test(f.name)) { f.text().then(t => { x.pages = Math.max(1, (t.match(/\/Type\s*\/Page\b/g) || []).length || 1); draw(); }).catch(() => {}); }
  }
  draw();
}
async function placeOrder() {
  if (cPlacing) return;
  cPlaceErr = '';
  if (!cFiles.length) cPlaceErr = 'Add at least one document before submitting.';
  if (!o.service) cPlaceErr = 'Choose a service.';
  if (o.range !== 'All' && !/^\s*\d+(\s*-\s*\d+)?(\s*,\s*\d+(\s*-\s*\d+)?)*\s*$/.test(o.range)) cPlaceErr = 'Which pages: type All, or numbers like 1-3, 5.';
  if (cPlaceErr) return draw();
  cPlacing = true; draw();
  try {
    const res = await api('POST', `/shops/${custSlug}/orders`, {
      service: o.service,
      options: { colour: o.colour, side: o.side, size: o.size, orient: o.orient, extra: o.extra, copies: parseInt(o.copies) || 1, range: o.range, note: o.note },
      files: cFiles.map(f => ({ name: f.name, size: f.size, pages: f.pages })),
      pay: 'Cash',
      customerName: o.name, customerPhone: o.phone
    });
    const ord = res.order; const tok = ord.token; delete ord.token; ord.token = tok;
    cPending = cFiles.map((f, i) => ({ idx: i, file: f.file, name: f.name }));
    cFiles = [];
    cOrder = ord; saveOrderToken(ord.code, tok); if (!cRecent.some(x => x.code === ord.code)) cRecent.unshift(ord);
    cPlacing = false; cUploadErr = ''; cPayView = true; cPayMode = ''; cPrinterModal = true; cPrinterType = ''; cPrinterScanning = false; cPrinterConnected = ''; draw(); toast('Order ' + ord.code + ' placed'); scrollTo({ top: 0, behavior: 'smooth' });
    await uploadPending();
  } catch (e) {
    cPlacing = false; cPlaceErr = e.message || 'Could not place the order.'; draw();
  }
}
async function uploadPending() {
  if (!cOrder) return;
  const x = cOrder; const queue = cPending.slice();
  for (const p of queue) {
    try {
      await api('POST', `/shops/${custSlug}/orders/${x.code}/files/${p.idx}?name=${encodeURIComponent(p.name)}`, p.file, { 'x-order-token': x.token, 'Content-Type': p.file.type || 'application/octet-stream' });
      if (x.files && x.files[p.idx]) x.files[p.idx].uploaded = true;
      cPending = cPending.filter(q => q !== p);
    } catch (e) { cUploadErr = p.name + ': ' + e.message; break; }
  }
  try {
    const r = await api('GET', `/shops/${custSlug}/orders/${x.code}`, undefined, { 'x-order-token': x.token });
    const ord = r.order; ord.token = x.token; cOrder = ord; const i = cRecent.findIndex(z => z.code === ord.code); if (i >= 0) cRecent[i] = ord;
  } catch (e) {}
  if (cPending.length) cUploadErr = cUploadErr || 'Some files could not be uploaded. Use Retry.';
  else cUploadErr = '';
  draw();
}
async function refreshOrder() {
  if (!cOrder) return;
  try {
    const r = await api('GET', `/shops/${custSlug}/orders/${cOrder.code}`, undefined, { 'x-order-token': cOrder.token });
    const ord = r.order; ord.token = cOrder.token; cOrder = ord; const i = cRecent.findIndex(x => x.code === ord.code); if (i >= 0) cRecent[i] = ord; draw(); toast('Order status: ' + ord.status);
  } catch (e) { toast(e.message); }
}
async function saveRef() {
  if (!cOrder) return;
  const inp = document.querySelector('[data-ref]'); if (!inp) return;
  try {
    const r = await api('POST', `/shops/${custSlug}/orders/${cOrder.code}/ref`, { txnRef: inp.value }, { 'x-order-token': cOrder.token });
    const ord = r.order; ord.token = cOrder.token; cOrder = ord; const i = cRecent.findIndex(x => x.code === ord.code); if (i >= 0) cRecent[i] = ord; draw(); toast('Reference saved');
  } catch (e) { toast(e.message); }
}

// Admin helpers
async function loadAdmin() {
  if (!admin) return;
  loadErr = ''; shop = null; orders = []; draw();
  try {
    const h = { 'x-shop-token': admin.token };
    const r1 = await api('GET', `/shops/${admin.slug}/admin`, undefined, h);
    const r2 = await api('GET', `/shops/${admin.slug}/orders`, undefined, h);
    shop = r1.shop; orders = r2.orders; draw();
    try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch (e) {}
    startAdminPolling();
  } catch (e) {
    loadErr = (e.status === 401 || e.status === 404) ? 'Admin access is not valid for this shop on this device.' : (e.message || 'Could not load the shop.');
    draw();
  }
}
function startAdminPolling() {
  if (adminPollTimer) clearInterval(adminPollTimer);
  adminSeenOrderIds = new Set(orders.map(o => o.id));
  adminPollTimer = setInterval(async () => {
    if (!admin) return;
    try {
      const h = { 'x-shop-token': admin.token };
      const r = await api('GET', `/shops/${admin.slug}/orders`, undefined, h);
      const newList = r.orders || [];
      const newOnes = newList.filter(o => !adminSeenOrderIds.has(o.id));
      for (const o of newOnes) {
        adminSeenOrderIds.add(o.id);
        const msg = 'New order ' + o.code + ': ' + (o.customerName || 'Customer') + ' - ' + o.service + ' - ' + rs(o.amount) + (o.pay === 'Cash' ? ' (Cash)' : '');
        toast(msg);
        try { if ('Notification' in window && Notification.permission === 'granted') new Notification('Smart Xerox', { body: msg }); } catch (e) {}
      }
      orders = newList;
      // refresh view if on orders/payments
      draw();
    } catch (e) {}
  }, 15000);
}
function upiImg(file) {
  if (!file || !/^image\/(png|jpeg)$/.test(file.type)) return toast('Choose a PNG or JPG image');
  const i = new Image();
  i.onload = () => {
    const k = Math.min(1, 400 / Math.max(i.width, i.height));
    const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(i.width * k)); cv.height = Math.max(1, Math.round(i.height * k));
    cv.getContext('2d').drawImage(i, 0, 0, cv.width, cv.height);
    URL.revokeObjectURL(i.src);
    if (edit && edit.type === 'upi') { edit.data.qr = cv.toDataURL('image/png'); draw(); }
  };
  i.onerror = () => { URL.revokeObjectURL(i.src); toast('Could not read the image'); };
  i.src = URL.createObjectURL(file);
}
async function adminPut(body, okMsg) {
  if (busy) return;
  busy = true; editErr = ''; draw();
  try {
    const r = await api('PUT', `/shops/${admin.slug}`, body, { 'x-shop-token': admin.token });
    shop = r.shop; edit = null; editErr = ''; busy = false; draw(); toast(okMsg || 'Saved');
  } catch (e) { busy = false; editErr = e.message || 'Could not save.'; draw(); }
}
async function saveOrder() {
  if (!edit || edit.type !== 'order' || busy) return;
  const d = edit.data;
  const amount = Number(d.amount);
  if (!Number.isFinite(amount) || amount < 0) { editErr = 'Enter a valid amount.'; draw(); return; }
  busy = true; editErr = ''; draw();
  try {
    const r = await api('PATCH', `/shops/${admin.slug}/orders/${edit.id}`, { status: d.status, paymentStatus: d.paymentStatus, amount: Math.round(amount * 100) / 100, txnRef: d.txnRef }, { 'x-shop-token': admin.token });
    const i = orders.findIndex(x => x.id === edit.id); if (i >= 0) orders[i] = r.order;
    edit = null; busy = false; draw(); toast('Order saved');
  } catch (e) { busy = false; editErr = e.message || 'Could not save.'; draw(); }
}
async function quickPay(id, ps) {
  if (busy) return;
  busy = true; draw();
  try {
    const r = await api('PATCH', `/shops/${admin.slug}/orders/${id}`, { paymentStatus: ps }, { 'x-shop-token': admin.token });
    const i = orders.findIndex(x => x.id === id); if (i >= 0) orders[i] = r.order;
    busy = false; draw(); toast('Payment marked ' + ps);
  } catch (e) { busy = false; draw(); toast(e.message); }
}
async function acceptAllNew() {
  const list = orders.filter(x => x.status === 'New');
  if (!list.length) return toast('No new orders.');
  busy = true; draw();
  try {
    for (const x of list) {
      const r = await api('PATCH', `/shops/${admin.slug}/orders/${x.id}`, { status: 'Accepted' }, { 'x-shop-token': admin.token });
      const i = orders.findIndex(o => o.id === x.id); if (i >= 0) orders[i] = r.order;
    }
    busy = false; draw(); toast(list.length + ' order(s) accepted');
  } catch (e) { busy = false; draw(); toast(e.message); }
}
async function deleteOrder(id) {
  if (!confirm('Delete this order? This cannot be undone.')) return;
  if (busy) return;
  busy = true; draw();
  try {
    await api('DELETE', `/shops/${admin.slug}/orders/${id}`, undefined, { 'x-shop-token': admin.token });
    orders = orders.filter(x => x.id !== id);
    if (edit && edit.id === id) edit = null;
    busy = false; draw(); toast('Order deleted');
  } catch (e) { busy = false; draw(); toast(e.message); }
}
async function downloadFile(spec) {
  const [id, idx] = String(spec).split(':');
  const x = orders.find(o => o.id === id); const f = x && x.files && x.files[+idx];
  try {
    const r = await fetch(`/api/shops/${admin.slug}/orders/${id}/files/${idx}`, { headers: { 'x-shop-token': admin.token } });
    if (!r.ok) { let m = 'Could not download file'; try { m = (await r.json()).error || m; } catch (e) {} throw new Error(m); }
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = (f && f.name) || 'document'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (e) { toast(e.message); }
}
async function createShop() {
  if (busy) return;
  setupErr = '';
  const d = { name: setupData.name.trim(), owner: setupData.owner.trim(), phone: setupData.phone.trim(), address: setupData.address.trim(), city: setupData.city.trim(), pin: setupData.pin.trim() };
  if (!d.name) { setupErr = 'Shop name is required.'; return draw(); }
  busy = true; draw();
  try {
    const r = await api('POST', '/shops', d);
    admin = { slug: r.shop.slug, token: r.token }; setJSON('sx-admin', admin);
    shop = r.shop; orders = []; edit = null; busy = false; view = 'qr'; draw(); toast('Shop created');
  } catch (e) { busy = false; setupErr = e.message || 'Could not create the shop.'; draw(); }
}
async function restoreAdmin() {
  const slug = restoreData.slug.trim().toLowerCase(), token = restoreData.token.trim();
  restoreErr = '';
  if (!/^[a-f0-9]{12}$/.test(slug) || !token) { restoreErr = 'Enter the 12-character shop code and admin key.'; return draw(); }
  busy = true; draw();
  try { await api('GET', `/shops/${slug}/admin`, undefined, { 'x-shop-token': token }); admin = { slug, token }; setJSON('sx-admin', admin); busy = false; await loadAdmin(); toast('Admin access restored'); }
  catch (e) { busy = false; restoreErr = (e.status === 401 || e.status === 404) ? 'Shop code or admin key is wrong.' : (e.message || 'Could not restore access.'); draw(); }
}
async function newLink() {
  if (!confirm('Generate a new QR link? The old QR code will stop working. You must print or share the new QR.')) return;
  if (busy) return;
  busy = true; draw();
  try { const r = await api('POST', `/shops/${admin.slug}/new-link`, undefined, { 'x-shop-token': admin.token }); shop = r.shop; admin.slug = shop.slug; setJSON('sx-admin', admin); busy = false; edit = null; draw(); toast('New QR link ready'); }
  catch (e) { busy = false; draw(); toast(e.message); }
}
async function downloadQR() {
  const url = await qrDataURL(shopUrl(), 720);
  if (!url) return toast('Could not create the QR image');
  const a = document.createElement('a'); a.href = url; a.download = 'smart-xerox-' + shop.slug + '-qr.png'; document.body.appendChild(a); a.click(); a.remove(); toast('QR image downloaded');
}
async function shareQR() {
  const url = shopUrl();
  const dataUrl = await qrDataURL(url, 720);
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const file = new File([blob], 'smart-xerox-qr.png', { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: shop.name, text: 'Scan to order printing at ' + shop.name }); return; }
    if (navigator.share) { await navigator.share({ title: shop.name, text: 'Order printing at ' + shop.name, url }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('Ordering link copied. Share it with customers.'); }
  catch (e) { toast('Share is not available in this browser.'); }
}
function printQR() {
  qrDataURL(shopUrl(), 720).then(url => {
    $('#print-area').innerHTML = `<h1>${esc(shop.name)}</h1><p>Scan to upload documents and order prints</p><img src="${url}" alt="Shop QR code" width="480" height="480"><p>${esc(shopUrl())}</p>`;
    window.print();
  });
}

// Event delegation
document.addEventListener('click', e => {
  const t = e.target, b = t.closest('button, a.btn');
  if (!b) return;
  const d = b.dataset;
  // ripple
  // navigation tabs (admin)
  if (d.v) { if (edit && !confirm('You have unsaved changes. Discard them?')) return; edit = null; editErr = ''; view = d.v; draw(); scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (d.scan) return;
  if (d.c !== undefined) { (navigator.clipboard && navigator.clipboard.writeText(d.c)).then(() => toast('Copied: ' + d.c), () => toast('Could not copy')); return; }
  if (b.id === 'theme') return;
  if (b.id === 'create-shop') { createShop(); return; }
  if (b.id === 'restore-admin') { restoreAdmin(); return; }
  if (b.id === 'reload-admin') { loadAdmin(); return; }
  if (b.id === 'forget-admin') { admin = null; try { localStorage.removeItem('sx-admin'); } catch (e) {} loadErr = ''; draw(); return; }
  if (b.id === 'sign-out') { if (confirm('Sign out of the admin panel on this browser?')) { admin = null; try { localStorage.removeItem('sx-admin'); } catch (e) {} shop = null; orders = []; edit = null; view = 'orders'; draw(); } return; }
  if (b.id === 'dl-qr') { downloadQR(); return; }
  if (b.id === 'share-qr') { shareQR(); return; }
  if (b.id === 'print-qr') { printQR(); return; }
  if (b.id === 'new-link') { newLink(); return; }
  if (d.save === 'order') { saveOrder(); return; }
  if (d.save === 'shop') {
    if (!edit || edit.type !== 'shop') return;
    adminPut({ name: edit.data.name.trim(), owner: edit.data.owner.trim(), phone: edit.data.phone.trim(), address: edit.data.address.trim(), city: edit.data.city.trim(), pin: edit.data.pin.trim() }, 'Shop details saved');
    return;
  }
  if (d.save === 'price') {
    if (!edit || edit.type !== 'price') return;
    const price = {};
    for (const k of Object.keys(PRICE_LABELS)) { const n = Number(edit.data[k]); if (!Number.isFinite(n) || n < 0) { editErr = 'Enter valid prices (0 or more).'; draw(); return; } price[k] = n; }
    adminPut({ price }, 'Prices saved');
    return;
  }
  if (d.save === 'service') {
    if (!edit || edit.type !== 'service') return;
    const name = String(edit.name || '').trim();
    if (!name) { editErr = 'Service name is required.'; draw(); return; }
    const list = (shop.services || []).slice();
    if (edit.idx === -1) { if (list.includes(name)) { editErr = 'This service already exists.'; draw(); return; } list.push(name); }
    else { if (list.includes(name) && list[edit.idx] !== name) { editErr = 'This service already exists.'; draw(); return; } list[edit.idx] = name; }
    adminPut({ services: list }, 'Services saved');
    return;
  }
  if (d.save === 'upi') {
    if (!edit || edit.type !== 'upi') return;
    const data = edit.data;
    const qr = data.qr || '';
    adminPut({ upi: { id: String(data.id || '').trim(), name: String(data.name || '').trim(), note: String(data.note || '').trim(), qr, on: !!data.on } }, 'UPI settings saved');
    return;
  }
  if (d.save === 'printer') {
    if (!edit || edit.type !== 'printer') return;
    const data = edit.data;
    const name = String(data.name || '').trim();
    if (!name) { editErr = 'Printer name is required.'; draw(); return; }
    const list = (shop.printers || []).slice();
    const item = { name, type: String(data.type || '').trim(), note: String(data.note || '').trim(), connection: String(data.connection || 'Wi-Fi').trim() };
    if (edit.idx === -1) list.push(item); else list[edit.idx] = item;
    adminPut({ printers: list }, 'Printers saved');
    return;
  }
  if (d.cancel !== undefined) { edit = null; editErr = ''; draw(); return; }
  if (d.edit === 'shop') { edit = { type: 'shop', data: { name: shop.name || '', owner: shop.owner || '', phone: shop.phone || '', address: shop.address || '', city: shop.city || '', pin: shop.pin || '' } }; editErr = ''; draw(); return; }
  if (d.edit === 'price') { edit = { type: 'price', data: Object.assign({}, shop.price || {}) }; for (const k of Object.keys(PRICE_LABELS)) if (edit.data[k] == null) edit.data[k] = 0; editErr = ''; draw(); return; }
  if (d.edit === 'upi') { const u = shop.upi || {}; edit = { type: 'upi', data: { id: u.id || '', name: u.name || '', note: u.note || '', qr: u.qr || '', on: !!u.on } }; editErr = ''; draw(); return; }
  if (d.editPrn !== undefined) { const i = Number(d.editPrn); edit = { type: 'printer', idx: i, data: i >= 0 ? Object.assign({}, shop.printers[i] || {}) : { name: '', type: '', note: '', connection: 'Wi-Fi' } }; if (!edit.data.name) edit.data.name = ''; if (!edit.data.type) edit.data.type = ''; if (!edit.data.note) edit.data.note = ''; if (!edit.data.connection) edit.data.connection = 'Wi-Fi'; editErr = ''; draw(); return; }
  if (d.editSvc !== undefined) { const i = Number(d.editSvc); edit = { type: 'service', idx: i, name: i >= 0 ? (shop.services[i] || '') : '' }; editErr = ''; draw(); return; }
  if (d.delSvc !== undefined) {
    const i = Number(d.delSvc); if (!confirm('Delete service "' + (shop.services[i] || '') + '"?')) return;
    const list = (shop.services || []).slice(); list.splice(i, 1);
    if (!list.length) return toast('Keep at least one service.');
    adminPut({ services: list }, 'Service deleted'); return;
  }
  if (d.delPrn !== undefined) {
    const i = Number(d.delPrn); if (!confirm('Delete this printer?')) return;
    const list = (shop.printers || []).slice(); list.splice(i, 1);
    adminPut({ printers: list }, 'Printer deleted'); return;
  }
  if (d.delUpiqr !== undefined) { if (edit && edit.type === 'upi') { edit.data.qr = ''; draw(); } return; }
  if (d.delUpiqrConfirm !== undefined) { if (!confirm('Delete the UPI payment QR?')) return; adminPut({ upi: Object.assign({}, shop.upi || {}, { qr: '' }) }, 'Payment QR deleted'); return; }
  if (d.upiEnable !== undefined) {
    const u = shop.upi || {};
    if (!UPI_RX.test(u.id || '')) return toast('Add a valid UPI ID before enabling UPI payment.');
    adminPut({ upi: Object.assign({}, u, { on: true }) }, 'UPI payment enabled'); return;
  }
  if (d.upiDisable !== undefined) {
    const u = shop.upi || {};
    adminPut({ upi: Object.assign({}, u, { on: false }) }, 'UPI payment disabled'); return;
  }
  if (d.editOrder) {
    const x = orders.find(o => o.id === d.editOrder); if (!x) return;
    edit = { type: 'order', id: x.id, data: { amount: x.amount, status: x.status, paymentStatus: x.paymentStatus, txnRef: x.txnRef || '' } }; editErr = ''; draw(); return;
  }
  if (d.delOrder) { deleteOrder(d.delOrder); return; }
  if (d.pay) { quickPay(d.pay, d.ps); return; }
  if (d.dl) { downloadFile(d.dl); return; }
  if (d.showOrder) {
    const x = cRecent.find(z => z.code === d.showOrder); if (x) { cOrder = x; cPayView = false; cPayMode = ''; draw(); scrollTo({ top: 0, behavior: 'smooth' }); } return;
  }
  if (d.refreshOrder !== undefined) { refreshOrder(); return; }
  if (d.clearOrder !== undefined) { cOrder = null; cPending = []; cUploadErr = ''; cPayView = false; cPayMode = ''; cService = ''; cFiles = []; cTxView = false; draw(); return; }
  if (d.retryUpload !== undefined) { uploadPending(); return; }
  if (d.saveRef !== undefined) { saveRef(); return; }
  if (d.x !== undefined) { const i = Number(d.x); const g = cFiles.splice(i, 1)[0]; draw(); toast('File removed', () => { if (g) cFiles.splice(i, 0, g); draw(); }); return; }
  if (d.s) {
    cService = d.s;
    o.service = d.s;
    cFiles = [];
    o.colour = /Colour/i.test(d.s) ? 'Colour' : 'Black & white';
    o.side = /Double/i.test(d.s) ? 'Double side' : 'Single side';
    o.copies = 1; o.range = 'All'; o.note = '';
    saveDraft(); draw(); scrollTo({ top: 0, behavior: 'smooth' }); return;
  }
  if (b.id === 'back-services') { cService = ''; cFiles = []; cTxView = false; draw(); scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (b.id === 'cust-tx') { cTxView = true; cService = ''; cFiles = []; draw(); scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (b.id === 'pay-cash') {
    if (!cOrder) return;
    busy = true; draw();
    api('PATCH', `/shops/${custSlug}/orders/${cOrder.code}`, { pay: 'Cash', paymentStatus: 'Pending' }, { 'x-order-token': cOrder.token }).then(r => { const ord = r.order; ord.token = cOrder.token; cOrder = ord; const i = cRecent.findIndex(z => z.code === ord.code); if (i >= 0) cRecent[i] = ord; busy = false; cPayView = false; cPayMode = ''; draw(); toast('Cash payment recorded'); }).catch(e => { busy = false; draw(); toast(e.message); });
    return;
  }
  if (b.id === 'pay-upi') { cPayMode = 'upi'; if (cOrder) { api('PATCH', `/shops/${custSlug}/orders/${cOrder.code}`, { pay: 'UPI', paymentStatus: 'Pending' }, { 'x-order-token': cOrder.token }).then(r => { const ord = r.order; ord.token = cOrder.token; cOrder = ord; const i = cRecent.findIndex(z => z.code === ord.code); if (i >= 0) cRecent[i] = ord; draw(); }).catch(() => {}); } draw(); return; }
  if (b.id === 'payment-done') { cPayView = false; cPayMode = ''; draw(); scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (b.id === 'bulk') { acceptAllNew(); return; }
  if (b.id === 'send') { placeOrder(); return; }
  if (d.printerType) { cPrinterType = d.printerType; cPrinterScanning = false; cPrinterConnected = ''; draw(); return; }
  if (d.aptype) { aPrinterType = d.aptype; aPrinterScanning = false; aPrinterConnected = ''; draw(); return; }
  if (d.apconnect) { aPrinterConnected = d.apconnect; draw(); toast('Connected to ' + d.apconnect); return; }
  if (b.id === 'scan-printers') {
    if (!cPrinterType) return;
    cPrinterScanning = false; draw();
    setTimeout(() => { cPrinterScanning = true; draw(); }, 1200);
    return;
  }
  if (d.printerConnect) { cPrinterConnected = d.printerConnect; draw(); toast('Connected to ' + d.printerConnect); return; }
  if (b.id === 'printer-done') { cPrinterModal = false; draw(); toast(cPrinterConnected ? 'Printer ready: ' + cPrinterConnected : 'No printer connected'); return; }
  if (b.id === 'printer-skip') { cPrinterModal = false; draw(); return; }
  if (b.id === 'admin-add-printer') { aPrinterModal = true; aPrinterType = ''; aPrinterScanning = false; aPrinterConnected = ''; draw(); return; }
  if (b.id === 'admin-cancel-printer') { aPrinterModal = false; aPrinterType = ''; aPrinterScanning = false; aPrinterConnected = ''; draw(); return; }
  if (b.id === 'admin-scan-printers') {
    if (!aPrinterType) return;
    aPrinterScanning = false; draw();
    setTimeout(() => { aPrinterScanning = true; draw(); }, 1200);
    return;
  }
  if (b.id === 'admin-save-printer') {
    const name = ($('#ap-name') || {}).value || aPrinterConnected || '';
    const type = ($('#ap-type') || {}).value || '';
    const note = ($('#ap-note') || {}).value || '';
    if (!String(name).trim()) { toast('Printer name is required'); return; }
    const list = (shop.printers || []).slice();
    list.push({ name: String(name).trim(), type: String(type).trim(), note: String(note).trim(), connection: aPrinterType || 'Wi-Fi' });
    aPrinterModal = false; aPrinterType = ''; aPrinterScanning = false; aPrinterConnected = '';
    adminPut({ printers: list }, 'Printer added');
    return;
  }
  if (b.id === 'upiqr') return;
});
document.addEventListener('change', e => {
  const t = e.target, d = t.dataset;
  if (t.type === 'file') {
    if (t.id === 'f' || t.id === 'cam') { addFiles(t.files); t.value = ''; return; }
    if (t.id === 'upiqr') { upiImg(t.files[0]); t.value = ''; return; }
    return;
  }
  if (d.o && t.tagName === 'SELECT') { o[d.o] = t.value; saveDraft(); draw(); return; }
  if (d.eprn && t.tagName === 'SELECT' && edit && edit.type === 'printer') { edit.data[d.eprn] = t.value; return; }
  if (d.p !== undefined) { cFiles[+d.p].pages = Math.max(1, Math.min(500, parseInt(t.value) || 1)); updateTotal(); return; }
});
document.addEventListener('input', e => {
  const t = e.target, d = t.dataset;
  if (t.id === 'q') { q = t.value; const el = $('#order-list'); if (el) el.innerHTML = orderListHtml(); return; }
  if (t.id.startsWith('s-')) { setupData[t.id.slice(2).replace(/-([a-z])/g, (m, c) => c.toUpperCase())] = t.value; return; }
  if (t.id === 'r-slug') { restoreData.slug = t.value; return; }
  if (t.id === 'r-token') { restoreData.token = t.value; return; }
  if (d.eo && edit && edit.type === 'order') { edit.data[d.eo] = t.value; return; }
  if (d.es && edit && edit.type === 'shop') { edit.data[d.es] = t.value; return; }
  if (d.epr && edit && edit.type === 'price') { edit.data[d.epr] = t.value; return; }
  if (d.esvc !== undefined && edit && edit.type === 'service') { edit.name = t.value; return; }
  if (d.eupi && edit && edit.type === 'upi') { edit.data[d.eupi] = t.value; return; }
  if (d.eprn && edit && edit.type === 'printer') { edit.data[d.eprn] = t.value; return; }
  if (d.o && t.tagName !== 'SELECT') { o[d.o] = t.value; saveDraft(); updateTotal(); return; }
  if (d.p !== undefined) { cFiles[+d.p].pages = Math.max(1, Math.min(500, parseInt(t.value) || 1)); updateTotal(); return; }
  if (d.ref !== undefined) { /* handled by button */ }
});
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => { e.preventDefault(); if (isCustomerRoute && view !== 'x') { /* allow on customer */ } if (isCustomerRoute) addFiles(e.dataTransfer.files); });
document.addEventListener('pointerdown', e => { const b = e.target.closest('button'); if (!b) return; const r = b.getBoundingClientRect(); const s = document.createElement('span'); s.className = 'rip'; s.style.left = e.clientX - r.left + 'px'; s.style.top = e.clientY - r.top + 'px'; b.append(s); setTimeout(() => s.remove(), 500); });
window.addEventListener('beforeunload', e => { if (edit) { e.preventDefault(); e.returnValue = ''; } });

if (isCustomerRoute) loadCustomer();
else if (admin) loadAdmin();
else draw();
