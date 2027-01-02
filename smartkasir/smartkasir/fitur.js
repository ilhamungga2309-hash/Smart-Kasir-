// Fitur tambahan Smartkasir (pasang SETELAH app.js)
(() => {
  'use strict';

  // 1. Ekspor tabel ke CSV (bisa dibuka di Excel)
  class EksporCSV {
    constructor(idTab, namaFile) {
      this.tab = document.getElementById(idTab);
      this.namaFile = namaFile;
    }

    pasang() {
      const tombol = document.createElement('button');
      tombol.type = 'button';
      tombol.className = 'btn';
      tombol.textContent = 'Ekspor CSV';
      tombol.addEventListener('click', () => this.unduh());
      this.tab.querySelector('.page-head .inline').append(tombol);
    }

    static format(teks) {
      let isi = teks.trim();
      if (/^[=+\-@]/.test(isi)) isi = "'" + isi; // cegah dibaca sebagai rumus Excel
      return '"' + isi.replace(/"/g, '""') + '"';
    }

    ambilData() {
      const judul = [...this.tab.querySelectorAll('thead th')];
      const dipakai = judul
        .map((th, i) => (th.textContent.trim() ? i : -1))
        .filter(i => i >= 0); // kolom tombol aksi dilewati

      const baris = [...this.tab.querySelectorAll('tbody tr')]
        .filter(tr => tr.cells.length === judul.length);

      if (!baris.length) return null;

      return [judul, ...baris.map(tr => [...tr.cells])]
        .map(sel => dipakai.map(i => EksporCSV.format(sel[i].textContent)).join(';'))
        .join('\r\n');
    }

    unduh() {
      const csv = this.ambilData();
      if (!csv) return alert('Belum ada data untuk diekspor.');

      const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `${this.namaFile}-${new Date().toLocaleDateString('sv-SE')}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
  }

  // 2. Jam dan tanggal berjalan di sidebar
  class JamDigital {
    constructor(wadah) {
      this.elemen = document.createElement('small');
      wadah.before(this.elemen);
    }

    perbarui() {
      this.elemen.textContent = new Date().toLocaleString('id-ID', {
        dateStyle: 'medium',
        timeStyle: 'medium'
      });
    }

    mulai() {
      this.perbarui();
      setInterval(() => this.perbarui(), 1000);
    }
  }

  // 3. Peringatan jika halaman ditutup saat keranjang masih terisi
  class PenjagaKeranjang {
    aktifkan() {
      window.addEventListener('beforeunload', e => {
        const subtotal = document.getElementById('sum-sub').textContent.replace(/\D/g, '');
        const sedangLogin = !document.getElementById('view-app').classList.contains('hidden');
        if (sedangLogin && Number(subtotal) > 0) {
          e.preventDefault();
          e.returnValue = '';
        }
      });
    }
  }

  new EksporCSV('tab-history', 'riwayat-transaksi').pasang();
  new EksporCSV('tab-products', 'daftar-produk').pasang();
  new JamDigital(document.querySelector('.sidebar .me')).mulai();
  new PenjagaKeranjang().aktifkan();
})();
