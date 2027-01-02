'use strict';
/* Smartkasir - front end (vanilla JS, tanpa library) */

/* ------------------------------ Util ------------------------------ */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const rp = (n) => 'Rp ' + new Intl.NumberFormat('id-ID').format(Math.round(n || 0));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayStr = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const daysAgoStr = (n) => new Date(Date.now() - n * 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const METHOD = { cash: 'Tunai', qris: 'QRIS', debit: 'Debit' };
const fmtDT = (iso) => new Date(iso).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' });

let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

/* ------------------------------ API ------------------------------ */
let token = localStorage.getItem('sk_token') || '';
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  let data = {};
  try { data = await res.json(); } catch { /* kosong */ }
  if (res.status === 401 && path !== '/login') { showLogin(); throw new Error(data.error || 'Sesi berakhir.'); }
  if (!res.ok) throw new Error(data.error || 'Terjadi kesalahan.');
  return data;
}

/* ------------------------------ State ------------------------------ */
const S = {
  user: null, settings: {}, products: [],
  cart: new Map(),            // productId -> qty
  category: 'Semua', query: '',
  method: 'cash'
};

/* ------------------------------ Modal ------------------------------ */
function openModal(html) { $('#modal-body').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); $('#modal-body').innerHTML = ''; }
$('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeModal(); });

/* ------------------------------ Login ------------------------------ */
function showLogin() {
  token = ''; localStorage.removeItem('sk_token');
  $('#view-app').classList.add('hidden'); $('#view-login').classList.remove('hidden');
  $('#login-pass').value = ''; $('#login-user').focus();
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-error').textContent = '';
  try {
    const r = await api('/login', { method: 'POST', body: { username: $('#login-user').value, password: $('#login-pass').value } });
    token = r.token; localStorage.setItem('sk_token', token);
    await boot();
  } catch (err) { $('#login-error').textContent = err.message; }
});

$('#btn-logout').addEventListener('click', async () => {
  try { await api('/logout', { method: 'POST' }); } catch { /* abaikan */ }
  S.cart.clear(); showLogin();
});

async function boot() {
  const me = await api('/me');
  S.user = me.user; S.settings = me.settings;
  $('#me-name').textContent = S.user.name; $('#me-role').textContent = S.user.role;
  $$('[data-admin]').forEach((el) => el.classList.toggle('hidden', S.user.role !== 'admin'));
  $('#view-login').classList.add('hidden'); $('#view-app').classList.remove('hidden');
  $('#auto-print').checked = localStorage.getItem('sk_autoprint') !== '0';
  await loadProducts();
  switchTab('pos');
}

/* ------------------------------ Navigasi ------------------------------ */
function switchTab(name) {
  // Sinkronkan status visual dan aksesibilitas pada menu navigasi.
  $$('#nav button[data-tab]').forEach((button) => {
    const isActive = button.dataset.tab === name;
    button.classList.toggle('active', isActive);
    if (isActive) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });

  // Hanya tampilkan halaman yang dipilih.
  $$('.tab').forEach((tab) => {
    const isActive = tab.id === 'tab-' + name;
    tab.classList.toggle('hidden', !isActive);
    if (isActive) {
      tab.classList.remove('tab-enter');
      // Memicu ulang animasi ketika pengguna memilih menu yang sama.
      void tab.offsetWidth;
      tab.classList.add('tab-enter');
    } else {
      tab.classList.remove('tab-enter');
    }
  });

  if (name === 'pos') { renderPos(); $('#pos-search').focus(); }
  if (name === 'history') loadHistory();
  if (name === 'products') loadAdminProducts();
  if (name === 'reports') loadReport();
  if (name === 'settings') loadSettings();
}
$('#nav').addEventListener('click', (e) => { const b = e.target.closest('button[data-tab]'); if (b) switchTab(b.dataset.tab); });

async function loadProducts() { S.products = await api('/products'); }

/* ------------------------------ KASIR ------------------------------ */
function visibleProducts() {
  const q = S.query.trim().toLowerCase();
  return S.products.filter((p) =>
    (S.category === 'Semua' || p.category === S.category) &&
    (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)));
}

function renderPos() {
  const cats = ['Semua', ...new Set(S.products.map((p) => p.category))];
  $('#pos-cats').innerHTML = cats.map((c) => `<button class="chip ${c === S.category ? 'active' : ''}" data-c="${esc(c)}">${esc(c)}</button>`).join('');
  renderGrid(); renderCart();
}

function renderGrid() {
  const list = visibleProducts();
  $('#pos-grid').innerHTML = list.length ? list.map((p) => {
    const inCart = S.cart.get(p.id) || 0;
    const left = p.stock - inCart;
    return `<button class="prod" data-id="${p.id}" ${left <= 0 ? 'disabled' : ''}>
      <span class="n">${esc(p.name)}</span><span class="s">${esc(p.sku)}</span>
      <span class="p">${rp(p.price)}</span>
      <span class="st ${left <= 5 ? 'low' : ''}">${left <= 0 ? 'Stok habis' : 'Stok ' + left}</span></button>`;
  }).join('') : '<p class="empty">Produk tidak ditemukan.</p>';
}

$('#pos-cats').addEventListener('click', (e) => {
  const c = e.target.closest('.chip'); if (!c) return;
  S.category = c.dataset.c; renderPos();
});
$('#pos-grid').addEventListener('click', (e) => { const b = e.target.closest('.prod'); if (b) addToCart(b.dataset.id); });
$('#pos-search').addEventListener('input', (e) => { S.query = e.target.value; renderGrid(); });
$('#pos-search').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const q = S.query.trim().toLowerCase(); if (!q) return;
  const exact = S.products.find((p) => p.sku.toLowerCase() === q);
  const list = visibleProducts();
  const target = exact || (list.length === 1 ? list[0] : null);
  if (target) { addToCart(target.id); S.query = ''; e.target.value = ''; renderGrid(); }
  else toast(list.length ? 'Pilih salah satu produk dari daftar.' : 'Produk tidak ditemukan.');
});

function addToCart(id, n = 1) {
  const p = S.products.find((x) => x.id === id); if (!p) return;
  const cur = S.cart.get(id) || 0;
  if (cur + n > p.stock) { toast(`Stok ${p.name} hanya ${p.stock}.`); return; }
  S.cart.set(id, cur + n);
  renderGrid(); renderCart();
}
function setQty(id, qty) {
  const p = S.products.find((x) => x.id === id); if (!p) return;
  qty = Math.floor(Number(qty));
  if (!(qty >= 1)) { S.cart.delete(id); }
  else if (qty > p.stock) { S.cart.set(id, p.stock); toast(`Stok ${p.name} hanya ${p.stock}.`); }
  else S.cart.set(id, qty);
  renderGrid(); renderCart();
}

/* Perhitungan (sama dengan server; server tetap menjadi acuan akhir) */
function calc() {
  let subtotal = 0;
  for (const [id, qty] of S.cart) { const p = S.products.find((x) => x.id === id); if (p) subtotal += p.price * qty; }
  const type = $('#disc-type').value; const val = Number($('#disc-value').value) || 0;
  let discount = 0;
  if (type === 'percent') discount = Math.round(subtotal * Math.min(Math.max(val, 0), 100) / 100);
  if (type === 'amount') discount = Math.max(val, 0);
  const invalidDisc = discount > subtotal;
  if (invalidDisc) discount = subtotal;
  const rate = Number(S.settings.taxRate) || 0;
  const tax = Math.round(((subtotal - discount) * rate) / 100);
  return { subtotal, discount, tax, total: subtotal - discount + tax, rate, invalidDisc };
}

function renderCart() {
  const box = $('#cart-items');
  if (!S.cart.size) box.innerHTML = '<p class="empty">Belum ada barang.<br>Pilih produk atau scan SKU.</p>';
  else box.innerHTML = [...S.cart].map(([id, qty]) => {
    const p = S.products.find((x) => x.id === id);
    return `<div class="line" data-id="${id}">
      <div><div class="nm">${esc(p.name)}</div><div class="sub">${rp(p.price)} × ${qty}</div></div>
      <div class="tt">${rp(p.price * qty)}</div>
      <div class="qty"><button data-a="dec" aria-label="Kurangi">−</button><input type="number" min="1" value="${qty}" data-a="set" aria-label="Jumlah"><button data-a="inc" aria-label="Tambah">+</button></div>
      <button class="rm" data-a="rm">Hapus</button></div>`;
  }).join('');
  updateTotals();
}

function updateTotals() {
  const c = calc();
  $('#sum-sub').textContent = rp(c.subtotal);
  $('#sum-disc').textContent = '- ' + rp(c.discount);
  $('#sum-tax-label').textContent = `PPN ${c.rate}%`;
  $('#sum-tax').textContent = rp(c.tax);
  $('#sum-total').textContent = rp(c.total);

  // Tombol cepat uang tunai
  const quick = [c.total, ...[20000, 50000, 100000, 200000].filter((v) => v > c.total)].slice(0, 4);
  $('#quick').innerHTML = c.total > 0 ? quick.map((v, i) => `<button data-v="${v}">${i === 0 ? 'Uang pas' : rp(v)}</button>`).join('') : '';

  const paid = Number($('#paid').value) || 0;
  const cash = S.method === 'cash';
  const change = paid - c.total;
  $('#change').textContent = cash ? rp(Math.max(change, 0)) : '-';
  $('.change').classList.toggle('short', cash && paid > 0 && change < 0);
  $('#cash-box').classList.toggle('hidden', !cash);
  $('#btn-pay').disabled = !S.cart.size || c.invalidDisc || (cash && paid < c.total);
  $('#pay-error').textContent = c.invalidDisc ? 'Diskon melebihi subtotal (disesuaikan).' : '';
}

$('#cart-items').addEventListener('click', (e) => {
  const a = e.target.dataset.a; if (!a) return;
  const id = e.target.closest('.line').dataset.id;
  if (a === 'inc') addToCart(id);
  if (a === 'dec') setQty(id, (S.cart.get(id) || 0) - 1);
  if (a === 'rm') setQty(id, 0);
});
$('#cart-items').addEventListener('change', (e) => { if (e.target.dataset.a === 'set') setQty(e.target.closest('.line').dataset.id, e.target.value); });
$('#cart-clear').addEventListener('click', () => { S.cart.clear(); renderGrid(); renderCart(); });

$('#disc-type').addEventListener('change', (e) => {
  const none = e.target.value === 'none';
  $('#disc-value').disabled = none; if (none) $('#disc-value').value = '';
  updateTotals();
});
$('#disc-value').addEventListener('input', updateTotals);
$('#paid').addEventListener('input', updateTotals);
$('#quick').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { $('#paid').value = b.dataset.v; updateTotals(); } });
$('#methods').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  S.method = b.dataset.m;
  $$('#methods button').forEach((x) => x.classList.toggle('active', x === b));
  updateTotals();
});
$('#auto-print').addEventListener('change', (e) => localStorage.setItem('sk_autoprint', e.target.checked ? '1' : '0'));

let paying = false;
async function pay() {
  if (paying || $('#btn-pay').disabled) return;
  paying = true; $('#btn-pay').disabled = true; $('#pay-error').textContent = '';
  const type = $('#disc-type').value;
  try {
    const trx = await api('/transactions', {
      method: 'POST',
      body: {
        items: [...S.cart].map(([productId, qty]) => ({ productId, qty })),
        discount: type === 'none' ? undefined : { type, value: Number($('#disc-value').value) || 0 },
        payment: { method: S.method, paid: S.method === 'cash' ? Number($('#paid').value) : undefined }
      }
    });
    S.cart.clear(); $('#paid').value = ''; $('#disc-type').value = 'none'; $('#disc-value').value = ''; $('#disc-value').disabled = true;
    await loadProducts(); renderPos();
    showReceipt(trx, true);
  } catch (err) {
    $('#pay-error').textContent = err.message;
    await loadProducts().catch(() => {}); renderGrid();
  } finally { paying = false; updateTotals(); }
}
$('#btn-pay').addEventListener('click', pay);

/* ------------------------------ STRUK ------------------------------ */
function receiptHtml(t) {
  const s = S.settings;
  const items = t.items.map((i) => `<div class="item"><div class="nm">${esc(i.name)}</div>
    <div class="row"><span>${i.qty} x ${new Intl.NumberFormat('id-ID').format(i.price)}</span><span>${new Intl.NumberFormat('id-ID').format(i.total)}</span></div></div>`).join('');
  const line = (l, v, cls = '') => `<div class="row ${cls}"><span>${l}</span><span>${v}</span></div>`;
  return `<div class="receipt">
    <div class="c b">${esc(s.storeName)}</div>
    <div class="c">${esc(s.address)}</div>${s.phone ? `<div class="c">Telp ${esc(s.phone)}</div>` : ''}
    <hr>
    ${line('No', esc(t.number))}${line('Tanggal', fmtDT(t.createdAt))}${line('Kasir', esc(t.cashier.name))}
    <hr>${items}<hr>
    ${line('Subtotal', rp(t.subtotal))}
    ${t.discount ? line('Diskon' + (t.discountInfo && t.discountInfo !== 'Nominal' ? ` (${esc(t.discountInfo)})` : ''), '-' + rp(t.discount)) : ''}
    ${t.tax ? line(`PPN ${t.taxRate}%`, rp(t.tax)) : ''}
    ${line('TOTAL', rp(t.total), 'b')}
    <hr>
    ${line(METHOD[t.payment.method], rp(t.payment.paid))}
    ${t.payment.method === 'cash' ? line('Kembali', rp(t.payment.change)) : ''}
    <hr><div class="c">${esc(s.footer)}</div></div>`;
}

function printReceipt(t) {
  $('#print-area').innerHTML = receiptHtml(t);
  window.print();
}

function showReceipt(t, fresh = false) {
  openModal(`<h3>${fresh ? '✅ Pembayaran berhasil' : 'Detail transaksi'}</h3>
    <div class="receipt-preview">${receiptHtml(t)}</div>
    <div class="modal-actions">
      <button class="btn" id="m-close">Tutup</button>
      <button class="btn primary" id="m-print">🖨️ Cetak struk</button>
    </div>`);
  $('#m-close').onclick = closeModal;
  $('#m-print').onclick = () => printReceipt(t);
  $('#m-print').focus();
  if (fresh && $('#auto-print').checked) setTimeout(() => printReceipt(t), 150);
}

/* ------------------------------ RIWAYAT ------------------------------ */
async function loadHistory() {
  if (!$('#h-from').value) { $('#h-from').value = todayStr(); $('#h-to').value = todayStr(); }
  try {
    const list = await api(`/transactions?from=${$('#h-from').value}&to=${$('#h-to').value}`);
    const total = list.reduce((s, t) => s + t.total, 0);
    $('#h-body').innerHTML = list.length ? list.map((t) => `<tr>
      <td><strong>${esc(t.number)}</strong></td><td>${fmtDT(t.createdAt)}</td><td>${esc(t.cashier.name)}</td>
      <td><span class="tag">${METHOD[t.payment.method]}</span></td><td class="r">${rp(t.total)}</td>
      <td class="act"><button class="btn small" data-id="${t.id}">Lihat / Cetak</button></td></tr>`).join('')
      + `<tr><td colspan="4"><strong>${list.length} transaksi</strong></td><td class="r"><strong>${rp(total)}</strong></td><td></td></tr>`
      : '<tr><td colspan="6" class="empty">Belum ada transaksi pada rentang ini.</td></tr>';
    window._hist = list;
  } catch (err) { toast(err.message); }
}
$('#h-load').addEventListener('click', loadHistory);
$('#h-body').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-id]'); if (!b) return;
  const t = (window._hist || []).find((x) => x.id === b.dataset.id); if (t) showReceipt(t);
});

/* ------------------------------ PRODUK ------------------------------ */
let adminProducts = [];
async function loadAdminProducts() {
  adminProducts = await api('/products?all=1');
  renderAdminProducts();
}
function renderAdminProducts() {
  const q = $('#p-search').value.trim().toLowerCase();
  const list = adminProducts.filter((p) => p.active && (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)));
  $('#p-body').innerHTML = list.length ? list.map((p) => `<tr>
    <td><code>${esc(p.sku)}</code></td><td><strong>${esc(p.name)}</strong></td><td>${esc(p.category)}</td>
    <td class="r">${rp(p.price)}</td>
    <td class="r"><span class="tag ${p.stock <= 10 ? 'warn' : ''}">${p.stock}</span></td>
    <td class="act"><button class="btn small" data-a="edit" data-id="${p.id}">Ubah</button>
      <button class="btn small danger" data-a="del" data-id="${p.id}">Hapus</button></td></tr>`).join('')
    : '<tr><td colspan="6" class="empty">Belum ada produk.</td></tr>';
}
$('#p-search').addEventListener('input', renderAdminProducts);
$('#p-add').addEventListener('click', () => productForm());
$('#p-body').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-a]'); if (!b) return;
  const p = adminProducts.find((x) => x.id === b.dataset.id);
  if (b.dataset.a === 'edit') productForm(p);
  if (b.dataset.a === 'del' && confirm(`Hapus produk "${p.name}"? Riwayat transaksi lama tetap tersimpan.`)) {
    try { await api('/products/' + p.id, { method: 'DELETE' }); toast('Produk dihapus.'); await loadAdminProducts(); await loadProducts(); }
    catch (err) { toast(err.message); }
  }
});

function productForm(p) {
  const v = p || { sku: '', name: '', category: '', price: '', stock: '' };
  openModal(`<h3>${p ? 'Ubah produk' : 'Tambah produk'}</h3>
    <form id="pf" class="form">
      <div class="grid2"><label>SKU / Barcode<input name="sku" value="${esc(v.sku)}" required></label>
      <label>Kategori<input name="category" value="${esc(v.category)}" list="cat-list" placeholder="Umum"></label></div>
      <datalist id="cat-list">${[...new Set(adminProducts.map((x) => x.category))].map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <label>Nama produk<input name="name" value="${esc(v.name)}" required></label>
      <div class="grid2"><label>Harga (Rp)<input name="price" type="number" min="0" step="1" value="${v.price}" required></label>
      <label>Stok<input name="stock" type="number" min="0" step="1" value="${v.stock}" required></label></div>
      <p id="pf-err" class="error"></p>
      <div class="modal-actions"><button type="button" class="btn" id="pf-cancel">Batal</button><button class="btn primary">Simpan</button></div>
    </form>`);
  $('#pf-cancel').onclick = closeModal;
  $('#pf input[name=sku]').focus();
  $('#pf').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const body = { ...f, price: Number(f.price), stock: Number(f.stock) };
    try {
      await api(p ? '/products/' + p.id : '/products', { method: p ? 'PUT' : 'POST', body });
      closeModal(); toast('Produk disimpan.'); await loadAdminProducts(); await loadProducts();
    } catch (err) { $('#pf-err').textContent = err.message; }
  };
}

/* ------------------------------ LAPORAN ------------------------------ */
async function loadReport() {
  if (!$('#r-from').value) { $('#r-from').value = daysAgoStr(6); $('#r-to').value = todayStr(); }
  try {
    const r = await api(`/reports/summary?from=${$('#r-from').value}&to=${$('#r-to').value}`);
    const kpi = (l, v) => `<div class="kpi"><small>${l}</small><strong>${v}</strong></div>`;
    $('#r-kpis').innerHTML = kpi('Omzet', rp(r.revenue)) + kpi('Transaksi', r.transactions) + kpi('Rata-rata / transaksi', rp(r.average))
      + kpi('Barang terjual', r.itemsSold) + kpi('Total diskon', rp(r.discounts)) + kpi('PPN terkumpul', rp(r.taxes));

    const max = Math.max(1, ...r.byDay.map((d) => d.total));
    $('#r-chart').innerHTML = r.byDay.length ? r.byDay.map((d) => `<div class="bar" title="${d.count} transaksi">
      <em>${d.total >= 1e6 ? (d.total / 1e6).toFixed(1) + ' jt' : Math.round(d.total / 1000) + ' rb'}</em>
      <i style="height:${Math.max(2, (d.total / max) * 140)}px"></i><span>${d.day.slice(8)}/${d.day.slice(5, 7)}</span></div>`).join('')
      : '<p class="empty">Belum ada penjualan.</p>';

    $('#r-methods').innerHTML = Object.entries(r.byMethod).map(([m, v]) =>
      `<div class="rowline"><span>${METHOD[m]} <span class="muted">(${v.count}×)</span></span><strong>${rp(v.total)}</strong></div>`).join('');
    $('#r-top').innerHTML = r.topProducts.length ? r.topProducts.map((p, i) =>
      `<div class="rowline"><span>${i + 1}. ${esc(p.name)}</span><span><strong>${p.qty}</strong> <span class="muted">· ${rp(p.total)}</span></span></div>`).join('')
      : '<p class="empty">Belum ada data.</p>';
    $('#r-low').innerHTML = r.lowStock.length ? r.lowStock.map((p) =>
      `<div class="rowline"><span>${esc(p.name)} <code>${esc(p.sku)}</code></span><span class="tag warn">${p.stock}</span></div>`).join('')
      : '<p class="empty">Semua stok aman 👍</p>';
  } catch (err) { toast(err.message); }
}
$('#r-load').addEventListener('click', loadReport);

/* ------------------------------ PENGATURAN ------------------------------ */
async function loadSettings() {
  const f = $('#s-form'); const s = S.settings;
  for (const k of ['storeName', 'address', 'phone', 'taxRate', 'footer']) f.elements[k].value = s[k] ?? '';
  $('#s-msg').textContent = '';
  renderUsers();
}
$('#s-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  try {
    S.settings = await api('/settings', { method: 'PUT', body: { ...f, taxRate: Number(f.taxRate) } });
    $('#s-msg').textContent = 'Pengaturan tersimpan.';
  } catch (err) { $('#s-msg').textContent = err.message; }
});

async function renderUsers() {
  try {
    const users = await api('/users');
    $('#u-list').innerHTML = users.map((u) => `<div class="user"><span><strong>${esc(u.name)}</strong>
      <span class="muted">@${esc(u.username)}</span> <span class="tag">${esc(u.role)}</span></span>
      ${u.id === S.user.id ? '<span class="muted">(Anda)</span>' : `<button class="btn small danger" data-id="${u.id}">Hapus</button>`}</div>`).join('');
  } catch (err) { toast(err.message); }
}
$('#u-list').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-id]'); if (!b || !confirm('Hapus pengguna ini?')) return;
  try { await api('/users/' + b.dataset.id, { method: 'DELETE' }); renderUsers(); } catch (err) { toast(err.message); }
});
$('#u-form').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#u-msg').textContent = '';
  try {
    await api('/users', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
    e.target.reset(); toast('Pengguna ditambahkan.'); renderUsers();
  } catch (err) { $('#u-msg').textContent = err.message; }
});

/* ------------------------------ Pintasan keyboard ------------------------------ */
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
  if (!S.user || $('#tab-pos').classList.contains('hidden')) return;
  if (e.key === 'F2') { e.preventDefault(); $('#pos-search').focus(); $('#pos-search').select(); }
  if (e.key === 'F9') { e.preventDefault(); pay(); }
});

/* ------------------------------ Mulai ------------------------------ */
(async () => {
  if (!token) return showLogin();
  try { await boot(); } catch { showLogin(); }
})();
