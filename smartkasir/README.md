# Smartkasir

Aplikasi kasir berbasis web yang membantu kasir **mencatat pembelian, menghitung total belanja, memproses pembayaran, dan mencetak struk secara otomatis**.

Full-stack Node.js **tanpa dependensi** (tidak perlu `npm install`): back end REST API + front end HTML/CSS/JS.

## Menjalankan

Syarat: Node.js 18 atau lebih baru.

```bash
cd smartkasir
node server.js          # atau: npm start
```

Buka http://localhost:3000

Akun awal (segera ganti/hapus setelah login pertama):

| Peran | Username | Password |
|-------|----------|----------|
| Admin | `admin`  | `admin123` |
| Kasir | `kasir`  | `kasir123` |

Opsi lewat environment variable: `PORT` (default 3000), `DATA_DIR` (default `./data`), `TZ_OFFSET_HOURS` (default 7 = WIB).

## Fitur

- **Kasir**: cari produk / scan SKU (Enter), keranjang, ubah jumlah, validasi stok.
- **Hitung otomatis**: subtotal, diskon (persen / nominal), PPN (tarif bisa diatur), total.
- **Pembayaran**: Tunai (dengan tombol uang pas & kembalian), QRIS, Debit.
- **Struk otomatis**: tampil setelah bayar dan langsung membuka dialog cetak (bisa dimatikan). Lebar struk 72 mm untuk printer thermal 80 mm.
- **Produk & stok** (admin): tambah / ubah / hapus, stok berkurang otomatis tiap transaksi.
- **Riwayat** transaksi + cetak ulang struk (kasir hanya melihat transaksinya sendiri).
- **Laporan** (admin): omzet, jumlah transaksi, grafik harian, metode bayar, produk terlaris, stok menipis.
- **Pengaturan** (admin): nama/alamat toko, PPN, catatan kaki struk, kelola pengguna.
- Pintasan: `F2` fokus ke pencarian, `F9` bayar.

## Struktur

```
server.js        API + server file statis (data tersimpan di data/db.json)
public/          index.html, style.css, app.js (front end)
data/db.json     dibuat otomatis saat pertama jalan
```

## Endpoint API (ringkas)

`POST /api/login` · `GET /api/me` · `GET|POST /api/products` · `PUT|DELETE /api/products/:id` ·
`POST /api/transactions` · `GET /api/transactions?from=&to=` · `GET /api/reports/summary` ·
`PUT /api/settings` · `GET|POST /api/users` · `DELETE /api/users/:id`

Semua perhitungan (total, diskon, PPN, kembalian, stok) divalidasi ulang di server, sehingga hasil akhir tidak bergantung pada browser.

## Catatan untuk produksi

- Ganti password bawaan, dan jalankan di belakang HTTPS (mis. Nginx/Caddy) bila diakses lewat internet.
- Database memakai file JSON — cocok untuk satu toko dengan beberapa kasir. Untuk volume besar, ganti lapisan penyimpanan di `server.js` dengan SQLite/PostgreSQL.
- Lakukan backup rutin folder `data/`.
