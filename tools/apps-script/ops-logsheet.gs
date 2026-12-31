/**
 * OPS BAKULA – penghubung aplikasi operator ke Google Sheet
 * "Logsheet Operasional Intake dan BGT - BPAM Banjarbakula".
 *
 * Cara pasang (sekali saja, oleh pemilik sheet):
 * 1. Buka Google Sheet logsheet > Ekstensi > Apps Script.
 * 2. Hapus isi Code.gs, tempel seluruh isi file ini, Simpan.
 * 3. Terapkan > Deployment baru > jenis "Aplikasi web":
 *      Jalankan sebagai: Saya;  Yang memiliki akses: Siapa saja.
 *    Izinkan akses saat diminta, lalu salin URL aplikasi web (…/exec).
 * 4. Tempel URL itu di Netlify: Environment variables > OPS_SCRIPT_URL.
 *
 * Akun operator diatur di tab "Akun_Operator" (Nama, PIN, Peran, Lokasi, Aktif).
 * PIN diperiksa di sini, bukan di aplikasi.
 */

var TAB_INTAKE = 'Input_Intake';
var TAB_KEJADIAN = 'Kejadian';
var TAB_AKUN = 'Akun_Operator';
var TAB_DAFTAR = 'Daftar';
var BARIS_AWAL = 3;        // baris data pertama di Input_Intake & Input_BGT
var JAM_MULAI_HARI = 7;    // hari laporan intake dimulai pukul 07.00
var MAKS_GAGAL = 30;       // percobaan PIN salah per 10 menit (seluruh aplikasi)

function doGet(e) { return keluaran({ ok: true, info: 'OPS BAKULA aktif' }); }

function doPost(e) {
  var p = {};
  try { p = JSON.parse(e.postData.contents); } catch (x) { return keluaran({ ok: false, err: 'Data tidak terbaca' }); }
  return keluaran(tangani(p));
}

function keluaran(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function tangani(p) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var cache = CacheService.getScriptCache();
    if (p.aksi === 'rekap_publik') return rekapPublik(ss);   // agregat tanpa nama untuk WebGIS, tanpa PIN
    var gagal = Number(cache.get('pin_gagal') || 0);
    if (gagal >= MAKS_GAGAL) return { ok: false, err: 'Terlalu banyak PIN salah. Coba lagi 10 menit lagi.' };
    var akun = cariAkun(ss, p.pin);
    if (!akun) {
      cache.put('pin_gagal', String(gagal + 1), 600);
      return { ok: false, err: 'PIN salah atau akun tidak aktif', kode: 'PIN' };
    }
    if (hanyaBaca(akun) && !AKSI_BACA[p.aksi]) return { ok: false, err: 'Akun baca saja: tidak bisa mengirim atau mengubah data' };
    switch (p.aksi) {
      case 'masuk': return { ok: true, nama: akun.nama, peran: akun.peran, lokasi: akun.lokasi };
      case 'status_intake': return statusUnit(ss, p, UNIT.intake);
      case 'kirim_intake': return sesudahLog(kirimUnit(ss, p, akun, UNIT.intake), p, akun, 'Intake');
      case 'status_bgt': return statusUnit(ss, p, UNIT.bgt);
      case 'kirim_bgt': return sesudahLog(kirimUnit(ss, p, akun, UNIT.bgt), p, akun, 'BGT 1');
      case 'status_darurat': return statusUnit(ss, p, UNIT.darurat);
      case 'kirim_darurat': return sesudahLog(kirimUnit(ss, p, akun, UNIT.darurat), p, akun, 'Intake Darurat');
      case 'status_ipa': return statusIpa(ss, p);
      case 'kirim_ipa': return sesudahLog(kirimIpa(ss, p, akun), p, akun, 'IPA (Produksi)');
      case 'data_harian': if (p.unit === 'ipa') return dataIpa(ss, p); return dataHarian(ss, p, UNIT[p.unit] || UNIT.intake);
      case 'kirim_kejadian': return sesudahKejadian(kirimKejadian(ss, p, akun), p, akun);
      case 'kirim_genset': return kirimGenset(ss, p, akun);
      case 'status_genset': return statusGenset(ss, p);
      case 'verifikasi': return verifikasi(ss, p, akun);
      case 'status_verif': return statusVerif(ss, p);
      case 'jadwal': return jadwal(ss, p);
      case 'kirim_form': return kirimForm(ss, p, akun);
      case 'riwayat_form': return riwayatForm(ss, p);
      case 'unggah_foto': return unggahFoto(ss, p, akun);
      case 'ganti_pin': return gantiPin(ss, p, akun);
      case 'lihat_foto': return lihatFoto(ss, p, akun);
      case 'lihat_pos': return lihatPos(p);
      case 'daftar_pos': return daftarPos(p);
      case 'kirim_serah': return kirimSerah(ss, p, akun);
      case 'serah_terakhir': return serahTerakhir(ss, p, akun);
      case 'daftar_temuan': return daftarTemuan(ss, p, akun);
      case 'ubah_temuan': return ubahTemuan(ss, p, akun);
      case 'kepatuhan': return kepatuhan(ss, p, akun);
      case 'tes_notif': return tesNotif(ss, p, akun);
    }
    return { ok: false, err: 'Aksi tidak dikenal' };
  } catch (err) {
    return { ok: false, err: String((err && err.message) || err) };
  }
}

// Akun belajar (Peran "Magang", "Tamu", atau "Baca Saja"): server hanya melayani aksi melihat di daftar ini.
// Aksi baru otomatis tertutup sampai ditambahkan di sini. Foto & kepatuhan petugas sengaja tidak dibuka.
var AKSI_BACA = { masuk: 1, status_intake: 1, status_bgt: 1, status_darurat: 1, status_genset: 1, status_ipa: 1, status_verif: 1, data_harian: 1, jadwal: 1,
  riwayat_form: 1, daftar_temuan: 1, serah_terakhir: 1, lihat_pos: 1, daftar_pos: 1 };
function hanyaBaca(akun) { return /magang|tamu|baca saja/i.test(String(akun.peran || '')); }

function cariAkun(ss, pin) {
  pin = String(pin || '').trim();
  if (!/^\d{4,8}$/.test(pin)) return null;
  var sh = ss.getSheetByName(TAB_AKUN);
  if (!sh || sh.getLastRow() < 2) return null;
  var rg = sh.getRange(2, 1, sh.getLastRow() - 1, 5);
  var v = rg.getDisplayValues(), mentah = rg.getValues();   // PIN dibaca sebagai teks agar angka 0 di depan tidak hilang
  for (var i = 0; i < v.length; i++) {
    var a = mentah[i][4], aktif = a === true || ['TRUE', 'YA', 'BENAR'].indexOf(String(a).toUpperCase()) >= 0;
    if (String(v[i][1]).trim() === pin && aktif) {
      return { nama: v[i][0], peran: v[i][2] || 'Operator', lokasi: v[i][3] || '', baris: i + 2 };
    }
  }
  return null;
}

// ---------- utilitas tanggal & urutan ----------
function zona(ss) { return ss.getSpreadsheetTimeZone() || 'Asia/Makassar'; }
function keTanggal(ss, s) { return Utilities.parseDate(s + ' 00:00', zona(ss), 'yyyy-MM-dd HH:mm'); }
function kunci(ss, tgl, jamPecahan) {
  // urutan dalam satu hari laporan: 07.00 … 23.00, lalu 00.00 … 06.00
  var t = (tgl instanceof Date) ? Utilities.formatDate(tgl, zona(ss), 'yyyyMMdd') : String(tgl).replace(/-/g, '');
  var j = jamDari(ss, jamPecahan);
  return Number(t) * 100 + (j < JAM_MULAI_HARI ? j + 24 : j);
}
function jamDari(ss, v) {
  if (v instanceof Date) return Number(Utilities.formatDate(v, zona(ss), 'H'));
  if (typeof v === 'number') return Math.round(v * 24) % 24;
  return Number(String(v).split(':')[0]);
}
function angka(x) {
  if (x === null || x === undefined || x === '') return '';
  var n = Number(String(x).replace(',', '.'));
  return isFinite(n) ? n : '';
}
function barisTerakhir(sh) {
  var n = sh.getMaxRows() - BARIS_AWAL + 1;
  var a = sh.getRange(BARIS_AWAL, 1, n, 1).getValues();
  for (var i = a.length - 1; i >= 0; i--) if (a[i][0] !== '' && a[i][0] !== null) return BARIS_AWAL + i;
  return BARIS_AWAL - 1;
}

// ---------- konfigurasi unit (kolom sheet) ----------
// intake: A tgl, B jam, C shift, D..AH data (31 kolom), AI:AJ cek otomatis, AK..AP data aplikasi
// bgt   : A tgl, B jam, C shift, D..AC data (26 kolom), AD:AE cek otomatis, AF..AJ data aplikasi
var UNIT = {
  intake: { tab: TAB_INTAKE, jamMulai: 7, np: 4, nData: 31, cek: 35, app: 37, nApp: 6, iBatas: 2, iFaktor: 6,
            ekstra: ['tekJar', 'debit'], otoKol: ['awlr', 'dn900', 'pematang'],
            otoJudul: ['Muka air bendung AWLR (m)', 'Debit DN900 logger (L/dtk)', 'Debit Pematang logger (L/dtk)'] },
  darurat: { tab: 'Input_Darurat', jamMulai: 7, np: 4, nData: 31, cek: 35, app: 37, nApp: 6, iBatas: 2, iFaktor: 6,
            ekstra: ['tekJar', 'debit'], otoKol: ['awlr', 'dn900', 'pematang'],
            otoJudul: ['Muka air bendung AWLR (m)', 'Debit DN900 logger (L/dtk)', 'Debit Pematang logger (L/dtk)'] },
  bgt:    { tab: 'Input_BGT', jamMulai: 8, np: 3, nData: 26, cek: 30, app: 32, nApp: 5, iBatas: 4, iFaktor: 7,
            ekstra: ['level', 'debit'], otoKol: ['pematang', 'dn900'],
            otoJudul: ['Debit Pematang logger (L/dtk)', 'Debit DN900 logger (L/dtk)'] }
};
function kunciU(ss, U, tgl, jamPecahan) {
  var t = (tgl instanceof Date) ? Utilities.formatDate(tgl, zona(ss), 'yyyyMMdd') : String(tgl).replace(/-/g, '');
  var j = jamDari(ss, jamPecahan);
  return Number(t) * 100 + (j < U.jamMulai ? j + 24 : j);
}
function pastikanKolom(sh, n) { var m = sh.getMaxColumns(); if (m < n) sh.insertColumnsAfter(m, n - m); }
function baris(ss, U, r, jamTxt) {
  var tz = zona(ss), o = { tanggal: Utilities.formatDate(r[0], tz, 'yyyy-MM-dd'), jam: jamDari(ss, jamTxt), operator: r[3],
    lwbp: r[4], wbp: r[5], kvarh: r[6], v: r[7], a: r[8], hz: r[9], cos: r[10], pompa: [] };
  for (var j = 0; j < U.np; j++) { var c = 11 + j * 5; o.pompa.push({ st: r[c], tek: r[c + 1], v: r[c + 2], a: r[c + 3], hz: r[c + 4] }); }
  var e = 11 + U.np * 5;
  o[U.ekstra[0]] = r[e]; o[U.ekstra[1]] = r[e + 1]; o.catatan = r[e + 2];
  return o;
}

// ---------- status untuk aplikasi ----------
function statusUnit(ss, p, U) {
  var sh = ss.getSheetByName(U.tab);
  var d = ss.getSheetByName(TAB_DAFTAR).getRange('E2:E9').getValues();
  var akhir = barisTerakhir(sh);
  var hasil = { ok: true, batas: { arusMin: d[U.iBatas][0], arusMax: d[U.iBatas + 1][0] }, faktor: d[U.iFaktor][0], terisi: [], terakhir: null };
  if (akhir < BARIS_AWAL) return hasil;
  var n = akhir - BARIS_AWAL + 1;
  var v = sh.getRange(BARIS_AWAL, 1, n, U.cek + 1).getValues();
  var jamTampil = sh.getRange(BARIS_AWAL, 2, n, 1).getDisplayValues();   // jam dibaca dari teks "07:00" agar aman dari selisih zona waktu tahun 1899
  var tz = zona(ss), tglMinta = String(p.tanggal || '');
  var idxAkhir = -1, kAkhir = -1;
  for (var i = 0; i < v.length; i++) {
    if (v[i][0] === '') continue;
    var k = kunciU(ss, U, v[i][0], jamTampil[i][0]);
    if (k > kAkhir) { kAkhir = k; idxAkhir = i; }
    if (Utilities.formatDate(v[i][0], tz, 'yyyy-MM-dd') === tglMinta) {
      hasil.terisi.push({ jam: jamDari(ss, jamTampil[i][0]), operator: v[i][3], cekStan: v[i][U.cek - 1], cekArus: v[i][U.cek] });
    }
  }
  if (idxAkhir >= 0) hasil.terakhir = baris(ss, U, v[idxAkhir], jamTampil[idxAkhir][0]);
  return hasil;
}

// ---------- data harian untuk analisa (maks. 8 hari laporan) ----------
function dataHarian(ss, p, U) {
  var sh = ss.getSheetByName(U.tab);
  var d = ss.getSheetByName(TAB_DAFTAR).getRange('E2:E9').getValues();
  var akhir = barisTerakhir(sh), hasil = { ok: true, unit: p.unit, faktor: d[U.iFaktor][0], batas: { arusMin: d[U.iBatas][0], arusMax: d[U.iBatas + 1][0] }, baris: [] };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.tanggal || '')) || akhir < BARIS_AWAL) return hasil;
  var hari = Math.min(8, Math.max(1, Number(p.hari) || 1));
  var t1 = keTanggal(ss, p.tanggal), t0 = new Date(t1.getTime() - (hari - 1) * 864e5);
  var n = akhir - BARIS_AWAL + 1, tz = zona(ss);
  var v = sh.getRange(BARIS_AWAL, 1, n, U.app + U.nApp - 1).getValues();
  var jamTampil = sh.getRange(BARIS_AWAL, 2, n, 1).getDisplayValues();
  for (var i = 0; i < n; i++) {
    if (!(v[i][0] instanceof Date)) continue;
    if (v[i][0] < t0 || v[i][0] > t1) continue;
    var o = baris(ss, U, v[i], jamTampil[i][0]), oto = {};
    U.otoKol.forEach(function (k, m) { oto[k] = v[i][U.app + 2 + m]; });
    o.oto = oto; o.cekStan = v[i][U.cek - 1]; o.cekArus = v[i][U.cek];
    hasil.baris.push(o);
  }
  return hasil;
}

// ---------- simpan pembacaan per jam ----------
function kirimUnit(ss, p, akun, U) {
  var d = p.data || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.tanggal || ''))) return { ok: false, err: 'Tanggal laporan tidak valid' };
  var jam = Number(d.jam);
  if (!(jam >= 0 && jam <= 23 && Math.floor(jam) === jam)) return { ok: false, err: 'Jam tidak valid' };
  var pompa = d.pompa || [];
  if (pompa.length !== U.np) return { ok: false, err: 'Data pompa tidak lengkap' };
  var ST = ['ON', 'OFF', 'STANDBY', 'RUSAK'];
  for (var i = 0; i < U.np; i++) if (ST.indexOf(pompa[i].st) < 0) return { ok: false, err: 'Status pompa ' + (i + 1) + ' belum dipilih' };

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba kirim lagi' };
  try {
    var sh = ss.getSheetByName(U.tab);
    pastikanKolom(sh, U.app + U.nApp - 1);
    var akhir = barisTerakhir(sh);
    var tz = zona(ss);
    var n = Math.max(0, akhir - BARIS_AWAL + 1);
    var blokA = n ? sh.getRange(BARIS_AWAL, 1, n, 2).getValues() : [];
    var blokJ = n ? sh.getRange(BARIS_AWAL, 2, n, 1).getDisplayValues() : [];
    var blokD = n ? sh.getRange(BARIS_AWAL, 4, n, U.nData).getValues() : [];
    var blokK = n ? sh.getRange(BARIS_AWAL, U.app, n, U.nApp).getValues() : [];

    // kiriman ulang dari antrean HP: anggap sudah tersimpan
    for (var i = 0; i < n; i++) if (p.id && blokK[i][0] === p.id) return { ok: true, ulang: true };
    // satu jam hanya boleh diisi sekali
    for (var i = 0; i < n; i++) {
      if (blokA[i][0] === '') continue;
      if (Utilities.formatDate(blokA[i][0], tz, 'yyyy-MM-dd') === d.tanggal && jamDari(ss, blokJ[i][0]) === jam) {
        return { ok: false, err: 'Jam ' + ('0' + jam).slice(-2) + '.00 tanggal ini sudah diisi oleh ' + (blokD[i][0] || 'operator lain') + '. Hubungi koordinator bila perlu koreksi.', kode: 'DUPLIKAT' };
      }
    }

    var barisA = [keTanggal(ss, d.tanggal), jam / 24];
    var barisD = [akun.nama, angka(d.lwbp), angka(d.wbp), angka(d.kvarh), angka(d.v), angka(d.a), angka(d.hz), angka(d.cos)];
    for (var j = 0; j < U.np; j++) {
      var q = pompa[j], on = q.st === 'ON';
      barisD.push(q.st, on ? angka(q.tek) : '', on ? angka(q.v) : '', on ? angka(q.a) : '', on ? angka(q.hz) : '');
    }
    barisD.push(angka(d[U.ekstra[0]]), angka(d[U.ekstra[1]]), String(d.catatan || '').slice(0, 500));
    // data otomatis dari server saat operator mengirim (AWLR BWS & logger Onpoint), untuk dicocokkan dengan bacaan manual
    var oto = d.otomatis || {};
    var barisK = [String(p.id || Utilities.getUuid()), new Date(), 'Aplikasi OPS'].concat(U.otoKol.map(function (k) { return angka(oto[k]); }));
    var hd = sh.getRange(BARIS_AWAL - 1, U.app, 1, U.nApp);
    if (hd.getValues()[0].join('') === '' || sh.getRange(BARIS_AWAL - 1, U.app + 3).getValue() === '')
      hd.setValues([['ID kiriman', 'Waktu kirim', 'Sumber'].concat(U.otoJudul)]);

    var kBaru = kunciU(ss, U, d.tanggal, jam / 24);
    var kAkhir = n ? kunciU(ss, U, blokA[n - 1][0], blokJ[n - 1][0]) : -1;
    if (kBaru > kAkhir) {
      var r = akhir + 1;
      sh.getRange(r, 1, 1, 2).setValues([barisA]);
      sh.getRange(r, 4, 1, U.nData).setValues([barisD]);
      sh.getRange(r, U.app, 1, U.nApp).setValues([barisK]);
    } else {
      // kiriman terlambat (misalnya dari antrean offline): sisipkan lalu urutkan ulang
      var semua = [];
      for (var i = 0; i < n; i++) {
        var kosong = blokA[i][0] === '' || blokA[i][0] === null;   // baris kosong di tengah ditaruh paling bawah
        semua.push({ k: kosong ? Infinity : kunciU(ss, U, blokA[i][0], blokJ[i][0]), a: blokA[i], d: blokD[i], x: blokK[i] });
      }
      semua.push({ k: kBaru, a: barisA, d: barisD, x: barisK });
      semua.sort(function (u, w) { return u.k === w.k ? 0 : (u.k < w.k ? -1 : 1); });
      sh.getRange(BARIS_AWAL, 1, n + 1, 2).setValues(semua.map(function (o) { return o.a; }));
      sh.getRange(BARIS_AWAL, 4, n + 1, U.nData).setValues(semua.map(function (o) { return o.d; }));
      sh.getRange(BARIS_AWAL, U.app, n + 1, U.nApp).setValues(semua.map(function (o) { return o.x; }));
    }
    SpreadsheetApp.flush();
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

// ---------- simpan kejadian ----------
function kirimKejadian(ss, p, akun) {
  var d = p.data || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.tanggal || ''))) return { ok: false, err: 'Tanggal tidak valid' };
  if (!d.jenis || !d.uraian) return { ok: false, err: 'Jenis dan uraian kejadian wajib diisi' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba kirim lagi' };
  try {
    var sh = ss.getSheetByName(TAB_KEJADIAN);
    var a = sh.getRange(2, 11, Math.max(1, sh.getMaxRows() - 1), 1).getValues();
    for (var i = 0; i < a.length; i++) if (p.id && a[i][0] === p.id) return { ok: true, ulang: true };
    var col = sh.getRange(2, 1, sh.getMaxRows() - 1, 1).getValues();
    var r = 2;
    for (var i = col.length - 1; i >= 0; i--) if (col[i][0] !== '' && col[i][0] !== null) { r = i + 3; break; }
    var jamKe = function (s) { if (!/^\d{1,2}:\d{2}$/.test(String(s || ''))) return ''; var t = s.split(':'); return (Number(t[0]) * 60 + Number(t[1])) / 1440; };
    sh.getRange(r, 4).clearDataValidations();   // daftar lokasi di sheet belum memuat BGT 1/Intake Darurat/IPA; tanpa ini laporan bisa ditolak
    sh.getRange(r, 1, 1, 11).setValues([[
      keTanggal(ss, d.tanggal), jamKe(d.mulai), jamKe(d.selesai), d.lokasi || 'Intake Mandi Kapau', d.aset || '',
      d.jenis, String(d.uraian).slice(0, 1000), String(d.tindakan || '').slice(0, 1000), akun.nama, false, String(p.id || '')
    ]]);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

// ---------- genset (FM.08-TRS-04 Genset Intake, FM.08-TRS-11 Genset BGT) ----------
var TAB_GENSET = 'Input_Genset';
var KOL_GENSET = ['Tanggal laporan', 'Jam', 'Lokasi', 'Hour meter (jam)', 'Tekanan oli (kg/cm2)', 'Suhu (°C)', 'Tegangan (V)', 'Arus (A)',
  'Frekuensi (Hz)', 'Putaran (rpm)', 'Solar (L)', 'Oli (L)', 'Keterangan', 'Operator', 'Waktu kirim', 'ID'];
function tabLog(ss, nama, kol) {
  var sh = ss.getSheetByName(nama);
  if (!sh) { sh = ss.insertSheet(nama); sh.getRange(1, 1, 1, kol.length).setValues([kol]).setFontWeight('bold').setBackground('#dce6f1'); sh.setFrozenRows(1); }
  return sh;
}
function kirimGenset(ss, p, akun) {
  var d = p.data || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.tanggal || ''))) return { ok: false, err: 'Tanggal tidak valid' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba kirim lagi' };
  try {
    var sh = tabLog(ss, TAB_GENSET, KOL_GENSET), n = sh.getLastRow();
    if (n > 1 && p.id) { var ids = sh.getRange(2, 16, n - 1, 1).getValues(); for (var i = 0; i < ids.length; i++) if (ids[i][0] === p.id) return { ok: true, ulang: true }; }
    sh.appendRow([keTanggal(ss, d.tanggal), Number(d.jam) / 24, d.lokasi || 'BGT 1', angka(d.hm), angka(d.tek), angka(d.temp), angka(d.v), angka(d.a),
      angka(d.hz), angka(d.rpm), angka(d.solar), angka(d.oli), String(d.ket || '').slice(0, 500), akun.nama, new Date(), String(p.id || '')]);
    sh.getRange(sh.getLastRow(), 1).setNumberFormat('dd/MM/yyyy'); sh.getRange(sh.getLastRow(), 2).setNumberFormat('HH:mm');
    return { ok: true };
  } finally { lock.releaseLock(); }
}
function statusGenset(ss, p) {
  var sh = ss.getSheetByName(TAB_GENSET); if (!sh || sh.getLastRow() < 2) return { ok: true, terisi: [], terakhir: null };
  var z = zona(ss), v = sh.getRange(2, 1, sh.getLastRow() - 1, 13).getValues(), terisi = [], terakhir = null;
  v.forEach(function (r) {
    if (!(r[0] instanceof Date) || String(r[2]) !== String(p.lokasi || 'BGT 1')) return;
    var t = Utilities.formatDate(r[0], z, 'yyyy-MM-dd'), j = r[1] instanceof Date ? Number(Utilities.formatDate(r[1], z, 'H')) : Math.round(Number(r[1]) * 24) % 24;
    if (t === p.tanggal) terisi.push(j);
    terakhir = { tanggal: t, jam: j, hm: r[3], solar: r[10] };
  });
  return { ok: true, terisi: terisi, terakhir: terakhir };
}
// ---------- logsheet per jam IPA, operator Produksi (FM.08-PRO-01 + FM.08-PRO-13), hari laporan mulai 08.00 ----------
var TAB_IPA = 'Input_IPA', IPA_W = ['250', '500'], IPA_F = ['op', 'bak', 'stroke', 'kons', 'scu', 'level', 'koag', 'flok', 'sed', 'filt', 'head', 'bw'];
var IPA_NF = { op: 'Status', bak: 'No. bak', stroke: 'Stroke/skala', kons: 'Kons PAC (%)', scu: 'Nilai SCU', level: 'Level reservoir', koag: 'Koagulasi', flok: 'Flokulasi', sed: 'Sedimentasi', filt: 'Filtrasi', head: 'Headloss', bw: 'Backwash' };
var IPA_PILIH = { op: ['Jalan', 'Berhenti'], koag: ['Normal', 'Gangguan'], flok: ['Baik', 'Halus', 'Terapung'], sed: ['Jernih', 'Keruh', 'Buang lumpur'], filt: ['Normal', 'Perlu backwash', 'Gangguan'], bw: ['Tidak', 'Ya'] };
var KOL_IPA = ['Tanggal laporan', 'Jam', 'Operator', 'Stan flowmeter (m3)', 'Debit (L/dtk)', 'Tekanan intake (Hz)']
  .concat([].concat.apply([], IPA_W.map(function (w) { return IPA_F.map(function (f) { return 'WTP ' + w + ' ' + IPA_NF[f]; }); })))
  .concat(['Catatan', 'Peringatan', 'Debit DN900 logger (L/dtk)', 'Waktu kirim', 'ID']);
function kirimIpa(ss, p, akun) {
  var d = p.data || {}, jam = Number(d.jam);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.tanggal || ''))) return { ok: false, err: 'Tanggal laporan tidak valid' };
  if (d.jam === '' || d.jam == null || !(jam >= 0 && jam <= 23 && Math.floor(jam) === jam)) return { ok: false, err: 'Jam tidak valid' };
  if (!d.u || !d.u['250'] || !d.u['500']) return { ok: false, err: 'Data WTP tidak lengkap' };
  for (var i = 0; i < IPA_W.length; i++) {
    var x = d.u[IPA_W[i]];
    for (var k in IPA_PILIH) if (!(x.op === 'Berhenti' && k !== 'op') && IPA_PILIH[k].indexOf(x[k]) < 0) return { ok: false, err: 'WTP ' + IPA_W[i] + ': ' + IPA_NF[k] + ' belum dipilih' };
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba kirim lagi' };
  try {
    var sh = tabLog(ss, TAB_IPA, KOL_IPA), n = sh.getLastRow() - 1, z = zona(ss);
    if (n > 0) {
      var v = sh.getRange(2, 1, n, 3).getValues(), ids = sh.getRange(2, KOL_IPA.length, n, 1).getValues();
      for (var a = 0; a < n; a++) if (p.id && ids[a][0] === p.id) return { ok: true, ulang: true };
      for (var b = 0; b < n; b++) if (v[b][0] instanceof Date && Utilities.formatDate(v[b][0], z, 'yyyy-MM-dd') === d.tanggal && Number(v[b][1]) === jam)
        return { ok: false, err: 'Jam ' + ('0' + jam).slice(-2) + '.00 tanggal ini sudah diisi oleh ' + (v[b][2] || 'operator lain') + '. Hubungi koordinator bila perlu koreksi.', kode: 'DUPLIKAT' };
    }
    var r = [keTanggal(ss, d.tanggal), jam, akun.nama, angka(d.stan), angka(d.debit), angka(d.hz)];
    IPA_W.forEach(function (w) {
      var x = d.u[w], jalan = x.op !== 'Berhenti';
      IPA_F.forEach(function (f) { r.push(f === 'op' ? x.op : !jalan ? '' : IPA_PILIH[f] ? x[f] : f === 'bak' ? String(x[f] == null ? '' : x[f]).slice(0, 20) : angka(x[f])); });
    });
    r.push(String(d.catatan || '').slice(0, 500), (Array.isArray(d.peringatan) ? d.peringatan : []).join('; ').slice(0, 500), angka((d.otomatis || {}).dn900), new Date(), String(p.id || ''));
    sh.appendRow(r); sh.getRange(sh.getLastRow(), 1).setNumberFormat('dd/MM/yyyy');
    return { ok: true };
  } finally { lock.releaseLock(); }
}
function barisIpa(z, r) {
  var o = { tanggal: Utilities.formatDate(r[0], z, 'yyyy-MM-dd'), jam: Number(r[1]), operator: r[2], stan: r[3], debit: r[4], hz: r[5], u: {} }, c = 6;
  IPA_W.forEach(function (w) { var x = {}; IPA_F.forEach(function (f) { x[f] = r[c++]; }); o.u[w] = x; });
  o.catatan = r[c]; o.peringatan = String(r[c + 1] || ''); return o;
}
function urutIpa(o) { return Number(o.tanggal.replace(/-/g, '')) * 100 + (o.jam < 8 ? o.jam + 24 : o.jam); }
function semuaIpa(ss, maks) {
  var sh = ss.getSheetByName(TAB_IPA); if (!sh || sh.getLastRow() < 2) return [];
  var n = Math.min(maks, sh.getLastRow() - 1), z = zona(ss);
  return sh.getRange(sh.getLastRow() - n + 1, 1, n, KOL_IPA.length).getValues().filter(function (r) { return r[0] instanceof Date; }).map(function (r) { return barisIpa(z, r); });
}
function statusIpa(ss, p) {
  var out = { ok: true, terisi: [], terakhir: null }, ka = -1;
  semuaIpa(ss, 1500).forEach(function (o) {
    if (urutIpa(o) > ka) { ka = urutIpa(o); out.terakhir = o; }
    if (o.tanggal === String(p.tanggal || '')) out.terisi.push({ jam: o.jam, operator: o.operator, cekStan: /stan/i.test(o.peringatan) ? 'Periksa' : 'OK', cekArus: o.peringatan ? 'Periksa' : 'OK' });
  });
  return out;
}
function dataIpa(ss, p) {
  var hari = Math.min(8, Math.max(1, Number(p.hari) || 1)), t1 = String(p.tanggal || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t1)) return { ok: true, unit: 'ipa', baris: [] };
  var t0 = Utilities.formatDate(new Date(keTanggal(ss, t1).getTime() - (hari - 1) * 864e5), zona(ss), 'yyyy-MM-dd');
  return { ok: true, unit: 'ipa', baris: semuaIpa(ss, 12000).filter(function (o) { return o.tanggal >= t0 && o.tanggal <= t1; }).sort(function (a, b) { return urutIpa(a) - urutIpa(b); }) };
}
// ---------- verifikasi harian oleh koordinator / pengawas ----------
var TAB_VERIF = 'Verifikasi';
var KOL_VERIF = ['Tanggal laporan', 'Logsheet', 'Status', 'Catatan', 'Nama', 'Peran', 'Waktu', 'ID'];
function bolehVerif(akun) { return /koordinator|pengawas|kepala/i.test(String(akun.peran || '')); }
function verifikasi(ss, p, akun) {
  if (!bolehVerif(akun)) return { ok: false, err: 'Hanya koordinator atau pengawas yang dapat memverifikasi' };
  var d = p.data || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.tanggal || ''))) return { ok: false, err: 'Tanggal tidak valid' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba kirim lagi' };
  try {
    var sh = tabLog(ss, TAB_VERIF, KOL_VERIF);
    sh.appendRow([keTanggal(ss, d.tanggal), String(d.unit || ''), d.status === 'Perlu perbaikan' ? 'Perlu perbaikan' : 'Disetujui',
      String(d.catatan || '').slice(0, 500), akun.nama, akun.peran, new Date(), String(p.id || '')]);
    sh.getRange(sh.getLastRow(), 1).setNumberFormat('dd/MM/yyyy');
    return { ok: true };
  } finally { lock.releaseLock(); }
}
function statusVerif(ss, p) {
  var sh = ss.getSheetByName(TAB_VERIF); if (!sh || sh.getLastRow() < 2) return { ok: true, daftar: [] };
  var z = zona(ss), v = sh.getRange(2, 1, sh.getLastRow() - 1, 7).getValues(), out = [];
  v.forEach(function (r) { if (r[0] instanceof Date) out.push({ tanggal: Utilities.formatDate(r[0], z, 'yyyy-MM-dd'), unit: r[1], status: r[2], catatan: r[3], nama: r[4], peran: r[5] }); });
  return { ok: true, daftar: out.slice(-60) };
}

// ---------- jadwal shift operator (tab Jadwal_Shift: baris 1 nama, baris 2 unit, baris 3+ tanggal & kode P/S/M/X) ----------
function jadwal(ss, p) {
  var sh = ss.getSheetByName('Jadwal_Shift'); if (!sh || sh.getLastRow() < 3) return { ok: true, jadwal: [] };
  var z = zona(ss), nc = sh.getLastColumn(), v = sh.getRange(1, 1, sh.getLastRow(), nc).getValues(), dari = String(p.dari || ''), sampai = String(p.sampai || '9999');
  var out = [];
  for (var i = 2; i < v.length; i++) {
    var t = v[i][0] instanceof Date ? Utilities.formatDate(v[i][0], z, 'yyyy-MM-dd') : String(v[i][0]).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || t < dari || t > sampai) continue;
    for (var c = 2; c < nc; c++) { var k = String(v[i][c]).trim().toUpperCase(); if (v[0][c] && /^[PSMX]$/.test(k)) out.push({ t: t, u: String(v[1][c]).trim(), n: String(v[0][c]).trim(), k: k }); }
  }
  return { ok: true, jadwal: out };
}

// ---------- form SOP 2026 (daftar periksa FM.08-TRS / FM.08-TU) ----------
var TAB_FORM = 'Input_FormSOP';
var KOL_FORM = ['Tanggal', 'Kode form', 'Judul', 'Lokasi', 'Shift', 'Petugas', 'Ringkasan', 'Temuan / perlu tindak lanjut', 'Isi (JSON)', 'Waktu kirim', 'ID'];
function kirimForm(ss, p, akun) {
  var d = p.data || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.tanggal || ''))) return { ok: false, err: 'Tanggal tidak valid' };
  if (!/^FM\.08[-.][A-Z]+-\d{2}$/.test(String(d.kode || ''))) return { ok: false, err: 'Kode form tidak dikenal' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba kirim lagi' };
  try {
    var sh = tabLog(ss, TAB_FORM, KOL_FORM), n = sh.getLastRow();
    if (n > 1 && p.id) { var ids = sh.getRange(2, 11, n - 1, 1).getValues(); for (var i = 0; i < ids.length; i++) if (ids[i][0] === p.id) return { ok: true, ulang: true }; }
    var isi = JSON.stringify(d.isi || {}).slice(0, 45000);
    sh.appendRow([keTanggal(ss, d.tanggal), d.kode, String(d.judul || '').slice(0, 200), String(d.lokasi || '').slice(0, 100), String(d.shift || ''), akun.nama,
      String(d.ringkasan || '').slice(0, 300), String(d.temuan || '').slice(0, 2000), isi, new Date(), String(p.id || ''),
      ((d.isi && d.isi.foto) || []).map(function (f) { return f.s + ': https://drive.google.com/file/d/' + f.id + '/view'; }).join('\n')]);
    if (sh.getRange(1, 12).getValue() === '') sh.getRange(1, 12).setValue('Foto bukti (Drive, privat)').setFontWeight('bold');
    sh.getRange(sh.getLastRow(), 1).setNumberFormat('dd/MM/yyyy');
    return { ok: true };
  } finally { lock.releaseLock(); }
}
function riwayatForm(ss, p) {
  var sh = ss.getSheetByName(TAB_FORM); if (!sh || sh.getLastRow() < 2) return { ok: true, daftar: [] };
  var bln = /^\d{4}-\d{2}$/.test(String(p.bulan || '')) ? String(p.bulan) : '';  // laporan bulanan: baca seluruh baris bulan itu
  var z = zona(ss), n = sh.getLastRow() - 1, a = bln ? 0 : Math.max(0, n - 400), v = sh.getRange(2 + a, 1, n - a, 11).getValues(), out = [];
  v.forEach(function (r) {
    if (!(r[0] instanceof Date)) return;
    if (r[1] === 'FM.08-TU-28') r[1] = 'FM.08-TU-27';   // kode lama (salah ketik di kop form) → kode resmi Daftar FM
    if (p.kode && r[1] !== p.kode) return;
    if (bln && Utilities.formatDate(r[0], z, 'yyyy-MM') !== bln) return;
    var o = { tanggal: Utilities.formatDate(r[0], z, 'yyyy-MM-dd'), kode: r[1], judul: r[2], lokasi: r[3], shift: r[4], petugas: r[5], ringkasan: r[6], temuan: r[7], id: r[10],
      waktu: r[9] instanceof Date ? Utilities.formatDate(r[9], z, 'yyyy-MM-dd HH:mm') : '' };
    if (p.lengkap && !(bln && /-KBR-/.test(r[1]))) { try { o.isi = JSON.parse(r[8]); } catch (e) { o.isi = {}; } }
    out.push(o);
  });
  return { ok: true, daftar: bln ? out : out.slice(-(Number(p.maks) || 60)) };
}


// ---------- rekap publik untuk WebGIS GeoSPAM (tanpa nama petugas, tanpa teks bebas) ----------
function rekapPublik(ss) {
  var cache = CacheService.getScriptCache(), c = cache.get('rekap_publik_v1');
  if (c) return JSON.parse(c);
  var tz = zona(ss), HARI = 45, t0 = new Date(Date.now() - HARI * 864e5), f = function (d) { return Utilities.formatDate(d, tz, 'yyyy-MM-dd'); };
  var out = { ok: true, dibuat: Utilities.formatDate(new Date(), tz, "yyyy-MM-dd'T'HH:mm"), hari: HARI, form: [], log: {}, kej: [] };
  var sh = ss.getSheetByName(TAB_FORM);
  if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 8).getValues().forEach(function (r) {
    if (!(r[0] instanceof Date) || r[0] < t0) return;
    var g = String(r[6]), m = g.match(/^(\d+)\/(\d+)/), tm = g.match(/(\d+) temuan/);
    out.form.push({ t: f(r[0]), k: String(r[1]), s: String(r[4]), ok: m ? +m[1] : null, n: m ? +m[2] : null, tem: tm ? +tm[1] : 0 });
  });
  ['intake', 'darurat', 'bgt'].forEach(function (u) { out.log[u] = rekapLog(ss, UNIT[u], t0, f); });
  var kj = ss.getSheetByName(TAB_KEJADIAN);
  if (kj && kj.getLastRow() > 1) kj.getRange(2, 1, kj.getLastRow() - 1, 6).getValues().forEach(function (r) {
    if (!(r[0] instanceof Date) || r[0] < t0) return;
    out.kej.push({ t: f(r[0]), lokasi: String(r[3]).slice(0, 60), jenis: String(r[5]).slice(0, 60) });
  });
  try { cache.put('rekap_publik_v1', JSON.stringify(out), 300); } catch (e) {}
  return out;
}
function rekapLog(ss, U, t0, f) {
  var sh = ss.getSheetByName(U.tab); if (!sh) return [];
  var akhir = barisTerakhir(sh); if (akhir < BARIS_AWAL) return [];
  var e = 11 + U.np * 5, v = sh.getRange(BARIS_AWAL, 1, akhir - BARIS_AWAL + 1, e + 2).getValues(), H = {};
  var num = function (x) { var n = Number(String(x).replace(',', '.')); return x === '' || x === null || isNaN(n) ? null : n; };
  v.forEach(function (r) {
    if (!(r[0] instanceof Date) || r[0] < t0) return;
    var t = f(r[0]), h = H[t] = H[t] || { t: t, jam: 0, dS: 0, dN: 0, aS: 0, aN: 0, on: 0, apS: 0, apN: 0 };
    h.jam++;
    var d = num(r[e + 1]); if (d !== null) { h.dS += d; h.dN++; }
    var a = num(r[8]); if (a !== null) { h.aS += a; h.aN++; }
    for (var j = 0; j < U.np; j++) { var c = 11 + j * 5; if (String(r[c]).toUpperCase() === 'ON') { h.on++; var pa = num(r[c + 3]); if (pa !== null) { h.apS += pa; h.apN++; } } }
  });
  var r1 = function (x) { return Math.round(x * 10) / 10; };
  return Object.keys(H).sort().map(function (k) { var h = H[k];
    return { t: k, jam: h.jam, debit: h.dN ? r1(h.dS / h.dN) : null, a: h.aN ? r1(h.aS / h.aN) : null, on: r1(h.on / h.jam), ap: h.apN ? r1(h.apS / h.apN) : null }; });
}


// ---------- foto bukti form SOP: disimpan di folder Drive pemilik skrip (privat, tidak dibagikan) ----------
var PROP_FOTO = 'folder_foto_sop';
function folderFoto() {
  var pr = PropertiesService.getScriptProperties(), id = pr.getProperty(PROP_FOTO), f = null;
  if (id) { try { f = DriveApp.getFolderById(id); if (f.isTrashed()) f = null; } catch (e) { f = null; } }
  if (!f) { f = DriveApp.createFolder('OPS Bakula - Foto Bukti Form SOP'); pr.setProperty(PROP_FOTO, f.getId()); }
  return f;
}
function subFolder(parent, nama) { var it = parent.getFoldersByName(nama); return it.hasNext() ? it.next() : parent.createFolder(nama); }
// Jalankan SEKALI dari editor (pilih fungsi izinkanFoto > Jalankan) agar Google meminta izin akses Drive.
function izinkanFoto() { Logger.log('Folder foto: ' + folderFoto().getUrl()); }
function unggahFoto(ss, p, akun) {
  var x = p.foto || {};
  if (!/^FM\.08[-.][A-Z]+-\d{2}$/.test(String(x.kode || '')) && !/^TMN-[\w-]{1,40}$/.test(String(x.kode || ''))) return { ok: false, err: 'Kode form tidak dikenal' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(x.tanggal || ''))) return { ok: false, err: 'Tanggal tidak valid' };
  if (['sebelum', 'sesudah', 'temuan', 'selesai'].indexOf(String(x.slot)) < 0) return { ok: false, err: 'Jenis foto tidak dikenal' };
  var b64 = String(x.b64 || '');
  if (b64.length < 2000 || b64.length > 3500000) return { ok: false, err: 'Ukuran foto tidak wajar' };
  var cache = CacheService.getScriptCache(), kunci = 'foto_' + String(p.id || ''), ada = p.id ? cache.get(kunci) : null;
  if (ada) return { ok: true, id: ada, ulang: true };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba kirim lagi' };
  try {
    // Drive: OPS Bakula - Foto Bukti Form SOP / 2026-12 / 2026-12-03 · Nama Petugas / TRS-06_sesudah_0942.jpg
    var tz = zona(ss), petugas = String(akun.nama).replace(/[\\\/:*?"<>|]/g, '').trim().slice(0, 40) || 'Petugas';
    var jam = Utilities.formatDate(new Date((x.meta && x.meta.waktu) || Date.now()), tz, 'HHmm');
    var nama = x.kode.replace('FM.08-', '') + '_' + x.slot + '_' + jam + '_' + String(p.id || '').slice(-4) + '.jpg';
    var blob = Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', nama);
    var bulan = subFolder(folderFoto(), x.tanggal.slice(0, 7));
    var file = subFolder(bulan, x.tanggal + ' · ' + petugas).createFile(blob);
    file.setDescription(JSON.stringify({ petugas: akun.nama, kode: x.kode, tanggal: x.tanggal, slot: x.slot, meta: x.meta || {} }).slice(0, 2000));
    if (p.id) cache.put(kunci, file.getId(), 21600);
    return { ok: true, id: file.getId() };
  } finally { lock.releaseLock(); }
}
function lihatFoto(ss, p, akun) {
  var id = String(p.idFoto || '');
  if (!/^[\w-]{20,}$/.test(id)) return { ok: false, err: 'ID foto tidak valid' };
  var f; try { f = DriveApp.getFileById(id); } catch (e) { return { ok: false, err: 'Foto tidak ditemukan' }; }
  var akar = folderFoto().getId(), dalam = false, naik = function (fol, n) { if (n > 3) return; var it = fol.getParents(); while (it.hasNext()) { var q = it.next(); if (q.getId() === akar) dalam = true; else naik(q, n + 1); } };
  naik(f, 0);
  if (!dalam) return { ok: false, err: 'Foto bukan dari aplikasi ini' };
  var d = {}; try { d = JSON.parse(f.getDescription() || '{}'); } catch (e) {}
  if (!/koordinator|pengawas|kepala/i.test(akun.peran || '') && d.petugas !== akun.nama) return { ok: false, err: 'Foto hanya bisa dilihat petugas pengirim dan koordinator' };
  return { ok: true, mime: 'image/jpeg', b64: Utilities.base64Encode(f.getBlob().getBytes()) };
}

// ---------- ganti PIN oleh operator sendiri ----------
function gantiPin(ss, p, akun) {
  var baru = String(p.pinBaru || '').trim();
  if (!/^\d{4,8}$/.test(baru)) return { ok: false, err: 'PIN baru harus 4–8 angka' };
  if (baru === String(p.pin).trim()) return { ok: false, err: 'PIN baru sama dengan PIN lama' };
  if (/^(\d)\1+$/.test(baru) || '0123456789'.indexOf(baru) >= 0 || '9876543210'.indexOf(baru) >= 0) return { ok: false, err: 'PIN terlalu mudah ditebak (angka sama/berurutan)' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba lagi' };
  try {
    var sh = ss.getSheetByName(TAB_AKUN), v = sh.getRange(2, 2, sh.getLastRow() - 1, 1).getDisplayValues();
    for (var i = 0; i < v.length; i++) if (i + 2 !== akun.baris && String(v[i][0]).trim() === baru) return { ok: false, err: 'PIN itu tidak bisa dipakai, pilih kombinasi lain' };
    var c = sh.getRange(akun.baris, 2); c.setNumberFormat('@'); c.setValue(baru);
    return { ok: true };
  } finally { lock.releaseLock(); }
}


// =================== LAPORAN BULANAN OTOMATIS (pemicu tiap tgl 3, pukul 06) ===================
// Menyusun "Laporan Bulanan Operasi & Pemeliharaan SPAM" (PDF, Folio, KOP, ttd Ade): kegiatan SOP, analisa mesin & pompa Intake/BGT,
// analisa hidrologi & hidrometri (AWLR, logger debit, hujan, debit sungai), kesimpulan, dokumentasi foto; menyimpan PDF ke Drive › 01 BPAM Banjarbakula › 2026 › Dokumen Lainnya › Laporan Bulanan Pemeliharaan SPAM (OPS Bakula),
// lalu membuang folder foto yang sudah berumur 6 bulan ke Trash (bisa dipulihkan 30 hari). Jejak dicatat di tab Log_Laporan.
var LB = { folder: '1h5hByIYkzxPKKkF-3LpDdZRYqLOfIjTY', kop: '1oWLJ9QxyZaNxGQbZkS4ZENQdcVh3LI5Q', tpl: '19egoCjQFsftDzN5mN9reZpy3-wzfOvQAdlI7X-FRl3I', mulai: '2026-12-03',
  ttdAde: '1Hsv62eXUy_RXw1EE9dPepOscQIGacuT4',   // TTD Ade Nafis Prawira - laporan (natural).png
  ttdWahidah: '1_1Srlk6kyNwgVLfjEEKgrZvuxDokmF8a',   // TTD Wahidah - laporan (natural).png
  kiri: ['Mengetahui,', 'Kepala Seksi Distribusi', 'WAHIDAH, S.A.P.', 'NIP. 19770105 199703 2 002'],
  kanan: ['Disusun oleh,', 'Pengelola Sumber Daya Air Ahli Pertama', 'ADE NAFIS PRAWIRA, S.T.', 'NIP. 19980618 202421 1 008'],
  awlr: { waspada: 9.00, siaga: 8.85, awas: 8.70, tinggi: 10.40 }, prased: 60,
  hujan: 'https://api.open-meteo.com/v1/forecast?latitude=-3.4568&longitude=114.962&daily=precipitation_sum&timezone=Asia%2FSingapore',
  sungai: 'https://flood-api.open-meteo.com/v1/flood?latitude=-3.475&longitude=114.925&daily=river_discharge',
  onpoint: 'https://raw.githubusercontent.com/BPAMBanjarbakula/SkematikSPAM/telemetri/arsip/onpoint_harian.csv',
  awlrApi: 'https://geospambakula.netlify.app/api/awlr/GetDataGrafikAwlr', awlrDev: 'HGT1486' };  // AWLR BWS Kal III (per 5 menit) lewat proxy WebGIS
var LB_BLN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
var LB_PER = { H: 'Harian', M: 'Mingguan', B: 'Bulanan', I: 'Insidental' };
var LB_MG = { 1: [1, 7], 2: [8, 14], 3: [15, 21], 4: [22, 31] };
var LB_SOP = [{"k": "FM.08-TRS-03", "n": "Bersihkan sampah bar screen, rumput & lumpur Intake Bendung", "j": "Pemeliharaan Rutin Bangunan Penyadap (Intake) Bendung", "g": "Intake Bendung", "p": "H", "x": 0, "t": "r", "tim": "intake", "no": null, "a": ["Membersihkan sampah di sekitar bar screen", "Membersihkan rumput dan lumpur di sekitar bangunan penyadap (intake)", "Mengontrol sistem perpipaan, katup, dan aksesorisnya dari kebocoran", "Mengecek alat-alat ukur agar debit pengambilan dapat terpantau", "Menjaga kebersihan alat monitoring papan duga"]}, {"k": "FM.08-TU-01", "n": "Cek pompa & panaskan genset Intake", "j": "Pemeliharaan Rutin M&E Bangunan Penyadap (Intake) Bendung", "g": "Intake Bendung", "p": "M", "x": 1, "t": "r", "tim": "me", "no": null, "a": ["Membersihkan dan memeriksa kebocoran pada pompa", "Membersihkan genset (power supply utama / stand by)", "Memeriksa instrumen kelistrikan / panel kontrol indikator (visual)"]}, {"k": "FM.08-TU-02", "n": "Uji kinerja pompa & genset Intake (bulanan)", "j": "Pemeliharaan Berkala M&E Bangunan Penyadap (Intake) Bendung", "g": "Intake Bendung", "p": "B", "x": 1, "t": "b", "tim": "me", "no": null, "a": ["Mengecek kinerja operasi pompa secara menyeluruh (debit, getaran, suhu)", "Test run genset / pemanasan rutin mesin", "Pengecekan motor pompa dan panel kontrol listrik"]}, {"k": "FM.08-TRS-14", "n": "Bersihkan stasiun BGT 1, ruang pompa & cek kebocoran", "j": "Pemeliharaan Rutin (Booster Ground Transfer) Air Baku", "g": "BGT 1", "p": "H", "x": 0, "t": "r", "tim": "bgt", "no": null, "a": ["Membersihkan sampah, rumput liar, kotoran di luar stasiun BGT & atas pelat reservoir", "Menjaga kebersihan & ventilasi ruang panel kontrol serta ruang pompa dari debu/genangan air", "Mengontrol sistem instalasi perpipaan (header), fitting, dan katup (valve) dari rembesan/kebocoran"]}, {"k": "FM.08-TRS-13", "n": "Pemeliharaan berkala BGT 1: pelumasan, cat, kuras", "j": "Pemeliharaan Berkala (Booster Ground Transfer) Air Baku", "g": "BGT 1", "p": "B", "x": 2, "t": "b", "tim": "bgt", "no": null, "a": ["Pengurasan (wash out) endapan lumpur & pembersihan dinding dalam reservoir BGT", "Mengecat ulang pipa header, katup, serta pelindung logam di ruang BGT", "Memberikan pelumas (grease/gemuk) pada ulir poros pergerakan katup (valve)"]}, {"k": "FM.08-TU-24", "n": "Bersihkan alat ukur & panaskan genset BGT 1", "j": "Pemeliharaan Rutin M&E (Booster Ground Transfer) Air Baku", "g": "BGT 1", "p": "M", "x": 1, "t": "r", "tim": "me", "no": null, "a": ["Memeriksa & membersihkan instrumen ukur (kaca manometer, flow meter, water level indicator)", "Memeriksa secara visual kondisi mesin pompa dan motor dari keausan eksternal", "Memanaskan (warming up) & memeriksa level BBM, air radiator, serta aki genset cadangan"]}, {"k": "FM.08-TU-25", "n": "Servis M&E BGT 1: bearing, panel, genset", "j": "Pemeliharaan Berkala M&E (Booster Ground Transfer) Air Baku", "g": "BGT 1", "p": "I", "x": null, "t": "b", "tim": "me", "no": null, "a": ["Memberikan pelumas (grease/gemuk) pada bantalan poros (bearing) pompa motor", "Memeriksa dan mengencangkan koneksi kabel pada terminal panel listrik", "Servis berkala genset (penggantian oli, filter oli, filter bahan bakar)", "Kalibrasi alat ukur debit & tekanan (koordinasi pihak ketiga/lab)"]}, {"k": "FM.08-TRS-08", "n": "Patroli jalur pipa & baca manometer/flow meter", "j": "Monitoring Pipa Transmisi Air Baku", "g": "Pipa Transmisi", "p": "B", "x": 2, "t": "m", "tim": "intake", "no": null, "a": ["Alat ukur tekanan air (manometer) pada pipa transmisi", "Alat ukur aliran air (water meter / flow meter)", "Kondisi fisik perpipaan dan aksesoris (cek kebocoran)", "Jalur transmisi, jembatan pipa, trust block, abutmen", "Kebersihan bak katup/stratpot dari kotoran/sampah/akar", "Kondisi katup pelepas udara (air valve)", "Kondisi gate valve dan katup penguras (wash out valve)", "Kondisi fisik bangunan jembatan pipa & sarana penunjang"]}, {"k": "FM.08-TRS-09", "n": "Bersihkan bak katup & cek air valve jalur pipa", "j": "Pemeliharaan Rutin Pipa Transmisi Air Baku", "g": "Pipa Transmisi", "p": "B", "x": 2, "t": "r", "tim": "intake", "no": null, "a": ["Memeriksa kondisi perpipaan dan aksesorisnya dari kerusakan", "Memeriksa jalur transmisi, jembatan pipa, bak, katup, dan trust block", "Membersihkan bak katup/stratpot, trust block, dan abutmen jembatan pipa dari kotoran/akar", "Memeriksa kondisi katup pelepas udara, gate valve, dan katup penguras", "Memeriksa kondisi fisik bangunan jembatan pipa dan bangunan penunjang lainnya"]}, {"k": "FM.08-TRS-10", "n": "Perbaikan berkala jalur pipa: gasket, cat, katup", "j": "Pemeliharaan Berkala Pipa Transmisi Air Baku", "g": "Pipa Transmisi", "p": "B", "x": 3, "t": "b", "tim": "intake", "no": null, "a": ["Mengganti gasket, mur atau baut pada sistem perpipaan yang rusak/bocor", "Memperbaiki kebocoran pada bangunan air", "Mengecat bangunan air, pipa besi/baja, dan jembatan pipa", "Memperbaiki atau mengganti komponen jembatan pipa dan katup rusak"]}, {"k": "FM.08-TU-27", "n": "Bersihkan & baca alat ukur jalur pipa", "j": "Pemeliharaan Rutin M&E Pipa Transmisi Air Baku", "g": "Pipa Transmisi", "p": "B", "x": 2, "t": "r", "tim": "me", "no": null, "a": ["Memeriksa fisik & alat ukur tekanan air (manometer) pada pipa transmisi", "Memeriksa fisik & operasi alat ukur aliran air (water meter/flow meter)", "Memeriksa kondisi dan pengoperasian pompa (opsional jika sistem pompa)", "Memeriksa panel kontrol kelistrikan dan instrumen"]}, {"k": "FM.08-TU-26", "n": "Kalibrasi alat ukur jalur pipa", "j": "Pemeliharaan Berkala M&E Pipa Transmisi Air Baku", "g": "Pipa Transmisi", "p": "B", "x": 3, "t": "b", "tim": "me", "no": null, "a": ["Kalibrasi / pengecekan fungsi alat-alat ukur (manometer, flow meter)", "Pengecekan kinerja operasi pompa (debit, getaran, suhu motor)", "Pengecekan & perawatan komponen panel kontrol listrik"]}, {"k": "FM.08-TRS-06", "n": "Bersihkan sampah bar screen Intake Darurat", "j": "Pemeliharaan Rutin Bangunan Penyadap (Intake) Darurat Saluran Irigasi", "g": "Intake Darurat", "p": "H", "x": 0, "t": "r", "tim": "bgt", "no": null, "a": ["Membersihkan sampah di sekitar bar screen", "Membersihkan rumput dan lumpur di sekitar bangunan penyadap (intake)", "Mengontrol sistem perpipaan, katup, dan aksesorisnya dari kebocoran", "Mengecek alat-alat ukur agar debit pengambilan dapat terpantau", "Menjaga kebersihan alat monitoring papan duga"]}, {"k": "FM.08-TRS-07", "n": "Pemeliharaan berkala Intake Darurat: cat, keruk, gemuk", "j": "Pemeliharaan Berkala Bangunan Penyadap (Intake) Darurat Saluran Irigasi", "g": "Intake Darurat", "p": "B", "x": 4, "t": "b", "tim": "intake", "no": null, "a": ["Mengecat bangunan sipil umum, papan duga, bar screen, & perlengkapan logam", "Pengerukan lumpur akibat pendangkalan sungai di sekitar intake", "Memberi gemuk atau pelumas pada katup dan pintu air"]}, {"k": "FM.08-TU-03", "n": "Cek pompa, genset & panel Intake Darurat", "j": "Pemeliharaan Rutin M&E Intake Darurat Saluran Irigasi", "g": "Intake Darurat", "p": "M", "x": 3, "t": "r", "tim": "me", "no": null, "a": ["Membersihkan dan memeriksa kebocoran pada pompa", "Membersihkan genset (power supply utama / stand by)", "Memeriksa instrumen kelistrikan / panel kontrol indikator (visual)"]}, {"k": "FM.08-TU-04", "n": "Uji kinerja pompa & genset Intake Darurat (bulanan)", "j": "Pemeliharaan Berkala M&E Intake Darurat Saluran Irigasi", "g": "Intake Darurat", "p": "B", "x": 1, "t": "b", "tim": "me", "no": null, "a": ["Mengecek kinerja operasi pompa secara menyeluruh (debit, getaran, suhu)", "Test run genset / pemanasan rutin mesin", "Pengecekan motor pompa dan panel kontrol listrik"]}, {"k": "FM.08-TRS-15", "n": "Tanggap darurat gangguan air baku", "j": "Tanggap Darurat Penanggulangan Gangguan Air Baku", "g": "Tanggap Darurat", "p": "I", "x": 0, "t": "d", "tim": "semua", "no": null, "a": ["Menginformasikan adanya gangguan air baku ke bagian terkait", "Melaksanakan rapat koordinasi internal maupun eksternal", "Menyiapkan peralatan dan perlengkapan penanggulangan darurat"]}, {"k": "FM.08-KBR-01", "n": "Kebersihan pos Intake: halaman, pipa, kolam, buang sampah", "j": "Kebersihan Harian Intake Mandikapau · Shift Pagi (luar ruang)", "g": "Kebersihan Intake", "p": "H", "x": 0, "t": "k", "tim": "intake", "no": ["1.2", "1.3", "1.7"], "a": ["Membersihkan sekitaran halaman rumah jaga, pipa transmisi, dan tutup manhole pompa", "Membersihkan kolam penampungan air baku", "Membuang sampah dari bak sampah ke TPA (tempat pembuangan sampah) terdekat"]}, {"k": "FM.08-KBR-02", "n": "Kebersihan Intake: ruang panel, WC, genset, kubikal", "j": "Kebersihan Harian Intake Mandikapau · Shift Siang (panel & genset)", "g": "Kebersihan Intake", "p": "H", "x": 0, "t": "k", "tim": "intake", "no": ["2.1", "2.2", "2.3", "2.4", "2.5", "2.6", "3.1", "3.2"], "a": ["Membersihkan ruangan panel pompa, termasuk bagian dalam panel pompa yang sedang tidak dinyalakan, dan plafon ruangan", "Membersihkan WC di ruangan panel pompa", "Membersihkan ruangan genset (lantai, dinding, bagian luar tangki solar) dan plafon ruangan", "Membersihkan jendela, kusen, dan kaca ruangan panel pompa", "Membersihkan halaman ruangan panel pompa dan genset, serta halaman belakangnya", "Membersihkan ruangan kubikal dan plafon ruangan", "Berkala: merondap rumput halaman kompleks Intake Mandikapau bila rumput sudah tinggi", "Berkala: mencuci dan menjemur karpet, alas istirahat, keset, rompi, helm safety, sepatu bot, dan alas tidur"]}, {"k": "FM.08-KBR-03", "n": "Kebersihan Intake: rumah jaga, kaca, meja, tempat makan", "j": "Kebersihan Harian Intake Mandikapau · Shift Malam (dalam ruang)", "g": "Kebersihan Intake", "p": "H", "x": 0, "t": "k", "tim": "intake", "no": ["1.1", "1.4", "1.5", "1.6"], "a": ["Membersihkan ruang rumah jaga, termasuk WC, gudang, dan plafon ruangan", "Membersihkan jendela, kusen, dan kaca rumah jaga", "Membersihkan TV, meja, tempat absen, dan meja kerja", "Mencuci tempat makan dan minum"]}, {"k": "FM.08-KBR-04", "n": "Kebersihan pos BGT: halaman, bak valve, pagar, sampah", "j": "Kebersihan Harian BGT · Shift Pagi (luar ruang)", "g": "Kebersihan BGT", "p": "H", "x": 0, "t": "k", "tim": "bgt", "no": ["1.2", "1.3", "1.6", "1.7"], "a": ["Membersihkan halaman rumah jaga depan dan belakang", "Membersihkan bak valve di dalam dan di luar", "Membuang sampah dari bak sampah ke TPA (tempat pembuangan sampah) terdekat", "Membersihkan bagian depan pagar BGT"]}, {"k": "FM.08-KBR-05", "n": "Kebersihan BGT: genset, kubikal, halaman belakang", "j": "Kebersihan Harian BGT · Shift Siang (genset & kubikal)", "g": "Kebersihan BGT", "p": "H", "x": 0, "t": "k", "tim": "bgt", "no": ["2.2", "2.4", "2.5", "3.1", "3.2"], "a": ["Membersihkan ruangan genset (mesin dan tangki solar) dan plafon ruangan", "Membersihkan halaman ruangan genset dan kubikal, serta halaman belakang rumah jaga", "Membersihkan ruangan kubikal dan plafon ruangan", "Berkala: merondap rumput halaman kompleks BGT bila rumput sudah tinggi", "Berkala: mencuci dan menjemur karpet, alas istirahat, keset, rompi, helm safety, sepatu bot, dan alas tidur"]}, {"k": "FM.08-KBR-06", "n": "Kebersihan BGT: rumah jaga, kaca, tempat makan", "j": "Kebersihan Harian BGT · Shift Malam (dalam ruang)", "g": "Kebersihan BGT", "p": "H", "x": 0, "t": "k", "tim": "bgt", "no": ["1.1", "1.4", "1.5"], "a": ["Membersihkan ruangan rumah jaga, termasuk WC dan plafon ruangan", "Membersihkan jendela, kusen, dan kaca rumah jaga", "Mencuci tempat makan dan minum"]}, {"k": "FM.08-TU-06", "n": "Cek pompa dosing, pembubuh & genset IPA", "j": "Pemeliharaan Rutin M&E Instalasi Pengolahan Air (IPA)", "g": "IPA & Desinfeksi (M&E)", "p": "M", "x": 2, "t": "r", "tim": "me", "no": null, "a": ["Pompa Pembubuh: membersihkan pompa dosing kimia, saringan pompa & ruang pompa", "Saluran Pembubuh: membilas dengan air bersih, periksa & atasi kebocoran", "Peralatan Netralisasi & Desinfeksi: cek & bersihkan alat pembubuhan sebelum pakai", "Pompa & Genset Utama: pemeriksaan dan pemanasan (sesuai POS)", "Panel Listrik: pemeriksaan visual panel kontrol & kelistrikan"]}, {"k": "FM.08-TU-05", "n": "Servis M&E IPA: kalibrasi dosing, sumbatan, pompa & genset", "j": "Pemeliharaan Berkala M&E Instalasi Pengolahan Air (IPA)", "g": "IPA & Desinfeksi (M&E)", "p": "I", "x": null, "t": "b", "tim": "me", "no": null, "a": ["Memeriksa tingkat akurasi (kalibrasi) pompa pembubuh kimia", "Membersihkan endapan zat kimia pada peralatan netralisasi & desinfeksi", "Mengecek & mengatasi penyumbatan saluran pembubuh (Kapur/Soda Ash/Chlor)", "Pemeliharaan/servis berkala pada Pompa Utama, Genset, dan Panel Kontrol"]}, {"k": "FM.08-TU-11", "n": "Cek booster injektor, sensor gas & scrubber klorinasi", "j": "Pemeliharaan Rutin M&E Instalasi Desinfeksi (Gas Klor)", "g": "IPA & Desinfeksi (M&E)", "p": "M", "x": 2, "t": "r", "tim": "me", "no": null, "a": ["Pompa Booster Injektor: cek kondisi pompa booster air pendorong, katup perpipaan, & panel listrik", "Sistem Sensor Gas Klor: cek status standby & fungsi operasional sensor kebocoran gas", "Mesin Scrubber: cek status standby pada panel mesin Scrubber (penetralisir gas)"]}, {"k": "FM.08-TU-12", "n": "Servis scrubber & bearing booster klorinasi", "j": "Pemeliharaan Berkala M&E Instalasi Desinfeksi (Gas Klor)", "g": "IPA & Desinfeksi (M&E)", "p": "I", "x": null, "t": "b", "tim": "me", "no": null, "a": ["Sistem Scrubber: uji fungsi simulasi, kuras & ganti larutan penetralisir (NaOH/soda api) dalam tangki", "Pompa Booster Klorinasi: memberi pelumas pada bantalan (bearing) pompa booster pendorong"]}, {"k": "FM.08-TU-13", "n": "Bersihkan pompa & pipa lumpur, cek katup panel", "j": "Pemeliharaan Rutin M&E Pengolahan dan Penanganan Lumpur", "g": "Pengolahan Lumpur (M&E)", "p": "M", "x": 4, "t": "r", "tim": "me", "no": null, "a": ["Saluran Pipa & Perpipaan Lumpur: membersihkan pipa dan peralatannya dari pengendapan lumpur", "Pompa Penyedot Lumpur: membersihkan unit pompa dari pengendapan lumpur", "Katup & Panel: pemeriksaan katup dan kontrol panel kelistrikan"]}, {"k": "FM.08-TU-14", "n": "Servis M&E unit lumpur: pompa, katup, panel, genset", "j": "Pemeliharaan Berkala M&E Pengolahan dan Penanganan Lumpur", "g": "Pengolahan Lumpur (M&E)", "p": "I", "x": null, "t": "b", "tim": "me", "no": null, "a": ["Pompa & Peralatan ME: memeriksa dan memperbaiki kerusakan peralatan ME serta pompa", "Pelumasan Mekanikal: memberi pelumas pada sistem mekanikal pompa, katup (valve)", "Katup & Kontrol Panel: servis katup, pengecekan komponen panel kelistrikan", "Genset: pengecekan, pemanasan, dan servis genset (oli, filter, radiator)"]}, {"k": "FM.08-TU-15", "n": "Cek pompa distribusi, genset, katup & alat ukur reservoir", "j": "Pemeliharaan Rutin M&E Reservoir", "g": "Reservoir & Distribusi (M&E)", "p": "M", "x": 2, "t": "r", "tim": "me", "no": null, "a": ["Pompa & Genset: identifikasi kondisi dan fungsi dasar operasi pompa distribusi & genset", "Katup: cek fungsi buka/tutup katup (valve) jaringan distribusi", "Instrumen & Panel Kontrol: pemeriksaan visual panel listrik, lampu indikator, dan komponen kelistrikan", "Alat Ukur & Instrumentasi: periksa fungsi alat ukur tekanan/debit/meter air"]}, {"k": "FM.08-TU-17", "n": "Cek pompa, genset, alat ukur & hidrofor jaringan distribusi", "j": "Pemeliharaan Rutin M&E Jaringan Distribusi", "g": "Reservoir & Distribusi (M&E)", "p": "B", "x": 1, "t": "r", "tim": "me", "no": null, "a": ["Sistem Perpompaan: memeriksa fisik & operasional unit pompa sesuai POS Pemeliharaan ME", "Genset: memeriksa & memelihara genset sesuai POS Pemeliharaan ME", "Instrumen Ukur (ME): memeriksa fungsi alat ukur tekanan air (manometer) & aliran (flow meter)", "Panel & Hidrofor: pemantauan elektrikal, panel kontrol, dan tangki hydrophor"]}, {"k": "FM.08-TU-18", "n": "Servis pompa, genset, kalibrasi alat ukur distribusi", "j": "Pemeliharaan Berkala M&E Jaringan Distribusi", "g": "Reservoir & Distribusi (M&E)", "p": "I", "x": null, "t": "b", "tim": "me", "no": null, "a": ["Servis pompa, fitting, panel kontrol (sesuai POS Pemeliharaan ME)", "Servis rutin genset (sesuai POS Pemeliharaan ME)", "Kalibrasi/tera ulang alat ukur tekanan & flow meter", "Perbaikan/pelumasan katup (valve) pompa & tangki hydrophor"]}, {"k": "FM.08-TU-07", "n": "Monitoring pengoperasian pompa, genset, agitator", "j": "Monitoring & Pengoperasian Sistem Mekanikal & Elektrikal", "g": "M&E Umum (saat diperlukan)", "p": "I", "x": null, "t": "m", "tim": "me", "no": null, "a": ["Pompa/Panel: sistem pengkabelan, terminal, & kabel grounding", "Pompa/Panel: power supply & posisi MCB (ON) / tegangan RST (380V)", "Pompa/Panel: katup pompa (suction & discharge tertutup awal)", "Pompa/Panel: pengoperasian pompa (sentrifugal, submersible, dosing) & buka katup tekan", "Genset: bahan bakar (solar), oli mesin, & air radiator", "Genset: kelistrikan starter, aki, & panel kontrol genset", "Genset: pengoperasian saat gangguan listrik PLN / pemadaman", "Genset: suhu mesin, voltase, frekuensi, & pemadaman genset setelah PLN normal (catat hour meter)", "Agitator: kesiapan larutan bahan kimia & tangki pengaduk", "Agitator: gearbox, motor pengaduk, & poros (shaft/impeller)", "Agitator: menjalankan alat pengaduk dengan tombol ON/Starter pada panel", "Agitator: pengaturan kecepatan (RPM) & penghentian operasi"]}, {"k": "FM.08-TU-08", "n": "Pemeriksaan rutin ME (stasiun tanpa form khusus)", "j": "Pemeliharaan Rutin & Monitoring Mekanikal & Elektrikal", "g": "M&E Umum (saat diperlukan)", "p": "I", "x": null, "t": "m", "tim": "me", "no": null, "a": ["Sistem Pengkabelan: perkabelan pompa, pengaduk, genset, PLN, panel dari kabel terbuka / potensi hubung singkat", "Pompa: tekanan, suhu, arus & tegangan listrik, kebocoran air, getaran & kebisingan", "Pompa: katup-katup pompa pada posisi & kondisi sesuai operasional", "Pompa: tinggi muka air cukup untuk dipompa (air baku/distribusi)", "Alat Pengaduk Mekanik: larutan bahan kimia siap diaduk dan dibubuhkan", "Genset: genset berfungsi dengan baik (catat jam hidup/mati)", "Panel Kontrol: posisi & kondisi tombol, indikator beroperasi/menyala", "Panel Kontrol: bersihkan bagian dalam panel termasuk sisi belakang pintu"]}, {"k": "FM.08-TU-09", "n": "Pemeliharaan berkala/perbaikan besar ME", "j": "Pemeliharaan Berkala Mekanikal & Elektrikal", "g": "M&E Umum (saat diperlukan)", "p": "I", "x": null, "t": "b", "tim": "me", "no": null, "a": ["Sistem Pengkabelan: ganti kabel rusak/terkelupas/lama & rapikan instalasi", "Pompa: periksa/ganti bantalan, motor, poros kopling, tahanan isolasi & gasket", "Pompa: beri pelumas bagian aus, cek impeler, overhaul & cat pompa", "Alat Pengaduk: perbaikan dinamo & beri pelumas pada bagian yang mudah aus", "Genset: ganti oli mesin, air radiator, timing belt, servis/perbaikan dinamo/mesin", "Panel Kontrol: cek sambungan kabel, ukur tahanan isolasi, cat ulang rumah panel", "Panel Kontrol: periksa/ganti komponen (lampu indikator, sakelar, voltmeter, ampermeter, relay, MCB)"]}, {"k": "FM.08-PRO-04", "n": "Bersihkan pembubuh, bak flokulasi, sedimentasi & filter", "j": "Pemeliharaan Rutin Instalasi Pengolahan Air", "g": "Produksi", "p": "M", "x": 1, "t": "r", "tim": "pro", "no": null, "a": ["Membersihkan unit pembubuh bahan kimia dan bak pengaduk kimia", "Memeriksa pipa penyalur koagulasi & kondisi kerja katup", "Flokulasi: membersihkan bak, busa/lumut yang mengapung, & pelihara katup lumpur", "Sedimentasi: membersihkan bak pengendap & memastikan kedudukan gutter", "Filtrasi & Reservoir: membersihkan bak filter, media, & jaga dari kebocoran reservoir"]}, {"k": "FM.08-PRO-06", "n": "Cek kebocoran gas klor & bersihkan ruang klorinasi", "j": "Monitoring Rutin Pemeliharaan Instalasi Desinfeksi (Gas Klor)", "g": "Produksi", "p": "M", "x": 2, "t": "r", "tim": "pro", "no": null, "a": ["Sirkulasi udara: menghidupkan exhaust fan sebelum mulai pekerjaan", "Deteksi kebocoran gas klor: periksa katup tabung, header, chlorinator dengan larutan amonia (NH3) — Ya/Baik = aman/negatif", "Kebersihan fisik: membersihkan chlorinator, tabung gas klor, timbangan silinder, & lantai", "Chlorinator & rotameter: memeriksa rotameter dari kerak/kristalisasi klorin"]}, {"k": "FM.08-PRO-09", "n": "Operasikan & ukur pengolahan lumpur", "j": "Pengoperasian & Penanganan Lumpur", "g": "Produksi", "p": "M", "x": 3, "t": "m", "tim": "pro", "no": null, "a": ["Persiapan peralatan, perlengkapan ME, & perpipaan lumpur", "Pengaliran limbah lumpur IPA dari sedimentasi ke bak pengumpul", "Pengoperasian proses penebalan lumpur (thickening)", "Pengoperasian unit pengeringan lumpur (dewatering)", "Kualitas efluen air buangan (pH, kekeruhan) — tulis hasil ukur", "Kuantitas/volume efluen yang keluar dari dewatering — tulis hasil ukur", "Total volume lumpur basah yang dihasilkan (m³) — tulis hasil hitung", "Visual & kondisi fisik lumpur; kadar air 10–20% bila diangkat — tulis kadar air"]}, {"k": "FM.08-PRO-10", "n": "Bersihkan saluran, bak thickening & dewatering", "j": "Pemeliharaan Rutin Pengolahan dan Penanganan Lumpur", "g": "Produksi", "p": "M", "x": 4, "t": "r", "tim": "pro", "no": null, "a": ["Saluran pipa & pembuangan lumpur: membersihkan kotoran di saluran & lingkungan sekitar", "Unit thickening (pemekatan): membersihkan bak pemekatan", "Unit dewatering (penghilangan air): membersihkan bak dewatering"]}, {"k": "FM.08-PRO-03", "n": "Berkala IPA: pelumasan katup, plat settler, media filter, cat", "j": "Pemeliharaan Berkala Instalasi Pengolahan Air", "g": "Produksi", "p": "B", "x": 1, "t": "b", "tim": "pro", "no": null, "a": ["Memberi pelumas pada katup pembuangan lumpur & pintu air", "Membersihkan, menata plat settler sedimentasi, & membersihkan ruang lumpur", "Memelihara kondisi media filter & memeriksa aliran under drain", "Mengecat bak pengolahan, pintu, perlengkapan sipil & memperbaiki kerusakan"]}, {"k": "FM.08-PRO-07", "n": "Berkala klorinasi: gasket, strainer, injektor, cat epoxy", "j": "Monitoring Berkala Pemeliharaan Instalasi Desinfeksi (Gas Klor)", "g": "Produksi", "p": "B", "x": 1, "t": "b", "tim": "pro", "no": null, "a": ["Gasket tabung: periksa & ganti paking/seal timah (lead gasket) atau teflon setiap ganti silinder", "Strainer & injektor: bersihkan strainer pada jalur chlorinator & nozzle injektor", "Pengecatan antikarat (epoxy): fasilitas bangunan, dudukan tabung, katup baja, pipa besi"]}, {"k": "FM.08-PRO-11", "n": "Berkala lumpur: angkat lumpur kering, pasir media, cat bak", "j": "Pemeliharaan Berkala Pengolahan dan Penanganan Lumpur", "g": "Produksi", "p": "B", "x": 1, "t": "b", "tim": "pro", "no": null, "a": ["Saluran pipa: membersihkan bak lumpur", "Unit thickening: bersihkan pipa lumpur pekat ke bak dewatering, periksa bangunan & cat bak pemekatan", "Unit dewatering: angkat lumpur kering tiap kompartemen (kadar air 10–20% agar tidak berabu)", "Unit dewatering: ganti/tambah pasir media pengering, periksa fisik bangunan & cat bak"]}, {"k": "FM.08-PRO-05", "n": "Persiapan & operasi klorinasi (ganti tabung)", "j": "Monitoring Persiapan & Pengoperasian Desinfeksi (Gas Klor)", "g": "Produksi", "p": "I", "x": null, "t": "r", "tim": "pro", "no": null, "a": ["Persiapan: menghidupkan exhaust fan ruang klorinasi", "Persiapan: memeriksa berat tabung gas klor pada timbangan & sambungan perpipaan", "Persiapan: menyiapkan larutan amonia (NH3) untuk deteksi kebocoran", "Persiapan: memeriksa panel listrik, booster pump klorinasi, & suplai air pendorong", "Operasi: menghidupkan pompa booster & memastikan indikator vakum di zona aman", "Operasi: membuka katup utama tabung (¼–1 putaran) perlahan", "Operasi: tes kebocoran tabung dengan larutan amonia (NH3)", "Operasi: membuka rate valve & mengatur rotameter sesuai dosis laboratorium — tulis angka rotameter"]}, {"k": "FM.08-PRO-12", "n": "Penerimaan & uji bahan kimia", "j": "Penerimaan, Uji Kualitas & Keputusan Bahan Kimia", "g": "Produksi", "p": "I", "x": null, "t": "r", "tim": "pro", "no": null, "a": ["Komunikasi dengan bagian gudang terkait jadwal kedatangan (tulis suplier, jenis, jumlah di catatan)", "Kondisi fisik kemasan utuh, tidak bocor/rusak", "Segel kemasan sesuai, diperiksa petugas gudang", "Sampel bahan kimia diambil untuk uji laboratorium", "Hasil uji lab memenuhi spesifikasi (MS) — tulis parameter & hasil di keterangan", "Keputusan: disetujui dibongkar & disimpan di gudang (Tidak = retur ke suplier, buat Berita Acara Retur)"]}, {"k": "FM.08-DST-01", "n": "Kebersihan & cek fisik reservoir", "j": "Pemeliharaan Rutin & Monitoring Reservoir", "g": "Distribusi", "p": "M", "x": 1, "t": "r", "tim": "dst", "no": null, "a": ["Lingkungan Reservoir: membersihkan dari tanaman liar, sampah, sisa bahan kimia & kotoran", "Fisik Bangunan & Sipil: memeriksa reservoir, rumah pompa, & genset dari rembesan/bocor/retak", "Ruang Operator & Gudang: membersihkan ruang operator, rumah jaga, gudang bahan kimia", "Rumah Pompa / Genset (Sipil): mengeringkan area bangunan dari sampah, tumbuhan liar & genangan air", "Identifikasi Awal: cek tutup manhole, bak katup, trust block & bangunan penunjang lainnya"]}, {"k": "FM.08-DST-05", "n": "Inspeksi jalur pipa distribusi, washout & air valve", "j": "Pengoperasian & Monitoring Jaringan Pipa Distribusi", "g": "Distribusi", "p": "M", "x": 3, "t": "m", "tim": "dst", "no": null, "a": ["Pipa transmisi dan jaringan pipa distribusi beserta perlengkapannya", "Bangunan penunjang (jembatan pipa, bak katup, booster pump)", "Alat ukur terpasang (manometer & flow meter)", "Katup penguras (wash out): kondisi chamber/strat pot & pembuangan endapan", "Katup udara (air valve): kondisi & pembuangan kantong udara terjebak"]}, {"k": "FM.08-DST-06", "n": "Rutin jaringan: bersihkan bak katup, washout, cek kualitas air", "j": "Pemeliharaan Rutin Jaringan Distribusi", "g": "Distribusi", "p": "B", "x": 1, "t": "r", "tim": "dst", "no": null, "a": ["Kondisi Pipa & Aksesoris: periksa rembesan/bocor, retakan & karat pada pipa transmisi/distribusi", "Lingkungan: bersihkan pipa luar, bak katup, tutup bak/manhole dari kotoran/sampah/tumbuhan liar", "Pengurasan: washout/blow off untuk membuang endapan kotoran pipa", "Kualitas Air: pantau visual/uji kekeruhan, warna, pH, dan sisa khlor di jaringan", "Instrumen (Sipil): bersihkan fisik luar alat ukur (manometer/meter air) agar mudah dibaca"]}, {"k": "FM.08-DST-02", "n": "Berkala reservoir: perbaikan sipil, cat, kuras", "j": "Pemeliharaan Berkala Reservoir", "g": "Distribusi", "p": "B", "x": 1, "t": "b", "tim": "dst", "no": null, "a": ["Perbaikan Sipil: periksa & perbaiki retak/bocor konstruksi reservoir, rumah pompa, genset", "Pengecatan: mengecat reservoir, rumah pompa, genset beserta sarana penunjang / pipa", "Pengurasan Reservoir: menguras, membersihkan screener & sterilisasi (klorinasi) setelah pengurasan", "Fasilitas Pendukung: pemeliharaan & pemeriksaan fisik bak katup, tutup manhole, trust block"]}, {"k": "FM.08-DST-07", "n": "Berkala jaringan: perbaikan bocor, cat, bersihkan bak katup", "j": "Pemeliharaan Berkala Jaringan Distribusi", "g": "Distribusi", "p": "B", "x": 1, "t": "b", "tim": "dst", "no": null, "a": ["Perbaikan/Ganti Aksesoris: perbaiki pipa/katup/aksesoris bocor, ganti/kencangkan mur, baut & gasket", "Pengecatan: mengecat pipa logam tidak tertanam (jembatan pipa), bak katup, manhole", "Pembersihan Khusus: bersihkan bak katup & trust block dari akar pohon & timbunan tanah/sampah"]}, {"k": "FM.08-DST-08", "n": "Baca master meter off-taker (akhir bulan)", "j": "Pembacaan Master Meter Air Curah & Baku Off-taker", "g": "Distribusi", "p": "B", "x": 1, "t": "m", "tim": "dst", "no": null, "a": ["Koordinasi jadwal pembacaan akhir bulan dengan narahubung off-taker", "Pembagian rute & penyiapan formulir BAPM serta dokumentasi", "Perlengkapan K3L (APD, wearpack, sepatu boot)", "Master meter titik serah 1: segel, bodi/layar, stand (m³) di keterangan", "Master meter titik serah 2: segel, bodi/layar, stand (m³) di keterangan", "Master meter titik serah 3: segel, bodi/layar, stand (m³) di keterangan", "Master meter titik serah 4: segel, bodi/layar, stand (m³) di keterangan", "Kendala/kerusakan meter & volume estimasi yang disepakati (bila ada)"]}];

function pasangPemicuLaporan() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'laporanBulananOtomatis') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('laporanBulananOtomatis').timeBased().onMonthDay(3).atHour(6).inTimezone('Asia/Makassar').create();
  return 'Pemicu laporan bulanan terpasang: tiap tanggal 3 pukul 06.00 WITA';
}
function laporanBulananOtomatis() {
  var d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
  return buatLaporanBulanan(Utilities.formatDate(d, 'Asia/Makassar', 'yyyy-MM'), true);
}
function ujiLaporanBulanan() { return buatLaporanBulanan(Utilities.formatDate(new Date(), 'Asia/Makassar', 'yyyy-MM'), false); }  // uji: tidak menghapus foto
// Minta izin yang belum diberikan (mis. "terhubung ke layanan eksternal") TANPA mencabut izin lama; aplikasi operator tetap berjalan.
function mintaIzinLengkap() { ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL); return 'Semua izin sudah lengkap'; }
function ujiLaporanBulanLalu() { var d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return buatLaporanBulanan(Utilities.formatDate(d, 'Asia/Makassar', 'yyyy-MM'), false); }

function lbJadwal(f, bln, hariIni) {
  if (f.p === 'I') return null;
  var y = +bln.slice(0, 4), m = +bln.slice(5) - 1, akhir = new Date(y, m + 1, 0).getDate(), dua = function (n) { return ('0' + n).slice(-2); };
  if (f.p === 'B') return (bln + '-' + dua(akhir)) < LB.mulai || (bln + '-01') > hariIni ? 0 : 1;   // bulanan: hari bebas, cukup sekali dalam bulan
  var n = 0;
  for (var dd = 1; dd <= akhir; dd++) { var t = bln + '-' + dua(dd); if (t < LB.mulai || t >= hariIni) continue;
    if (f.p === 'H' || (f.p === 'M' && ((new Date(y, m, dd).getDay() + 6) % 7) + 1 === f.x)) n++; }
  return n;
}
function lbPilihFoto(f, L, n) {  // foto terbaik: diambil langsung (bukan galeri), ada GPS, berkas besar (tajam), temuan diutamakan, butir & tanggal beragam
  var c = [];
  L.forEach(function (x) { ((x.isi || {}).foto || []).forEach(function (z) { var m = /^p(\d+)$/.exec(z.s || ''), i = m ? +m[1] : -1;
    var rusak = z.s === 'temuan' || (i >= 0 && ((x.isi.a || {})[i] === 'no'));
    c.push({ id: z.id, s: z.s, i: i, t: x.t, p: x.p, rusak: rusak, sk: (z.gal ? 0 : 3) + (z.lat ? 2 : 0) + (rusak ? 2 : 0) + (i >= 0 || /^sesudah/.test(z.s) ? 1 : 0) }); }); });
  c.sort(function (a, b) { return b.sk - a.sk; }); c = c.slice(0, 30);
  c.forEach(function (o) { try { o.f = DriveApp.getFileById(o.id); if (o.f.isTrashed()) throw 0; o.sk += Math.min(3, o.f.getSize() / 150000); } catch (e) { o.sk = -99; } });
  var pick = [];
  while (pick.length < n) { var best = null, bs = -1e9;
    c.forEach(function (o) { if (o.sk < -50 || pick.indexOf(o) >= 0) return;
      var s = o.sk - (pick.some(function (q) { return q.i === o.i && o.i >= 0; }) ? 2 : 0) - (pick.some(function (q) { return q.t === o.t; }) ? 1.5 : 0) - (pick.some(function (q) { return q.s === o.s; }) ? 1 : 0);
      if (s > bs) { bs = s; best = o; } });
    if (!best) break; pick.push(best); }
  return pick;
}
function lbGaya(p, o) { o = o || {}; var t = p.editAsText();
  if (p.getText() !== '') { t.setFontFamily('Arial').setFontSize(o.sz || 11).setBold(!!o.b).setItalic(!!o.i).setForegroundColor(o.c || '#000000'); }
  p.setLineSpacing(o.ls || 1.15).setSpacingBefore(o.sb || 0).setSpacingAfter(o.sa == null ? 4 : o.sa);
  if (o.al) p.setAlignment(o.al); return p; }
function lbTabel(b, head, rows, lebar, kiri) {
  var t = b.appendTable([head].concat(rows)); t.setBorderColor('#8c9aa8').setBorderWidth(0.5);
  for (var r = 0; r < t.getNumRows(); r++) { var row = t.getRow(r);
    for (var c = 0; c < row.getNumCells(); c++) { var cell = row.getCell(c); cell.setPaddingTop(2).setPaddingBottom(2).setPaddingLeft(4).setPaddingRight(4).setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER);
      var p = cell.getChild(0).asParagraph();
      lbGaya(p, { sz: 9, b: r === 0, ls: 1, sa: 0, al: r === 0 || (kiri || []).indexOf(c) < 0 ? DocumentApp.HorizontalAlignment.CENTER : DocumentApp.HorizontalAlignment.LEFT });
      if (r === 0) cell.setBackgroundColor('#DCE6F1'); else if (c === 0) cell.setBackgroundColor('#F2F2F2'); } }
  lebar.forEach(function (w, i) { t.setColumnWidth(i, w); });
  return t;
}
// ---- pengumpul data untuk laporan ----
function lbNum(x) { if (x === '' || x === null || x === undefined) return null; var n = Number(String(x).replace(',', '.')); return isNaN(n) ? null : n; }
function lbStat(a) { a = a.filter(function (x) { return x !== null && !isNaN(x); }); if (!a.length) return null;
  var s = 0; a.forEach(function (x) { s += x; }); return { n: a.length, rata: s / a.length, min: Math.min.apply(null, a), maks: Math.max.apply(null, a) }; }
function lbF(x, d) { if (x === null || x === undefined || isNaN(x)) return '–'; return Number(x).toFixed(d == null ? 1 : d).replace('.', ','); }
function lbRibu(x) { if (x === null || x === undefined || isNaN(x)) return '–'; return Math.round(x).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
function lbLogsheet(ss, key, bln) {   // ringkasan mesin & pompa per unit dari logsheet jam-jaman
  var U = UNIT[key], sh = ss.getSheetByName(U.tab), z = zona(ss); if (!sh) return null;
  var akhir = barisTerakhir(sh); if (akhir < BARIS_AWAL) return null;
  var d = ss.getSheetByName(TAB_DAFTAR).getRange('E2:E9').getValues(), bMin = lbNum(d[U.iBatas][0]), bMaks = lbNum(d[U.iBatas + 1][0]), faktor = lbNum(d[U.iFaktor][0]);
  var n = akhir - BARIS_AWAL + 1, v = sh.getRange(BARIS_AWAL, 1, n, U.app + U.nApp - 1).getValues(), jt = sh.getRange(BARIS_AWAL, 2, n, 1).getDisplayValues();
  var R = { jam: 0, P: [], v: [], cos: [], hz: [], lw: [], wb: [], awlr: [], dn: [], pm: [], ekstra: [], cosRendah: 0, bMin: bMin, bMaks: bMaks, faktor: faktor };
  for (var j = 0; j < U.np; j++) R.P.push({ on: 0, rusak: 0, a: [], tek: [], hz: [], luar: 0 });
  for (var i = 0; i < n; i++) { if (!(v[i][0] instanceof Date) || Utilities.formatDate(v[i][0], z, 'yyyy-MM') !== bln) continue;
    var o = baris(ss, U, v[i], jt[i][0]); R.jam++;
    R.v.push(lbNum(o.v)); var c = lbNum(o.cos); R.cos.push(c); if (c !== null && c < 0.85) R.cosRendah++; R.hz.push(lbNum(o.hz));
    R.lw.push(lbNum(o.lwbp)); R.wb.push(lbNum(o.wbp)); R.ekstra.push(lbNum(o[U.ekstra[0]]));
    o.pompa.forEach(function (pp, m) { var st = String(pp.st || '').toUpperCase(), P = R.P[m];
      if (st === 'ON') { P.on++; var a = lbNum(pp.a); P.a.push(a); P.tek.push(lbNum(pp.tek)); P.hz.push(lbNum(pp.hz)); if (a !== null && ((bMin && a < bMin) || (bMaks && a > bMaks))) P.luar++; }
      else if (st === 'RUSAK') P.rusak++; });
    U.otoKol.forEach(function (kk, m) { var x = lbNum(v[i][U.app + 2 + m]); if (kk === 'awlr') R.awlr.push(x); else if (kk === 'dn900') R.dn.push(x); else R.pm.push(x); });
  }
  var selisih = function (a) { a = a.filter(function (x) { return x !== null && x > 0; }); return a.length > 1 ? Math.max.apply(null, a) - Math.min.apply(null, a) : null; };
  var dl = selisih(R.lw), dw = selisih(R.wb); R.kwh = dl !== null && faktor ? (dl + (dw || 0)) * faktor : null;
  return R;
}
function lbKejadian(ss, bln) { var sh = ss.getSheetByName(TAB_KEJADIAN), z = zona(ss), out = []; if (!sh || sh.getLastRow() < 2) return out;
  sh.getRange(2, 1, sh.getLastRow() - 1, 9).getValues().forEach(function (r) { if (!(r[0] instanceof Date) || Utilities.formatDate(r[0], z, 'yyyy-MM') !== bln) return;
    out.push({ t: Utilities.formatDate(r[0], z, 'dd/MM'), lok: String(r[3] || ''), aset: String(r[4] || ''), jenis: String(r[5] || ''), uraian: String(r[6] || '').slice(0, 160), tindakan: String(r[7] || '').slice(0, 120) }); });
  return out; }
function lbGenset(ss, bln) { var sh = ss.getSheetByName(TAB_GENSET), z = zona(ss), G = {}; if (!sh || sh.getLastRow() < 2) return G;
  sh.getRange(2, 1, sh.getLastRow() - 1, 11).getValues().forEach(function (r) { if (!(r[0] instanceof Date) || Utilities.formatDate(r[0], z, 'yyyy-MM') !== bln) return;
    var k = String(r[2] || 'BGT 1'), g = G[k] = G[k] || { hm: [], solar: 0, n: 0 }; g.n++; var hm = lbNum(r[3]); if (hm !== null) g.hm.push(hm); g.solar += lbNum(r[10]) || 0; });
  return G; }
function lbAmbil(url) { try { var r = UrlFetchApp.fetch(url, { muteHttpExceptions: true }); return r.getResponseCode() === 200 ? r.getContentText() : null; } catch (e) { return null; } }
function lbHidro(bln, hariIni) {   // hujan (Open-Meteo arsip), debit sungai (GloFAS), logger debit harian (Onpoint)
  var y = +bln.slice(0, 4), m = +bln.slice(5), akhir = new Date(y, m, 0).getDate(), t0 = bln + '-01', t1 = bln + '-' + ('0' + akhir).slice(-2);
  if (t1 >= hariIni) { var kmr = new Date(hariIni + 'T12:00:00'); kmr.setDate(kmr.getDate() - 1); t1 = Utilities.formatDate(kmr, 'Asia/Makassar', 'yyyy-MM-dd'); }
  var H = { hujan: [], sungai: [], dn: [], pm: [], volDn: 0, volPm: 0, hariLogger: 0, awlr: [], t0: t0, t1: t1 };
  if (t1 < t0) return H;
  try { var ra = UrlFetchApp.fetch(LB.awlrApi, { method: 'post', payload: { deviceId: LB.awlrDev, startDate: t0, endDate: t1 }, muteHttpExceptions: true });
    if (ra.getResponseCode() === 200) (JSON.parse(ra.getContentText()).dataGrafik || []).forEach(function (g) { var v = lbNum(g.value); if (v !== null && v > 5 && v < 15) H.awlr.push(v); }); } catch (e) {}
  var j = lbAmbil(LB.hujan + '&start_date=' + t0 + '&end_date=' + t1);
  try { var o = JSON.parse(j); (o.daily.time || []).forEach(function (t, i) { H.hujan.push({ t: t, v: lbNum(o.daily.precipitation_sum[i]) }); }); } catch (e) {}
  j = lbAmbil(LB.sungai + '&start_date=' + t0 + '&end_date=' + t1);
  try { var q = JSON.parse(j); (q.daily.time || []).forEach(function (t, i) { H.sungai.push({ t: t, v: lbNum(q.daily.river_discharge[i]) }); }); } catch (e) {}
  var csv = lbAmbil(LB.onpoint);
  if (csv) csv.split(/\r?\n/).slice(1).forEach(function (ln) { var c = ln.split(','); if (!c[0] || c[0] < t0 || c[0] > t1) return;
    var dn = lbNum(c[1]), pm = lbNum(c[10]); if (dn !== null) { H.dn.push(dn); H.volDn += lbNum(c[5]) || dn * 86.4; } if (pm !== null) { H.pm.push(pm); H.volPm += lbNum(c[14]) || pm * 86.4; } H.hariLogger++; });
  return H;
}
// Kerapian halaman lewat Docs API (Layanan lanjutan "Docs"): baris tabel tidak terbelah, judul tabel berulang,
// judul bab/sub dan kalimat sebelum tabel menempel ke isi sesudahnya (tidak yatim di bawah halaman).
function lbRapiHalaman(id) {
  if (typeof Docs === 'undefined') return;
  try {
    var isi = Docs.Documents.get(id).body.content || [], req = [];
    isi.forEach(function (el, i) {
      if (el.table) { var loc = { index: el.startIndex };
        req.push({ updateTableRowStyle: { tableStartLocation: loc, tableRowStyle: { preventOverflow: true }, fields: 'preventOverflow' } });
        if (el.table.rows > 2) req.push({ pinTableHeaderRows: { tableStartLocation: loc, pinnedHeaderRowsCount: 1 } });
        return; }
      if (!el.paragraph) return;
      var tx = (el.paragraph.elements || []).map(function (e) { return e.textRun ? e.textRun.content : ''; }).join('').trim(), nx = isi[i + 1] || {};
      var judul = /^[IVX]+\. [A-Z]/.test(tx) || /^[A-F]\. \S/.test(tx) || /^[A-Z]{2,3}-\d+ · /.test(tx) || /^Demikian laporan/.test(tx);
      if (judul || (nx.table && tx)) req.push({ updateParagraphStyle: { range: { startIndex: el.startIndex, endIndex: el.endIndex }, paragraphStyle: { keepWithNext: true, keepLinesTogether: true }, fields: 'keepWithNext,keepLinesTogether' } });
    });
    if (req.length) Docs.Documents.batchUpdate({ requests: req }, id);
  } catch (e) { Logger.log('Rapi halaman gagal: ' + e); }
}
function lbPoin(b, teks, o) { var li = b.appendListItem(teks); li.setGlyphType(DocumentApp.GlyphType.BULLET); lbGaya(li, o || { sa: 2 }); li.setIndentStart(18).setIndentFirstLine(6); return li; }

function buatLaporanBulanan(bln, hapus) {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), z = zona(ss), hariIni = Utilities.formatDate(new Date(), z, 'yyyy-MM-dd');
  var log = tabLog(ss, 'Log_Laporan', ['Bulan', 'Dibuat', 'Word', 'PDF', 'Form SOP', 'Foto dimuat', 'Foto bulan ini', 'Status']);
  if (hapus && log.getLastRow() > 1 && log.getRange(2, 1, log.getLastRow() - 1, 8).getDisplayValues().some(function (r) { return r[0] === bln && /^Laporan dibuat;/.test(r[7]); })) return 'Laporan ' + bln + ' sudah dibuat sebelumnya';
  var nBln = LB_BLN[+bln.slice(5) - 1] + ' ' + bln.slice(0, 4), D = [];
  var sh = ss.getSheetByName(TAB_FORM);
  if (sh && sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 11).getValues().forEach(function (r) {
    if (!(r[0] instanceof Date) || Utilities.formatDate(r[0], z, 'yyyy-MM') !== bln) return; var isi = {}; try { isi = JSON.parse(r[8]); } catch (e) {}
    D.push({ t: Utilities.formatDate(r[0], z, 'yyyy-MM-dd'), k: String(r[1]), shift: String(r[4]), p: String(r[5]), ring: String(r[6]), tem: String(r[7] || ''), isi: isi }); });
  var per = function (k) { return D.filter(function (x) { return x.k === k; }).sort(function (a, b) { return a.t < b.t ? -1 : 1; }); };
  var sop = LB_SOP.filter(function (f) { return f.t !== 'k'; }), kbr = LB_SOP.filter(function (f) { return f.t === 'k'; });
  var totJ = 0, totT = 0, totTem = 0, totF = 0, nForm = 0, rendah = [];
  var baris = sop.map(function (f) { var L = per(f.k), jd = lbJadwal(f, bln, hariIni), tg = {}, tem = 0, nf = 0;
    L.forEach(function (x) { tg[x.t] = 1; var m = x.ring.match(/(\d+) temuan/); if (m) tem += +m[1]; nf += ((x.isi || {}).foto || []).length; });
    var isi = f.p === 'H' ? Object.keys(tg).length : L.length, cap = jd ? Math.min(100, Math.round(isi / jd * 100)) : null;
    if (jd) { totJ += jd; totT += Math.min(isi, jd); if (cap < 80) rendah.push(f.k.replace('FM.08-', '')); } totTem += tem; totF += nf; nForm += L.length;
    return [f.k.replace('FM.08-', ''), f.n, LB_PER[f.p], jd == null ? '–' : String(jd), String(isi), cap == null ? '–' : cap + '%', String(tem)]; });
  var bKbr = kbr.map(function (f) { var L = per(f.k), jd = lbJadwal(f, bln, hariIni), tg = {}; L.forEach(function (x) { tg[x.t] = 1; }); var n = Object.keys(tg).length;
    return [f.k.replace('FM.08-', ''), f.n, String(jd), String(n), jd ? Math.min(100, Math.round(n / jd * 100)) + '%' : '–']; });
  var capT = totJ ? Math.round(totT / totJ * 100) : null;
  var LG = { intake: lbLogsheet(ss, 'intake', bln), bgt: lbLogsheet(ss, 'bgt', bln) }, KJ = lbKejadian(ss, bln), GS = lbGenset(ss, bln), HD = lbHidro(bln, hariIni);
  // ---- dokumen dari templat (footer "Halaman x dari y") ----
  var out = DriveApp.getFolderById(LB.folder), nama = 'Laporan Bulanan Operasi dan Pemeliharaan SPAM - ' + nBln;
  [nama, nama + '.pdf', nama + '.docx', 'Laporan Bulanan Pemeliharaan SPAM - ' + nBln].forEach(function (nm) { var it = out.getFilesByName(nm); while (it.hasNext()) it.next().setTrashed(true); });
  var salin = DriveApp.getFileById(LB.tpl).makeCopy(nama, out), doc = DocumentApp.openById(salin.getId()), b = doc.getBody();
  b.setPageWidth(612).setPageHeight(936).setMarginLeft(85.04).setMarginRight(56.69).setMarginTop(56.69).setMarginBottom(56.69);
  var ft = doc.getFooter(); if (ft) for (var q = 0; q < ft.getNumChildren(); q++) { var fp = ft.getChild(q); if (fp.getType() !== DocumentApp.ElementType.PARAGRAPH) continue;
    fp = fp.asParagraph(); fp.editAsText().replaceText('Laporan Bulanan Pemeliharaan SPAM.{1,4}OPS Bakula', 'Laporan Bulanan O&P SPAM ' + nBln); fp.editAsText().replaceText('\\t', '     |     ');
    fp.setAlignment(DocumentApp.HorizontalAlignment.CENTER); if (fp.getText()) fp.editAsText().setFontFamily('Arial').setFontSize(8).setForegroundColor('#555555'); }
  var p0 = b.getChild(0).asParagraph(), kop = p0.appendInlineImage(DriveApp.getFileById(LB.kop).getBlob()), lebarIsi = 612 - 85.04 - 56.69;
  var PX = 4 / 3;   // ukuran gambar DocumentApp dalam piksel (96 dpi), bukan poin
  kop.setHeight(Math.round(lebarIsi * PX * kop.getHeight() / kop.getWidth())).setWidth(Math.round(lebarIsi * PX)); p0.setAlignment(DocumentApp.HorizontalAlignment.CENTER).setSpacingBefore(0).setSpacingAfter(4).setLineSpacing(1); p0.setIndentStart(0).setIndentEnd(0).setIndentFirstLine(0);
  var C = DocumentApp.HorizontalAlignment.CENTER, J = DocumentApp.HorizontalAlignment.JUSTIFY;
  var bab = function (t) { lbGaya(b.appendParagraph(t), { b: 1, sb: 10, sa: 4 }); }, sub = function (t) { lbGaya(b.appendParagraph(t), { b: 1, sb: 6, sa: 3 }); }, par = function (t) { return lbGaya(b.appendParagraph(t), { al: J }); };
  lbGaya(b.appendParagraph('LAPORAN BULANAN OPERASI DAN PEMELIHARAAN SPAM'), { sz: 12, b: 1, al: C, sa: 0, sb: 6 });
  lbGaya(b.appendParagraph('Intake Mandikapau, BGT 1, dan Transmisi Air Baku SPAM Regional Banjarbakula'), { al: C, sa: 0 });
  lbGaya(b.appendParagraph('Bulan ' + nBln), { b: 1, al: C, sa: 2 });
  b.appendHorizontalRule();
  // I
  bab('I. PENDAHULUAN');
  par('Laporan ini menyajikan hasil kegiatan operasi dan pemeliharaan sarana air baku SPAM Regional Banjarbakula selama bulan ' + nBln + ', meliputi pelaksanaan Form SOP pemeliharaan, analisa kinerja mesin dan pompa di Intake Mandikapau dan BGT 1, serta analisa hidrologi dan hidrometri. Data bersumber dari aplikasi OPS Bakula (logsheet jam-jaman dan Form SOP), telemetri WebGIS GeoSPAM Bakula (AWLR Bendung Karang Intan dan logger debit Onpoint), serta data cuaca dan debit sungai Open-Meteo. Jadwal SOP berlaku sejak 3 Desember 2026.');
  // II
  bab('II. HASIL KEGIATAN PEMELIHARAAN');
  sub('A. Capaian jadwal Form SOP');
  par('Tercatat ' + nForm + ' form SOP pemeliharaan yang diisi' + (capT == null ? '' : ' dengan capaian pelaksanaan sesuai jadwal ' + capT + '%') + ', ' + totTem + ' temuan kondisi tidak baik/rusak, dan ' + totF + ' foto bukti pekerjaan.');
  lbTabel(b, ['Kode', 'Pekerjaan', 'Periode', 'Jadwal', 'Terisi', 'Capaian', 'Temuan'], baris, [52, 180, 56, 44, 42, 48, 48], [1]);
  sub('B. Kebersihan pos Intake dan BGT');
  lbTabel(b, ['Kode', 'Kebersihan', 'Jadwal (hari)', 'Terisi', 'Capaian'], bKbr, [52, 250, 62, 52, 54], [1]);
  sub('C. Temuan dan kejadian');
  var tem = D.filter(function (x) { return x.tem && !/-KBR-/.test(x.k); });
  var rowsTK = tem.map(function (x) { return [x.t.slice(8) + '/' + x.t.slice(5, 7), 'Form ' + x.k.replace('FM.08-', ''), x.tem.replace(/\n/g, '; '), x.p]; })
    .concat(KJ.map(function (k) { return [k.t, k.jenis + (k.lok ? ' · ' + k.lok : ''), k.uraian + (k.tindakan ? ' → ' + k.tindakan : ''), k.aset || '–']; }));
  if (!rowsTK.length) par('Tidak ada temuan kerusakan maupun kejadian gangguan yang dilaporkan pada bulan ini.');
  else lbTabel(b, ['Tanggal', 'Sumber', 'Uraian / tindakan', 'Petugas / aset'], rowsTK, [46, 80, 252, 92], [1, 2, 3]);
  // III
  bab('III. ANALISA MESIN DAN POMPA');
  var rek = [];
  [['intake', 'A. Intake Mandikapau'], ['bgt', 'B. BGT 1']].forEach(function (u) { var R = LG[u[0]]; sub(u[1]);
    if (!R || !R.jam) { par('Belum ada data logsheet pada bulan ini.'); return; }
    var hariB = Math.max(1, Math.round(R.jam / 24 * 10) / 10);
    var rows = R.P.map(function (P, m) { var a = lbStat(P.a), t = lbStat(P.tek), h = lbStat(P.hz), pct = R.jam ? Math.round(P.on / R.jam * 100) : 0, luar = P.on ? Math.round(P.luar / P.on * 100) : 0;
      if (luar > 10) rek.push('Pompa ' + (m + 1) + ' ' + (u[0] === 'bgt' ? 'BGT 1' : 'Intake') + ' sering beroperasi di luar batas arus (' + luar + '% jam operasi); periksa impeller, saringan isap, dan beban motor.');
      if (P.rusak) rek.push('Pompa ' + (m + 1) + ' ' + (u[0] === 'bgt' ? 'BGT 1' : 'Intake') + ' tercatat RUSAK ' + P.rusak + ' jam; pastikan perbaikan dan uji jalan sebelum dioperasikan kembali.');
      return ['Pompa ' + (m + 1), String(P.on), pct + '%', a ? lbF(a.rata) : '–', a ? lbF(a.maks) : '–', P.on ? luar + '%' : '–', t ? lbF(t.rata, 2) : '–', h ? lbF(h.rata) : '–', P.rusak ? String(P.rusak) : '0']; });
    lbTabel(b, ['Pompa', 'Jam ON', 'Porsi', 'Arus rata (A)', 'Arus maks (A)', 'Di luar batas', 'Tekanan (bar)', 'Frek. (Hz)', 'Jam rusak'], rows, [54, 42, 40, 54, 54, 50, 52, 44, 44], [0]);
    var vv = lbStat(R.v), cc = lbStat(R.cos), hz = lbStat(R.hz), vol = u[0] === 'intake' ? (HD.volDn + HD.volPm + LB.prased * 86.4 * HD.hariLogger) : HD.volPm;
    var kwhm3 = R.kwh && vol ? R.kwh / vol : null;
    par('Data tercatat ' + R.jam + ' jam (±' + lbF(hariB) + ' hari). Batas arus operasi ' + lbF(R.bMin, 0) + '–' + lbF(R.bMaks, 0) + ' A. Tegangan panel rata-rata ' + lbF(vv && vv.rata, 0) + ' V (' + lbF(vv && vv.min, 0) + '–' + lbF(vv && vv.maks, 0) + ' V), faktor daya (cos φ) rata-rata ' + lbF(cc && cc.rata, 2) +
      (R.cosRendah ? ' dengan ' + R.cosRendah + ' jam di bawah 0,85' : '') + '. ' + (R.kwh ? 'Pemakaian energi menurut stan kWh meter ±' + lbRibu(R.kwh) + ' kWh' + (kwhm3 ? ' atau ±' + lbF(kwhm3, 3) + ' kWh/m³ air yang dipompa' : '') + '.' : 'Energi belum dapat dihitung (stan kWh atau faktor kali meter belum lengkap).'));
    if (cc && cc.rata < 0.85) rek.push('Faktor daya ' + (u[0] === 'bgt' ? 'BGT 1' : 'Intake') + ' rata-rata ' + lbF(cc.rata, 2) + ' (< 0,85): berpotensi denda kVARh PLN; periksa/tambah kapasitor bank.');
    var g = GS[u[0] === 'bgt' ? 'BGT 1' : 'Intake Mandi Kapau'] || GS[u[0] === 'bgt' ? 'BGT 1' : 'Intake'];
    if (g) par('Genset: ' + g.n + ' pencatatan operasi' + (g.hm.length > 1 ? ', bertambah ' + lbF(Math.max.apply(null, g.hm) - Math.min.apply(null, g.hm)) + ' jam (hour meter)' : '') + (g.solar ? ', solar ±' + lbF(g.solar, 0) + ' L' : '') + '.');
  });
  // IV
  bab('IV. ANALISA HIDROLOGI DAN HIDROMETRI');
  var awSrc = HD.awlr.length ? HD.awlr : (LG.intake ? LG.intake.awlr.filter(function (x) { return x !== null; }) : []), awJam = HD.awlr.length ? 5 / 60 : 1;
  var aw = lbStat(awSrc), hj = lbStat(HD.hujan.map(function (x) { return x.v; })), sg = lbStat(HD.sungai.map(function (x) { return x.v; })), dn = lbStat(HD.dn), pm = lbStat(HD.pm);
  var jam = function (f) { return Math.round(awSrc.filter(f).length * awJam); }, jW = jam(function (x) { return x < LB.awlr.waspada; }), jA = jam(function (x) { return x < LB.awlr.awas; }), jT = jam(function (x) { return x >= LB.awlr.tinggi; });
  var hHujan = HD.hujan.filter(function (x) { return x.v !== null && x.v >= 1; }).length, totH = 0; HD.hujan.forEach(function (x) { totH += x.v || 0; });
  var hMaks = HD.hujan.reduce(function (m, x) { return x.v !== null && (!m || x.v > m.v) ? x : m; }, null);
  var volTot = HD.volDn + HD.volPm + LB.prased * 86.4 * HD.hariLogger, debIntake = dn || pm ? (dn ? dn.rata : 0) + (pm ? pm.rata : 0) + LB.prased : null;
  lbTabel(b, ['Parameter', 'Rata-rata', 'Minimum', 'Maksimum', 'Keterangan'], [
    ['Muka air Bendung Karang Intan (m, AWLR)', aw ? lbF(aw.rata, 2) : '–', aw ? lbF(aw.min, 2) : '–', aw ? lbF(aw.maks, 2) : '–', aw ? (HD.awlr.length ? 'AWLR BWS per 5 menit' : aw.n + ' jam logsheet') + '; < waspada kering ' + jW + ' jam' : 'data AWLR tidak tersedia'],
    ['Curah hujan harian (mm)', hj ? lbF(hj.rata) : '–', hj ? lbF(hj.min) : '–', hj ? lbF(hj.maks) : '–', hj ? 'total ' + lbF(totH, 0) + ' mm; ' + hHujan + ' hari hujan' : 'data belum tersedia'],
    ['Debit sungai model GloFAS (m³/dtk)', sg ? lbF(sg.rata) : '–', sg ? lbF(sg.min) : '–', sg ? lbF(sg.maks) : '–', 'Sungai Riam Kanan/Martapura, estimasi model'],
    ['Debit logger DN900 (L/dtk)', dn ? lbF(dn.rata) : '–', dn ? lbF(dn.min) : '–', dn ? lbF(dn.maks) : '–', 'volume ' + lbRibu(HD.volDn) + ' m³'],
    ['Debit logger Offtake Pematang (L/dtk)', pm ? lbF(pm.rata) : '–', pm ? lbF(pm.min) : '–', pm ? lbF(pm.maks) : '–', 'volume ' + lbRibu(HD.volPm) + ' m³'],
    ['Debit pengambilan intake (L/dtk)', debIntake ? lbF(debIntake) : '–', '–', '–', 'DN900 + Pematang + prased ±' + LB.prased + ' L/dtk']], [150, 52, 52, 56, 160], [0, 4]);
  par('Periode data ' + HD.t0.slice(8) + '–' + HD.t1.slice(8) + ' ' + nBln + '. ' +
    (aw ? 'Muka air bendung rata-rata ' + lbF(aw.rata, 2) + ' m; ' + (jA ? jA + ' jam berada di bawah ambang awas kering (' + lbF(LB.awlr.awas, 2) + ' m)' : jW ? jW + ' jam berada di bawah ambang waspada kering (' + lbF(LB.awlr.waspada, 2) + ' m)' : 'seluruh pembacaan di atas ambang waspada kering') + (jT ? ' dan ' + jT + ' jam di atas ' + lbF(LB.awlr.tinggi, 2) + ' m (waspada tinggi)' : '') + '. ' : '') +
    (hj ? 'Total hujan ' + lbF(totH, 0) + ' mm dalam ' + hHujan + ' hari hujan' + (hMaks ? ', tertinggi ' + lbF(hMaks.v) + ' mm pada ' + hMaks.t.slice(8) + '/' + hMaks.t.slice(5, 7) : '') + '. ' : '') +
    (volTot ? 'Volume pengambilan air baku tercatat ±' + lbRibu(volTot) + ' m³ (' + HD.hariLogger + ' hari data logger).' : ''));
  if (jA) rek.push('Muka air bendung sempat di bawah ambang awas kering: koordinasikan pola operasi PLTA Riam Kanan dengan BWS Kalimantan III dan siapkan Intake Darurat.');
  else if (jW) rek.push('Muka air bendung sempat di bawah ambang waspada kering: pantau AWLR harian dan bersihkan bar screen lebih sering saat debit rendah.');
  if (jT) rek.push('Muka air bendung tinggi: periksa sampah/lumpur di bar screen dan bak intake setelah banjir.');
  // V
  bab('V. KESIMPULAN DAN REKOMENDASI');
  if (capT != null) lbPoin(b, 'Capaian pelaksanaan Form SOP pemeliharaan ' + capT + '%' + (rendah.length ? '; form dengan capaian di bawah 80%: ' + rendah.join(', ') + ' — perlu pengingat dan pengawasan Koordinator.' : '.'));
  lbPoin(b, totTem ? totTem + ' temuan kerusakan perlu ditindaklanjuti dan dicatat penyelesaiannya pada bulan berikutnya.' : 'Tidak ada temuan kerusakan pada form SOP.');
  if (KJ.length) lbPoin(b, KJ.length + ' kejadian gangguan dilaporkan; rincian di Bab II.C.');
  rek.forEach(function (r) { lbPoin(b, r); });
  if (!rek.length) lbPoin(b, 'Kinerja mesin, pompa, dan kondisi hidrometri dalam batas normal; operasi dan pemeliharaan dilanjutkan sesuai jadwal SOP.');
  // VI
  bab('VI. DOKUMENTASI');
  lbGaya(b.appendParagraph('Foto dipilih otomatis dari foto bukti operator: diambil langsung dari kamera, memiliki koordinat GPS, paling tajam, dan mewakili tanggal berbeda; foto kerusakan diutamakan.'), { sz: 9, i: 1, c: '#444444', al: J });
  var nFoto = 0, adaFoto = D.some(function (x) { return ((x.isi || {}).foto || []).length; });
  LB_SOP.forEach(function (f) { var L = per(f.k); if (!L.length) return; var pk = lbPilihFoto(f, L, f.t === 'k' ? 1 : 2); if (!pk.length) return;
    lbGaya(b.appendParagraph(f.k.replace('FM.08-', '') + ' · ' + f.j + ' (' + f.g + ')'), { sz: 10, b: 1, sb: 6, sa: 2 });
    var t = b.appendTable([[' ', ' ']]); t.setBorderWidth(0); t.setColumnWidth(0, 235).setColumnWidth(1, 235);
    pk.forEach(function (o, j) { var cell = t.getRow(0).getCell(j % 2), p = cell.getChild(0).asParagraph(); p.setText('');
      try { var im = p.appendInlineImage(o.f.getBlob()), r1 = im.getHeight() / im.getWidth(), w = 224 * PX, h = w * r1; if (h > 168 * PX) { h = 168 * PX; w = h / r1; } im.setWidth(Math.round(w)).setHeight(Math.round(h)); } catch (e) { return; }
      p.setAlignment(C); nFoto++;
      var bt = { sebelum: 'Sebelum dikerjakan', sesudah: 'Sesudah dikerjakan', sesudah2: 'Sesudah dikerjakan', temuan: 'Temuan' }[o.s] || 'Pelaksanaan';
      lbGaya(cell.appendParagraph('Foto ' + nFoto + '. ' + bt + (o.rusak ? ' (temuan)' : '') + ' — ' + o.t.slice(8) + '/' + o.t.slice(5, 7) + '/' + o.t.slice(0, 4) + ', ' + o.p), { sz: 8, i: 1, al: C, ls: 1, sa: 4 }); });
    t.getRow(0).getCell(0).setPaddingLeft(2).setPaddingRight(2); t.getRow(0).getCell(1).setPaddingLeft(2).setPaddingRight(2);
    t.setColumnWidth(0, 235).setColumnWidth(1, 235); });
  if (!nFoto) par('Belum ada foto bukti pada bulan ini.');
  par('Demikian laporan ini disusun sebagai bahan evaluasi kinerja operasi dan pemeliharaan SPAM Regional Banjarbakula.').setSpacingBefore(10).setSpacingAfter(30);   // jarak ±1,3 cm ke blok ttd
  // ---- tanda tangan: kiri Mengetahui Kasi Distribusi (basah), kanan Disusun oleh Ade (ttd gambar) ----
  var tgl = Utilities.formatDate(new Date(), z, 'd') + ' ' + LB_BLN[+Utilities.formatDate(new Date(), z, 'M') - 1] + ' ' + Utilities.formatDate(new Date(), z, 'yyyy');
  var tt = b.appendTable([[' ', ' ']]); tt.setBorderWidth(0); tt.setColumnWidth(0, 235).setColumnWidth(1, 235);
  // ttd gambar kedua pejabat: kanvas sama (150 x 65 pt) agar nama sejajar; goresan sudah diolah (miring alami, tinta pulpen)
  var ttdG = function (id) { try { return DriveApp.getFileById(id).getBlob(); } catch (e) { return null; } };
  [[LB.kanan, 'Banjarbaru, ' + tgl, ttdG(LB.ttdAde), 1], [LB.kiri, ' ', ttdG(LB.ttdWahidah), 0]].forEach(function (X) { var ci = X[3]; var L = X[0], cell = tt.getRow(0).getCell(ci), p1 = cell.getChild(0).asParagraph();
    cell.setPaddingLeft(0).setPaddingRight(0).setPaddingTop(0).setPaddingBottom(0);
    p1.setText(X[1] || ' '); lbGaya(p1, { al: C, sa: 0, sb: 0 });
    lbGaya(cell.appendParagraph(L[0]), { al: C, sa: 0 }); lbGaya(cell.appendParagraph(L[1]), { al: C, sa: 0 });
    var ps = cell.appendParagraph(''); ps.setAlignment(C).setSpacingBefore(2).setSpacingAfter(0).setLineSpacing(1);
    if (X[2]) { var ti = ps.appendInlineImage(X[2]); ti.setWidth(Math.round(150 * PX)).setHeight(Math.round(65 * PX)); }
    else { ps.setText(' '); ps.editAsText().setFontSize(1); ps.setSpacingBefore(65); }
    var nm = cell.appendParagraph(L[2]); lbGaya(nm, { b: 1, al: C, sa: 0 }); nm.editAsText().setUnderline(true);
    if (L[3]) { var np = cell.appendParagraph(L[3]); lbGaya(np, { al: C, sa: 0 }); np.editAsText().setUnderline(false); } });
  var akhirP = b.getChild(b.getNumChildren() - 1); if (akhirP.getType() === DocumentApp.ElementType.PARAGRAPH) { akhirP = akhirP.asParagraph(); akhirP.setSpacingBefore(0).setSpacingAfter(0).setLineSpacing(1); if (!akhirP.getText()) { akhirP.setText(' '); akhirP.editAsText().setFontSize(1); } }
  doc.saveAndClose();
  lbRapiHalaman(salin.getId());
  // ---- simpan PDF saja; salinan Google Doc dibuang ----
  var pdf = out.createFile(salin.getAs('application/pdf').setName(nama + '.pdf'));
  salin.setTrashed(true);
  // foto disimpan 6 bulan: saat laporan bulan M dibuat, yang dibuang adalah folder foto bulan M-6 (hanya bila laporan bulan itu sudah ada)
  var dh = new Date(+bln.slice(0, 4), +bln.slice(5) - 1 - 6, 15), blnHapus = Utilities.formatDate(dh, 'Asia/Makassar', 'yyyy-MM');
  var status = 'Laporan dibuat (uji, foto tidak dihapus)', fb = folderFoto().getFoldersByName(blnHapus), nBulan = 0;
  if (hapus) {
    var adaLapLama = log.getLastRow() > 1 && log.getRange(2, 1, log.getLastRow() - 1, 8).getDisplayValues().some(function (r) { return r[0] === blnHapus && /^Laporan dibuat;/.test(r[7]); });
    if (pdf.getSize() < 5000 || (adaFoto && !nFoto)) status = 'GAGAL: laporan/foto tidak lengkap, foto TIDAK dihapus';
    else if (fb.hasNext() && !adaLapLama) status = 'Laporan dibuat; folder foto ' + blnHapus + ' TIDAK dihapus karena laporan bulan itu belum ada';
    else { status = 'Laporan dibuat; foto ' + bln + ' disimpan 6 bulan; folder foto ' + blnHapus + ' tidak ada';
      while (fb.hasNext()) { var fol = fb.next(), it = fol.getFiles(), sb = fol.getFolders(); while (sb.hasNext()) { var sf = sb.next().getFiles(); while (sf.hasNext()) { sf.next(); nBulan++; } } while (it.hasNext()) { it.next(); nBulan++; }
        fol.setTrashed(true); status = 'Laporan dibuat; folder foto ' + blnHapus + ' (' + nBulan + ' foto, umur 6 bulan) dibuang ke Trash'; } } }
  log.appendRow([bln, new Date(), '', pdf.getUrl(), nForm, nFoto, nBulan || '', status]);
  try { MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'OPS Bakula: Laporan Bulanan O&P SPAM ' + nBln,
    'Laporan bulanan (PDF) sudah dibuat otomatis:\n' + pdf.getUrl() + '\n\nForm SOP: ' + nForm + ' · foto dimuat: ' + nFoto + '\nStatus: ' + status +
    '\n\nFoto disimpan 6 bulan; folder foto yang dibuang masih bisa dipulihkan dari Trash Google Drive selama 30 hari.'); } catch (e) {}
  return status + ' · ' + pdf.getUrl();
}

// ---- Naskah POS.08 untuk menu "Daftar SOP" di aplikasi: hanya file di folder POS 2026 (TRS, DST, PRO, LAB, TU), wajib PIN ----
var POS_FOLDER = ['1P0lmmLV836K1-jaoR80X8WfXXpmszBOO', '1qJRmRLkHDFs2PuyIZxUf72YAOZrI-emU', '1R68urBSBOWybxIrWLwVgFPhS6svDyswV', '1vsxzEo1rnfDDx1pUKFaDUtYRvAsmzMJ7', '1j-btnmA8dj7HlqOLBY7t5Ee2XvEJG7Ko'];   // Drive: POS BPAM 2026 (Final) › TRS, DST, PRO, LAB, TU
var POS_ROOT = '165tTd2mV7dr8m2cRvJZMfsItlP2vD9if';   // Drive: POS BPAM Banjarbakula 2026 (Final) — SOP & Diagram Alur, IK, FM
function diBawahPos(f) {   // file boleh dibuka bila berada di folder POS (maks. 4 tingkat di bawah POS_ROOT)
  var antre = [], par = f.getParents(); while (par.hasNext()) antre.push([par.next(), 0]);
  while (antre.length) { var x = antre.shift(), id = x[0].getId();
    if (id === POS_ROOT || POS_FOLDER.indexOf(id) >= 0) return true;
    if (x[1] < 4) { var pp = x[0].getParents(); while (pp.hasNext()) antre.push([pp.next(), x[1] + 1]); } }
  return false;
}
function lihatPos(p) {
  var id = String(p.id || ''); if (!/^[\w-]{20,}$/.test(id)) return { ok: false, err: 'Dokumen tidak dikenal' };
  var f; try { f = DriveApp.getFileById(id); } catch (e) { return { ok: false, err: 'Dokumen tidak ditemukan' }; }
  if (f.getMimeType() !== 'application/pdf' || !diBawahPos(f)) return { ok: false, err: 'Dokumen ini tidak dibuka untuk aplikasi' };
  return { ok: true, nama: f.getName(), b64: Utilities.base64Encode(f.getBlob().getBytes()) };
}
// Daftar seluruh PDF di paket POS 2026 (POS, Diagram Alur, IK, FM) — dibaca langsung dari Drive, disimpan di cache 6 jam.
// Ganti/tambah file di folder Drive → otomatis muncul di menu Daftar SOP aplikasi (paksa segarkan: p.segar = 1).
function daftarPos(p) {
  var cache = CacheService.getScriptCache(), c = !p.segar && cache.get('posdaftar');
  if (c) return { ok: true, daftar: JSON.parse(c), cache: true };
  var hasil = [], BAG = { TRANSMISI: 'TRS', PRODUKSI: 'PRO', DISTRIBUSI: 'DST', LABORATORIUM: 'LAB', 'TATA USAHA': 'TU' };
  function jelajah(fol, jalur, d) {
    var fs = fol.getFilesByType('application/pdf');
    while (fs.hasNext()) { var f = fs.next(), n = f.getName().replace(/\.pdf$/i, ''); if (/^~\$/.test(n)) continue;
      var jenis = jalur[0] === 'FM' ? 'FM' : jalur[0] === 'IK' ? 'IK' : /diagram alur|dokumen alur/i.test(n) ? 'ALUR' : 'POS';
      var m = n.match(/(FM|IK|POS)\.?\s?(0\d)[.-]\s?([A-Z]{2,3})-(\d+)/i), kode = m ? (m[1].toUpperCase() + '.' + m[2] + '.' + m[3].toUpperCase() + '-' + m[4]) : '';
      var judul = n.replace(/^Dokumen\s+/i, '').replace(/^(FM|IK|POS)\.?\s?0\d[.-]\s?[A-Z]{2,3}-\d+\s*/i, '').replace(/^(POS|Diagram Alur|Dokumen Alur)\s+/i, '').replace(/\s+-\s+Copy$/i, '').replace(/\s+/g, ' ').trim();
      hasil.push({ j: jenis, b: BAG[jalur[jalur.length - 1]] || (m ? m[3].toUpperCase() : ''), k: kode, n: judul, id: f.getId() }); }
    if (d < 3) { var sub = fol.getFolders(); while (sub.hasNext()) { var s = sub.next(); jelajah(s, jalur.concat([s.getName().toUpperCase()]), d + 1); } }
  }
  var akar = DriveApp.getFolderById(POS_ROOT), sub = akar.getFolders();
  while (sub.hasNext()) { var s = sub.next(), nm = s.getName().toUpperCase(); jelajah(s, [/^FM/.test(nm) ? 'FM' : /^IK/.test(nm) ? 'IK' : 'SOP'], 1); }
  hasil.sort(function (a, b) { return (a.k + a.n) < (b.k + b.n) ? -1 : 1; });
  var js = JSON.stringify(hasil); if (js.length < 95000) cache.put('posdaftar', js, 21600);
  return { ok: true, daftar: hasil };
}


// ---------- Versi 6 (Des 2026): serah terima shift, status temuan, kepatuhan logsheet ----------
var TAB_SERAH = 'Serah_Terima';
var KOL_SERAH = ['Waktu', 'Unit', 'Shift', 'Jenis', 'Nama', 'Perlu perhatian', 'Kondisi umum', 'Sudah beres', 'Ref', 'ID'];
var UNIT_SERAH = { intake: 1, bgt: 1, me: 1, darurat: 1, pro: 1 };
function kirimSerah(ss, p, akun) {
  var d = p.data || {};
  if (!UNIT_SERAH[d.unit]) return { ok: false, err: 'Unit tidak dikenal' };
  if (d.jenis !== 'catatan' && d.jenis !== 'baca') return { ok: false, err: 'Jenis tidak dikenal' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba kirim lagi' };
  try {
    var sh = tabLog(ss, TAB_SERAH, KOL_SERAH);
    if (p.id && sh.getLastRow() > 1) {
      var ids = sh.getRange(2, 10, sh.getLastRow() - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) if (ids[i][0] === p.id) return { ok: true, ulang: true };
    }
    sh.appendRow([new Date(), d.unit, String(d.shift || '').slice(0, 1), d.jenis, akun.nama,
      String(d.perhatian || '').slice(0, 1500), String(d.kondisi || '').slice(0, 1500), String(d.beres || '').slice(0, 1500),
      String(d.ref || ''), String(p.id || '')]);
    return { ok: true };
  } finally { lock.releaseLock(); }
}
function serahTerakhir(ss, p, akun) {
  var sh = ss.getSheetByName(TAB_SERAH); if (!sh || sh.getLastRow() < 2) return { ok: true, catatan: null };
  var n = Math.min(400, sh.getLastRow() - 1), r0 = sh.getLastRow() - n + 1, v = sh.getRange(r0, 1, n, 10).getValues(), z = zona(ss), c = null, ci = -1;
  for (var i = v.length - 1; i >= 0; i--) if (v[i][1] === p.unit && v[i][3] === 'catatan') { ci = i; break; }
  if (ci < 0) return { ok: true, catatan: null };
  var w = v[ci][0], id = String(v[ci][9] || ('baris' + (r0 + ci)));
  c = { id: id, nama: v[ci][4], shift: v[ci][2], perhatian: v[ci][5], kondisi: v[ci][6], beres: v[ci][7],
    waktu: w instanceof Date ? w.getTime() : null, waktuTeks: w instanceof Date ? Utilities.formatDate(w, z, 'dd/MM HH:mm') : '' };
  var baca = false;
  for (var k = ci + 1; k < v.length; k++) if (v[k][1] === p.unit && v[k][3] === 'baca' && v[k][4] === akun.nama && String(v[k][8]) === id) { baca = true; break; }
  return { ok: true, catatan: c, sudahBaca: baca };
}
var TAB_TSTAT = 'Temuan_Status';
var KOL_TSTAT = ['Waktu', 'ID kejadian', 'Status', 'Catatan', 'Nama', 'Peran', 'ID', 'Ditugaskan', 'Prioritas', 'Tenggat', 'Foto'];
function daftarTemuan(ss, p, akun) {
  var sh = ss.getSheetByName(TAB_KEJADIAN); if (!sh || sh.getLastRow() < 2) return { ok: true, daftar: [] };
  var z = zona(ss), v = sh.getRange(2, 1, sh.getLastRow() - 1, 11).getValues(), batas = new Date(Date.now() - 45 * 864e5), st = {};
  var s2 = ss.getSheetByName(TAB_TSTAT);
  // riwayat status dibaca berurutan; isian penugasan (ditugaskan, prioritas, tenggat) terbawa dari catatan sebelumnya bila kosong
  if (s2 && s2.getLastRow() > 1) s2.getRange(2, 1, s2.getLastRow() - 1, Math.max(7, Math.min(11, s2.getLastColumn()))).getValues().forEach(function (r) {
    var k = String(r[1]), o = st[k] || {};
    o.status = r[2]; o.catatan = r[3]; o.oleh = r[4]; o.waktu = r[0] instanceof Date ? Utilities.formatDate(r[0], z, 'dd/MM HH:mm') : '';
    if (r[7]) o.ditugaskan = String(r[7]); if (r[8]) o.prioritas = String(r[8]);
    if (r[9]) o.tenggat = r[9] instanceof Date ? Utilities.formatDate(r[9], z, 'yyyy-MM-dd') : String(r[9]);
    if (r[10]) o.foto = String(r[10]);
    st[k] = o;
  });
  var jam = function (x) { if (x === '' || x === null) return ''; if (x instanceof Date) return Utilities.formatDate(x, z, 'HH:mm'); if (typeof x === 'number') { var m = Math.round(x * 1440); return ('0' + Math.floor(m / 60) % 24).slice(-2) + ':' + ('0' + m % 60).slice(-2); } return String(x); };
  var out = [];
  for (var i = 0; i < v.length; i++) {
    var r = v[i]; if (!(r[0] instanceof Date) || r[0] < batas) continue;
    var id = String(r[10] || ('baris' + (i + 2))), s = st[id] || {};
    out.push({ id: id, tanggal: Utilities.formatDate(r[0], z, 'yyyy-MM-dd'), mulai: jam(r[1]), lokasi: r[3], aset: r[4], jenis: r[5], uraian: String(r[6]).slice(0, 300),
      pelapor: r[8], status: s.status || (jam(r[2]) ? 'Selesai' : 'Baru'), catatan: s.catatan || '', oleh: s.oleh || '', waktuStatus: s.waktu || '',
      ditugaskan: s.ditugaskan || '', prioritas: s.prioritas || '', tenggat: s.tenggat || '', foto: s.foto || '' });
  }
  out.reverse();
  return { ok: true, daftar: out.slice(0, 80) };
}
// perintah kerja dari temuan: koordinator menugaskan (petugas, prioritas, tenggat); petugas yang ditugaskan boleh menandai Ditangani/Selesai
function ubahTemuan(ss, p, akun) {
  var d = p.data || {};
  if (['Baru', 'Ditangani', 'Selesai'].indexOf(d.status) < 0 || !d.id) return { ok: false, err: 'Data tidak lengkap' };
  var koor = bolehVerif(akun);
  if (!koor) {
    var lama = (daftarTemuan(ss, p, akun).daftar || []).filter(function (x) { return x.id === String(d.id); })[0];
    if (!lama || lama.ditugaskan !== akun.nama) return { ok: false, err: 'Hanya koordinator atau petugas yang ditugaskan yang dapat mengubah status temuan' };
    if (d.ditugaskan || d.prioritas || d.tenggat) return { ok: false, err: 'Penugasan hanya oleh koordinator' };
  }
  if (d.prioritas && ['Tinggi', 'Sedang', 'Rendah'].indexOf(d.prioritas) < 0) return { ok: false, err: 'Prioritas tidak dikenal' };
  if (d.tenggat && !/^\d{4}-\d{2}-\d{2}$/.test(String(d.tenggat))) return { ok: false, err: 'Tenggat tidak valid' };
  if (d.status === 'Selesai' && String(d.catatan || '').trim().length < 5) return { ok: false, err: 'Tulis catatan penyelesaian (apa yang dikerjakan)' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, err: 'Server sibuk, coba kirim lagi' };
  try {
    var sh = tabLog(ss, TAB_TSTAT, KOL_TSTAT);
    if (sh.getRange(1, 8).getValue() === '') sh.getRange(1, 1, 1, KOL_TSTAT.length).setValues([KOL_TSTAT]).setFontWeight('bold').setBackground('#dce6f1');
    if (p.id && sh.getLastRow() > 1) { var ids = sh.getRange(2, 7, sh.getLastRow() - 1, 1).getValues(); for (var i = 0; i < ids.length; i++) if (ids[i][0] === p.id) return { ok: true, ulang: true }; }
    sh.appendRow([new Date(), String(d.id), d.status, String(d.catatan || '').slice(0, 500), akun.nama, akun.peran, String(p.id || ''),
      String(d.ditugaskan || '').slice(0, 60), d.prioritas || '', d.tenggat || '', String(d.foto || '').slice(0, 80)]);
  } finally { lock.releaseLock(); }
  var x = (daftarTemuan(ss, p, akun).daftar || []).filter(function (t) { return t.id === String(d.id); })[0] || {};
  var judul = esH(x.jenis || 'Temuan') + (x.aset ? ' · ' + esH(x.aset) : '') + ' (' + esH(x.lokasi || '') + ')';
  if (d.ditugaskan) kabar('🛠 <b>Perintah kerja</b>: ' + judul + '\nDitugaskan ke <b>' + esH(d.ditugaskan) + '</b>' + (d.prioritas ? ' · prioritas ' + esH(d.prioritas) : '') + (d.tenggat ? ' · tenggat ' + esH(d.tenggat) : '') + '\noleh ' + esH(akun.nama) + (d.catatan ? '\nCatatan: ' + esH(d.catatan) : ''));
  else if (d.status === 'Selesai') kabar('✅ <b>Temuan selesai</b>: ' + judul + '\n' + esH(d.catatan) + '\noleh ' + esH(akun.nama) + (d.foto ? ' · ada foto bukti' : ''));
  return { ok: true };
}
// ---------- notifikasi Telegram ke grup koordinator ----------
// Isi sekali di Apps Script: Setelan project › Properti skrip › TG_TOKEN (token bot) dan TG_CHAT (ID grup). Bila kosong, notifikasi dilewati.
function esH(t) { return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function kabar(teks) {
  try {
    var pr = PropertiesService.getScriptProperties(), tok = pr.getProperty('TG_TOKEN'), chat = pr.getProperty('TG_CHAT');
    if (!tok || !chat) return false;
    var r = UrlFetchApp.fetch('https://api.telegram.org/bot' + tok + '/sendMessage', { method: 'post', muteHttpExceptions: true,
      payload: { chat_id: chat, text: String(teks).slice(0, 3800), parse_mode: 'HTML', disable_web_page_preview: 'true' } });
    return r.getResponseCode() === 200;
  } catch (e) { return false; }
}
function sesudahLog(hasil, p, akun, unit) {
  var d = p.data || {}, L = d.peringatan;
  if (hasil && hasil.ok && !hasil.ulang && L && L.length) {
    kabar('⚠️ <b>Angka di luar batas</b> · ' + esH(unit) + ' ' + esH(d.tanggal) + ' jam ' + ('0' + d.jam).slice(-2) + '.00\n• ' +
      L.slice(0, 6).map(function (x) { return esH(String(x).slice(0, 160)); }).join('\n• ') + '\nOperator: ' + esH(akun.nama) + (d.catatan ? '\nCatatan: ' + esH(String(d.catatan).slice(0, 300)) : ''));
  }
  return hasil;
}
function sesudahKejadian(hasil, p, akun) {
  var d = p.data || {};
  if (hasil && hasil.ok && !hasil.ulang) kabar('🚨 <b>Kejadian/temuan baru</b>: ' + esH(d.jenis) + (d.aset ? ' · ' + esH(d.aset) : '') + '\n' + esH(d.lokasi || '') + ' · ' + esH(d.tanggal) + (d.mulai ? ' ' + esH(d.mulai) : '') +
    '\n' + esH(String(d.uraian || '').slice(0, 400)) + (d.tindakan ? '\nTindakan: ' + esH(String(d.tindakan).slice(0, 300)) : '') + '\nPelapor: ' + esH(akun.nama));
  return hasil;
}
function tesNotif(ss, p, akun) {
  if (!bolehVerif(akun)) return { ok: false, err: 'Khusus koordinator' };
  var pr = PropertiesService.getScriptProperties();
  if (!pr.getProperty('TG_TOKEN') || !pr.getProperty('TG_CHAT')) return { ok: false, err: 'Notifikasi belum diatur: isi TG_TOKEN dan TG_CHAT di Properti skrip Apps Script' };
  return kabar('🔔 Uji notifikasi OPS Bakula dari ' + esH(akun.nama) + '. Bila pesan ini muncul, notifikasi temuan sudah aktif.') ? { ok: true } : { ok: false, err: 'Telegram menolak; periksa token bot dan ID grup' };
}
// kepatuhan logsheet per shift: jam terisi ÷ jam terjadwal (pagi mulai jamMulai unit s.d. 14, siang 15–22, malam 23–06)
var KEP_MULAI = '2026-12-01';
function kepatuhan(ss, p, akun) {
  if (!bolehVerif(akun)) return { ok: false, err: 'Khusus koordinator' };
  var z = zona(ss), bln = /^\d{4}-\d{2}$/.test(String(p.bulan || '')) ? p.bulan : Utilities.formatDate(new Date(), z, 'yyyy-MM');
  var dari = bln + '-01' < KEP_MULAI ? KEP_MULAI : bln + '-01', kini = Date.now(), out = {};
  var shiftJam = function (h) { return h >= 23 || h < 7 ? 'M' : h >= 15 ? 'S' : 'P'; };
  ['intake', 'bgt'].forEach(function (k) {
    var U = UNIT[k], sh = ss.getSheetByName(U.tab), terisi = {}, hasil = { P: { isi: 0, target: 0 }, S: { isi: 0, target: 0 }, M: { isi: 0, target: 0 } };
    if (sh && barisTerakhir(sh) >= BARIS_AWAL) {
      var n = barisTerakhir(sh) - BARIS_AWAL + 1, tg = sh.getRange(BARIS_AWAL, 1, n, 1).getValues(), jm = sh.getRange(BARIS_AWAL, 2, n, 1).getDisplayValues();
      for (var i = 0; i < n; i++) { if (!(tg[i][0] instanceof Date)) continue; var t = Utilities.formatDate(tg[i][0], z, 'yyyy-MM-dd'); if (t.slice(0, 7) !== bln) continue; terisi[t + '|' + jamDari(ss, jm[i][0])] = 1; }
    }
    for (var d = new Date(dari + 'T12:00:00'); Utilities.formatDate(d, z, 'yyyy-MM') === bln; d = new Date(d.getTime() + 864e5)) {
      var t = Utilities.formatDate(d, z, 'yyyy-MM-dd'), awal = Utilities.parseDate(t + ' 00:00', z, 'yyyy-MM-dd HH:mm').getTime();
      if (awal > kini) break;
      for (var j = 0; j < 24; j++) {
        var h = (U.jamMulai + j) % 24; if (h >= 7 && h < U.jamMulai) continue;
        var ms = awal + (h < JAM_MULAI_HARI ? 24 + h : h) * 36e5; if (ms + 36e5 > kini) continue;
        var s = shiftJam(h); hasil[s].target++; if (terisi[t + '|' + h]) hasil[s].isi++;
      }
    }
    out[k] = hasil;
  });
  // IPA: dihitung sejak hari pertama logsheet IPA terisi, supaya masa sebelum dipakai tidak dianggap bolong
  var ip = semuaIpa(ss, 12000);
  if (ip.length) {
    var ada = {}, mulai = '9999'; ip.forEach(function (o) { ada[o.tanggal + '|' + o.jam] = 1; if (o.tanggal < mulai) mulai = o.tanggal; });
    var hs = { P: { isi: 0, target: 0 }, S: { isi: 0, target: 0 }, M: { isi: 0, target: 0 } }, d0 = mulai > dari ? mulai : dari;
    for (var e = new Date(d0 + 'T12:00:00'); Utilities.formatDate(e, z, 'yyyy-MM') === bln; e = new Date(e.getTime() + 864e5)) {
      var te = Utilities.formatDate(e, z, 'yyyy-MM-dd'), aw = Utilities.parseDate(te + ' 00:00', z, 'yyyy-MM-dd HH:mm').getTime(); if (aw > kini) break;
      for (var g = 8; g < 32; g++) { if (aw + (g + 1) * 36e5 > kini) break; var sf = shiftJam(g % 24); hs[sf].target++; if (ada[te + '|' + (g % 24)]) hs[sf].isi++; }
    }
    out.ipa = hs;
  }
  return { ok: true, bulan: bln, dari: dari, unit: out };
}
