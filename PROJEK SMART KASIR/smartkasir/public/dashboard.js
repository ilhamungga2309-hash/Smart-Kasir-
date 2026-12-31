'use strict';
/* Dashboard: semua angka dihitung server dari transaksi asli */
async function loadDashboard() {
  const range = $('#d-range'), date = $('#d-date');
  date.value ||= todayStr();
  range.onchange = date.onchange = loadDashboard;
  let r;
  try { r = await api(`/dashboard?range=${range.value}&date=${date.value}`); }
  catch (e) { return toast(e.message); }

  const card = (label, value, note = '') =>
    `<div class="card stat"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`;
  const list = (title, rows) =>
    `<div class="card"><h3>${title}</h3>${rows.map(([a, b]) => `<div class="row"><span>${a}</span><b>${b}</b></div>`).join('') || '<p class="muted">Belum ada data.</p>'}</div>`;

  const groups = new Map();
  for (const d of r.byDay) {
    const key = range.value === 'year' ? d.day.slice(0, 7) : d.day.slice(5);
    groups.set(key, (groups.get(key) || 0) + d.total);
  }
  const max = Math.max(1, ...groups.values());
  const chart = [...groups].map(([k, v]) =>
    `<div class="col" title="${rp(v)}"><i style="height:${(v / max) * 140}px"></i><small>${k}</small></div>`).join('');
  const diff = r.previous ? Math.round(((r.revenue - r.previous) / r.previous) * 100) : null;

  $('#d-body').innerHTML = `
    <div class="stats">
      ${card('Omzet', rp(r.revenue), diff === null ? 'Belum ada pembanding' : `${diff >= 0 ? '▲' : '▼'} ${Math.abs(diff)}% dari periode lalu (${rp(r.previous)})`)}
      ${card('Transaksi', r.transactions, `${r.itemsSold} barang terjual`)}
      ${card('Keuntungan kotor', rp(r.profit), r.noCost ? `${r.noCost} baris tanpa harga beli tidak dihitung` : 'Tanpa PPN, setelah diskon')}
      ${card('Produk aktif', r.products, `${r.lowStock.length} hampir habis`)}
    </div>
    <div class="card"><h3>Grafik penjualan</h3><div class="chart">${chart || '<p class="muted">Belum ada transaksi.</p>'}</div></div>
    <div class="stats wide">
      ${list('Produk terlaris', r.topProducts.map((p) => [esc(p.name), p.qty]))}
      ${list('Stok menipis', r.lowStock.map((p) => [esc(p.name), p.stock]))}
      ${list('Metode pembayaran', Object.entries(r.byMethod).filter(([, v]) => v.count).map(([k, v]) => [`${METHOD[k]} (${v.count})`, rp(v.total)]))}
      ${list('Transaksi terbaru', r.recent.map((t) => [`${esc(t.number)} · ${esc(t.cashier.name)}`, rp(t.total)]))}
    </div>`;
}
// Segarkan tiap 30 detik selama dashboard terbuka
setInterval(() => {
  const tab = document.querySelector('#tab-dashboard');
  if (tab && !tab.classList.contains('hidden') && !document.querySelector('#view-app').classList.contains('hidden')) loadDashboard();
}, 30000);
