// QC Bakula Water – Tugas Harian: checklist CPPOB per peran dengan pola OPS Bakula
// (agenda hari ini: Sudah / Sekarang / Terlewat; isian Sesuai/Tidak sesuai/N.A.; butir tidak sesuai otomatis jadi temuan;
//  koordinator memverifikasi harian dan memantau kepatuhan). Jam kerja AMDK: Senin–Jumat 08.00–16.00.
// Kode FM.AMDK-xxx adalah DRAF (belum ada POS AMDK di paket POS BPAM 2026); dasar: Permenperin 75/M-IND/PER/7/2010 (Pedoman CPPOB).
(function () {
  "use strict";
  var Q = window.QC; if (!Q) return;
  var $ = Q.$, esc = Q.esc, app = Q.app;
  var JAM_MULAI = 8, JAM_SELESAI = 16, MULAI = "2026-12-14", BARU = "2026-12-31";   // jadwal tugas berlaku mulai Senin 14 Des 2026
  var PERAN = { pro: "Operator Produksi", lab: "Lab / Analis / QC", mat: "Material / Gudang", dst: "Distribusi", koo: "Koordinator / Admin Produksi" };
  // p: H harian · J beberapa jam (slot) · M mingguan (hr 1=Senin…5=Jumat) · B bulanan (minggu kerja pertama, hr)
  // butir: [teks]; angka: [kunci, label, satuan, min, maks] (min/maks boleh null; "baku:xxx" ambil dari tab Baku_Mutu); link: menu yang sudah ada
  var F = [
    { k: "FM.AMDK-PRO-01", g: "pro", p: "H", jam: "08:00", j: "Higiene & kesehatan karyawan sebelum kerja", dasar: "CPPOB butir 14 & 20",
      butir: ["Karyawan sehat, tidak ada yang sakit menular (diare, batuk berat, luka terbuka)", "APD lengkap: penutup kepala, masker, sarung tangan, baju & sepatu khusus produksi", "Cuci tangan & sanitasi tangan sebelum masuk ruang pengisian", "Tidak memakai perhiasan/jam tangan, kuku pendek & bersih", "Tidak makan, minum, merokok di area produksi"],
      angka: [["hadir", "Jumlah karyawan produksi hadir", "orang", null, null]] },
    { k: "FM.AMDK-PRO-02", g: "pro", p: "H", jam: "08:15", j: "Sanitasi ruang pengisian sebelum produksi", dasar: "CPPOB butir 18 & 20",
      butir: ["Lantai, dinding, langit-langit ruang pengisian bersih & kering", "Mesin pengisian, conveyor & nozzle disanitasi", "Pintu/tirai/air curtain tertutup & berfungsi", "Tidak ada tanda hama (serangga, tikus, kotoran)", "Lampu berpelindung utuh, tidak ada pecahan kaca/plastik keras", "Tempat sampah tertutup & sudah dikosongkan"] },
    { k: "FM.AMDK-PRO-03", g: "pro", p: "J", slot: ["08:30", "10:30", "12:30", "14:30"], j: "Pemantauan pengolahan air (filter, RO)", dasar: "CPPOB butir 11 (pengawasan proses)",
      butir: ["Tidak ada kebocoran pipa, housing filter & membran", "Tekanan & aliran normal, tidak ada alarm"],
      angka: [["tdsBaku", "TDS air baku", "mg/L", null, null], ["tdsRO", "TDS permeat RO", "mg/L", null, "baku:tds"], ["pRO", "Tekanan masuk RO", "bar", null, null], ["ph", "pH air produk", "", "baku:ph", "baku:ph"]] },
    { k: "FM.AMDK-PRO-04", g: "pro", p: "J", slot: ["09:00", "12:00", "15:00"], j: "Pemeriksaan kemasan (sampel awal, tengah, akhir)", dasar: "CPPOB butir 11; label pangan (kode produksi & kedaluwarsa)",
      butir: ["Kode produksi & tanggal kedaluwarsa tercetak jelas dan benar", "Tutup rapat, tidak bocor saat botol dibalik/ditekan", "Volume isi sesuai (tidak kurang dari tanda/330 mL)", "Label lurus, tidak sobek, tanda SNI terlihat", "Air jernih, tidak ada partikel/benda asing", "Shrink wrap rapi & jumlah per karton sesuai"],
      angka: [["batch", "Kode produksi yang diperiksa", "", null, null]] },
    { k: "FM.AMDK-PRO-05", g: "pro", p: "H", jam: "15:30", j: "Rekap produksi & reject harian", dasar: "CPPOB butir 11 & 20",
      butir: ["Hasil produksi hari ini sudah dicatat di menu Gudang › Hasil Produksi", "Produk reject dipisahkan & diberi tanda"],
      angka: [["batch", "Kode produksi hari ini", "", null, null], ["jadi", "Jumlah produk jadi", "botol", null, null], ["reject", "Jumlah reject", "botol", null, null]] },
    { k: "FM.AMDK-PRO-06", g: "pro", p: "H", jam: "15:45", j: "Sanitasi ruang & mesin setelah produksi", dasar: "CPPOB butir 18 & 20",
      butir: ["Mesin pengisian & nozzle dibersihkan/disanitasi (CIP)", "Lantai & meja dibersihkan, sisa bahan dikembalikan ke gudang", "Limbah & botol reject dibuang ke tempatnya", "Ruang dikunci/ditutup rapat"] },
    { k: "FM.AMDK-PRO-07", g: "pro", p: "M", hr: 1, jam: "08:45", j: "Cuci balik (backwash) filter pasir & karbon", dasar: "CPPOB butir 20 (pemeliharaan)",
      butir: ["Backwash filter pasir dilakukan sampai air bilasan jernih", "Backwash filter karbon dilakukan", "Tidak ada kebocoran setelah dioperasikan kembali"],
      angka: [["pSblm", "Beda tekanan filter sebelum", "bar", null, null], ["pSsdh", "Beda tekanan filter sesudah", "bar", null, null]] },
    { k: "FM.AMDK-PRO-08", g: "pro", p: "B", hr: 1, jam: "09:00", j: "Pemeriksaan/penggantian cartridge filter & membran", dasar: "CPPOB butir 20 (pemeliharaan)",
      butir: ["Cartridge filter diperiksa (diganti bila kotor/jadwal)", "Kinerja membran RO dicek (TDS permeat & debit)", "Catatan penggantian ditempel di housing"],
      angka: [["ganti", "Jumlah cartridge diganti", "buah", null, null]] },
    { k: "FM.AMDK-LAB-01", g: "lab", p: "H", jam: "08:15", j: "Verifikasi alat ukur (pH, kekeruhan & TDS)", dasar: "IK.09.LAB-18; CPPOB butir 20 (kalibrasi)",
      butir: ["pH meter dicek dengan larutan buffer pH 7 (selisih ≤ 0,1)", "TDS/EC meter dicek dengan larutan standar", "Elektroda bersih & disimpan dalam larutan penyimpan", "pH meter dikalibrasi 2 titik (buffer 7,00 & 4,01), slope 95–105%", "Turbidimeter dicek dengan larutan standar (selisih ≤ 5%)", "Buffer & larutan standar belum kedaluwarsa"],
      angka: [["buf7", "Bacaan buffer pH 7,00", "", 6.9, 7.1]] },
    { k: "FM.AMDK-LAB-02", g: "lab", p: "J", slot: ["09:30", "13:30"], j: "Pemantauan ozon & sinar UV", dasar: "Permenperin 96/2011 Lamp. 2.1.1.3; CPPOB butir 11",
      butir: ["Generator ozon menyala & tidak ada alarm", "Lampu UV menyala (indikator/lihat kaca intip)", "Sisa ozon terbaca pada alat (tidak 0)"],
      angka: [["ozon", "Kadar ozon di tangki pencampur", "mg/L", 0.2, 0.6], ["ozonIsi", "Sisa ozon sesaat setelah pengisian", "mg/L", "baku:ozon", "baku:ozon"], ["jamUV", "Jam pakai lampu UV", "jam", null, null]] },
    { k: "FM.AMDK-LAB-03", g: "lab", p: "H", jam: "10:00", j: "Uji fisik-kimia produk hari ini", dasar: "SNI air demineral; menu Uji Fisik-Kimia", link: "fisik", sampai: BARU },
    { k: "FM.AMDK-LAB-03", g: "lab", p: "J", slot: ["10:00", "14:00"], j: "Uji fisik-kimia produk (awal & akhir produksi)", dasar: "Permenperin 96/2011 Ps. 10 (uji harian); menu Uji Fisik-Kimia", link: "fisik", sejak: BARU },
    { k: "FM.AMDK-LAB-04", g: "lab", p: "H", jam: "10:30", j: "Uji mikrobiologi (tanam/baca sampel)", dasar: "SNI air demineral; menu Uji Mikrobiologi", link: "mikro", sampai: BARU },
    // Baca hasil muncul menurut masa inkubasi: coliform 21-24 jam, ALT 48 jam & P. aeruginosa 44±4 jam.
    { k: "FM.AMDK-LAB-04", g: "lab", p: "H", jam: "09:00", j: "Baca coliform produk (inkubasi 24 jam)", dasar: "ISO 9308-1 (21–24 jam); menu Uji Mikrobiologi", link: "mikro", baca: { kode: "FM.AMDK-LAB-07", hari: 1, kol: "Coliform", d: "coli", produk: true }, sejak: BARU },
    { k: "FM.AMDK-LAB-04", g: "lab", p: "H", jam: "09:15", j: "Baca coliform air baku (inkubasi 24 jam)", dasar: "Permenperin 96/2011 Ps. 7; menu Uji Mikrobiologi", link: "mikro", baca: { kode: "FM.AMDK-LAB-08", hari: 1, kol: "Coliform", d: "coli", produk: false }, sejak: BARU },
    { k: "FM.AMDK-LAB-04", g: "lab", p: "H", jam: "10:00", j: "Baca ALT & P. aeruginosa (inkubasi 48 jam)", dasar: "Standard Methods 9215; ISO 16266; menu Uji Mikrobiologi", link: "mikro", baca: { kode: "FM.AMDK-LAB-07", hari: 2, kol: "ALT (koloni/mL)", d: "alt", produk: true }, sejak: BARU },
    // Tanam terjadwal Senin-Rabu agar hasil 48 jam terbaca Rabu-Jumat; Kamis/Jumat hanya bila ada produksi.
    { k: "FM.AMDK-LAB-07", g: "lab", p: "H", jam: "10:30", j: "Tanam sampel mikrobiologi produk", dasar: "Permenperin 96/2011 Ps. 10; IK.09.LAB-11 & LAB-14", bilaPerlu: [4, 5], sejak: BARU,
      butir: ["Meja/LAF disanitasi, media & alat steril, belum kedaluwarsa", "Sampel diambil aseptis dari kemasan utuh hari ini", "ALT ditanam 1 mL (cawan tuang)", "Coliform & P. aeruginosa disaring membran 0,45 µm, masing-masing 250 mL", "Blanko media/pelarut ikut diinkubasi", "Cawan diberi label kode produksi, tanggal & jam tanam"],
      angka: [["batch", "Kode produksi", "", null, null], ["suhuInk", "Suhu inkubator", "°C", 34, 37]] },
    { k: "FM.AMDK-LAB-08", g: "lab", p: "M", hr: 1, jam: "11:00", j: "Tanam uji coliform air baku", dasar: "Permenperin 96/2011 Ps. 7 (air baku tiap minggu)", sejak: BARU,
      butir: ["Sampel air baku diambil aseptis sebelum unit pengolahan AMDK", "Coliform ditanam, blanko ikut diinkubasi", "Cawan diberi label Air baku, tanggal & jam tanam"] },
    { k: "FM.AMDK-LAB-05", g: "lab", p: "H", jam: "15:00", j: "Contoh arsip (retained sample) per kode produksi", dasar: "Praktik baik CPPOB (penelusuran & keluhan)",
      butir: ["Contoh arsip disimpan & diberi label kode produksi + tanggal", "Disimpan di rak arsip terpisah, terlindung sinar matahari"],
      angka: [["batch", "Kode produksi", "", null, null], ["jml", "Jumlah botol arsip", "botol", null, null]] },
    { k: "FM.AMDK-LAB-06", g: "lab", p: "H", jam: "15:30", j: "Kebersihan laboratorium", dasar: "CPPOB butir 18",
      butir: ["Meja kerja & alat gelas bersih", "Media/sampel bekas dibuang sesuai prosedur (disterilkan bila perlu)", "Inkubator & lemari pendingin pada suhu normal"] },
    { k: "FM.AMDK-MAT-01", g: "mat", p: "H", jam: "08:30", j: "Kebersihan & kondisi gudang", dasar: "CPPOB butir 20 (penyimpanan)",
      butir: ["Gudang bersih, kering, atap tidak bocor", "Bahan & produk di atas palet, tidak menempel dinding/lantai", "Bahan, produk jadi, dan barang karantina/reject terpisah & berlabel", "Tidak ada tanda hama", "Produk terlindung dari sinar matahari langsung"],
      angka: [["suhu", "Suhu gudang", "°C", null, null], ["rh", "Kelembapan gudang", "%", null, null]] },
    { k: "FM.AMDK-MAT-02", g: "mat", p: "H", jam: "15:00", j: "Penyusunan stok FIFO/FEFO & label status", dasar: "Praktik baik CPPOB; menu Gudang",
      butir: ["Produk tersusun per kode produksi, yang kedaluwarsa lebih dulu di depan (FEFO)", "Batch belum lulus QC diberi tanda KARANTINA", "Tumpukan karton tidak melebihi batas tumpuk", "Stok fisik sesuai dengan menu Stok (cek acak)"] },
    { k: "FM.AMDK-MAT-03", g: "mat", p: "M", hr: 5, jam: "10:00", j: "Pengendalian hama", dasar: "CPPOB butir 20 (kontrol hama)",
      butir: ["Semua perangkap/umpan dicek & diganti bila perlu", "Lubang/celah masuk hama tertutup", "Tidak ada sarang/kotoran hama"],
      angka: [["tangkap", "Jumlah hama tertangkap", "ekor", null, null]] },
    { k: "FM.AMDK-DST-01", g: "dst", p: "H", jam: "08:30", j: "Pemeriksaan kendaraan & muatan sebelum kirim", dasar: "CPPOB (distribusi); menu Surat Jalan",
      butir: ["Bak kendaraan bersih, kering, tidak berbau", "Muatan terlindung panas/hujan (bak tertutup/terpal)", "Tidak dicampur BBM, bahan kimia, atau barang berbau", "Susunan karton tidak melebihi batas tumpuk", "Surat jalan dibawa & cocok dengan muatan"],
      angka: [["nopol", "Nomor polisi kendaraan", "", null, null]] },
    { k: "FM.AMDK-DST-02", g: "dst", p: "H", jam: "15:30", j: "Keluhan & retur pelanggan hari ini", dasar: "CPPOB butir 20 & 22 (penanganan keluhan/penarikan)",
      butir: ["Tidak ada keluhan pelanggan hari ini (pilih Tidak sesuai bila ada, lalu uraikan di catatan)", "Produk retur/rusak sudah dicatat di menu Gudang"] },
    { k: "FM.AMDK-KOO-01", g: "koo", p: "H", jam: "16:00", j: "Verifikasi harian semua form & temuan", dasar: "Verifikasi CPPOB/HACCP", link: "verif" },
    { k: "FM.AMDK-KOO-02", g: "koo", p: "M", hr: 5, jam: "14:00", j: "Tinjauan mingguan kepatuhan & tindakan korektif", dasar: "Verifikasi CPPOB",
      butir: ["Rekap kepatuhan minggu ini sudah ditinjau", "Temuan terbuka sudah punya tindak lanjut & penanggung jawab", "Batch karantina/ditahan sudah diputuskan"] },
    { k: "FM.AMDK-KOO-03", g: "koo", p: "B", hr: 1, jam: "10:00", j: "Jadwal kalibrasi, pelatihan & pemeriksaan kesehatan karyawan", dasar: "CPPOB butir 14 & 20",
      butir: ["Jadwal kalibrasi alat (internal/eksternal) bulan ini dicek", "Kebutuhan pelatihan higiene/CPPOB dicatat", "Pemeriksaan kesehatan berkala karyawan terjadwal", "Persiapan surveilen SNI/CPPOB tahunan dipantau"] }
  ];
  var T = Q.ambil("tugas", null), MUAT = 0;

  // ---------- peran ----------
  function jab() { var a = Q.akun() || {}; return String(a.jabatan || a.peran || "").toLowerCase(); }
  function pengawas() { return /pengawas/.test(jab()); }
  function koord() { return /koord|kepala|admin produksi|admin operasional/.test(jab()) && !pengawas(); }
  function grupSaya() {
    var j = jab(); if (pengawas() || koord()) return ["pro", "lab", "mat", "dst", "koo"];
    var g = [];
    if (/produksi/.test(j) || j === "operator") g.push("pro");
    if (/lab|analis|qc/.test(j)) g.push("lab");
    if (/material|gudang|bahan/.test(j)) g.push("mat");
    if (/distribusi/.test(j)) g.push("dst");
    return g;
  }

  // ---------- jadwal ----------
  function tgl(d) { return Q.isoTgl(d); }
  function hariKerja(d) { var w = d.getDay(); return w >= 1 && w <= 5; }
  function mingguPertama(d) { return d.getDate() <= 7; }
  function jadwalHari(d, semua) {   // daftar tugas (form + slot) untuk tanggal d; semua = termasuk tugas "bila ada produksi"
    var out = [], s = tgl(d); if (s < MULAI) return out;
    var hr = d.getDay(), libur = !hariKerja(d);
    F.forEach(function (f) {
      if ((f.sejak && s < f.sejak) || (f.sampai && s >= f.sampai)) return;   // jadwal lama tetap dipakai untuk tanggal lama
      if (libur && !f.baca) return;   // Sabtu/Minggu hanya memunculkan hasil uji yang memang jatuh tempo
      if (f.baca && !menunggu(f.baca, s).length) return;
      if (f.bilaPerlu && f.bilaPerlu.indexOf(hr) >= 0) { var o = { f: f, slot: "", jam: f.jam, opsi: true }; if (semua || sudah(o, s)) out.push(o); return; }
      if (f.p === "H") out.push({ f: f, slot: "", jam: f.jam });
      else if (f.p === "J") f.slot.forEach(function (j) { out.push({ f: f, slot: j, jam: j }); });
      else if (f.p === "M" && f.hr === hr) out.push({ f: f, slot: "", jam: f.jam });
      else if (f.p === "B" && f.hr === hr && mingguPertama(d)) out.push({ f: f, slot: "", jam: f.jam });
    });
    return out.sort(function (a, b) { return a.jam < b.jam ? -1 : 1; });
  }
  function isian(kode, tanggal, slot) {
    return ((T && T.isi) || []).filter(function (r) { return r["Kode"] === kode && r["Tanggal"] === tanggal && String(r["Slot"] || "") === String(slot || ""); })[0];
  }
  // tanggal tanam yang masa inkubasinya selesai pada tanggal s dan belum dibaca sebelum s (maks. 7 hari ke belakang)
  function hariKe(s) { return Math.round(new Date(s + "T00:00:00Z").getTime() / 864e5); }
  function bacaan(b, tgTanam) {   // tanggal baca yang sudah ada untuk sampel yang ditanam tgTanam
    var cocok = function (titik) { return b.produk ? dinilai(titik) : /air baku/i.test(titik || ""); }, isi = function (v) { return v != null && v !== ""; };
    var a = (Q.riwayat().mikro || []).filter(function (r) { return r["Tanggal Sampling"] === tgTanam && cocok(r["Titik Sampel"]) && isi(r[b.kol]); }).map(function (r) { return r["Tanggal Baca"] || String(r["Waktu Kirim"]).slice(0, 10); });
    Q.antrean().forEach(function (q) { var d = q.req.data || {}; if (q.req.aksi === "kirim_mikro" && d.tglSampling === tgTanam && cocok(d.titik) && isi(d[b.d])) a.push(d.tglBaca || tgTanam); });
    return a;
  }
  function menunggu(b, s) {
    var t = {}; ((T && T.isi) || []).forEach(function (r) { if (r["Kode"] === b.kode) t[r["Tanggal"]] = 1; });
    return Object.keys(t).filter(function (x) { var n = hariKe(s) - hariKe(x); return n >= b.hari && n <= 7 && !bacaan(b, x).some(function (y) { return y < s; }); });
  }
  // Titik yang dinilai terhadap baku mutu produk. Bila daftar titik belum termuat (HP baru/cache
  // dibersihkan), jangan menganggap semua titik dinilai: cukup yang namanya produk, supaya uji air
  // baku tidak pernah menandai uji produk selesai.
  function dinilai(titik) {
    var l = Q.konfig().titik || [], x = l.filter(function (y) { return y.nama === titik; })[0];
    if (x) return !!x.nilai;
    return l.length ? false : /produk/i.test(titik || "");
  }
  function sudah(item, tanggal) {
    var f = item.f;
    if (f.baca) return menunggu(f.baca, tanggal).every(function (x) { return bacaan(f.baca, x).length > 0; });
    if (f.link === "fisik" && item.slot) {   // uji produk: pagi (sebelum 12.00) dan siang
      var pagi = item.slot < "12:00", cocok = function (tg, jam, titik) { return tg === tanggal && dinilai(titik) && (("0" + String(jam || "").replace(/^'/, "")).slice(-5) < "12:00") === pagi; };
      return (Q.riwayat().fisik || []).some(function (r) { return cocok(r["Tanggal"], r["Jam"], r["Titik Sampel"]); }) ||
        Q.antrean().some(function (q) { var d = q.req.data || {}; return q.req.aksi === "kirim_fisik" && cocok(d.tanggal, d.jam, d.titik); });
    }
    if (f.link === "fisik" || f.link === "mikro") {
      var rw = Q.riwayat()[f.link] || [], kunci = f.link === "fisik" ? "Tanggal" : "Tanggal Sampling";
      return rw.some(function (r) { return r[kunci] === tanggal; });
    }
    if (f.link === "verif") { var hariIni = ((T && T.isi) || []).filter(function (r) { return r["Tanggal"] === tanggal; }); return hariIni.length > 0 && hariIni.every(function (r) { return r["Status Verifikasi"] === "Diverifikasi"; }); }
    // antrean offline juga dihitung sudah
    if (Q.antrean().some(function (q) { return q.req.aksi === "t_kirim" && q.req.data.kode === f.k && q.req.data.tanggal === tanggal && String(q.req.data.slot || "") === String(item.slot || ""); })) return true;
    return !!isian(f.k, tanggal, item.slot);
  }
  function status(item, tanggal) {
    if (sudah(item, tanggal)) return "ok";
    if (item.opsi) return "opsi";
    var kini = new Date(), s = tgl(kini);
    if (tanggal < s) return "late";
    if (tanggal > s) return "nanti";
    var m = Number(item.jam.slice(0, 2)) * 60 + Number(item.jam.slice(3)), nm = kini.getHours() * 60 + kini.getMinutes();
    if (nm < m - 30) return "nanti";
    if (nm <= m + 60) return "now";
    return "late";
  }
  var STL = { ok: ["Sudah", "ok"], now: ["Sekarang", "wr"], late: ["Terlewat", "er"], nanti: ["Nanti", ""], opsi: ["Bila produksi", ""] };

  function muat(paksa) {
    if (!navigator.onLine || (!paksa && T && Date.now() - MUAT < 30000)) return Promise.resolve(T);
    return Promise.all([Q.panggil({ aksi: "t_data" }), Q.muatRiwayat(true)]).then(function (a) { var j = a[0]; if (j.ok) { T = j; MUAT = Date.now(); Q.simpan("tugas", j); } else if (/tidak dikenal/i.test(j.err || "")) Q.toast("Server tugas harian belum diaktifkan (Apps Script belum diperbarui). Hubungi admin.", 5000); return T; }).catch(function () { return T; });
  }

  // ---------- ringkasan untuk beranda ----------
  function ringkasBeranda(el) {
    if (!el) return;
    var g = grupSaya(), hari = new Date(), list = jadwalHari(hari).filter(function (x) { return g.indexOf(x.f.g) >= 0; });
    if (!hariKerja(hari) && !list.length) { el.innerHTML = ""; return; }
    var st = list.map(function (x) { return status(x, tgl(hari)); }), ok = st.filter(function (s) { return s === "ok"; }).length, late = st.filter(function (s) { return s === "late"; }).length;
    var berikut = list.filter(function (x, i) { return st[i] === "now" || st[i] === "late"; }).slice(0, 3);
    var hs = tgl(hari), pertama = berikut[0];
    el.innerHTML = list.length ? '<div class="card tugasbox"><button class="tbh" data-t="home"><h3>✅ Tugas hari ini <span class="tag">' + ok + "/" + list.length + " selesai" + (late ? " · " + late + " terlewat" : "") + '</span></h3><span class="muted">Lihat semua ›</span></button>' +
      (pertama && !koord() && !pengawas() ? '<button class="btn isicepat" data-t="buka" data-k="' + esc(pertama.f.k) + '" data-s="' + esc(pertama.slot) + '" data-d="' + hs + '"><span>▶ Isi sekarang</span><small>' + esc(pertama.jam) + " · " + esc(pertama.f.j) + "</small></button>" : "") +
      (berikut.length ? berikut.map(function (x) { var s = status(x, hs); return '<button class="tbi" data-t="buka" data-k="' + esc(x.f.k) + '" data-s="' + esc(x.slot) + '" data-d="' + hs + '"><span>' + esc(x.jam) + " · " + esc(x.f.j) + '</span><span class="pill ' + STL[s][1] + '">' + STL[s][0] + "</span></button>"; }).join("") : '<p class="muted" style="margin:6px 0 0">Tidak ada tugas yang sedang jatuh tempo. 👍</p>') + "</div>" : "";
  }

  // ---------- agenda ----------
  var TGL = null;
  // nama analis yang mengerjakan tugas uji (agar rekan satu lab tahu sudah dikerjakan siapa)
  function pelaku(x, s) {
    var rw = Q.riwayat(), l = [];
    if (x.f.baca) menunggu(x.f.baca, s).forEach(function (t) { (rw.mikro || []).forEach(function (r) { var v = r[x.f.baca.kol]; if (r["Tanggal Sampling"] === t && v != null && v !== "" && (x.f.baca.produk ? dinilai(r["Titik Sampel"]) : /air baku/i.test(r["Titik Sampel"]))) l.push(r["Operator"]); }); });
    else if (x.f.link === "fisik" && x.slot) (rw.fisik || []).forEach(function (r) { if (r["Tanggal"] === s && dinilai(r["Titik Sampel"]) && ((("0" + String(r["Jam"] || "").replace(/^'/, "")).slice(-5) < "12:00") === (x.slot < "12:00"))) l.push(r["Operator"]); });
    return l.filter(function (n, i) { return n && l.indexOf(n) === i; }).join(", ");
  }
  function f2(x, s) { return x.f.baca ? " · tanam " + menunggu(x.f.baca, s).map(function (t) { return Q.tglIndo(t); }).join(", ") : ""; }
  function home() {
    app.oninput = null;
    var d = TGL ? new Date(TGL + "T00:00:00") : new Date(), s = tgl(d), g = grupSaya();
    var list = jadwalHari(d, true).filter(function (x) { return g.indexOf(x.f.g) >= 0; });
    var nav = '<div class="row" style="justify-content:space-between;margin-bottom:10px"><button class="btn sec sm" data-t="geser" data-n="-1" aria-label="Hari sebelumnya">‹</button><b>' + ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"][d.getDay()] + ", " + Q.tglIndo(s) + '</b><button class="btn sec sm" data-t="geser" data-n="1" aria-label="Hari berikutnya">›</button></div>';
    var isi;
    if (!g.length) isi = '<div class="note wr">Peran Anda (' + esc(jab() || "-") + ") belum punya tugas harian. Minta koordinator mengisi peran di tab Akun: Operator Produksi, Operator Lab, Operator Material, atau Operator Distribusi.</div>";
    else if (s < MULAI) isi = '<div class="note bl">Jadwal tugas harian berlaku mulai ' + Q.tglIndo(MULAI) + ".</div>";
    else if (!list.length) isi = '<div class="note bl">Tidak ada tugas: hari libur (jam kerja AMDK Senin–Jumat 08.00–16.00).</div>';
    else {
      var per = {}; list.forEach(function (x) { (per[x.f.g] = per[x.f.g] || []).push(x); });
      isi = Object.keys(PERAN).filter(function (k) { return per[k]; }).map(function (k) {
        var l = per[k], ok = l.filter(function (x) { return status(x, s) === "ok"; }).length;
        return '<h3 style="margin:14px 0 6px">' + esc(PERAN[k]) + ' <small class="muted">' + ok + "/" + l.filter(function (x) { return status(x, s) !== "opsi"; }).length + "</small></h3>" + l.map(function (x) {
          var st = status(x, s), r = isian(x.f.k, s, x.slot);
          return '<button class="item ' + (st === "ok" ? "ms" : st === "late" ? "tms" : "") + '" data-t="buka" data-k="' + esc(x.f.k) + '" data-s="' + esc(x.slot) + '" data-d="' + s + '">' +
            '<div class="row" style="justify-content:space-between;gap:8px"><b style="font-size:14.5px">' + esc(x.jam) + " · " + esc(x.f.j) + '</b><span class="pill ' + STL[st][1] + '">' + STL[st][0] + "</span></div>" +
            '<small class="muted">' + esc(x.f.k) + (st === "opsi" ? (d.getDay() === 4 ? " · hanya bila ada produksi; ALT dibaca Sabtu" : " · hanya bila ada produksi; dibaca Sabtu & Minggu") : f2(x, s) + (st === "ok" && !r && pelaku(x, s) ? " · " + esc(pelaku(x, s)) : "")) + (r ? " · " + esc(r["Petugas"]) + (r["Tidak Sesuai"] ? ' · <b style="color:var(--er)">ada tidak sesuai</b>' : "") + (r["Status Verifikasi"] === "Diverifikasi" ? " · ✔ diverifikasi" : "") : "") + "</small></button>";
        }).join("");
      }).join("");
    }
    var tb = ((T && T.temuan) || []).filter(function (t) { return t["Status"] !== "Selesai"; }).length;
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>✅ Tugas Harian</h2>' + nav +
      '<div class="opsi" style="margin-bottom:6px"><button data-t="temuan">Temuan terbuka (' + tb + ")</button>" + (koord() || pengawas() ? '<button data-t="patuh">Kepatuhan 10 hari</button>' : "") + '<button data-t="daftar">Daftar form</button></div>' +
      (koord() && list.length ? '<button class="btn" data-t="verif" data-d="' + s + '" style="margin:8px 0">Verifikasi semua isian ' + Q.tglIndo(s) + "</button>" : "") + isi;
  }

  // ---------- isi form ----------
  function batas(v) { if (typeof v === "string" && v.indexOf("baku:") === 0) { var b = (Q.konfig().baku || {})[v.slice(5)]; return b; } return null; }
  function minMax(a) {
    var mn = a[3], mx = a[4];
    if (typeof mn === "string") { var b = batas(mn); mn = b ? b.min : null; }
    if (typeof mx === "string") { var c = batas(mx); mx = c ? c.maks : null; }
    return [mn, mx];
  }
  var ISI = null;
  function buka(kode, slot, tanggal) {
    var f = F.filter(function (x) { return x.k === kode; })[0]; if (!f) return;
    if (f.link === "fisik" || f.link === "mikro") { app.oninput = null; return document.querySelector("[data-act=" + f.link + "]") ? document.querySelector("[data-act=" + f.link + "]").click() : Q.toast("Buka menu Uji di beranda"); }
    if (f.link === "verif") return verif(tanggal);
    var r = isian(kode, tanggal, slot);
    if (r) return lihat(r, f);
    if (pengawas()) return Q.toast("Akun Pengawas hanya melihat");
    if (grupSaya().indexOf(f.g) < 0) return Q.toast("Form ini untuk " + PERAN[f.g]);
    ISI = { f: f, slot: slot, tanggal: tanggal, b: {} };
    app.innerHTML = '<button class="back" data-t="home">‹ Tugas Harian</button><h2>' + esc(f.j) + '</h2><p class="muted">' + esc(f.k) + " · " + Q.tglIndo(tanggal) + (slot ? " · jam " + esc(slot) : "") + " · dasar: " + esc(f.dasar) + "</p>" +
      (f.butir || []).map(function (b, i) {
        return '<div class="card"><p style="font-size:15px;margin-bottom:8px">' + (i + 1) + ". " + esc(b) + '</p><div class="opsi" data-b="' + i + '">' +
          ["Sesuai", "Tidak sesuai", "N/A"].map(function (o) { return '<button data-o="' + o + '">' + o + "</button>"; }).join("") + "</div></div>";
      }).join("") +
      (f.angka && f.angka.length ? '<div class="card">' + f.angka.map(function (a) {
        var mm = minMax(a), teks = !a[2] && a[3] === null && a[4] === null && /batch|nopol/.test(a[0]);
        return '<label class="f">' + esc(a[1]) + (a[2] ? " (" + esc(a[2]) + ")" : "") + (mm[0] != null || mm[1] != null ? ' <small class="muted">batas ' + (mm[0] != null ? mm[0] : "–") + " s.d. " + (mm[1] != null ? mm[1] : "–") + "</small>" : "") +
          '<input data-a="' + esc(a[0]) + '"' + (teks ? "" : ' type="number" inputmode="decimal" step="any"') + '><small class="bts" data-bts="' + esc(a[0]) + '"></small></label>';
      }).join("") + "</div>" : "") +
      '<label class="f">Catatan / uraian temuan<textarea id="tCat" placeholder="wajib bila ada yang Tidak sesuai"></textarea></label>' +
      '<button class="btn sec sm" data-t="semuaSesuai" style="margin-top:6px">Tandai semua butir Sesuai</button>' +
      '<div class="bar"><div class="in"><button class="btn" id="tKirim">Kirim</button></div></div>';
    app.oninput = cekAngka;
    $("#tKirim").onclick = kirim;
  }
  function cekAngka() {
    if (!ISI) return;
    (ISI.f.angka || []).forEach(function (a) {
      var el = app.querySelector('[data-a="' + a[0] + '"]'), b = app.querySelector('[data-bts="' + a[0] + '"]'); if (!el || !b) return;
      var v = el.value === "" ? null : Number(String(el.value).replace(",", ".")), mm = minMax(a);
      var luar = v != null && isFinite(v) && ((mm[0] != null && v < mm[0]) || (mm[1] != null && v > mm[1]));
      b.textContent = luar ? "⚠ di luar batas — akan dicatat sebagai temuan" : ""; b.style.color = "var(--er)";
    });
  }
  function kirim() {
    var f = ISI.f, tidak = [], hasil = {}, kurang = 0;
    (f.butir || []).forEach(function (b, i) { var v = ISI.b[i]; if (!v) kurang++; hasil["b" + (i + 1)] = v || ""; if (v === "Tidak sesuai") tidak.push(b); });
    if (kurang) return Q.toast("Masih ada " + kurang + " butir belum dipilih");
    var angka = {}, ring = [];
    for (var i = 0; i < (f.angka || []).length; i++) {
      var a = f.angka[i], el = app.querySelector('[data-a="' + a[0] + '"]'), raw = el.value.trim();
      if (raw === "") return Q.toast("Isi " + a[1]);
      angka[a[0]] = raw; ring.push(a[1].replace(/ \(.*/, "") + " " + raw + (a[2] ? " " + a[2] : ""));
      var v = Number(raw.replace(",", ".")), mm = minMax(a);
      if (isFinite(v) && ((mm[0] != null && v < mm[0]) || (mm[1] != null && v > mm[1]))) tidak.push(a[1] + " " + raw + (a[2] ? " " + a[2] : "") + " di luar batas");
    }
    var cat = $("#tCat").value.trim();
    if (tidak.length && cat.length < 5) return Q.toast("Uraikan temuan & tindakan di catatan");
    var req = { aksi: "t_kirim", id: Q.uid(), data: { kode: f.k, judul: f.j, peran: PERAN[f.g], tanggal: ISI.tanggal, slot: ISI.slot, isi: { butir: hasil, angka: angka },
      tidakSesuai: tidak, ringkas: (tidak.length ? tidak.length + " tidak sesuai" : "Semua sesuai") + (ring.length ? " · " + ring.join(", ") : ""), catatan: cat } };
    $("#tKirim").disabled = true;
    Q.kirim(req, f.j).then(function (j) {
      if (j.antre) { Q.toast("Tersimpan di HP, dikirim otomatis saat ada sinyal"); }
      else if (!j.ok) { $("#tKirim").disabled = false; return Q.toast(j.err || "Ditolak server", 6000); }
      else Q.toast(tidak.length ? "Terkirim · " + tidak.length + " temuan diteruskan ke koordinator" : "Terkirim · semua sesuai");
      ISI = null; app.oninput = null; MUAT = 0; muat(true).then(home);
    });
  }
  function lihat(r, f) {
    Q.sheet("<h2>" + esc(f.j) + '</h2><p class="muted">' + esc(r["Kode"]) + " · " + Q.tglIndo(r["Tanggal"]) + (r["Slot"] ? " · jam " + esc(r["Slot"]) : "") + "</p>" +
      '<table class="kv"><tr><td>Petugas</td><td>' + esc(r["Petugas"]) + "</td></tr><tr><td>Waktu kirim</td><td>" + esc(r["Waktu"]) + "</td></tr><tr><td>Ringkasan</td><td>" + esc(r["Ringkasan"]) + "</td></tr>" +
      (r["Tidak Sesuai"] ? '<tr><td>Tidak sesuai</td><td style="color:var(--er)">' + esc(r["Tidak Sesuai"]) + "</td></tr>" : "") + (r["Catatan"] ? "<tr><td>Catatan</td><td>" + esc(r["Catatan"]) + "</td></tr>" : "") +
      "<tr><td>Verifikasi</td><td>" + esc(r["Status Verifikasi"]) + (r["Diverifikasi Oleh"] ? " · " + esc(r["Diverifikasi Oleh"]) : "") + '</td></tr></table><div id="tDet" class="muted">Memuat rincian…</div><button class="btn sec" data-act="tutup" style="margin-top:12px">Tutup</button>');
    Q.panggil({ aksi: "t_detail", id: r["ID"] }).then(function (j) {
      var e = $("#tDet"); if (!e) return; if (!j.ok) { e.textContent = ""; return; }
      var o = {}; try { o = JSON.parse(j.isi["Isi"] || "{}"); } catch (x) {}
      e.innerHTML = (f.butir || []).map(function (b, i) { var v = (o.butir || {})["b" + (i + 1)] || "–"; return '<div style="margin:4px 0">' + (i + 1) + ". " + esc(b) + ' — <b style="color:' + (v === "Tidak sesuai" ? "var(--er)" : "inherit") + '">' + esc(v) + "</b></div>"; }).join("");
    }).catch(function () { var e = $("#tDet"); if (e) e.textContent = ""; });
  }

  // ---------- verifikasi, temuan, kepatuhan ----------
  function verif(tanggal) {
    if (!koord()) return Q.toast("Verifikasi oleh koordinator/admin produksi");
    var rs = ((T && T.isi) || []).filter(function (r) { return r["Tanggal"] === tanggal; }), belum = rs.filter(function (r) { return r["Status Verifikasi"] !== "Diverifikasi"; }).length;
    var jd = jadwalHari(new Date(tanggal + "T00:00:00")).filter(function (x) { return !x.f.link; }), kosong = jd.filter(function (x) { return !isian(x.f.k, tanggal, x.slot); });
    Q.sheet("<h2>Verifikasi " + Q.tglIndo(tanggal) + "</h2><p>" + rs.length + " isian, " + belum + " belum diverifikasi.</p>" +
      (kosong.length ? '<div class="note wr"><b>' + kosong.length + " form belum diisi:</b><br>" + kosong.map(function (x) { return esc((x.slot ? x.slot + " · " : "") + x.f.j); }).join("<br>") + "</div>" : '<div class="note ok">Semua form terjadwal sudah diisi.</div>') +
      '<div class="row" style="margin-top:12px"><button class="btn sec" data-act="tutup">Batal</button><button class="btn" id="vOk"' + (belum ? "" : " disabled") + ">Verifikasi " + belum + " isian</button></div>");
    $("#vOk").onclick = function () {
      if (!navigator.onLine) return Q.toast("Perlu sinyal");
      Q.panggil({ aksi: "t_verif", tanggal: tanggal }).then(function (j) { if (!j.ok) return Q.toast(j.err, 5000); Q.tutupSheet(); Q.toast(j.baris + " isian diverifikasi"); MUAT = 0; muat(true).then(home); });
    };
  }
  function temuan() {
    var ts = ((T && T.temuan) || []).slice().reverse(), buka = ts.filter(function (t) { return t["Status"] !== "Selesai"; }), tutup = ts.filter(function (t) { return t["Status"] === "Selesai"; }).slice(0, 15);
    var kartu = function (t) { return '<button class="item ' + (t["Status"] === "Selesai" ? "ms" : "tms") + '" data-t="tmn" data-id="' + esc(t["ID"]) + '"><div class="row" style="justify-content:space-between"><b style="font-size:14px">' + esc(t["Judul"]) + '</b><span class="pill ' + (t["Status"] === "Selesai" ? "ok" : t["Status"] === "Terbuka" ? "er" : "wr") + '">' + esc(t["Status"]) + "</span></div><small>" + esc(t["Uraian"]) + '</small><br><small class="muted">' + Q.tglIndo(t["Tanggal"]) + " · " + esc(t["Petugas"]) + (t["Tindak Lanjut"] ? " · TL: " + esc(t["Tindak Lanjut"]) : "") + "</small></button>"; };
    app.innerHTML = '<button class="back" data-t="home">‹ Tugas Harian</button><h2>Temuan</h2><p class="muted">Butir "Tidak sesuai" dan angka di luar batas otomatis menjadi temuan. Petugas mengisi tindak lanjut; koordinator menutup.</p>' +
      "<h3>Terbuka (" + buka.length + ")</h3>" + (buka.map(kartu).join("") || '<p class="muted">Tidak ada.</p>') + '<h3 style="margin-top:14px">Selesai (terakhir)</h3>' + (tutup.map(kartu).join("") || '<p class="muted">Belum ada.</p>');
  }
  function tmn(id) {
    var t = ((T && T.temuan) || []).filter(function (x) { return x["ID"] === id; })[0]; if (!t) return;
    var bisa = !pengawas() && t["Status"] !== "Selesai";
    Q.sheet("<h2>" + esc(t["Judul"]) + "</h2><p>" + esc(t["Uraian"]) + '</p><p class="muted">' + esc(t["Kode"]) + " · " + Q.tglIndo(t["Tanggal"]) + " · " + esc(t["Petugas"]) + " · " + esc(t["Status"]) + "</p>" + (t["Tindak Lanjut"] ? "<p><b>Tindak lanjut:</b> " + esc(t["Tindak Lanjut"]) + "</p>" : "") +
      (bisa ? '<label class="f">Tindak lanjut<textarea id="tlT" placeholder="mis. filter diganti, area disanitasi ulang"></textarea></label>' : "") +
      '<div class="row" style="margin-top:12px;flex-wrap:wrap"><button class="btn sec" data-act="tutup">Tutup</button>' + (bisa ? '<button class="btn" id="tlS">Simpan tindak lanjut</button>' + (koord() ? '<button class="btn" id="tlX">Selesai (tutup temuan)</button>' : "") : "") + "</div>");
    var simpan = function (st) { var v = $("#tlT").value.trim(); if (!v) return Q.toast("Isi tindak lanjut"); Q.panggil({ aksi: "t_temuan", id: id, status: st, tindak: v }).then(function (j) { if (!j.ok) return Q.toast(j.err, 5000); Q.tutupSheet(); Q.toast("Tersimpan"); MUAT = 0; muat(true).then(temuan); }).catch(function () { Q.toast("Perlu sinyal"); }); };
    if ($("#tlS")) $("#tlS").onclick = function () { simpan("Ditindaklanjuti"); };
    if ($("#tlX")) $("#tlX").onclick = function () { simpan("Selesai"); };
  }
  function patuh() {
    var hari = [], d = new Date(); while (hari.length < 10) { if (hariKerja(d) && tgl(d) >= MULAI) hari.push(new Date(d)); d.setDate(d.getDate() - 1); if (tgl(d) < "2026-11-01") break; }
    var baris = hari.map(function (h) {
      var s = tgl(h), jd = jadwalHari(h), sel = Object.keys(PERAN).map(function (k) { var l = jd.filter(function (x) { return x.f.g === k; }); if (!l.length) return "<td class='c'>–</td>"; var ok = l.filter(function (x) { return sudah(x, s); }).length, pc = Math.round(ok / l.length * 100); return "<td class='c' style='color:" + (pc >= 90 ? "var(--ok)" : pc >= 60 ? "var(--wr)" : "var(--er)") + "'><b>" + pc + "%</b><br><small>" + ok + "/" + l.length + "</small></td>"; });
      return "<tr><td>" + Q.tglIndo(s) + "</td>" + sel.join("") + "</tr>";
    }).join("");
    app.innerHTML = '<button class="back" data-t="home">‹ Tugas Harian</button><h2>Kepatuhan 10 hari kerja</h2><p class="muted">Persentase form terjadwal yang sudah diisi per peran.</p>' +
      (baris ? '<div style="overflow:auto"><table class="kv patuh"><tr><td>Tanggal</td>' + Object.keys(PERAN).map(function (k) { return "<td class='c'>" + esc(PERAN[k].split(" ")[0] === "Operator" ? PERAN[k].split(" ")[1] : PERAN[k].split(" ")[0]) + "</td>"; }).join("") + "</tr>" + baris + "</table></div>" : '<p class="muted">Belum ada hari kerja sejak jadwal berlaku (' + Q.tglIndo(MULAI) + ").</p>");
  }
  function daftar() {
    var lbl = { H: "Harian", J: "Beberapa kali sehari", M: "Mingguan", B: "Bulanan" }, HR = ["", "Senin", "Selasa", "Rabu", "Kamis", "Jumat"];
    app.innerHTML = '<button class="back" data-t="home">‹ Tugas Harian</button><h2>Daftar form tugas harian</h2><div class="note bl">Kode FM.AMDK masih <b>draf</b> (belum ada POS AMDK). Dasar: Pedoman CPPOB Permenperin 75/M-IND/PER/7/2010. Jam kerja Senin–Jumat 08.00–16.00.</div>' +
      Object.keys(PERAN).map(function (k) {
        return "<h3 style='margin:12px 0 6px'>" + esc(PERAN[k]) + "</h3>" + F.filter(function (f) { return f.g === k && !(f.sampai && tgl(new Date()) >= f.sampai) && !(f.sejak && tgl(new Date()) < f.sejak); }).map(function (f) {
          var w = f.p === "J" ? "jam " + f.slot.join(", ") : f.p === "M" ? "tiap " + HR[f.hr] + " " + f.jam : f.p === "B" ? HR[f.hr] + " minggu pertama, " + f.jam : f.baca ? (f.baca.hari * 24) + " jam setelah tanam" : f.bilaPerlu ? "Senin–Rabu " + f.jam + "; Kamis–Jumat bila ada produksi" : f.jam;
          return '<div class="item"><b style="font-size:14px">' + esc(f.j) + '</b><br><small class="muted">' + esc(f.k) + " · " + lbl[f.p] + " (" + esc(w) + ") · " + esc(f.dasar) + "</small></div>";
        }).join("");
      }).join("");
  }

  // ---------- pantau semua petugas (pola OPS Bakula untuk koordinator) ----------
  var PANTAU = null, PTIMER = null;
  function bolehPantau() { var j = jab(); return /koord|kepala|pengawas|admin operasional|admin produksi/.test(j); }
  function aktivitas(hari) {
    var a = [], tw = function (w) { return String(w || "").slice(0, 10) === hari; }, jam = function (w) { return String(w || "").slice(11, 16); };
    var tambah = function (w, siapa, apa, jenis) { if (tw(w) && siapa) a.push({ w: String(w), jam: jam(w), siapa: String(siapa), apa: apa, jenis: jenis }); };
    ((T && T.isi) || []).forEach(function (r) { tambah(r["Waktu"], r["Petugas"], r["Judul"] + (r["Slot"] ? " (" + r["Slot"] + ")" : "") + (r["Tidak Sesuai"] ? " · ⚠ tidak sesuai" : ""), "Tugas"); if (r["Diverifikasi Oleh"]) tambah(r["Waktu Verifikasi"], r["Diverifikasi Oleh"], "Verifikasi tugas harian", "Verifikasi"); });
    var rw = Q.riwayat() || {};
    [["fisik", "Uji fisik-kimia"], ["mikro", "Uji mikrobiologi"]].forEach(function (x) { (rw[x[0]] || []).forEach(function (r) {
      tambah(r["Waktu Kirim"], r["Operator"], x[1] + " · " + (r["Titik Sampel"] || "") + (r["Kode Batch"] ? " · " + r["Kode Batch"] : "") + (r["Hasil"] === "Tidak Memenuhi" ? " · ⚠ tidak memenuhi" : ""), "QC");
      if (r["Diverifikasi Oleh"]) tambah(r["Waktu Verifikasi"], r["Diverifikasi Oleh"], "Verifikasi " + x[1].toLowerCase() + (r["Keputusan Rilis"] ? " · " + r["Keputusan Rilis"] : ""), "Verifikasi");
    }); });
    var G = window.Gudang && window.Gudang.data();
    if (G) {
      (G.mutasi || []).forEach(function (r) { tambah(r["Waktu"], r["Oleh"], r["Jenis"] + " · " + r["Nama Barang"] + " " + (Number(r["Masuk"]) || Number(r["Keluar"]) || "") + " " + (r["Satuan"] || ""), "Gudang"); });
      (G.pesanan || []).forEach(function (r) { tambah(r["Waktu"], r["Dicatat Oleh"], "Order " + r["No"] + " · " + String(r["Pelanggan"]).split(" · ").pop(), "Admin"); });
      (G.sj || []).forEach(function (r) { tambah(r["Waktu"], r["Dibuat Oleh"], "Surat jalan " + r["No"], "Admin"); });
      (G.tagihan || []).forEach(function (r) { tambah(r["Waktu"], r["Dibuat Oleh"], "Kwitansi " + r["No"] + " · Rp" + Number(r["Total"] || 0).toLocaleString("id-ID"), "Admin"); });
      (G.nonjual || []).forEach(function (r) { tambah(r["Waktu"], r["Diajukan Oleh"], "Pengajuan non-penjualan " + r["No"], "Admin"); });
      var op = {}; (G.opname || []).forEach(function (r) { if (!op[r["No"]]) { op[r["No"]] = 1; tambah(r["Waktu"], r["Dicatat Oleh"], "Stok opname " + r["No"], "Gudang"); } });
    }
    ((PANTAU && PANTAU.terima) || []).forEach(function (r) { tambah(r["Waktu Catat"], r["Dicatat Oleh"], "Penerimaan bahan · " + r["Nama Barang"], "Gudang"); });
    return a.sort(function (x, y) { return x.w < y.w ? 1 : -1; });
  }
  function pantau() {
    if (!bolehPantau()) return Q.toast("Pantau untuk koordinator, kepala, admin & pengawas");
    app.oninput = null; Q.navAktif && Q.navAktif("pantau");
    app.innerHTML = '<h2>📡 Pantau Petugas</h2><p class="muted">Semua petugas AMDK: admin, analis lab/QC, operator produksi, gudang, distribusi. Diperbarui tiap menit.</p><div id="pIsi"><p class="muted">Memuat…</p></div>';
    var isi = function () {
      var e = $("#pIsi"); if (!e) { clearInterval(PTIMER); return; }
      var hari = tgl(new Date()), jd = jadwalHari(new Date()), st = jd.map(function (x) { return status(x, hari); });
      var ok = st.filter(function (x) { return x === "ok"; }).length, late = jd.filter(function (x, i) { return st[i] === "late"; });
      var rw = Q.riwayat() || {}, qcTunggu = (rw.fisik || []).concat(rw.mikro || []).filter(function (r) { return r["Status Verifikasi"] === "Menunggu"; }).length;
      var tgBelum = ((T && T.isi) || []).filter(function (r) { return r["Status Verifikasi"] === "Menunggu"; }).length, tmn = ((T && T.temuan) || []).filter(function (t) { return t["Status"] !== "Selesai"; }).length;
      var G = window.Gudang && window.Gudang.data(), aksi = [];
      if (qcTunggu) aksi.push(['data-act="verif"', "🧪 " + qcTunggu + " hasil uji QC menunggu verifikasi/rilis"]);
      if (tgBelum) aksi.push(['data-t="verif" data-d="' + hari + '"', "✅ " + tgBelum + " isian tugas harian belum diverifikasi"]);
      if (tmn) aksi.push(['data-t="temuan"', "⚠ " + tmn + " temuan terbuka"]);
      if (G) {
        var n1 = G.pesanan.filter(function (x) { return x["Status"] === "Baru"; }).length, n2 = (G.nonjual || []).filter(function (x) { return x["Status"] === "Diajukan"; }).length;
        var opn = {}; G.opname.forEach(function (x) { if (x["Status"] === "Menunggu Persetujuan") opn[x["No"]] = 1; });
        var lewat = G.tagihan.filter(function (x) { return /Belum|Sebagian/.test(x["Status"]) && x["Jatuh Tempo"] < hari; }).length, jalan = G.sj.filter(function (x) { return x["Status"] === "Dikirim"; }).length;
        if (n1) aksi.push(['data-act="gudang"', "🧾 " + n1 + " order baru menunggu persetujuan"]);
        if (n2) aksi.push(['data-act="gudang"', "🎁 " + n2 + " pengeluaran non-penjualan diajukan"]);
        if (Object.keys(opn).length) aksi.push(['data-act="gudang"', "📋 " + Object.keys(opn).length + " stok opname menunggu persetujuan"]);
        if (jalan) aksi.push(['data-act="gudang"', "🚚 " + jalan + " surat jalan belum dikonfirmasi diterima"]);
        if (lewat) aksi.push(['data-act="gudang"', "💳 " + lewat + " kwitansi lewat jatuh tempo"]);
      }
      var akt = aktivitas(hari), orang = ((PANTAU && PANTAU.akun) || []).filter(function (a) { return !/pengawas/i.test(a.jabatan); });
      var per = {}; akt.forEach(function (x) { (per[x.siapa] = per[x.siapa] || []).push(x); });
      var kartu = orang.map(function (a) {
        var l = per[a.nama] || [], kosong = !l.length;
        return '<div class="item' + (kosong && hariKerja(new Date()) ? " tms" : " ms") + '"><div class="row" style="justify-content:space-between"><b style="font-size:14.5px">' + esc(a.nama) + '</b><span class="pill ' + (kosong ? "er" : "ok") + '">' + (kosong ? "belum ada aktivitas" : l.length + " aktivitas · " + l[0].jam) + "</span></div>" +
          '<small class="muted">' + esc(a.jabatan) + "</small>" + (l.length ? '<div style="font-size:13px;margin-top:4px">' + l.slice(0, 3).map(function (x) { return esc(x.jam) + " · " + esc(x.apa); }).join("<br>") + (l.length > 3 ? '<br><span class="muted">+' + (l.length - 3) + " lainnya</span>" : "") + "</div>" : "") + "</div>";
      }).join("");
      var perPeran = Object.keys(PERAN).map(function (k) { var l = jd.filter(function (x) { return x.f.g === k; }); if (!l.length) return ""; var d = l.filter(function (x) { return status(x, hari) === "ok"; }).length, pc = Math.round(d / l.length * 100);
        return '<div style="margin:6px 0"><div class="row" style="justify-content:space-between;font-size:13.5px"><span>' + esc(PERAN[k]) + "</span><b>" + d + "/" + l.length + '</b></div><div style="height:8px;border-radius:6px;background:var(--line);overflow:hidden"><div style="height:100%;width:' + pc + "%;background:" + (pc >= 90 ? "var(--ok)" : pc >= 60 ? "var(--wr)" : "var(--er)") + '"></div></div></div>'; }).join("");
      e.innerHTML = '<div class="kpi"><div><b>' + ok + "/" + jd.length + "</b><small>tugas selesai</small></div><div><b>" + late.length + "</b><small>terlewat</small></div><div><b>" + akt.length + "</b><small>aktivitas hari ini</small></div></div>" +
        (aksi.length ? '<div class="card"><h3>Butuh tindakan</h3>' + aksi.map(function (x) { return '<button class="item" ' + x[0] + ' style="font-size:14px">' + x[1] + " ›</button>"; }).join("") + "</div>" : '<div class="note ok">Tidak ada yang menunggu tindakan.</div>') +
        (jd.length ? '<div class="card"><h3>Tugas harian per peran</h3>' + perPeran + (late.length ? '<div class="lewat"><b>' + late.length + ' tugas terlewat</b>' + late.slice(0, 4).map(function (x) { return "<div><span>" + esc(x.jam) + "</span>" + esc(x.f.j) + "</div>"; }).join("") + (late.length > 4 ? '<div class="muted">+ ' + (late.length - 4) + " lainnya</div>" : "") + "</div>" : "") + '<button class="btn sec sm" data-t="patuh" style="margin-top:8px">Kepatuhan 10 hari ›</button></div>' : "") +
        "<h3 style='margin:14px 0 6px'>Petugas hari ini</h3>" + (kartu || '<p class="muted">Daftar petugas belum termuat.</p>') +
        "<h3 style='margin:14px 0 6px'>Aktivitas terbaru</h3>" + (akt.slice(0, 25).map(function (x) { return '<div class="item"><b style="font-size:13.5px">' + esc(x.jam) + " · " + esc(x.siapa) + '</b> <span class="pill">' + esc(x.jenis) + '</span><br><small>' + esc(x.apa) + "</small></div>"; }).join("") || '<p class="muted">Belum ada aktivitas hari ini.</p>');
    };
    var muatSemua = function () {
      return Promise.all([Q.panggil({ aksi: "pantau" }).catch(function () { return {}; }), Q.panggil({ aksi: "terima_daftar" }).catch(function () { return {}; }), muat(true),
        window.Gudang ? window.Gudang.muat(true) : null]).then(function (r) { PANTAU = { akun: (r[0] && r[0].akun) || (PANTAU && PANTAU.akun) || [], terima: (r[1] && r[1].terima) || [] }; isi(); });
    };
    isi(); muatSemua();
    clearInterval(PTIMER); PTIMER = setInterval(function () { if (!$("#pIsi")) return clearInterval(PTIMER); if (navigator.onLine) muatSemua(); }, 60000);
  }

  // ---------- navigasi ----------
  document.addEventListener("click", function (e) {
    var o = e.target.closest("[data-o]");
    if (o && ISI) { var w = o.parentNode, i = Number(w.getAttribute("data-b")); ISI.b[i] = o.getAttribute("data-o"); [].forEach.call(w.children, function (x) { x.classList.toggle("on", x === o); x.classList.toggle("bad", x === o && o.getAttribute("data-o") === "Tidak sesuai"); }); return; }
    var t = e.target.closest("[data-t]"); if (!t) return;
    var a = t.getAttribute("data-t");
    if (a === "home") { Q.tutupSheet(); ISI = null; home(); window.scrollTo(0, 0); muat().then(function () { if (!ISI && $("h2") && $("h2").textContent.indexOf("Tugas Harian") >= 0) home(); }); }
    else if (a === "geser") { var d = TGL ? new Date(TGL + "T00:00:00") : new Date(); d.setDate(d.getDate() + Number(t.getAttribute("data-n"))); TGL = tgl(d); home(); }
    else if (a === "buka") { buka(t.getAttribute("data-k"), t.getAttribute("data-s"), t.getAttribute("data-d")); window.scrollTo(0, 0); }
    else if (a === "semuaSesuai" && ISI) { [].forEach.call(app.querySelectorAll(".opsi[data-b]"), function (w) { var b = w.querySelector('[data-o="Sesuai"]'); b.click(); }); }
    else if (a === "verif") verif(t.getAttribute("data-d"));
    else if (a === "temuan") { temuan(); window.scrollTo(0, 0); }
    else if (a === "tmn") tmn(t.getAttribute("data-id"));
    else if (a === "patuh") { patuh(); window.scrollTo(0, 0); }
    else if (a === "daftar") { daftar(); window.scrollTo(0, 0); }
    else if (a === "pantau") { pantau(); window.scrollTo(0, 0); }
  });
  window.Tugas = { pantau: function () { pantau(); }, temuan: function () { muat().then(temuan); temuan(); }, bolehPantau: bolehPantau, buka: function () { TGL = null; ISI = null; home(); muat(true).then(function () { if (!ISI) home(); }); }, ringkas: function (el) { muat().then(function () { ringkasBeranda(el); }); ringkasBeranda(el); }, F: F, jadwalHari: jadwalHari };
})();
