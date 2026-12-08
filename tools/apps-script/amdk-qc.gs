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
    switch (p.aksi) {
      case 'masuk': return { ok: true, nama: akun.nama, peran: akun.peran, konfig: konfig(ss) };
      case 'konfig': return { ok: true, peran: akun.peran, konfig: konfig(ss) };
      case 'kirim_fisik': return kirimUji(ss, 'fisik', p, akun);
      case 'kirim_mikro': return kirimUji(ss, 'mikro', p, akun);
      case 'riwayat': return riwayat(ss, p);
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
  var rg = sh.getRange(2, 1, sh.getLastRow() - 1, 4);
  var v = rg.getDisplayValues(), m = rg.getValues();
  for (var i = 0; i < v.length; i++) {
    var a = m[i][3], aktif = a === true || ['TRUE', 'YA', 'BENAR'].indexOf(String(a).toUpperCase()) >= 0;
    if (String(v[i][1]).trim() === pin && aktif) {
      var peran = /koord/i.test(v[i][2]) ? 'Koordinator' : 'Operator';
      return { nama: v[i][0], peran: peran };
    }
  }
  return null;
}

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
      if (p.tglTerima) sh.getRange(r, col('Tanggal Terima')).setValue(String(p.tglTerima).slice(0, 10));
      if (p.kondisi) sh.getRange(r, col('Kondisi Fisik')).setValue(String(p.kondisi).slice(0, 100));
      if (['Diterima', 'Diterima bersyarat', 'Ditolak', 'Karantina'].indexOf(p.keputusan) >= 0) sh.getRange(r, col('Keputusan')).setValue(p.keputusan);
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
  akun.getRange('C2:C200').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['Operator', 'Koordinator'], true).build());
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
