'use strict';
/**
 * Smartkasir - server (Node.js murni, tanpa dependensi).
 * Menyediakan REST API + melayani front end dari folder /public.
 * Data disimpan di data/db.json (ditulis atomik).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const TZ_OFFSET_HOURS = Number(process.env.TZ_OFFSET_HOURS ?? 7); // WIB
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_BODY = 1024 * 1024;

/* ------------------------------ Util ------------------------------ */
const hashPassword = (password, salt = crypto.randomBytes(16).toString('hex')) =>
  `${salt}:${crypto.scryptSync(password, salt, 32).toString('hex')}`;

const verifyPassword = (password, stored) => {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(password, salt, 32);
  const real = Buffer.from(hash, 'hex');
  return real.length === test.length && crypto.timingSafeEqual(real, test);
};

const dayKey = (ts = Date.now()) =>
  new Date(ts + TZ_OFFSET_HOURS * 3600 * 1000).toISOString().slice(0, 10);

const uid = () => crypto.randomBytes(6).toString('hex');
const isInt = (n) => Number.isInteger(n);
const clean = (s, max = 120) => String(s ?? '').trim().slice(0, max);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/* ---------------------------- Database ---------------------------- */
function seed() {
  const p = (sku, name, category, price, stock) =>
    ({ id: uid(), sku, name, category, price, stock, active: true });
  return {
    settings: {
      storeName: 'Toko Smartkasir',
      address: 'Jl. Contoh No. 123, Bandar Lampung',
      phone: '0721-000000',
      taxRate: 11,
      footer: 'Terima kasih sudah berbelanja!'
    },
    users: [
      { id: uid(), username: 'admin', name: 'Administrator', role: 'admin', password: hashPassword('admin123') },
      { id: uid(), username: 'kasir', name: 'Kasir 1', role: 'kasir', password: hashPassword('kasir123') }
    ],
    products: [
      p('MIE001', 'Indomie Goreng', 'Makanan', 3500, 120),
      p('MIE002', 'Mie Sedaap Soto', 'Makanan', 3300, 90),
      p('BER001', 'Beras Premium 5kg', 'Sembako', 72000, 25),
      p('MYK001', 'Minyak Goreng 1L', 'Sembako', 18500, 40),
      p('GUL001', 'Gula Pasir 1kg', 'Sembako', 17500, 35),
      p('TEH001', 'Teh Botol 450ml', 'Minuman', 5000, 60),
      p('AQU001', 'Air Mineral 600ml', 'Minuman', 3500, 150),
      p('KOP001', 'Kopi Sachet', 'Minuman', 2000, 200),
      p('SBN001', 'Sabun Mandi', 'Kebersihan', 4500, 70),
      p('SMP001', 'Shampoo Sachet', 'Kebersihan', 1000, 300),
      p('ROT001', 'Roti Tawar', 'Makanan', 16000, 12),
      p('TLR001', 'Telur Ayam 1kg', 'Sembako', 29000, 8)
    ],
    transactions: []
  };
}

let db;
function loadDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } else {
    db = seed();
    saveDb();
    console.log('Database baru dibuat dengan data contoh.');
  }
}
function saveDb() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

/* ---------------------------- Sesi & auth ---------------------------- */
const sessions = new Map(); // token -> { userId, exp }
const loginAttempts = new Map(); // ip -> { n, reset }

function publicUser(u) { return { id: u.id, username: u.username, name: u.name, role: u.role }; }

function authenticate(req) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (!m) throw new HttpError(401, 'Silakan login terlebih dahulu.');
  const s = sessions.get(m[1]);
  if (!s || s.exp < Date.now()) { sessions.delete(m[1]); throw new HttpError(401, 'Sesi berakhir, silakan login ulang.'); }
  const user = db.users.find((u) => u.id === s.userId);
  if (!user) throw new HttpError(401, 'Pengguna tidak ditemukan.');
  s.exp = Date.now() + SESSION_TTL_MS;
  return { user, token: m[1] };
}
const requireAdmin = (user) => { if (user.role !== 'admin') throw new HttpError(403, 'Hanya admin yang boleh melakukan ini.'); };

/* ---------------------------- Logika bisnis ---------------------------- */
function validateProduct(body, existingId) {
  const sku = clean(body.sku, 40).toUpperCase();
  const name = clean(body.name, 100);
  const category = clean(body.category, 40) || 'Umum';
  const price = Number(body.price);
  const stock = Number(body.stock);
  if (!sku) throw new HttpError(400, 'SKU wajib diisi.');
  if (!name) throw new HttpError(400, 'Nama produk wajib diisi.');
  if (!isInt(price) || price < 0) throw new HttpError(400, 'Harga harus bilangan bulat >= 0.');
  if (!isInt(stock) || stock < 0) throw new HttpError(400, 'Stok harus bilangan bulat >= 0.');
  if (db.products.some((p) => p.sku === sku && p.id !== existingId)) throw new HttpError(400, `SKU ${sku} sudah dipakai.`);
  const out = { sku, name, category, price, stock };
  if (body.cost !== undefined && body.cost !== '') {
    out.cost = Number(body.cost);
    if (!isInt(out.cost) || out.cost < 0) throw new HttpError(400, 'Harga beli harus bilangan bulat >= 0.');
  }
  return out;
}

function createTransaction(user, body) {
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!rawItems.length) throw new HttpError(400, 'Keranjang masih kosong.');

  // Gabungkan baris dengan produk yang sama
  const qtyById = new Map();
  for (const it of rawItems) {
    const qty = Number(it.qty);
    if (!isInt(qty) || qty < 1) throw new HttpError(400, 'Jumlah barang tidak valid.');
    qtyById.set(it.productId, (qtyById.get(it.productId) || 0) + qty);
  }

  const items = [];
  let subtotal = 0;
  for (const [productId, qty] of qtyById) {
    const prod = db.products.find((p) => p.id === productId && p.active);
    if (!prod) throw new HttpError(400, 'Ada produk yang tidak ditemukan.');
    if (prod.stock < qty) throw new HttpError(400, `Stok ${prod.name} tidak cukup (sisa ${prod.stock}).`);
    const lineTotal = prod.price * qty;
    subtotal += lineTotal;
    items.push({ productId: prod.id, sku: prod.sku, name: prod.name, price: prod.price, cost: prod.cost || 0, qty, total: lineTotal });
  }

  // Diskon
  const d = body.discount || {};
  let discount = 0;
  if (d.type === 'percent') {
    const v = Number(d.value);
    if (!(v >= 0 && v <= 100)) throw new HttpError(400, 'Diskon persen harus 0-100.');
    discount = Math.round((subtotal * v) / 100);
  } else if (d.type === 'amount') {
    const v = Number(d.value);
    if (!isInt(v) || v < 0) throw new HttpError(400, 'Diskon nominal tidak valid.');
    discount = v;
  }
  if (discount > subtotal) throw new HttpError(400, 'Diskon melebihi subtotal.');

  // PPN (harga belum termasuk pajak)
  const taxRate = Number(db.settings.taxRate) || 0;
  const taxable = subtotal - discount;
  const tax = Math.round((taxable * taxRate) / 100);
  const total = taxable + tax;

  // Pembayaran
  const pay = body.payment || {};
  const method = ['cash', 'qris', 'debit'].includes(pay.method) ? pay.method : null;
  if (!method) throw new HttpError(400, 'Metode pembayaran tidak valid.');
  let paid = total;
  if (method === 'cash') {
    paid = Number(pay.paid);
    if (!isInt(paid) || paid < total) throw new HttpError(400, 'Uang yang dibayarkan kurang dari total.');
  }
  const change = paid - total;

  // Semua valid -> kurangi stok & simpan
  for (const it of items) db.products.find((p) => p.id === it.productId).stock -= it.qty;

  const now = Date.now();
  const day = dayKey(now);
  const seq = db.transactions.filter((t) => t.day === day).length + 1;
  const trx = {
    id: uid(),
    number: `INV-${day.replace(/-/g, '')}-${String(seq).padStart(4, '0')}`,
    createdAt: new Date(now).toISOString(),
    day,
    cashier: { id: user.id, name: user.name },
    items,
    subtotal,
    discount,
    discountInfo: d.type === 'percent' ? `${Number(d.value)}%` : d.type === 'amount' ? 'Nominal' : '',
    taxRate,
    tax,
    total,
    payment: { method, paid, change }
  };
  db.transactions.push(trx);
  saveDb();
  return trx;
}

function report(from, to) {
  const list = db.transactions.filter((t) => t.day >= from && t.day <= to);
  const revenue = list.reduce((s, t) => s + t.total, 0);
  const byDay = {};
  const byMethod = { cash: { count: 0, total: 0 }, qris: { count: 0, total: 0 }, debit: { count: 0, total: 0 } };
  const prodMap = new Map();
  let itemsSold = 0;
  for (const t of list) {
    byDay[t.day] = byDay[t.day] || { day: t.day, count: 0, total: 0 };
    byDay[t.day].count++;
    byDay[t.day].total += t.total;
    byMethod[t.payment.method].count++;
    byMethod[t.payment.method].total += t.total;
    for (const it of t.items) {
      itemsSold += it.qty;
      const row = prodMap.get(it.productId) || { name: it.name, qty: 0, total: 0 };
      row.qty += it.qty; row.total += it.total;
      prodMap.set(it.productId, row);
    }
  }
  return {
    from, to,
    transactions: list.length,
    revenue,
    average: list.length ? Math.round(revenue / list.length) : 0,
    itemsSold,
    discounts: list.reduce((s, t) => s + t.discount, 0),
    taxes: list.reduce((s, t) => s + t.tax, 0),
    byDay: Object.values(byDay).sort((a, b) => a.day.localeCompare(b.day)),
    byMethod,
    topProducts: [...prodMap.values()].sort((a, b) => b.qty - a.qty).slice(0, 8),
    lowStock: db.products.filter((p) => p.active && p.stock <= 10).sort((a, b) => a.stock - b.stock)
      .map((p) => ({ id: p.id, sku: p.sku, name: p.name, stock: p.stock }))
  };
}

const hideCost = (user, o) => user.role === 'admin' ? o
  : JSON.parse(JSON.stringify(o, (k, v) => (k === 'cost' ? undefined : v)));

function dashboard(range, date) {
  const d = new Date(date + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) throw new HttpError(400, 'Tanggal tidak valid.');
  const iso = (x) => x.toISOString().slice(0, 10);
  const utc = (y, m, n) => new Date(Date.UTC(y, m, n));
  const y = d.getUTCFullYear(), m = d.getUTCMonth(), n = d.getUTCDate(), w = (d.getUTCDay() + 6) % 7;
  const span = {
    day: [d, d, utc(y, m, n - 1), utc(y, m, n - 1)],
    week: [utc(y, m, n - w), utc(y, m, n - w + 6), utc(y, m, n - w - 7), utc(y, m, n - w - 1)],
    month: [utc(y, m, 1), utc(y, m + 1, 0), utc(y, m - 1, 1), utc(y, m, 0)],
    year: [utc(y, 0, 1), utc(y, 11, 31), utc(y - 1, 0, 1), utc(y - 1, 11, 31)]
  }[range];
  if (!span) throw new HttpError(400, 'Rentang tidak valid.');
  const [from, to, pFrom, pTo] = span.map(iso);
  const list = db.transactions.filter((t) => t.day >= from && t.day <= to);
  let profit = 0, noCost = 0;
  for (const t of list) {
    const known = t.items.filter((i) => i.cost > 0);
    noCost += t.items.length - known.length;
    const sales = known.reduce((s, i) => s + i.total, 0);
    const modal = known.reduce((s, i) => s + i.cost * i.qty, 0);
    profit += sales - modal - (t.subtotal ? (t.discount * sales) / t.subtotal : 0);
  }
  const base = report(from, to);
  return {
    ...base, profit: Math.round(profit), noCost,
    previous: report(pFrom, pTo).revenue,
    products: db.products.filter((p) => p.active).length,
    recent: list.slice(-6).reverse()
  };
}

/* ------------------------------ Router ------------------------------ */
const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler });
};

route('POST', '/api/login', (ctx) => {
  const ip = ctx.req.socket.remoteAddress || 'x';
  const rec = loginAttempts.get(ip);
  if (rec && rec.reset > Date.now() && rec.n >= 10) throw new HttpError(429, 'Terlalu banyak percobaan login. Coba lagi beberapa menit lagi.');
  const username = clean(ctx.body.username, 40).toLowerCase();
  const user = db.users.find((u) => u.username === username);
  if (!user || !verifyPassword(String(ctx.body.password || ''), user.password)) {
    const r = rec && rec.reset > Date.now() ? rec : { n: 0, reset: Date.now() + 10 * 60 * 1000 };
    r.n++; loginAttempts.set(ip, r);
    throw new HttpError(401, 'Username atau password salah.');
  }
  loginAttempts.delete(ip);
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { userId: user.id, exp: Date.now() + SESSION_TTL_MS });
  return { token, user: publicUser(user) };
});

route('POST', '/api/logout', (ctx) => { sessions.delete(ctx.auth.token); return { ok: true }; });
route('GET', '/api/me', (ctx) => ({ user: publicUser(ctx.auth.user), settings: db.settings }));

// Pengaturan toko
route('PUT', '/api/settings', (ctx) => {
  requireAdmin(ctx.auth.user);
  const b = ctx.body;
  const taxRate = Number(b.taxRate);
  if (!(taxRate >= 0 && taxRate <= 100)) throw new HttpError(400, 'Tarif PPN harus 0-100.');
  db.settings = {
    storeName: clean(b.storeName, 80) || 'Toko Smartkasir',
    address: clean(b.address, 160),
    phone: clean(b.phone, 40),
    taxRate,
    footer: clean(b.footer, 160)
  };
  saveDb();
  return db.settings;
});

// Produk
route('GET', '/api/products', (ctx) => {
  const all = ctx.url.searchParams.get('all') === '1' && ctx.auth.user.role === 'admin';
  return hideCost(ctx.auth.user, db.products.filter((p) => all || p.active));
});
route('POST', '/api/products', (ctx) => {
  requireAdmin(ctx.auth.user);
  const prod = { id: uid(), ...validateProduct(ctx.body), active: true };
  db.products.push(prod); saveDb();
  return prod;
});
route('PUT', '/api/products/:id', (ctx) => {
  requireAdmin(ctx.auth.user);
  const prod = db.products.find((p) => p.id === ctx.params.id);
  if (!prod) throw new HttpError(404, 'Produk tidak ditemukan.');
  Object.assign(prod, validateProduct(ctx.body, prod.id)); saveDb();
  return prod;
});
route('DELETE', '/api/products/:id', (ctx) => {
  requireAdmin(ctx.auth.user);
  const prod = db.products.find((p) => p.id === ctx.params.id);
  if (!prod) throw new HttpError(404, 'Produk tidak ditemukan.');
  // Arsipkan agar riwayat transaksi tetap utuh
  prod.active = false; saveDb();
  return { ok: true };
});

// Transaksi
route('POST', '/api/transactions', (ctx) => hideCost(ctx.auth.user, createTransaction(ctx.auth.user, ctx.body)));
route('GET', '/api/transactions', (ctx) => {
  const { user } = ctx.auth;
  const q = ctx.url.searchParams;
  const from = q.get('from') || dayKey();
  const to = q.get('to') || from;
  let list = db.transactions.filter((t) => t.day >= from && t.day <= to);
  if (user.role !== 'admin') list = list.filter((t) => t.cashier.id === user.id);
  return hideCost(user, list.slice().reverse().slice(0, 500));
});
route('GET', '/api/transactions/:id', (ctx) => {
  const t = db.transactions.find((x) => x.id === ctx.params.id);
  if (!t || (ctx.auth.user.role !== 'admin' && t.cashier.id !== ctx.auth.user.id)) throw new HttpError(404, 'Transaksi tidak ditemukan.');
  return hideCost(ctx.auth.user, t);
});

// Laporan (admin)
route('GET', '/api/reports/summary', (ctx) => {
  requireAdmin(ctx.auth.user);
  const q = ctx.url.searchParams;
  const to = q.get('to') || dayKey();
  const from = q.get('from') || dayKey(Date.now() - 6 * 86400000);
  return report(from, to);
});

route('GET', '/api/dashboard', (ctx) => {
  requireAdmin(ctx.auth.user);
  const q = ctx.url.searchParams;
  return dashboard(q.get('range') || 'day', q.get('date') || dayKey());
});

// Pengguna (admin)
route('GET', '/api/users', (ctx) => { requireAdmin(ctx.auth.user); return db.users.map(publicUser); });
route('POST', '/api/users', (ctx) => {
  requireAdmin(ctx.auth.user);
  const username = clean(ctx.body.username, 40).toLowerCase();
  const name = clean(ctx.body.name, 60);
  const role = ctx.body.role === 'admin' ? 'admin' : 'kasir';
  const password = String(ctx.body.password || '');
  if (!/^[a-z0-9_.-]{3,}$/.test(username)) throw new HttpError(400, 'Username minimal 3 karakter (huruf kecil/angka).');
  if (!name) throw new HttpError(400, 'Nama wajib diisi.');
  if (password.length < 6) throw new HttpError(400, 'Password minimal 6 karakter.');
  if (db.users.some((u) => u.username === username)) throw new HttpError(400, 'Username sudah dipakai.');
  const user = { id: uid(), username, name, role, password: hashPassword(password) };
  db.users.push(user); saveDb();
  return publicUser(user);
});
route('DELETE', '/api/users/:id', (ctx) => {
  requireAdmin(ctx.auth.user);
  if (ctx.params.id === ctx.auth.user.id) throw new HttpError(400, 'Tidak bisa menghapus akun sendiri.');
  const i = db.users.findIndex((u) => u.id === ctx.params.id);
  if (i < 0) throw new HttpError(404, 'Pengguna tidak ditemukan.');
  db.users.splice(i, 1); saveDb();
  for (const [t, s] of sessions) if (s.userId === ctx.params.id) sessions.delete(t);
  return { ok: true };
});

/* ----------------------------- HTTP server ----------------------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon'
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new HttpError(413, 'Data terlalu besar.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new HttpError(400, 'Format JSON tidak valid.')); }
    });
    req.on('error', reject);
  });
}

const send = (res, status, data, headers = {}) => {
  const body = typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...headers
  });
  res.end(body);
};

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, { error: 'Dilarang.' });
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, { error: 'Halaman tidak ditemukan.' });
    send(res, 200, buf, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Metode tidak diizinkan.');
      return serveStatic(req, res, url.pathname);
    }
    const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
    if (!r) {
      if (routes.some((x) => x.re.test(url.pathname))) throw new HttpError(405, 'Metode tidak diizinkan.');
      throw new HttpError(404, 'Endpoint tidak ditemukan.');
    }
    const m = r.re.exec(url.pathname);
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    const isLogin = url.pathname === '/api/login';
    const auth = isLogin ? null : authenticate(req);
    const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {};
    send(res, 200, await r.handler({ req, url, params, body, auth }));
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    console.error(e);
    send(res, 500, { error: 'Terjadi kesalahan pada server.' });
  }
});

loadDb();
server.listen(PORT, () => {
  console.log(`Smartkasir berjalan di http://localhost:${PORT}`);
  console.log('Login awal -> admin / admin123  |  kasir / kasir123 (segera ganti password!)');
});
