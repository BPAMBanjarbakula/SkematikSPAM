/**
 * QC BAKULA WATER – penghubung aplikasi /amdk (GeoSPAM) ke Google Sheet
 * "Logbook QC Mutu Air AMDK Bakula Water - BPAM Banjarbakula".
 *
 * Cara pasang (sekali saja, oleh pemilik sheet):
 * 1. Buat Google Sheet kosong baru, beri nama di atas.
 * 2. Ekstensi > Apps Script. Hapus isi Code.gs, tempel seluruh isi file ini, Simpan.
 * 3. Pilih fungsi "siapkanSheet" di bilah atas > Jalankan (izinkan akses).
 *    Tab Akun, Baku_Mutu, Daftar, Uji_Fisik_Kimia, Uji_Mikrobiologi dibuat otomatis.
 * 4. Isi tab Akun (Nama, PIN 4–8 angka, Peran: Operator/Koordinator, Aktif: centang).
 *    Periksa tab Baku_Mutu dan Daftar (titik sampel, kemasan) sesuai izin edar & CPPOB.
 * 5. Terapkan > Deployment baru > jenis "Aplikasi web":
 *      Jalankan sebagai: Saya;  Yang memiliki akses: Siapa saja.
 *    Salin URL aplikasi web (…/exec) lalu isi di Netlify:
 *    Site configuration > Environment variables > AMDK_SCRIPT_URL, kemudian deploy ulang.
 *
 * PIN, penilaian baku mutu, dan hak verifikasi diperiksa di sini, bukan di aplikasi.
 */

var TAB = { akun: 'Akun', baku: 'Baku_Mutu', daftar: 'Daftar', fisik: 'Uji_Fisik_Kimia', mikro: 'Uji_Mikrobiologi', terima: 'Penerimaan_Bahan' };
// Penerimaan bahan kemasan (preform, tutup, label, shrink wrap) dari surat jalan vendor
var KOL_TERIMA = ['ID', 'Waktu Catat', 'Tanggal Dokumen', 'Tanggal Terima', 'Pemasok', 'Jenis Dokumen', 'No. Dokumen', 'No. PO / Order',
  'Pengangkut / Nopol', 'Kode Barang', 'Nama Barang', 'Spesifikasi', 'Jumlah', 'Satuan', 'Koli / Kemasan', 'Kondisi Fisik', 'Keputusan',
  'Catatan', 'Dicatat Oleh', 'Status Verifikasi', 'Diverifikasi Oleh', 'Waktu Verifikasi'];
var MAKS_GAGAL = 30;      // PIN salah per 10 menit (seluruh aplikasi)
var MAKS_BARIS = 400;     // baris terakhir yang dikirim ke aplikasi untuk riwayat

// Kolom tab uji. Urutan ini dipakai saat menulis; jangan ubah nama kolom di sheet.
var KOL = {
  fisik: ['ID', 'Waktu Kirim', 'Tanggal', 'Jam', 'Titik Sampel', 'Kemasan', 'Kode Batch',
    'pH', 'TDS (mg/L)', 'Kekeruhan (NTU)', 'Suhu (°C)', 'Sisa Ozon (mg/L)', 'Warna (Pt-Co)', 'Konduktivitas (µS/cm)', 'Bau', 'Rasa',
    'Hasil', 'Parameter Tidak Memenuhi', 'Catatan', 'Tindakan Koreksi', 'Operator',
    'Status Verifikasi', 'Diverifikasi Oleh', 'Waktu Verifikasi', 'Catatan Koordinator', 'Keputusan Rilis'],
  mikro: ['ID', 'Waktu Kirim', 'Tanggal Sampling', 'Tanggal Baca', 'Titik Sampel', 'Kemasan', 'Kode Batch',
    'ALT (koloni/mL)', 'Coliform', 'E. coli', 'P. aeruginosa',
    'Hasil', 'Parameter Tidak Memenuhi', 'Catatan', 'Tindakan Koreksi', 'Operator',
    'Status Verifikasi', 'Diverifikasi Oleh', 'Waktu Verifikasi', 'Catatan Koordinator', 'Keputusan Rilis']
};
// kunci parameter di aplikasi -> nama kolom
var PAR_FISIK = { ph: 'pH', tds: 'TDS (mg/L)', ntu: 'Kekeruhan (NTU)', suhu: 'Suhu (°C)', ozon: 'Sisa Ozon (mg/L)',
  warna: 'Warna (Pt-Co)', ec: 'Konduktivitas (µS/cm)', bau: 'Bau', rasa: 'Rasa' };
var PAR_MIKRO = { alt: 'ALT (koloni/mL)', coli: 'Coliform', ecoli: 'E. coli', psa: 'P. aeruginosa' };

function doGet(e) { return keluaran({ ok: true, info: 'QC BAKULA WATER aktif' }); }
function doPost(e) {
  var p = {};
  try { p = JSON.parse(e.postData.contents); } catch (x) { return keluaran({ ok: false, err: 'Data tidak terbaca' }); }
  return keluaran(tangani(p));
}
function keluaran(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function tangani(p) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var cache = CacheService.getScriptCache();
    var gagal = Number(cache.get('pin_gagal') || 0);
    if (gagal >= MAKS_GAGAL) return { ok: false, err: 'Terlalu banyak PIN salah. Coba lagi 10 menit lagi.' };
    var akun = cariAkun(ss, p.pin);
    if (!akun) { cache.put('pin_gagal', String(gagal + 1), 600); return { ok: false, err: 'PIN salah atau akun tidak aktif', kode: 'PIN' }; }
    if (/pengawas/i.test(akun.jabatan) && ['kirim_fisik', 'kirim_mikro', 'verifikasi', 'kirim_terima', 'periksa_terima'].indexOf(p.aksi) >= 0)
      return { ok: false, err: 'Akun Pengawas hanya dapat melihat data' };
    if (/^g_/.test(String(p.aksi))) return gudang(ss, p, akun);
    if (/^t_/.test(String(p.aksi))) return tugas(ss, p, akun);
    switch (p.aksi) {
      case 'masuk': return { ok: true, nama: akun.nama, peran: akun.peran, jabatan: akun.jabatan, wajibGanti: !!akun.wajib, konfig: konfig(ss) };
      case 'akun_daftar': case 'akun_tambah': case 'akun_pin': case 'akun_ubah': return kelolaAkun(ss, p, akun);
      case 'konfig': return { ok: true, peran: akun.peran, konfig: konfig(ss) };
      case 'kirim_fisik': return kirimUji(ss, 'fisik', p, akun);
      case 'kirim_mikro': return kirimUji(ss, 'mikro', p, akun);
      case 'riwayat': return riwayat(ss, p);
      case 'ganti_pin': return gantiPin(ss, p, akun);
      case 'pantau':
        if (!/koord|kepala|pengawas|admin operasional|admin produksi/i.test(akun.jabatan)) return { ok: false, err: 'Pantau hanya untuk koordinator, kepala, admin & pengawas' };
        return pantauAkun(ss);
      case 'terima_daftar': return terimaDaftar(ss);
      case 'kirim_terima': return kirimTerima(ss, p, akun);
      case 'periksa_terima': return periksaTerima(ss, p, akun);
      case 'verifikasi':
        if (akun.peran !== 'Koordinator') return { ok: false, err: 'Hanya koordinator yang dapat memverifikasi' };
        return verifikasi(ss, p, akun);
    }
    return { ok: false, err: 'Aksi tidak dikenal' };
  } catch (err) {
    return { ok: false, err: String((err && err.message) || err) };
  }
}

function cariAkun(ss, pin) {
  pin = String(pin || '').trim();
  if (!/^\d{4,8}$/.test(pin)) return null;
  var sh = ss.getSheetByName(TAB.akun);
  if (!sh || sh.getLastRow() < 2) return null;
  var rg = sh.getRange(2, 1, sh.getLastRow() - 1, 5);
  var v = rg.getDisplayValues(), m = rg.getValues();
  for (var i = 0; i < v.length; i++) {
    if (String(v[i][1]).trim() === pin && akunAktif(m[i][3])) {
      var peran = /koord|kepala/i.test(v[i][2]) ? 'Koordinator' : 'Operator';
      return { nama: v[i][0], peran: peran, jabatan: String(v[i][2] || '').trim() || peran, wajib: /^ya$/i.test(String(v[i][4] || '').trim()) };
    }
  }
  return null;
}
function akunAktif(a) { return a === true || ['TRUE', 'YA', 'BENAR'].indexOf(String(a).toUpperCase()) >= 0; }

// ---------- konfigurasi: baku mutu, titik sampel, kemasan ----------
function konfig(ss) {
  var c = CacheService.getScriptCache().get('konfig');
  if (c) return JSON.parse(c);
  var b = ss.getSheetByName(TAB.baku), d = ss.getSheetByName(TAB.daftar);
  var baku = {};
  if (b && b.getLastRow() > 1) {
    b.getRange(2, 1, b.getLastRow() - 1, 7).getValues().forEach(function (r) {
      if (!r[0]) return;
      baku[String(r[0]).trim()] = { nama: r[1], satuan: r[2], min: r[3] === '' ? null : Number(r[3]), maks: r[4] === '' ? null : Number(r[4]),
        syarat: String(r[5] || ''), dasar: String(r[6] || '') };
    });
  }
  var titik = [], kemasan = [], produk = '';
  if (d && d.getLastRow() > 1) {
    d.getRange(2, 1, d.getLastRow() - 1, 4).getValues().forEach(function (r) {
      if (r[0]) titik.push({ nama: String(r[0]), nilai: /^(ya|y|true|benar)$/i.test(String(r[1])) || r[1] === true });
      if (r[3]) kemasan.push(String(r[3]));
    });
    produk = String(d.getRange('F2').getValue() || '');
  }
  var k = { baku: baku, titik: titik, kemasan: kemasan, produk: produk };
  CacheService.getScriptCache().put('konfig', JSON.stringify(k), 300);
  return k;
}

// ---------- penilaian ----------
function angka(x) {
  if (x === null || x === undefined || String(x).trim() === '') return '';
  var n = Number(String(x).replace(',', '.'));
  return isFinite(n) ? n : '';
}
function nilai(kf, jenis, titik, d) {
  var t = kf.titik.filter(function (x) { return x.nama === titik; })[0];
  if (!t || !t.nilai) return { hasil: 'Dicatat', tms: [] };
  var tms = [], kunci = jenis === 'fisik' ? PAR_FISIK : PAR_MIKRO;
  Object.keys(kunci).forEach(function (k) {
    var bm = kf.baku[k], v = d[k];
    if (!bm || v === '' || v === null || v === undefined) return;
    if (bm.syarat) {                         // parameter pilihan, mis. "Normal" atau "Negatif"
      if (v !== 'Tidak diuji' && String(v) !== bm.syarat) tms.push(bm.nama);
    } else {
      var n = Number(v);
      if ((bm.min !== null && n < bm.min) || (bm.maks !== null && n > bm.maks)) tms.push(bm.nama);
    }
  });
  return { hasil: tms.length ? 'Tidak Memenuhi' : 'Memenuhi', tms: tms };
}

// ---------- simpan hasil uji ----------
function kirimUji(ss, jenis, p, akun) {
  var d = p.data || {};
  var tglKey = jenis === 'fisik' ? 'tanggal' : 'tglSampling';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d[tglKey] || ''))) return { ok: false, err: 'Tanggal tidak valid' };
  if (jenis === 'mikro' && d.tglBaca && !/^\d{4}-\d{2}-\d{2}$/.test(String(d.tglBaca))) return { ok: false, err: 'Tanggal baca tidak valid' };
  if (jenis === 'fisik' && !/^\d{1,2}:\d{2}$/.test(String(d.jam || ''))) return { ok: false, err: 'Jam tidak valid' };
  var kf = konfig(ss);
  if (!kf.titik.some(function (x) { return x.nama === d.titik; })) return { ok: false, err: 'Titik sampel belum dipilih' };
  var kunci = jenis === 'fisik' ? PAR_FISIK : PAR_MIKRO, isi = 0, bersih = {};
  Object.keys(kunci).forEach(function (k) {
    var bm = kf.baku[k], v = d[k];
    if (bm && bm.syarat) bersih[k] = v ? String(v).slice(0, 20) : '';
    else if (k === 'bau' || k === 'rasa' || k === 'coli' || k === 'ecoli' || k === 'psa') bersih[k] = v ? String(v).slice(0, 20) : '';
    else bersih[k] = angka(v);
    if (bersih[k] !== '') isi++;
  });
  if (!isi) return { ok: false, err: 'Isi minimal satu parameter' };
  var n = nilai(kf, jenis, d.titik, bersih);
  if (n.hasil === 'Tidak Memenuhi' && !String(d.tindakan || '').trim()) return { ok: false, err: 'Hasil tidak memenuhi: tindakan koreksi wajib diisi' };

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba kirim lagi' };
  try {
    var sh = ss.getSheetByName(TAB[jenis]);
    var last = sh.getLastRow();
    if (last > 1 && p.id) {
      var ids = sh.getRange(2, 1, last - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) if (ids[i][0] === p.id) return { ok: true, ulang: true };
    }
    var tz = ss.getSpreadsheetTimeZone() || 'Asia/Makassar';
    var tgl = function (s) { return s ? Utilities.parseDate(s + ' 00:00', tz, 'yyyy-MM-dd HH:mm') : ''; };
    var row = {};
    row['ID'] = String(p.id || Utilities.getUuid());
    row['Waktu Kirim'] = new Date();
    if (jenis === 'fisik') { row['Tanggal'] = tgl(d.tanggal); row['Jam'] = "'" + d.jam; }
    else { row['Tanggal Sampling'] = tgl(d.tglSampling); row['Tanggal Baca'] = tgl(d.tglBaca); }
    row['Titik Sampel'] = d.titik;
    row['Kemasan'] = String(d.kemasan || '').slice(0, 60);
    row['Kode Batch'] = String(d.batch || '').slice(0, 60);
    Object.keys(kunci).forEach(function (k) { row[kunci[k]] = bersih[k]; });
    row['Hasil'] = n.hasil;
    row['Parameter Tidak Memenuhi'] = n.tms.join(', ');
    row['Catatan'] = String(d.catatan || '').slice(0, 500);
    row['Tindakan Koreksi'] = String(d.tindakan || '').slice(0, 500);
    row['Operator'] = akun.nama;
    row['Status Verifikasi'] = 'Menunggu';
    sh.appendRow(KOL[jenis].map(function (c) { return row[c] === undefined ? '' : row[c]; }));
    return { ok: true, hasil: n.hasil, tms: n.tms };
  } finally { lock.releaseLock(); }
}

// ---------- riwayat untuk aplikasi ----------
function riwayat(ss, p) {
  var tz = ss.getSpreadsheetTimeZone() || 'Asia/Makassar';
  var out = { ok: true };
  ['fisik', 'mikro'].forEach(function (j) {
    var sh = ss.getSheetByName(TAB[j]), last = sh.getLastRow(), rows = [];
    if (last > 1) {
      var mulai = Math.max(2, last - MAKS_BARIS + 1);
      var v = sh.getRange(mulai, 1, last - mulai + 1, KOL[j].length).getValues();
      v.forEach(function (r) {
        if (!r[0]) return;
        var o = {};
        KOL[j].forEach(function (c, i) {
          var x = r[i];
          o[c] = x instanceof Date ? Utilities.formatDate(x, tz, c === 'Waktu Kirim' || c === 'Waktu Verifikasi' ? 'yyyy-MM-dd HH:mm' : 'yyyy-MM-dd') : x;
        });
        rows.push(o);
      });
    }
    out[j] = rows;
  });
  return out;
}

// ---------- penerimaan bahan kemasan ----------
function shTerima(ss) {
  var sh = ss.getSheetByName(TAB.terima);
  if (!sh) { sh = ss.insertSheet(TAB.terima); sh.getRange(1, 1, 1, KOL_TERIMA.length).setValues([KOL_TERIMA]).setFontWeight('bold'); sh.setFrozenRows(1); }
  return sh;
}
function terimaDaftar(ss) {
  var tz = ss.getSpreadsheetTimeZone() || 'Asia/Makassar', sh = shTerima(ss), last = sh.getLastRow(), rows = [];
  if (last > 1) {
    var mulai = Math.max(2, last - MAKS_BARIS + 1);
    sh.getRange(mulai, 1, last - mulai + 1, KOL_TERIMA.length).getValues().forEach(function (r) {
      if (!r[0]) return; var o = {};
      KOL_TERIMA.forEach(function (c, i) { var x = r[i]; o[c] = x instanceof Date ? Utilities.formatDate(x, tz, /^Waktu/.test(c) ? 'yyyy-MM-dd HH:mm' : 'yyyy-MM-dd') : x; });
      rows.push(o);
    });
  }
  return { ok: true, terima: rows };
}
function kirimTerima(ss, p, akun) {
  var d = p.data || {};
  if (!String(d.nama || '').trim() || !String(d.pemasok || '').trim()) return { ok: false, err: 'Nama barang dan pemasok wajib diisi' };
  var jml = Number(String(d.jumlah || '').replace(',', '.'));
  if (!(jml > 0)) return { ok: false, err: 'Jumlah harus angka lebih dari 0' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba lagi' };
  try {
    var sh = shTerima(ss), last = sh.getLastRow();
    if (p.id && last > 1 && sh.getRange(2, 1, last - 1, 1).getValues().some(function (r) { return r[0] === p.id; })) return { ok: true, dobel: true };
    var t = function (x) { return String(x == null ? '' : x).slice(0, 300); };
    var keputusan = ['Diterima', 'Diterima bersyarat', 'Ditolak', 'Karantina', 'Menunggu pemeriksaan'].indexOf(d.keputusan) >= 0 ? d.keputusan : 'Menunggu pemeriksaan';
    sh.appendRow([p.id || ('TRM-' + Date.now()), new Date(), t(d.tglDok), t(d.tglTerima), t(d.pemasok), t(d.jenisDok), t(d.noDok), t(d.noPo), t(d.angkut),
      t(d.kode), t(d.nama), t(d.spek), jml, t(d.satuan), t(d.koli), t(d.kondisi), keputusan, t(d.catatan), akun.nama, 'Belum', '', '']);
    return { ok: true };
  } finally { lock.releaseLock(); }
}
function periksaTerima(ss, p, akun) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba lagi' };
  try {
    var sh = shTerima(ss), last = sh.getLastRow();
    if (last < 2) return { ok: false, err: 'Data tidak ditemukan' };
    var ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (ids[i][0] !== p.id) continue;
      var r = i + 2, col = function (c) { return KOL_TERIMA.indexOf(c) + 1; };
      var terima = ['Diterima', 'Diterima bersyarat'].indexOf(p.keputusan) >= 0;
      var jHitung = Number(String(p.jumlah == null ? '' : p.jumlah).replace(',', '.')), jLama = Number(sh.getRange(r, col('Jumlah')).getValue());
      if (terima && !String(p.kondisi || sh.getRange(r, col('Kondisi Fisik')).getValue() || '').trim()) return { ok: false, err: 'Isi kondisi fisik dulu sebelum menerima bahan' };
      if (terima && !(jHitung > 0) && !(jLama > 0)) return { ok: false, err: 'Isi jumlah hasil hitung (lebih dari 0)' };
      if (p.tglTerima) sh.getRange(r, col('Tanggal Terima')).setValue(String(p.tglTerima).slice(0, 10));
      if (p.kondisi) sh.getRange(r, col('Kondisi Fisik')).setValue(String(p.kondisi).slice(0, 100));
      if (jHitung > 0 && jHitung !== jLama) {
        sh.getRange(r, col('Jumlah')).setValue(jHitung);
        var cj = sh.getRange(r, col('Catatan')).getValue();
        sh.getRange(r, col('Catatan')).setValue((cj ? cj + ' | ' : '') + 'Jumlah dokumen ' + jLama + ' → hasil hitung ' + jHitung + ' (' + akun.nama + ')');
      }
      if (['Diterima', 'Diterima bersyarat', 'Ditolak', 'Karantina'].indexOf(p.keputusan) >= 0) sh.getRange(r, col('Keputusan')).setValue(p.keputusan);
      SpreadsheetApp.flush(); gSinkronTerima(ss, p.id, akun);
      if (String(p.catatan || '').trim()) {
        var c0 = sh.getRange(r, col('Catatan')).getValue();
        sh.getRange(r, col('Catatan')).setValue((c0 ? c0 + ' | ' : '') + akun.nama + ': ' + String(p.catatan).slice(0, 300));
      }
      if (p.verif && akun.peran === 'Koordinator') sh.getRange(r, col('Status Verifikasi'), 1, 3).setValues([['Diverifikasi', akun.nama, new Date()]]);
      return { ok: true };
    }
    return { ok: false, err: 'Data tidak ditemukan (mungkin sudah dihapus dari sheet)' };
  } finally { lock.releaseLock(); }
}

// ---------- verifikasi koordinator ----------
function verifikasi(ss, p, akun) {
  var j = p.jenis === 'mikro' ? 'mikro' : 'fisik';
  if (['Disetujui', 'Ditolak'].indexOf(p.status) < 0) return { ok: false, err: 'Status verifikasi tidak dikenal' };
  if (p.rilis && ['Lulus Rilis', 'Ditahan (Karantina)', ''].indexOf(p.rilis) < 0) return { ok: false, err: 'Keputusan rilis tidak dikenal' };
  if (p.status === 'Ditolak' && !String(p.catatan || '').trim()) return { ok: false, err: 'Alasan penolakan wajib diisi' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba lagi' };
  try {
    var sh = ss.getSheetByName(TAB[j]), last = sh.getLastRow();
    if (last < 2) return { ok: false, err: 'Data tidak ditemukan' };
    var ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (ids[i][0] !== p.id) continue;
      var c0 = KOL[j].indexOf('Status Verifikasi') + 1;
      sh.getRange(i + 2, c0, 1, 5).setValues([[p.status, akun.nama, new Date(), String(p.catatan || '').slice(0, 500), p.rilis || '']]);
      return { ok: true };
    }
    return { ok: false, err: 'Data tidak ditemukan (mungkin sudah dihapus dari sheet)' };
  } finally { lock.releaseLock(); }
}

// ---------- pemasangan awal ----------
function siapkanSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone('Asia/Makassar');
  var biru = '#0b3a63';
  function tab(nama, header, lebar) {
    var sh = ss.getSheetByName(nama) || ss.insertSheet(nama);
    if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, header.length).setValues([header]);
    sh.getRange(1, 1, 1, header.length).setFontWeight('bold').setFontColor('#ffffff').setBackground(biru).setWrap(true).setVerticalAlignment('middle');
    sh.setFrozenRows(1);
    (lebar || []).forEach(function (w, i) { if (w) sh.setColumnWidth(i + 1, w); });
    return sh;
  }
  var akun = tab(TAB.akun, ['Nama', 'PIN', 'Peran', 'Aktif'], [220, 90, 120, 70]);
  akun.getRange('B:B').setNumberFormat('@');
  akun.getRange('C2:C200').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(GD_PERAN.split(', '), true).build());
  if (!akun.getRange('A2').getValue()) akun.getRange(2, 1, 2, 3).setValues([['Contoh Operator AMDK', '111111', 'Operator'], ['Contoh Koordinator AMDK', '222222', 'Koordinator']]);
  akun.getRange('D2:D200').insertCheckboxes();

  var baku = tab(TAB.baku, ['Kode', 'Parameter', 'Satuan', 'Min', 'Maks', 'Syarat (teks)', 'Dasar / Keterangan'], [70, 170, 110, 70, 70, 120, 380]);
  if (!baku.getRange('A2').getValue()) {
    var D = 'SNI 6241:2015 Air Demineral — PERIKSA terhadap teks SNI & izin edar BPOM';
    baku.getRange(2, 1, 13, 7).setValues([
      ['ph', 'pH', '-', 5.0, 7.5, '', D + ' (air mineral SNI 3553:2015: 6,0–8,5)'],
      ['tds', 'TDS', 'mg/L', '', 10, '', D + ' (air mineral: maks 500)'],
      ['ntu', 'Kekeruhan', 'NTU', '', 1.5, '', D],
      ['warna', 'Warna', 'Pt-Co', '', 5, '', D],
      ['ozon', 'Sisa ozon', 'mg/L', '', 0.1, '', D + ' (saat pengisian)'],
      ['suhu', 'Suhu', '°C', '', '', '', 'Dicatat, tanpa batas'],
      ['ec', 'Konduktivitas', 'µS/cm', '', '', '', 'Dicatat, tanpa batas (isi batas internal bila ada)'],
      ['bau', 'Bau', '-', '', '', 'Normal', D + ' (tidak berbau)'],
      ['rasa', 'Rasa', '-', '', '', 'Normal', D],
      ['alt', 'ALT awal 35 °C', 'koloni/mL', '', 100, '', D + ' (ALT awal maks 1,0 × 10²; di pabrik)'],
      ['coli', 'Coliform', 'APM/100 mL', '', '', 'Negatif', D + ' (tidak terdeteksi)'],
      ['ecoli', 'E. coli', '-', '', '', 'Negatif', 'Pengendalian internal CPPOB (tidak terdeteksi)'],
      ['psa', 'P. aeruginosa', 'koloni/250 mL', '', '', 'Negatif', D + ' (tidak terdeteksi)']
    ]);
  }
  baku.getRange('D:E').setNumberFormat('0.###');

  var daftar = tab(TAB.daftar, ['Titik Sampel', 'Dinilai thd Baku Mutu?', '', 'Kemasan / Varian', '', 'Jenis Produk'], [240, 150, 20, 200, 20, 260]);
  if (!daftar.getRange('A2').getValue()) {
    daftar.getRange(2, 1, 6, 2).setValues([
      ['Air baku (clearwell/reservoir)', 'Tidak'], ['Setelah filter (pasir/karbon)', 'Tidak'], ['Permeat RO', 'Tidak'],
      ['Tangki produk (setelah ozon)', 'Ya'], ['Produk jadi (kemasan)', 'Ya'], ['Air bilas / CIP', 'Tidak']]);
    daftar.getRange(2, 4, 5, 1).setValues([['Botol 330 ml'], ['Botol 600 ml'], ['Botol 1.500 ml'], ['Cup 220 ml'], ['Galon 19 L']]);
    daftar.getRange('F2').setValue('Air Demineral (SNI 6241:2015)');
  }
  daftar.getRange('B2:B100').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['Ya', 'Tidak'], true).build());

  [['fisik', [250, 130, 95, 60, 200, 120, 130]], ['mikro', [250, 130, 110, 110, 200, 120, 130]]].forEach(function (x) {
    var sh = tab(TAB[x[0]], KOL[x[0]], x[1]);
    sh.setRowHeight(1, 42);
    sh.setColumnWidth(1, 80);
    var cH = KOL[x[0]].indexOf('Hasil') + 1, L = String.fromCharCode(64 + cH);
    var rg = sh.getRange(2, 1, Math.max(sh.getMaxRows() - 1, 999), KOL[x[0]].length);
    sh.setConditionalFormatRules([
      SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$' + L + '2="Tidak Memenuhi"').setBackground('#fee2e2').setRanges([rg]).build(),
      SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$' + L + '2="Memenuhi"').setBackground('#f0fdf4').setRanges([rg]).build()
    ]);
  });
  CacheService.getScriptCache().remove('konfig');
  var s1 = ss.getSheetByName('Sheet1') || ss.getSheetByName('Lembar1');
  if (s1 && ss.getSheets().length > 1 && s1.getLastRow() === 0) ss.deleteSheet(s1);
  SpreadsheetApp.getUi && SpreadsheetApp.getActive().toast('Sheet QC Bakula Water siap. Isi tab Akun lalu deploy sebagai Aplikasi web.');
}

// Hapus cache konfigurasi setelah tab Baku_Mutu / Daftar diubah (otomatis lewat onEdit).
function onEdit(e) {
  var n = e && e.range && e.range.getSheet().getName();
  if (n === TAB.baku || n === TAB.daftar) CacheService.getScriptCache().remove('konfig');
}

// =====================================================================
// ---------- GUDANG & DISTRIBUSI (stok bahan & produk, pesanan, surat jalan, tagihan, stok opname) ----------
// Tab dibuat otomatis pada pemakaian pertama. Semua jumlah dalam satuan dasar barang (kolom Satuan di Gd_Barang).
// Alur: penerimaan bahan → pakai bahan & hasil produksi (per batch/kode produksi) → QC lulus rilis →
//       pesanan → surat jalan (alokasi FEFO dari batch yang sudah lulus rilis) → tagihan (PPN) → pembayaran → stok opname.
var GD = {
  barang: ['Gd_Barang', ['Kode', 'Nama', 'Jenis', 'Satuan', 'Isi per Karton', 'Harga Satuan (Rp, belum PPN)', 'Stok Minimum', 'Aktif']],
  pel: ['Gd_Pelanggan', ['Kode', 'Nama', 'Jenis', 'Alamat', 'Kontak', 'NPWP', 'Termin (hari)', 'Aktif']],
  mut: ['Gd_Mutasi', ['ID', 'Waktu', 'Tanggal', 'Jenis', 'Kode Barang', 'Nama Barang', 'Batch / Lot', 'Kedaluwarsa', 'Masuk', 'Keluar', 'Satuan', 'No. Dokumen', 'Pihak', 'Catatan', 'Oleh']],
  pes: ['Gd_Pesanan', ['No', 'Waktu', 'Tanggal', 'Pelanggan', 'Alamat Kirim', 'Rincian', 'Ringkas', 'Tgl Kirim Diminta', 'Status', 'Catatan', 'Dicatat Oleh', 'Disetujui Oleh', 'ID']],
  sj: ['Gd_SuratJalan', ['No', 'Waktu', 'Tanggal', 'No. Pesanan', 'Pelanggan', 'Alamat', 'Kendaraan / Nopol', 'Pengemudi', 'Rincian', 'Ringkas', 'Status', 'Diterima Oleh', 'Tgl Diterima', 'Catatan', 'Dibuat Oleh', 'ID']],
  tag: ['Gd_Tagihan', ['No', 'Waktu', 'Tanggal', 'Jatuh Tempo', 'Pelanggan', 'No. Surat Jalan', 'Rincian', 'Harga Jual', 'DPP Nilai Lain', 'PPN', 'Total', 'Dibayar', 'Status', 'Tgl Bayar', 'Catatan', 'Dibuat Oleh', 'ID']],
  opn: ['Gd_Opname', ['No', 'Waktu', 'Tanggal', 'Kode Barang', 'Nama Barang', 'Batch / Lot', 'Stok Sistem', 'Stok Fisik', 'Selisih', 'Keterangan', 'Status', 'Dicatat Oleh', 'Disetujui Oleh', 'ID']],
  nj: ['Gd_NonJual', ['No', 'Waktu', 'Tanggal', 'Keperluan', 'Penerima', 'Instansi / Lokasi', 'Rincian', 'Ringkas', 'Status', 'Diajukan Oleh', 'Disetujui Oleh', 'Catatan', 'ID']],
  kf: ['Gd_Konfig', ['Kunci', 'Nilai', 'Keterangan']]
};
var GD_MASUK = ['Masuk Bahan', 'Hasil Produksi', 'Retur dari Pelanggan'];
var GD_KELUAR = ['Pakai Bahan (Produksi)', 'Rusak / Afkir', 'Retur ke Pemasok'];
var GD_KEPERLUAN = ['Promosi / sampel pemasaran', 'Rapat / kegiatan dinas', 'Bantuan sosial / bencana', 'Sampel uji laboratorium', 'Lainnya'];
var GD_PERAN = 'Operator, Operator Produksi, Operator Material, Operator Lab, Analis Lab, Petugas QC, Operator Distribusi, Admin Produksi, Admin Operasional, ' +
  'Admin Penjualan & Pemasaran, Bendahara Penerimaan, Koordinator, Kepala Balai, Pengawas';

function gSh(ss, k) {
  var d = GD[k], sh = ss.getSheetByName(d[0]);
  if (!sh) { sh = ss.insertSheet(d[0]); sh.getRange(1, 1, 1, d[1].length).setValues([d[1]]).setFontWeight('bold').setFontColor('#ffffff').setBackground('#0b3a63').setWrap(true); sh.setFrozenRows(1); gIsiAwal(ss, k, sh); }
  return sh;
}
function gIsiAwal(ss, k, sh) {
  var isi = {
    barang: [
      ['PRD-210', 'AMDK isi 210 ml', 'Produk', 'Duz', 48, 17000, 0, true],
      ['PRD-240', 'AMDK isi 240 ml', 'Produk', 'Duz', 48, 20000, 0, true],
      ['PRD-330', 'AMDK isi 330 ml', 'Produk', 'Duz', 24, 31500, 0, true],
      ['PRD-600', 'AMDK isi 600 ml', 'Produk', 'Duz', 24, 40000, 0, true],
      ['PRD-1500', 'AMDK isi 1500 ml', 'Produk', 'Duz', 12, 27500, 0, true],
      ['PRD-19LB', 'Galon 19 liter (galon baru)', 'Produk', 'Galon', 1, 52500, 0, true],
      ['PRD-19LR', 'Refil Galon 19 liter', 'Produk', 'Galon', 1, 20000, 0, true],
      ['BHN-PRF10', 'Preform 10,1 gr Blue 1', 'Bahan', 'Pcs', '', 0, 0, true],
      ['BHN-TTP19', 'Tutup botol blank blue 19 SN', 'Bahan', 'Pcs', '', 0, 0, true],
      ['BHN-LBL330', 'Label AMDK Bakula 330 mL', 'Bahan', 'Pcs', '', 0, 0, true],
      ['BHN-SHR330', 'Shrink wrap polos Bakula 330 mL', 'Bahan', 'Roll', '', 0, 0, true]],
    pel: [
      ['PLG-001', 'Pelanggan umum (eceran)', 'Umum', 'Jl. Pinus II, Banjarbaru', '', '', 0, true]],
    kf: [
      ['PPN_CARA', 'Tanpa PPN', 'Tanpa PPN (seperti form FM.08.GDG-05) / Termasuk (harga Pergub sudah termasuk PPN, dirinci) / Ditambahkan (PPN di atas harga). PERIKSA ke Bendahara/KPP.'],
      ['PPN_TARIF', 12, 'Tarif PPN (%) — PMK 131/2024: PPN 12% x DPP nilai lain.'],
      ['DPP_NILAI_LAIN', "'11/12", 'DPP nilai lain untuk barang tidak mewah (PMK 131/2024 Ps 3; PMK 11/2025) — efektif 11% dari harga jual.'],
      ['DASAR_TARIF', 'Peraturan Gubernur Nomor 039 Tahun 2025 tentang Penyesuaian Detail Rincian Obyek Retribusi Atas Pelayanan Yang Diselenggarakan Oleh Badan Layanan Umum Daerah', 'Dasar harga jual; dicetak di kwitansi.'],
      ['FORM_NO', 'FM.08.GDG-05', 'Nomor formulir kwitansi (kotak kepala formulir).'],
      ['FORM_EDISI', 'Edisi: 1; Revisi: 0; Tanggal: 19 Februari 2026', 'Baris kotak formulir, dipisah titik koma (Label: isi).'],
      ['WAJIB_RILIS_QC', 'Ya', 'Ya = surat jalan & pengeluaran hanya mengambil batch "Lulus Rilis" di menu Verifikasi QC.'],
      ['JABATAN_TTD_SJ', 'Admin Produksi', 'Penanda tangan surat jalan & berita acara gudang.'],
      ['NAMA_TTD_SJ', '', 'Nama penanda tangan surat jalan (menyusul).'],
      ['NIP_TTD_SJ', '', 'NIP penanda tangan surat jalan.'],
      ['JABATAN_TTD_TAGIHAN', 'Kepala Sub Bagian Tata Usaha', 'Penanda tangan tagihan.'],
      ['NAMA_TTD_TAGIHAN', '', 'Nama penanda tangan tagihan.'],
      ['NIP_TTD_TAGIHAN', '', 'NIP penanda tangan tagihan.'],
      ['REKENING', '', 'Rekening pembayaran, format: Bank: …; No Rekening: …; atas nama: … (dicetak di kwitansi).'],
      ['NPWP_BPAM', '', 'NPWP BPAM/BLUD (PKP) — dicetak di tagihan.'],
      ['KOTA', 'Banjarbaru', 'Tempat pada tanggal tanda tangan.']]
  }[k];
  if (isi) sh.getRange(2, 1, isi.length, isi[0].length).setValues(isi);
  if (k === 'barang') { sh.getRange('H2:H300').insertCheckboxes(); sh.getRange('C2:C300').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['Produk', 'Bahan'], true).build()); }
  if (k === 'pel') sh.getRange('H2:H500').insertCheckboxes();
  if (k === 'mut') sh.getRange('L:L').setNumberFormat('@');
}
function gRows(ss, k, maks) {
  var sh = gSh(ss, k), last = sh.getLastRow(), H = GD[k][1], tz = ss.getSpreadsheetTimeZone() || 'Asia/Makassar';
  if (last < 2) return [];
  var mulai = maks ? Math.max(2, last - maks + 1) : 2;
  return sh.getRange(mulai, 1, last - mulai + 1, H.length).getValues().filter(function (r) { return r[0] !== ''; }).map(function (r) {
    var o = {}; H.forEach(function (c, i) { var x = r[i]; o[c] = x instanceof Date ? Utilities.formatDate(x, tz, c === 'Waktu' ? 'yyyy-MM-dd HH:mm' : 'yyyy-MM-dd') : x; }); return o;
  });
}
function gTambah(ss, k, o) { var sh = gSh(ss, k); sh.appendRow(GD[k][1].map(function (c) { return o[c] === undefined ? '' : o[c]; })); }
function gUbah(ss, k, kolKunci, nilai, ubah) {
  var sh = gSh(ss, k), H = GD[k][1], last = sh.getLastRow(); if (last < 2) return false;
  var ci = H.indexOf(kolKunci), v = sh.getRange(2, ci + 1, last - 1, 1).getValues();
  for (var i = 0; i < v.length; i++) if (String(v[i][0]) === String(nilai)) {
    Object.keys(ubah).forEach(function (c) { sh.getRange(i + 2, H.indexOf(c) + 1).setValue(ubah[c]); }); return true;
  }
  return false;
}
function gKonfig(ss) { var o = {}; gRows(ss, 'kf').forEach(function (r) { o[r['Kunci']] = r['Nilai']; }); return o; }
function gAda(ss, k, id) { if (!id) return false; return gRows(ss, k, 2000).some(function (r) { return r['ID'] === id; }); }
function regBaca(ss, maks) {
  var sh = regSh(ss, 'dok'), H = REG.dok[1], last = sh.getLastRow(), tz = ss.getSpreadsheetTimeZone() || 'Asia/Makassar'; regSh(ss, 'sop');
  if (last < 2) return [];
  var m = Math.max(2, last - maks + 1);
  return sh.getRange(m, 1, last - m + 1, H.length).getValues().map(function (r) { var o = {}; H.forEach(function (c, i) { var x = r[i]; o[c] = x instanceof Date ? Utilities.formatDate(x, tz, c === 'Waktu' ? 'yyyy-MM-dd HH:mm' : 'yyyy-MM-dd') : x; }); return o; });
}
// ---------- Register nomor dokumen (SOP di tab Register_SOP, log di tab Register_Dokumen) ----------
var REG = {
  sop: ['Register_SOP', ['Jenis Dokumen', 'Kode', 'Format Nomor', 'Urut Ulang Tiap', 'Keterangan']],
  dok: ['Register_Dokumen', ['Nomor', 'Urut', 'Jenis Dokumen', 'Tanggal', 'Pihak', 'Nilai (Rp)', 'Rujukan', 'Dibuat Oleh', 'Waktu', 'Status']]
};
var REG_AWAL = [
  ['Permintaan', 'PSN', '{n}/PSN-AMDK/BPAM/{Y}', 'Tahun', 'Order/permintaan AMDK dari pelanggan'],
  ['Surat Jalan', 'SJ', '{n}/SJ-AMDK/BPAM/{Y}', 'Tahun', 'Surat jalan barang keluar'],
  ['Tagihan', 'AMDK', '{n}/AMDK/BPAM/{Y}', 'Tahun', 'Kwitansi pembayaran/tagihan AMDK (form FM.08.GDG-05)'],
  ['BAST Non-Penjualan', 'BAST', '{n}/BAST-AMDK/BPAM/{Y}', 'Tahun', 'Serah terima AMDK tanpa penjualan (promosi, rapat, bantuan)'],
  ['Stok Opname', 'SO', '{n}/SO-AMDK/BPAM/{Y}', 'Tahun', 'Berita acara stok opname']
];
function regSh(ss, k) {
  var d = REG[k], sh = ss.getSheetByName(d[0]);
  if (!sh) {
    sh = ss.insertSheet(d[0]); sh.getRange(1, 1, 1, d[1].length).setValues([d[1]]).setFontWeight('bold').setFontColor('#ffffff').setBackground('#0b3a63').setWrap(true); sh.setFrozenRows(1);
    if (k === 'sop') {
      sh.getRange(2, 1, REG_AWAL.length, 5).setValues(REG_AWAL);
      sh.getRange(REG_AWAL.length + 3, 1, 4, 1).setValues([['Petunjuk SOP penomoran:'], ['{n} = nomor urut 3 digit; {Y} = tahun; {bln} = bulan romawi; {mm} = bulan 2 digit; {kode} = kolom Kode.'],
        ['Urut Ulang Tiap: Tahun atau Bulan. Ubah Format Nomor di sini bila SOP/kode klasifikasi berubah — berlaku untuk nomor berikutnya, nomor lama tidak berubah.'], ['Nomor dibuat otomatis oleh aplikasi dan dicatat di tab Register_Dokumen; jangan mengetik/menghapus nomor di register secara manual.']]);
      sh.setColumnWidth(1, 170); sh.setColumnWidth(3, 300); sh.setColumnWidth(5, 380);
    } else { sh.getRange('A:A').setNumberFormat('@'); sh.setColumnWidth(1, 240); }
  }
  return sh;
}
function gNomor(ss, k, jenis, tgl, info) {
  var sop = regSh(ss, 'sop'), sv = sop.getRange(2, 1, Math.max(sop.getLastRow() - 1, 1), 4).getValues().filter(function (r) { return r[0] === jenis; })[0];
  if (!sv) { sv = REG_AWAL.filter(function (r) { return r[0] === jenis; })[0]; }
  var d = tgl ? new Date(tgl + 'T00:00:00') : new Date(), R = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  var Y = String(d.getFullYear()), mm = ('0' + (d.getMonth() + 1)).slice(-2), perBulan = /bulan/i.test(String(sv[3]));
  var sh = regSh(ss, 'dok'), last = sh.getLastRow(), n = 0, tz = ss.getSpreadsheetTimeZone() || 'Asia/Makassar';
  if (last > 1) sh.getRange(2, 1, last - 1, 4).getValues().forEach(function (r) {
    if (r[2] !== jenis) return;
    var t = r[3] instanceof Date ? Utilities.formatDate(r[3], tz, 'yyyy-MM-dd') : String(r[3]);
    if (t.slice(0, 4) === Y && (!perBulan || t.slice(5, 7) === mm)) n = Math.max(n, Number(r[1]) || 0);
  });
  var urut = n + 1, no = String(sv[2] || '{n}/' + sv[1] + '/{Y}').replace(/\{n\}/g, ('00' + urut).slice(-3)).replace(/\{Y\}/g, Y)
    .replace(/\{bln\}/g, R[d.getMonth()]).replace(/\{mm\}/g, mm).replace(/\{kode\}/g, String(sv[1] || ''));
  info = info || {};
  sh.appendRow([no, urut, jenis, tgl || gHari(), gTeks(info.pihak, 160), info.nilai || '', gTeks(info.rujukan, 200), info.oleh || '', new Date(), 'Terbit']);
  return no;
}
function gTeks(x, n) { return String(x == null ? '' : x).trim().slice(0, n || 200); }
function gTgl(s) { s = String(s || ''); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; }
function gHari() { return Utilities.formatDate(new Date(), 'Asia/Makassar', 'yyyy-MM-dd'); }

// hak per kelompok tugas, dibaca dari kolom Peran/jabatan di tab Akun
function gBoleh(akun, grup) {
  var j = String(akun.jabatan || akun.peran || '').toLowerCase();
  if (/pengawas/.test(j)) return false;                        // pengawas: hanya melihat
  if (/koord|kepala|admin operasional|admin produksi/.test(j)) return true;
  var g = {
    material: /material|bahan|gudang|^operator$/, produksi: /produksi|^operator$/, distribusi: /distribusi|gudang/,
    pesanan: /penjualan|pemasaran/, tagihan: /penjualan|pemasaran|bendahara|keuangan/, bayar: /bendahara|keuangan/,
    master: /penjualan|pemasaran/, opname: /operator|admin|gudang|material|distribusi/, setuju: /^$/,
    nonjual: /penjualan|pemasaran|distribusi|gudang/
  }[grup];
  return !!(g && g.test(j));
}
function gKepala(akun) { var j = String(akun.jabatan || akun.peran || '').toLowerCase(); return /koord|kepala/.test(j) && !/pengawas/.test(j); }
function gTolak(grup) { return { ok: false, err: 'Peran Anda tidak berwenang untuk ' + grup + '. Hubungi koordinator.' }; }

// status rilis QC per kode batch, keputusan terakhir dari tab uji
function gRilis(ss) {
  var m = {};
  ['fisik', 'mikro'].forEach(function (j) {
    var sh = ss.getSheetByName(TAB[j]); if (!sh || sh.getLastRow() < 2) return;
    var H = KOL[j], v = sh.getRange(2, 1, sh.getLastRow() - 1, H.length).getValues(), cb = H.indexOf('Kode Batch'), cr = H.indexOf('Keputusan Rilis'), cw = H.indexOf('Waktu Verifikasi');
    v.forEach(function (r) {
      var b = String(r[cb] || '').trim(), k = String(r[cr] || ''); if (!b || !k) return;
      var w = r[cw] instanceof Date ? r[cw].getTime() : 0;
      if (!m[b] || w >= m[b].w) m[b] = { k: /lulus/i.test(k) ? 'Lulus' : 'Karantina', w: w };
    });
  });
  var o = {}; Object.keys(m).forEach(function (b) { o[b] = m[b].k; }); return o;
}
// saldo per barang + batch
function gStok(ss) {
  var brg = {}; gRows(ss, 'barang').forEach(function (b) { brg[b['Kode']] = b; });
  var s = {}, rilis = gRilis(ss);
  gRows(ss, 'mut').forEach(function (r) {
    var k = r['Kode Barang'] + '|' + r['Batch / Lot'];
    if (!s[k]) s[k] = { kode: r['Kode Barang'], nama: r['Nama Barang'], batch: String(r['Batch / Lot'] || ''), exp: '', masuk: '', saldo: 0, satuan: r['Satuan'] };
    s[k].saldo += Number(r['Masuk'] || 0) - Number(r['Keluar'] || 0);
    if (r['Kedaluwarsa']) s[k].exp = r['Kedaluwarsa'];
    if (Number(r['Masuk'] || 0) > 0 && (!s[k].masuk || r['Tanggal'] < s[k].masuk)) s[k].masuk = r['Tanggal'];
  });
  return Object.keys(s).map(function (k) {
    var x = s[k], b = brg[x.kode] || {}; x.saldo = Math.round(x.saldo * 1000) / 1000; x.jenis = b['Jenis'] || ''; x.nama = b['Nama'] || x.nama;
    x.rilis = x.jenis === 'Produk' ? (rilis[x.batch] || 'Belum diuji') : ''; return x;
  });
}
// ambil dari batch: FEFO (kedaluwarsa terdekat), lalu FIFO (masuk paling awal)
function gAlokasi(stok, kode, qty, hanyaRilis) {
  var c = stok.filter(function (x) { return x.kode === kode && x.saldo > 0 && (!hanyaRilis || x.rilis === 'Lulus'); });
  c.sort(function (a, b) { return String(a.exp || '9999') < String(b.exp || '9999') ? -1 : String(a.exp || '9999') > String(b.exp || '9999') ? 1 : String(a.masuk) < String(b.masuk) ? -1 : 1; });
  var sisa = qty, out = [];
  for (var i = 0; i < c.length && sisa > 0; i++) { var a = Math.min(c[i].saldo, sisa); out.push({ batch: c[i].batch, exp: c[i].exp, qty: a }); c[i].saldo -= a; sisa -= a; }
  return { out: out, kurang: Math.round(sisa * 1000) / 1000 };
}

function gudang(ss, p, akun) {
  var a = p.aksi, d = p.data || {};
  if (a === 'g_data') return gData(ss);
  if (a === 'g_lacak') return gLacak(ss, gTeks(p.batch, 60));
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { ok: false, err: 'Server sibuk, coba lagi' };
  try {
    switch (a) {
      case 'g_mutasi': return gMutasi(ss, p, d, akun);
      case 'g_pesanan': return gPesanan(ss, p, d, akun);
      case 'g_pesanan_status': return gPesananStatus(ss, p, akun);
      case 'g_sj': return gSJ(ss, p, d, akun);
      case 'g_sj_terima': return gSJTerima(ss, p, akun);
      case 'g_tagihan': return gTagihan(ss, p, d, akun);
      case 'g_bayar': return gBayar(ss, p, akun);
      case 'g_opname': return gOpname(ss, p, d, akun);
      case 'g_opname_setuju': return gOpnameSetuju(ss, p, akun);
      case 'g_master': return gMaster(ss, p, d, akun);
      case 'g_nonjual': return gNonJual(ss, p, d, akun);
      case 'g_nonjual_putus': return gNonJualPutus(ss, p, akun);
    }
    return { ok: false, err: 'Aksi gudang tidak dikenal' };
  } finally { lock.releaseLock(); }
}
function gData(ss) {
  var pr = PropertiesService.getScriptProperties();
  if (pr.getProperty('gd_akun_v') !== '1') {   // sekali: daftar pilihan Peran di tab Akun diperluas
    var ak = ss.getSheetByName(TAB.akun);
    if (ak) ak.getRange('C2:C200').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(GD_PERAN.split(', '), true).setAllowInvalid(true).build());
    pr.setProperty('gd_akun_v', '1');
  }
  var k = gKonfig(ss);
  return { ok: true, barang: gRows(ss, 'barang'), pelanggan: gRows(ss, 'pel'), stok: gStok(ss), mutasi: gRows(ss, 'mut', 400),
    pesanan: gRows(ss, 'pes', 300), sj: gRows(ss, 'sj', 300), tagihan: gRows(ss, 'tag', 300), opname: gRows(ss, 'opn', 400),
    nonjual: gRows(ss, 'nj', 300), register: regBaca(ss, 400),
    konfig: { ppnCara: String(k.PPN_CARA || 'Tanpa PPN'), formNo: k.FORM_NO || 'FM.08.GDG-05', formEdisi: k.FORM_EDISI || '', ppn: /tanpa/i.test(String(k.PPN_CARA || 'Tanpa PPN')) ? 0 : Number(k.PPN_TARIF || 0), dppNL: /^\s*\d+\s*\/\s*\d+\s*$/.test(String(k.DPP_NILAI_LAIN)) ? String(k.DPP_NILAI_LAIN) : '11/12', dasarTarif: k.DASAR_TARIF || '', wajibRilis: !/^tidak/i.test(String(k.WAJIB_RILIS_QC || 'Ya')),
      jabSJ: k.JABATAN_TTD_SJ || 'Admin Produksi', namaSJ: k.NAMA_TTD_SJ || '', nipSJ: k.NIP_TTD_SJ || '',
      jabTag: k.JABATAN_TTD_TAGIHAN || 'Kepala Sub Bagian Tata Usaha', namaTag: k.NAMA_TTD_TAGIHAN || '', nipTag: k.NIP_TTD_TAGIHAN || '',
      rekening: k.REKENING || '', npwp: k.NPWP_BPAM || '', kota: k.KOTA || 'Banjarbaru', keperluan: GD_KEPERLUAN }, peran: GD_PERAN };
}
function gBarang(ss, kode) { return gRows(ss, 'barang').filter(function (b) { return b['Kode'] === kode; })[0]; }

function gMutasi(ss, p, d, akun) {
  var jenis = d.jenis, masuk = GD_MASUK.indexOf(jenis) >= 0;
  if (!masuk && GD_KELUAR.indexOf(jenis) < 0) return { ok: false, err: 'Jenis mutasi tidak dikenal' };
  var grup = /Bahan/.test(jenis) ? 'material' : jenis === 'Hasil Produksi' ? 'produksi' : 'material';
  if (jenis === 'Pakai Bahan (Produksi)' && gBoleh(akun, 'produksi')) grup = 'produksi';
  if (!gBoleh(akun, grup)) return gTolak('mencatat ' + jenis.toLowerCase());
  if (gAda(ss, 'mut', p.id + '-1')) return { ok: true, dobel: true };
  var tgl = gTgl(d.tanggal) || gHari(), items = (d.items || []).filter(function (x) { return x && x.kode && Number(x.qty) > 0; });
  if (!items.length) return { ok: false, err: 'Isi minimal satu barang dengan jumlah > 0' };
  var stok = gStok(ss), baris = [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i], b = gBarang(ss, it.kode); if (!b) return { ok: false, err: 'Kode barang ' + it.kode + ' tidak ada di Gd_Barang' };
    var q = Number(it.qty), batch = gTeks(it.batch, 60);
    if (jenis === 'Hasil Produksi') {
      if (b['Jenis'] !== 'Produk') return { ok: false, err: b['Nama'] + ' bukan produk jadi' };
      if (!batch) return { ok: false, err: 'Kode produksi/batch wajib diisi untuk hasil produksi' };
      if (!gTgl(it.exp)) return { ok: false, err: 'Tanggal kedaluwarsa wajib diisi untuk ' + batch };
    }
    if (masuk) baris.push({ b: b, batch: batch || '-', exp: gTgl(it.exp), masuk: q, keluar: 0 });
    else if (batch) {
      var sx = stok.filter(function (x) { return x.kode === it.kode && x.batch === batch; })[0];
      if (!sx || sx.saldo < q) return { ok: false, err: 'Stok ' + b['Nama'] + ' batch ' + batch + ' tidak cukup (ada ' + (sx ? sx.saldo : 0) + ')' };
      sx.saldo -= q; baris.push({ b: b, batch: batch, exp: sx.exp, masuk: 0, keluar: q });
    } else {
      var al = gAlokasi(stok, it.kode, q, false);
      if (al.kurang > 0) return { ok: false, err: 'Stok ' + b['Nama'] + ' kurang ' + al.kurang + ' ' + b['Satuan'] };
      al.out.forEach(function (x) { baris.push({ b: b, batch: x.batch, exp: x.exp, masuk: 0, keluar: x.qty }); });
    }
  }
  baris.forEach(function (x, n) {
    gTambah(ss, 'mut', { 'ID': (p.id || Utilities.getUuid()) + '-' + (n + 1), 'Waktu': new Date(), 'Tanggal': tgl, 'Jenis': jenis, 'Kode Barang': x.b['Kode'], 'Nama Barang': x.b['Nama'],
      'Batch / Lot': x.batch, 'Kedaluwarsa': x.exp, 'Masuk': x.masuk || '', 'Keluar': x.keluar || '', 'Satuan': x.b['Satuan'], 'No. Dokumen': gTeks(d.dok, 80),
      'Pihak': gTeks(d.pihak, 120), 'Catatan': gTeks(d.catatan, 300), 'Oleh': akun.nama });
  });
  return { ok: true, baris: baris.length };
}
// Penerimaan Bahan → stok gudang. Stok bahan dari satu penerimaan selalu disamakan dengan
// keputusan terakhirnya: Diterima/Diterima bersyarat = jumlah hasil hitung; Ditolak/Karantina/Menunggu = 0.
// Bila keputusan atau jumlah diubah, selisihnya dicatat sebagai baris "Koreksi Penerimaan" (riwayat tidak dihapus).
function gSinkronTerima(ss, id, akun) {
  var sh = ss.getSheetByName(TAB.terima); if (!sh || sh.getLastRow() < 2) return;
  var v = sh.getRange(2, 1, sh.getLastRow() - 1, KOL_TERIMA.length).getValues(), c = function (n) { return KOL_TERIMA.indexOf(n); };
  var r = v.filter(function (x) { return x[0] === id; })[0]; if (!r) return;
  var kep = String(r[c('Keputusan')]), target = ['Diterima', 'Diterima bersyarat'].indexOf(kep) >= 0 ? (Number(r[c('Jumlah')]) || 0) : 0;
  var lama = gRows(ss, 'mut', 5000).filter(function (m) { return m['No. Dokumen'] === id && (m['Jenis'] === 'Masuk Bahan' || m['Jenis'] === 'Koreksi Penerimaan'); });
  var sekarang = 0; lama.forEach(function (m) { sekarang += Number(m['Masuk'] || 0) - Number(m['Keluar'] || 0); });
  var selisih = Math.round((target - sekarang) * 1000) / 1000; if (!selisih) return;
  var kodeLama = lama.length ? lama[0] : null;
  var nm = String(r[c('Nama Barang')]).toLowerCase(), kd = String(r[c('Kode Barang')] || '');
  var brg = gRows(ss, 'barang').filter(function (x) { return x['Jenis'] === 'Bahan'; });
  var b = (kodeLama && brg.filter(function (x) { return x['Kode'] === kodeLama['Kode Barang']; })[0]) || brg.filter(function (x) { return kd && x['Kode'] === kd; })[0] ||
    brg.filter(function (x) { var n = String(x['Nama']).toLowerCase(); return n === nm || nm.indexOf(n) >= 0 || n.indexOf(nm) >= 0; })[0];
  var tz = ss.getSpreadsheetTimeZone() || 'Asia/Makassar', tg = r[c('Tanggal Terima')] || r[c('Tanggal Dokumen')];
  tg = tg instanceof Date ? Utilities.formatDate(tg, tz, 'yyyy-MM-dd') : (gTgl(String(tg).slice(0, 10)) || gHari());
  var pertama = !lama.length && selisih > 0;
  gTambah(ss, 'mut', { 'ID': pertama ? id + '-masuk' : id + '-kor-' + Date.now(), 'Waktu': new Date(), 'Tanggal': pertama ? tg : gHari(),
    'Jenis': pertama ? 'Masuk Bahan' : 'Koreksi Penerimaan',
    'Kode Barang': kodeLama ? kodeLama['Kode Barang'] : (b ? b['Kode'] : String(r[c('Nama Barang')]).slice(0, 40)),
    'Nama Barang': kodeLama ? kodeLama['Nama Barang'] : (b ? b['Nama'] : r[c('Nama Barang')]),
    'Batch / Lot': kodeLama ? kodeLama['Batch / Lot'] : String(r[c('No. Dokumen')] || '-'), 'Kedaluwarsa': '',
    'Masuk': selisih > 0 ? selisih : '', 'Keluar': selisih < 0 ? -selisih : '',
    'Satuan': kodeLama ? kodeLama['Satuan'] : (b ? b['Satuan'] : r[c('Satuan')]), 'No. Dokumen': id, 'Pihak': r[c('Pemasok')],
    'Catatan': (pertama ? 'Dari Penerimaan Bahan (' : 'Koreksi otomatis Penerimaan Bahan (keputusan ') + kep + (pertama ? ')' : ', stok ' + sekarang + ' → ' + target + ')') +
      (b || kodeLama ? '' : ' — nama barang belum ada di Gd_Barang'), 'Oleh': akun.nama });
}
function gItemPesanan(ss, items) {
  var out = [], brg = {}; gRows(ss, 'barang').forEach(function (b) { brg[b['Kode']] = b; });
  for (var i = 0; i < items.length; i++) {
    var it = items[i], b = brg[it.kode], q = Number(it.qty);
    if (!b || b['Jenis'] !== 'Produk') return { err: 'Produk ' + it.kode + ' tidak dikenal' };
    if (!(q > 0) || q !== Math.floor(q)) return { err: 'Jumlah ' + b['Nama'] + ' harus bilangan bulat > 0' };
    out.push({ kode: b['Kode'], nama: b['Nama'], qty: q, satuan: b['Satuan'] });
  }
  return { items: out };
}
function gRingkas(items) { return items.map(function (x) { return x.nama.replace(/^Bakula Water /, '') + ' ' + x.qty + ' ' + x.satuan; }).join('; '); }
function gPesanan(ss, p, d, akun) {
  if (!gBoleh(akun, 'pesanan')) return gTolak('mencatat permintaan');
  if (gAda(ss, 'pes', p.id)) return { ok: true, dobel: true };
  var pls = gRows(ss, 'pel'), pl = pls.filter(function (x) { return x['Kode'] === d.pelanggan; })[0];
  if (!pl && d.baru && gTeks(d.baru.nama)) {   // pelanggan umum baru dicatat langsung saat order
    var nm = gTeks(d.baru.nama, 100), ada = pls.filter(function (x) { return String(x['Nama']).toLowerCase() === nm.toLowerCase(); })[0];
    if (ada) pl = ada;
    else {
      var mx = 0; pls.forEach(function (x) { var m = String(x['Kode']).match(/^PLG-(\d+)$/); if (m) mx = Math.max(mx, Number(m[1])); });
      pl = { 'Kode': 'PLG-' + ('00' + (mx + 1)).slice(-3), 'Nama': nm, 'Jenis': gTeks(d.baru.jenis, 40) || 'Umum', 'Alamat': gTeks(d.baru.alamat, 200), 'Kontak': gTeks(d.baru.kontak, 60), 'NPWP': gTeks(d.baru.npwp, 30), 'Termin (hari)': 0, 'Aktif': true };
      gTambah(ss, 'pel', pl);
    }
  }
  if (!pl) return { ok: false, err: 'Pelanggan belum dipilih' };
  var r = gItemPesanan(ss, (d.items || []).filter(function (x) { return x && x.kode && x.qty; })); if (r.err) return { ok: false, err: r.err };
  if (!r.items.length) return { ok: false, err: 'Isi minimal satu produk' };
  var tgl = gTgl(d.tanggal) || gHari(), no = gNomor(ss, 'pes', 'Permintaan', tgl, { pihak: pl['Nama'], rujukan: gRingkas(r.items), oleh: akun.nama });
  gTambah(ss, 'pes', { 'No': no, 'Waktu': new Date(), 'Tanggal': tgl, 'Pelanggan': pl['Kode'] + ' · ' + pl['Nama'], 'Alamat Kirim': gTeks(d.alamat, 200) || pl['Alamat'],
    'Rincian': JSON.stringify(r.items), 'Ringkas': gRingkas(r.items), 'Tgl Kirim Diminta': gTgl(d.tglKirim), 'Status': 'Baru', 'Catatan': gTeks(d.catatan, 300), 'Dicatat Oleh': akun.nama, 'ID': p.id });
  return { ok: true, no: no };
}
function gPesananStatus(ss, p, akun) {
  var st = p.status; if (['Disetujui', 'Batal'].indexOf(st) < 0) return { ok: false, err: 'Status tidak dikenal' };
  if (!gBoleh(akun, 'setuju') && !(st === 'Batal' && gBoleh(akun, 'pesanan'))) return gTolak('menyetujui permintaan');
  var r = gRows(ss, 'pes').filter(function (x) { return x['No'] === p.no; })[0]; if (!r) return { ok: false, err: 'Permintaan tidak ditemukan' };
  if (['Baru', 'Disetujui'].indexOf(r['Status']) < 0) return { ok: false, err: 'Permintaan sudah ' + r['Status'] };
  gUbah(ss, 'pes', 'No', p.no, { 'Status': st, 'Disetujui Oleh': akun.nama + (p.catatan ? ' — ' + gTeks(p.catatan, 200) : '') });
  return { ok: true };
}
function gSJ(ss, p, d, akun) {
  if (!gBoleh(akun, 'distribusi')) return gTolak('membuat surat jalan');
  if (gAda(ss, 'sj', p.id)) return { ok: true, dobel: true };
  var ps = gRows(ss, 'pes').filter(function (x) { return x['No'] === d.pesanan; })[0]; if (!ps) return { ok: false, err: 'Pilih permintaan yang sudah disetujui' };
  if (ps['Status'] !== 'Disetujui') return { ok: false, err: 'Permintaan berstatus ' + ps['Status'] + '; surat jalan hanya untuk permintaan Disetujui' };
  var items = JSON.parse(ps['Rincian'] || '[]'), stok = gStok(ss), kf = gKonfig(ss), wajib = !/^tidak/i.test(String(kf.WAJIB_RILIS_QC || 'Ya')), out = [];
  if (d.qty) items.forEach(function (x) { if (d.qty[x.kode] != null && Number(d.qty[x.kode]) >= 0) x.qty = Math.min(x.qty, Math.floor(Number(d.qty[x.kode]))); });
  items = items.filter(function (x) { return x.qty > 0; }); if (!items.length) return { ok: false, err: 'Tidak ada jumlah yang dikirim' };
  for (var i = 0; i < items.length; i++) {
    var al = gAlokasi(stok, items[i].kode, items[i].qty, wajib);
    if (al.kurang > 0) return { ok: false, err: 'Stok ' + (wajib ? 'lulus rilis QC ' : '') + items[i].nama + ' kurang ' + al.kurang + ' ' + items[i].satuan };
    al.out.forEach(function (x) { out.push({ kode: items[i].kode, nama: items[i].nama, satuan: items[i].satuan, batch: x.batch, exp: x.exp, qty: x.qty }); });
  }
  var tgl = gTgl(d.tanggal) || gHari(), no = gNomor(ss, 'sj', 'Surat Jalan', tgl, { pihak: String(ps['Pelanggan']).split(' · ').pop(), rujukan: ps['No'], oleh: akun.nama });
  out.forEach(function (x, n) {
    gTambah(ss, 'mut', { 'ID': p.id + '-' + (n + 1), 'Waktu': new Date(), 'Tanggal': tgl, 'Jenis': 'Keluar Distribusi', 'Kode Barang': x.kode, 'Nama Barang': x.nama, 'Batch / Lot': x.batch,
      'Kedaluwarsa': x.exp, 'Masuk': '', 'Keluar': x.qty, 'Satuan': x.satuan, 'No. Dokumen': no, 'Pihak': ps['Pelanggan'], 'Catatan': 'Permintaan ' + ps['No'], 'Oleh': akun.nama });
  });
  gTambah(ss, 'sj', { 'No': no, 'Waktu': new Date(), 'Tanggal': tgl, 'No. Pesanan': ps['No'], 'Pelanggan': ps['Pelanggan'], 'Alamat': ps['Alamat Kirim'], 'Kendaraan / Nopol': gTeks(d.kendaraan, 60),
    'Pengemudi': gTeks(d.pengemudi, 80), 'Rincian': JSON.stringify(out), 'Ringkas': gRingkas(items), 'Status': 'Dikirim', 'Catatan': gTeks(d.catatan, 300), 'Dibuat Oleh': akun.nama, 'ID': p.id });
  gUbah(ss, 'pes', 'No', ps['No'], { 'Status': 'Dikirim' });
  return { ok: true, no: no, rincian: out };
}
function gSJTerima(ss, p, akun) {
  if (!gBoleh(akun, 'distribusi')) return gTolak('mengonfirmasi penerimaan');
  var r = gRows(ss, 'sj').filter(function (x) { return x['No'] === p.no; })[0]; if (!r) return { ok: false, err: 'Surat jalan tidak ditemukan' };
  if (!gTeks(p.penerima)) return { ok: false, err: 'Nama penerima wajib diisi' };
  gUbah(ss, 'sj', 'No', p.no, { 'Status': 'Diterima', 'Diterima Oleh': gTeks(p.penerima, 80), 'Tgl Diterima': gTgl(p.tgl) || gHari(), 'Catatan': (r['Catatan'] ? r['Catatan'] + ' | ' : '') + gTeks(p.catatan, 200) });
  return { ok: true };
}
function gTagihan(ss, p, d, akun) {
  if (!gBoleh(akun, 'tagihan')) return gTolak('membuat tagihan');
  if (gAda(ss, 'tag', p.id)) return { ok: true, dobel: true };
  var nos = (d.sj || []).map(String); if (!nos.length) return { ok: false, err: 'Pilih minimal satu surat jalan' };
  var semua = gRows(ss, 'sj'), sjs = semua.filter(function (x) { return nos.indexOf(x['No']) >= 0; });
  if (sjs.length !== nos.length) return { ok: false, err: 'Ada surat jalan yang tidak ditemukan' };
  var pel = sjs[0]['Pelanggan']; if (sjs.some(function (x) { return x['Pelanggan'] !== pel; })) return { ok: false, err: 'Satu tagihan hanya untuk satu pelanggan' };
  var sudah = {}; gRows(ss, 'tag').forEach(function (t) { if (t['Status'] !== 'Batal') String(t['No. Surat Jalan']).split(', ').forEach(function (n) { sudah[n] = t['No']; }); });
  for (var i = 0; i < nos.length; i++) if (sudah[nos[i]]) return { ok: false, err: nos[i] + ' sudah ditagih di ' + sudah[nos[i]] };
  var brg = {}; gRows(ss, 'barang').forEach(function (b) { brg[b['Kode']] = b; });
  var agr = {};
  sjs.forEach(function (s) { JSON.parse(s['Rincian'] || '[]').forEach(function (x) { if (!agr[x.kode]) agr[x.kode] = { kode: x.kode, nama: x.nama, satuan: x.satuan, qty: 0 }; agr[x.kode].qty += Number(x.qty); }); });
  var baris = [], dpp = 0;
  for (var k in agr) {
    var h = Number((brg[k] || {})['Harga Satuan (Rp, belum PPN)'] || 0);
    if (!(h > 0)) return { ok: false, err: 'Harga ' + agr[k].nama + ' belum diisi di tab Gd_Barang' };
    var j = Math.round(h * agr[k].qty); baris.push({ kode: k, nama: agr[k].nama, satuan: agr[k].satuan, qty: agr[k].qty, harga: h, jumlah: j }); dpp += j;
  }
  var kf = gKonfig(ss), cara = String(kf.PPN_CARA || 'Tanpa PPN'), tarif = /tanpa/i.test(cara) ? 0 : Number(kf.PPN_TARIF || 0), fr = /^\s*\d+\s*\/\s*\d+\s*$/.test(String(kf.DPP_NILAI_LAIN)) ? String(kf.DPP_NILAI_LAIN).split('/') : ['11', '12'], fn = Number(fr[0]) || 11, fd = Number(fr[1]) || 12;   // Sheets bisa mengubah 11/12 jadi tanggal
  var bruto = dpp, efektif = tarif * fn / fd / 100;                 // efektif 11% untuk PPN 12% x 11/12
  if (tarif && /termasuk/i.test(cara)) dpp = Math.round(bruto / (1 + efektif));   // harga Pergub sudah termasuk PPN
  var dppNL = tarif ? Math.round(dpp * fn / fd) : 0, ppn = tarif ? (/termasuk/i.test(cara) ? bruto - dpp : Math.round(dppNL * tarif / 100)) : 0, tgl = gTgl(d.tanggal) || gHari();
  var plk = String(pel).split(' · ')[0], pl = gRows(ss, 'pel').filter(function (x) { return x['Kode'] === plk; })[0], termin = Number((pl || {})['Termin (hari)'] || 0);
  var jt = new Date(tgl + 'T00:00:00'); jt.setDate(jt.getDate() + termin);
  var no = gNomor(ss, 'tag', 'Tagihan', tgl, { pihak: String(pel).split(' · ').pop(), nilai: dpp + ppn, rujukan: nos.join(', '), oleh: akun.nama });
  gTambah(ss, 'tag', { 'No': no, 'Waktu': new Date(), 'Tanggal': tgl, 'Jatuh Tempo': Utilities.formatDate(jt, 'Asia/Makassar', 'yyyy-MM-dd'), 'Pelanggan': pel, 'No. Surat Jalan': nos.join(', '),
    'Rincian': JSON.stringify({ baris: baris, tarif: tarif, dppNL: fn + '/' + fd, cara: cara }), 'Harga Jual': dpp, 'DPP Nilai Lain': dppNL, 'PPN': ppn, 'Total': dpp + ppn, 'Dibayar': 0, 'Status': 'Belum Dibayar', 'Catatan': gTeks(d.catatan, 300), 'Dibuat Oleh': akun.nama, 'ID': p.id });
  sjs.forEach(function (s) { gUbah(ss, 'pes', 'No', s['No. Pesanan'], { 'Status': 'Ditagih' }); });
  return { ok: true, no: no, total: dpp + ppn };
}
function gBayar(ss, p, akun) {
  if (!gBoleh(akun, 'bayar')) return gTolak('mencatat pembayaran');
  var t = gRows(ss, 'tag').filter(function (x) { return x['No'] === p.no; })[0]; if (!t) return { ok: false, err: 'Tagihan tidak ditemukan' };
  var j = Number(p.jumlah); if (!(j > 0)) return { ok: false, err: 'Jumlah bayar harus > 0' };
  var dib = Number(t['Dibayar'] || 0) + j, tot = Number(t['Total']);
  if (dib > tot + 0.5) return { ok: false, err: 'Pembayaran melebihi sisa tagihan (sisa Rp' + (tot - Number(t['Dibayar'] || 0)) + ')' };
  gUbah(ss, 'tag', 'No', p.no, { 'Dibayar': dib, 'Status': dib >= tot - 0.5 ? 'Lunas' : 'Dibayar Sebagian', 'Tgl Bayar': gTgl(p.tgl) || gHari(),
    'Catatan': (t['Catatan'] ? t['Catatan'] + ' | ' : '') + 'Bayar Rp' + j + ' ' + gTeks(p.cara, 60) + ' (' + akun.nama + ')' });
  return { ok: true };
}
function gOpname(ss, p, d, akun) {
  if (!gBoleh(akun, 'opname')) return gTolak('mencatat stok opname');
  if (gAda(ss, 'opn', p.id + '-1')) return { ok: true, dobel: true };
  var items = (d.items || []).filter(function (x) { return x && x.kode && x.fisik !== '' && x.fisik != null && isFinite(Number(x.fisik)) && Number(x.fisik) >= 0; });
  if (!items.length) return { ok: false, err: 'Isi minimal satu hasil hitung fisik' };
  var stok = gStok(ss), tgl = gTgl(d.tanggal) || gHari(), no = gNomor(ss, 'opn', 'Stok Opname', tgl, { rujukan: items.length + ' baris', oleh: akun.nama });
  items.forEach(function (it, n) {
    var sx = stok.filter(function (x) { return x.kode === it.kode && x.batch === String(it.batch || ''); })[0], sis = sx ? sx.saldo : 0, b = gBarang(ss, it.kode) || {};
    gTambah(ss, 'opn', { 'No': no, 'Waktu': new Date(), 'Tanggal': tgl, 'Kode Barang': it.kode, 'Nama Barang': b['Nama'] || it.kode, 'Batch / Lot': String(it.batch || ''), 'Stok Sistem': sis,
      'Stok Fisik': Number(it.fisik), 'Selisih': Math.round((Number(it.fisik) - sis) * 1000) / 1000, 'Keterangan': gTeks(it.ket, 200), 'Status': 'Menunggu Persetujuan', 'Dicatat Oleh': akun.nama, 'ID': p.id + '-' + (n + 1) });
  });
  return { ok: true, no: no };
}
function gOpnameSetuju(ss, p, akun) {
  if (!gBoleh(akun, 'setuju')) return gTolak('menyetujui stok opname');
  var sh = gSh(ss, 'opn'), H = GD.opn[1], last = sh.getLastRow(); if (last < 2) return { ok: false, err: 'Data tidak ditemukan' };
  var v = sh.getRange(2, 1, last - 1, H.length).getValues(), c = function (n) { return H.indexOf(n); }, n = 0, tgl = gHari();
  v.forEach(function (r, i) {
    if (r[0] !== p.no || r[c('Status')] !== 'Menunggu Persetujuan') return;
    var s = Number(r[c('Selisih')]), b = gBarang(ss, r[c('Kode Barang')]) || {};
    if (s) gTambah(ss, 'mut', { 'ID': r[c('ID')] + '-adj', 'Waktu': new Date(), 'Tanggal': tgl, 'Jenis': 'Penyesuaian Opname', 'Kode Barang': r[c('Kode Barang')], 'Nama Barang': r[c('Nama Barang')],
      'Batch / Lot': r[c('Batch / Lot')], 'Kedaluwarsa': '', 'Masuk': s > 0 ? s : '', 'Keluar': s < 0 ? -s : '', 'Satuan': b['Satuan'] || '', 'No. Dokumen': p.no, 'Pihak': '', 'Catatan': String(r[c('Keterangan')] || ''), 'Oleh': akun.nama });
    sh.getRange(i + 2, c('Status') + 1).setValue('Disetujui'); sh.getRange(i + 2, c('Disetujui Oleh') + 1).setValue(akun.nama); n++;
  });
  return n ? { ok: true, baris: n } : { ok: false, err: 'Tidak ada baris yang menunggu persetujuan untuk ' + p.no };
}
function gMaster(ss, p, d, akun) {
  if (!gBoleh(akun, 'master')) return gTolak('mengubah daftar barang/pelanggan');
  var k = p.jenis === 'pelanggan' ? 'pel' : 'barang', H = GD[k][1], kode = gTeks(d['Kode'], 20).toUpperCase();
  if (!kode || !gTeks(d['Nama'])) return { ok: false, err: 'Kode dan nama wajib diisi' };
  var o = {}; H.forEach(function (c) { if (d[c] !== undefined) o[c] = typeof d[c] === 'string' ? gTeks(d[c], 200) : d[c]; }); o['Kode'] = kode;
  ['Isi per Karton', 'Harga Satuan (Rp, belum PPN)', 'Stok Minimum', 'Termin (hari)'].forEach(function (c) { if (o[c] !== undefined && o[c] !== '') o[c] = Number(o[c]) || 0; });
  if (o['Aktif'] === undefined) o['Aktif'] = true;
  if (k === 'barang' && o['Harga Satuan (Rp, belum PPN)'] !== undefined) {
    var lama = gBarang(ss, kode);
    if (Number((lama || {})['Harga Satuan (Rp, belum PPN)'] || 0) !== Number(o['Harga Satuan (Rp, belum PPN)']) && !gKepala(akun))
      return { ok: false, err: 'Harga mengikuti tarif Perda/Pergub; hanya Kepala Balai/Koordinator yang dapat mengubahnya.' };
  }
  if (!gUbah(ss, k, 'Kode', kode, o)) gTambah(ss, k, o);
  return { ok: true };
}
// penelusuran batch: dari mana bahan & ke pelanggan mana produk dikirim (untuk penarikan produk)
function gLacak(ss, batch) {
  if (!batch) return { ok: false, err: 'Isi kode batch' };
  var b = batch.toLowerCase();
  return { ok: true, mutasi: gRows(ss, 'mut').filter(function (r) { return String(r['Batch / Lot']).toLowerCase() === b; }),
    rilis: gRilis(ss)[batch] || 'Belum diuji' };
}
// pengeluaran non-penjualan (promosi, rapat dinas, bantuan, sampel uji): diajukan, disetujui Kepala/Koordinator, lalu stok keluar (FEFO)
function gNonJual(ss, p, d, akun) {
  if (!gBoleh(akun, 'nonjual')) return gTolak('mengajukan pengeluaran non-penjualan');
  if (gAda(ss, 'nj', p.id)) return { ok: true, dobel: true };
  if (GD_KEPERLUAN.indexOf(d.keperluan) < 0) return { ok: false, err: 'Pilih keperluan' };
  if (!gTeks(d.penerima)) return { ok: false, err: 'Nama penerima wajib diisi' };
  if (gTeks(d.catatan).length < 5) return { ok: false, err: 'Dasar pengeluaran wajib diisi (nomor nota dinas/undangan/surat permohonan)' };
  var r = gItemPesanan(ss, (d.items || []).filter(function (x) { return x && x.kode && x.qty; })); if (r.err) return { ok: false, err: r.err };
  if (!r.items.length) return { ok: false, err: 'Isi minimal satu produk' };
  var tgl = gTgl(d.tanggal) || gHari(), no = gNomor(ss, 'nj', 'BAST Non-Penjualan', tgl, { pihak: gTeks(d.penerima, 100), rujukan: d.keperluan, oleh: akun.nama });
  gTambah(ss, 'nj', { 'No': no, 'Waktu': new Date(), 'Tanggal': tgl, 'Keperluan': d.keperluan, 'Penerima': gTeks(d.penerima, 100), 'Instansi / Lokasi': gTeks(d.instansi, 160),
    'Rincian': JSON.stringify(r.items), 'Ringkas': gRingkas(r.items), 'Status': 'Diajukan', 'Diajukan Oleh': akun.nama, 'Catatan': gTeks(d.catatan, 300), 'ID': p.id });
  return { ok: true, no: no };
}
function gNonJualPutus(ss, p, akun) {
  if (!gKepala(akun)) return gTolak('menyetujui pengeluaran non-penjualan (Kepala Balai/Koordinator)');
  var r = gRows(ss, 'nj').filter(function (x) { return x['No'] === p.no; })[0]; if (!r) return { ok: false, err: 'Pengajuan tidak ditemukan' };
  if (r['Status'] !== 'Diajukan') return { ok: false, err: 'Pengajuan sudah ' + r['Status'] };
  if (p.status === 'Ditolak') { gUbah(ss, 'nj', 'No', p.no, { 'Status': 'Ditolak', 'Disetujui Oleh': akun.nama + (p.catatan ? ' — ' + gTeks(p.catatan, 200) : '') }); return { ok: true }; }
  var items = JSON.parse(r['Rincian'] || '[]'), stok = gStok(ss), kf = gKonfig(ss), wajib = !/^tidak/i.test(String(kf.WAJIB_RILIS_QC || 'Ya')), out = [];
  for (var i = 0; i < items.length; i++) {
    var al = gAlokasi(stok, items[i].kode, items[i].qty, wajib);
    if (al.kurang > 0) return { ok: false, err: 'Stok ' + (wajib ? 'lulus rilis QC ' : '') + items[i].nama + ' kurang ' + al.kurang + ' ' + items[i].satuan };
    al.out.forEach(function (x) { out.push({ kode: items[i].kode, nama: items[i].nama, satuan: items[i].satuan, batch: x.batch, exp: x.exp, qty: x.qty }); });
  }
  var tgl = gHari();
  out.forEach(function (x, n) {
    gTambah(ss, 'mut', { 'ID': r['ID'] + '-' + (n + 1), 'Waktu': new Date(), 'Tanggal': tgl, 'Jenis': 'Keluar Non-Penjualan', 'Kode Barang': x.kode, 'Nama Barang': x.nama, 'Batch / Lot': x.batch,
      'Kedaluwarsa': x.exp, 'Masuk': '', 'Keluar': x.qty, 'Satuan': x.satuan, 'No. Dokumen': p.no, 'Pihak': r['Penerima'] + (r['Instansi / Lokasi'] ? ' · ' + r['Instansi / Lokasi'] : ''), 'Catatan': r['Keperluan'], 'Oleh': akun.nama });
  });
  gUbah(ss, 'nj', 'No', p.no, { 'Status': 'Dikeluarkan', 'Disetujui Oleh': akun.nama, 'Rincian': JSON.stringify(out) });
  return { ok: true, rincian: out };
}

// =====================================================================
// ---------- TUGAS HARIAN (checklist CPPOB per peran, pola OPS Bakula) ----------
// Daftar form & jadwal ada di amdk/tugas.js. Di sini: simpan isian, temuan (butir tidak sesuai), verifikasi harian koordinator.
var TG = {
  isi: ['Tugas_Harian', ['ID', 'Waktu', 'Tanggal', 'Slot', 'Kode', 'Judul', 'Peran', 'Petugas', 'Ringkasan', 'Tidak Sesuai', 'Isi', 'Catatan', 'Status Verifikasi', 'Diverifikasi Oleh', 'Waktu Verifikasi']],
  tmn: ['Tugas_Temuan', ['ID', 'Waktu', 'Tanggal', 'Kode', 'Judul', 'Uraian', 'Petugas', 'Status', 'Tindak Lanjut', 'Ditangani Oleh', 'Waktu Tutup']]
};
function tSh(ss, k) {
  var d = TG[k], sh = ss.getSheetByName(d[0]);
  if (!sh) { sh = ss.insertSheet(d[0]); sh.getRange(1, 1, 1, d[1].length).setValues([d[1]]).setFontWeight('bold').setFontColor('#ffffff').setBackground('#0b3a63').setWrap(true); sh.setFrozenRows(1); sh.getRange('D:D').setNumberFormat('@'); }
  return sh;
}
function tRows(ss, k, maks) {
  var sh = tSh(ss, k), last = sh.getLastRow(), H = TG[k][1], tz = ss.getSpreadsheetTimeZone() || 'Asia/Makassar';
  if (last < 2) return [];
  var mulai = Math.max(2, last - (maks || 1500) + 1);
  return sh.getRange(mulai, 1, last - mulai + 1, H.length).getValues().filter(function (r) { return r[0] !== ''; }).map(function (r) {
    var o = {}; H.forEach(function (c, i) { var x = r[i]; o[c] = x instanceof Date ? Utilities.formatDate(x, tz, /^Waktu/.test(c) ? 'yyyy-MM-dd HH:mm' : 'yyyy-MM-dd') : x; }); return o;
  });
}
function tKoord(akun) { var j = String(akun.jabatan || akun.peran || '').toLowerCase(); return /koord|kepala|admin produksi|admin operasional/.test(j) && !/pengawas/.test(j); }
function tugas(ss, p, akun) {
  var a = p.aksi;
  if (a === 't_data') {
    var batas = Utilities.formatDate(new Date(Date.now() - 35 * 864e5), 'Asia/Makassar', 'yyyy-MM-dd');
    return { ok: true, isi: tRows(ss, 'isi').filter(function (r) { return r['Tanggal'] >= batas; }).map(function (r) { delete r['Isi']; return r; }),
      temuan: tRows(ss, 'tmn', 600).filter(function (r) { return r['Status'] !== 'Selesai' || r['Tanggal'] >= batas; }) };
  }
  if (a === 't_detail') { var r0 = tRows(ss, 'isi').filter(function (r) { return r['ID'] === p.id; })[0]; return r0 ? { ok: true, isi: r0 } : { ok: false, err: 'Data tidak ditemukan' }; }
  if (/pengawas/i.test(akun.jabatan)) return { ok: false, err: 'Akun Pengawas hanya dapat melihat data' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba lagi' };
  try {
    if (a === 't_kirim') {
      var d = p.data || {};
      if (!/^FM\.AMDK-[A-Z]{3}-\d{2}$/.test(String(d.kode || ''))) return { ok: false, err: 'Kode form tidak dikenal' };
      if (!gTgl(d.tanggal)) return { ok: false, err: 'Tanggal tidak valid' };
      var semua = tRows(ss, 'isi');
      if (semua.some(function (r) { return r['ID'] === p.id; })) return { ok: true, dobel: true };
      var slot = gTeks(d.slot, 10);
      if (semua.some(function (r) { return r['Kode'] === d.kode && r['Tanggal'] === d.tanggal && String(r['Slot']) === slot; }))
        return { ok: false, err: 'Form ini sudah diisi untuk ' + d.tanggal + (slot ? ' jam ' + slot : ''), kode: 'DUPLIKAT' };
      var ts = (d.tidakSesuai || []).map(function (x) { return gTeks(x, 160); }).slice(0, 30);
      tSh(ss, 'isi').appendRow([p.id, new Date(), d.tanggal, slot, d.kode, gTeks(d.judul, 120), gTeks(d.peran, 40), akun.nama, gTeks(d.ringkas, 400), ts.join('; '),
        JSON.stringify(d.isi || {}).slice(0, 20000), gTeks(d.catatan, 500), 'Menunggu', '', '']);
      ts.forEach(function (u, i) { tSh(ss, 'tmn').appendRow([p.id + '-' + (i + 1), new Date(), d.tanggal, d.kode, gTeks(d.judul, 120), u + (d.catatan ? ' — ' + gTeks(d.catatan, 200) : ''), akun.nama, 'Terbuka', '', '', '']); });
      return { ok: true, temuan: ts.length };
    }
    if (a === 't_verif') {
      if (!tKoord(akun)) return gTolak('memverifikasi tugas harian');
      var sh = tSh(ss, 'isi'), H = TG.isi[1], last = sh.getLastRow(), n = 0; if (last < 2) return { ok: false, err: 'Belum ada isian' };
      var v = sh.getRange(2, 1, last - 1, H.length).getValues(), tz = ss.getSpreadsheetTimeZone() || 'Asia/Makassar', c = function (x) { return H.indexOf(x); };
      v.forEach(function (r, i) {
        var tg = r[c('Tanggal')] instanceof Date ? Utilities.formatDate(r[c('Tanggal')], tz, 'yyyy-MM-dd') : String(r[c('Tanggal')]);
        if (tg === p.tanggal && r[c('Status Verifikasi')] === 'Menunggu') { sh.getRange(i + 2, c('Status Verifikasi') + 1, 1, 3).setValues([['Diverifikasi', akun.nama, new Date()]]); n++; }
      });
      return { ok: true, baris: n };
    }
    if (a === 't_temuan') {
      var st = p.status; if (['Ditindaklanjuti', 'Selesai'].indexOf(st) < 0) return { ok: false, err: 'Status tidak dikenal' };
      if (st === 'Selesai' && !tKoord(akun)) return gTolak('menutup temuan');
      if (!gTeks(p.tindak)) return { ok: false, err: 'Tindak lanjut wajib diisi' };
      var s2 = tSh(ss, 'tmn'), H2 = TG.tmn[1], l2 = s2.getLastRow(); if (l2 < 2) return { ok: false, err: 'Temuan tidak ditemukan' };
      var ids = s2.getRange(2, 1, l2 - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) if (ids[i][0] === p.id) {
        var lama = s2.getRange(i + 2, H2.indexOf('Tindak Lanjut') + 1).getValue();
        s2.getRange(i + 2, H2.indexOf('Status') + 1, 1, 4).setValues([[st, (lama ? lama + ' | ' : '') + gTeks(p.tindak, 300), akun.nama, st === 'Selesai' ? new Date() : '']]);
        return { ok: true };
      }
      return { ok: false, err: 'Temuan tidak ditemukan' };
    }
    return { ok: false, err: 'Aksi tugas tidak dikenal' };
  } finally { lock.releaseLock(); }
}

// ---------- ganti PIN sendiri ----------
function pinLemah(p) {
  if (/^(\d)\1+$/.test(p)) return true;                                   // 111111
  var naik = '0123456789012345', turun = '9876543210987654';
  if (naik.indexOf(p) >= 0 || turun.indexOf(p) >= 0) return true;          // 123456, 654321
  if (/^(\d\d)\1\1$/.test(p) || /^(\d\d\d)\1$/.test(p)) return true;          // 121212, 123123
  return false;
}
function gantiPin(ss, p, akun) {
  var lama = String(p.pin || '').trim(), baru = String(p.pinBaru || '').trim();
  if (!/^\d{6}$/.test(baru)) return { ok: false, err: 'PIN baru harus 6 angka' };
  if (baru === lama) return { ok: false, err: 'PIN baru sama dengan PIN lama' };
  if (pinLemah(baru)) return { ok: false, err: 'PIN terlalu mudah ditebak (angka berulang/berurutan). Pilih kombinasi lain.' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba lagi' };
  try {
    var sh = ss.getSheetByName(TAB.akun), n = sh.getLastRow() - 1; if (n < 1) return { ok: false, err: 'Akun tidak ditemukan' };
    var v = sh.getRange(2, 1, n, 4).getDisplayValues(), baris = -1;
    for (var i = 0; i < v.length; i++) {
      if (String(v[i][1]).trim() === baru) return { ok: false, err: 'PIN ini sudah dipakai akun lain. Pilih PIN lain.' };
      if (baris < 0 && String(v[i][1]).trim() === lama && v[i][0] === akun.nama) baris = i;
    }
    if (baris < 0) return { ok: false, err: 'Akun tidak ditemukan' };
    sh.getRange(baris + 2, 2).setNumberFormat('@').setValue(baru);
    sh.getRange(baris + 2, 5).setValue('');   // PIN awal sudah diganti pemiliknya
    return { ok: true };
  } finally { lock.releaseLock(); }
}

// ---------- Kelola Akun (khusus Pengawas): tambah petugas, atur ulang PIN, jabatan, aktif/nonaktif ----------
// PIN tidak pernah dikirim ke aplikasi. PIN awal ditandai "Wajib Ganti PIN" = Ya: petugas harus menggantinya saat pertama masuk.
function kelolaAkun(ss, p, akun) {
  if (!/pengawas/i.test(akun.jabatan)) return { ok: false, err: 'Kelola Akun hanya untuk Pengawas' };
  var pinSaya = String(p.pin || '').trim();
  if (!/^\d{6}$/.test(pinSaya) || pinLemah(pinSaya)) return { ok: false, kode: 'PINLEMAH', err: 'PIN Anda terlalu mudah ditebak untuk mengelola akun. Ganti dulu PIN Anda.' };
  var jabatanBoleh = GD_PERAN.split(',').map(function (x) { return x.trim(); }).filter(function (x) { return !/pengawas/i.test(x); });
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba lagi' };
  try {
    var sh = ss.getSheetByName(TAB.akun), n = Math.max(sh.getLastRow() - 1, 1), rg = sh.getRange(2, 1, n, 5), v = rg.getDisplayValues(), m = rg.getValues();
    var daftar = function () {
      return v.map(function (r, i) { return { baris: i + 2, nama: String(r[0]).trim(), jabatan: String(r[2]).trim() || 'Operator', aktif: akunAktif(m[i][3]), adaPin: /^\d{4,8}$/.test(String(r[1]).trim()), wajib: /^ya$/i.test(String(r[4] || '').trim()) }; })
        .filter(function (x) { return x.nama; });
    };
    if (p.aksi === 'akun_daftar') return { ok: true, akun: daftar(), jabatan: jabatanBoleh };
    var d = p.data || {}, cekPinBaru = function (pin, kecuali) {
      if (!/^\d{6}$/.test(pin)) return 'PIN awal harus 6 angka';
      for (var i = 0; i < v.length; i++) if (i + 2 !== kecuali && String(v[i][1]).trim() === pin) return 'PIN ini sudah dipakai akun lain. Pilih PIN lain.';
      return kecuali && String(v[kecuali - 2][1]).trim() === pin ? 'PIN ini sama dengan PIN yang sekarang. Pilih PIN lain.' : '';
    };
    var tanda = function (b) {
      if (!sh.getRange(1, 5).getValue()) sh.getRange(1, 5, 1, 2).setValues([['Wajib Ganti PIN', 'Terakhir Diatur']]);
      sh.getRange(b, 6).setValue(akun.nama + ' · ' + Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone() || 'Asia/Makassar', 'yyyy-MM-dd HH:mm'));
    };
    var e, pin = String(d.pinAwal || '').trim();
    if (p.aksi === 'akun_tambah') {
      var nama = String(d.nama || '').replace(/\s+/g, ' ').trim();
      if (!/^[A-Za-z][A-Za-z .,'\-]{2,59}$/.test(nama)) return { ok: false, err: 'Nama 3–60 huruf (boleh titik, koma, tanda hubung)' };
      if (jabatanBoleh.indexOf(d.jabatan) < 0) return { ok: false, err: 'Pilih jabatan dari daftar' };
      if (v.some(function (r) { return String(r[0]).trim().toLowerCase() === nama.toLowerCase(); })) return { ok: false, err: 'Nama ini sudah punya akun. Pakai Atur ulang PIN.' };
      if ((e = cekPinBaru(pin, 0))) return { ok: false, err: e };
      var kosong = 0; for (var i = 0; i < v.length; i++) if (!String(v[i][0]).trim() && !String(v[i][1]).trim()) { kosong = i + 2; break; }
      if (!kosong) kosong = v.length + 2;
      sh.getRange(kosong, 2).setNumberFormat('@');
      sh.getRange(kosong, 1, 1, 5).setValues([[nama, pin, d.jabatan, true, 'Ya']]); tanda(kosong);
      return { ok: true };
    }
    var b = Number(d.baris), k = b - 2;
    if (!(k >= 0 && k < v.length) || !d.nama || String(v[k][0]).trim() !== String(d.nama).trim()) return { ok: false, err: 'Daftar akun sudah berubah. Muat ulang lalu coba lagi.' };
    if (/pengawas/i.test(v[k][2])) return { ok: false, err: 'Akun Pengawas hanya bisa diubah pemiliknya lewat Ganti PIN' };
    if (p.aksi === 'akun_pin') {
      if ((e = cekPinBaru(pin, b))) return { ok: false, err: e };
      sh.getRange(b, 2).setNumberFormat('@').setValue(pin); sh.getRange(b, 5).setValue('Ya'); tanda(b);
      return { ok: true };
    }
    if (p.aksi === 'akun_ubah') {
      if (jabatanBoleh.indexOf(d.jabatan) < 0) return { ok: false, err: 'Pilih jabatan dari daftar' };
      sh.getRange(b, 3, 1, 2).setValues([[d.jabatan, d.aktif === true]]); tanda(b);
      return { ok: true };
    }
    return { ok: false, err: 'Aksi tidak dikenal' };
  } finally { lock.releaseLock(); }
}

// ---------- daftar petugas untuk halaman Pantau (tanpa PIN) ----------
function pantauAkun(ss) {
  var sh = ss.getSheetByName(TAB.akun), n = sh.getLastRow() - 1; if (n < 1) return { ok: true, akun: [] };
  var v = sh.getRange(2, 1, n, 4).getValues();
  return { ok: true, akun: v.filter(function (r) { return r[0] && (r[3] === true || /^(true|ya)$/i.test(String(r[3]))) && !/^contoh/i.test(r[0]); })
    .map(function (r) { return { nama: String(r[0]), jabatan: String(r[2] || 'Operator') }; }) };
}
