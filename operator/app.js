// OPS Bakula – aplikasi logsheet operator (Intake Mandi Kapau & BGT) + analisa harian
// Data dikirim ke /api/ops (Netlify) → Apps Script → Google Sheet "Logsheet Operasional Intake dan BGT".
// Bila sinyal hilang, kiriman disimpan di antrean HP dan dikirim otomatis saat sinyal kembali.
(function () {
  "use strict";
  var API = "/api/ops";
  // konfigurasi unit: kolom sheet ada di Apps Script (tools/apps-script/ops-logsheet.gs)
  var UNITS = {
    intake: { kode: "intake", judul: "Logsheet Intake Mandi Kapau", pendek: "Intake", pln: "PLN 1000 kVA", np: 4, jamMulai: 7, label: "Pompa air baku",
      ekstraJudul: "Jaringan", ekIc: "pipe", ekstra: [["tekJar", "Tekanan jaringan (kg/cm²)", ""], ["debit", "Debit (L/dtk)", "opsional · tidak ada di form kertas"]] },
    bgt: { kode: "bgt", judul: "Logsheet BGT 1", pendek: "BGT 1", pln: "PLN 500 kVA", np: 3, jamMulai: 8, label: "Pompa BGT",
      ekstraJudul: "Reservoir", ekIc: "tank", ekstra: [["level", "Level reservoir", "angka pada papan/indikator level"]], otoPematang: true }
  };
  var U = UNITS.intake;
  var JAM_MULAI = U.jamMulai, URUT_JAM = [];
  function pakaiUnit(k) { U = UNITS[k]; JAM_MULAI = U.jamMulai; URUT_JAM = []; for (var h = 0; h < 24; h++) URUT_JAM.push((h + JAM_MULAI) % 24); }
  pakaiUnit("intake");
  var STATUS = ["ON", "OFF", "STANDBY", "RUSAK"];
  var ASET = [["INT-PLN", "Sambungan PLN 1000 kVA"], ["INT-PNL", "Panel utama"], ["INT-P1", "Pompa intake 1"], ["INT-P2", "Pompa intake 2"],
    ["INT-P3", "Pompa intake 3"], ["INT-P4", "Pompa intake 4"], ["INT-GEN", "Genset intake"], ["BGT1-PLN", "BGT 1 · sambungan PLN 500 kVA"], ["BGT1-PNL", "BGT 1 · panel utama"],
    ["BGT1-P1", "BGT 1 · pompa 1"], ["BGT1-P2", "BGT 1 · pompa 2"], ["BGT1-P3", "BGT 1 · pompa 3"], ["BGT1-RES", "BGT 1 · reservoir"], ["BGT1-GEN", "BGT 1 · genset 500 kVA"],
    ["BGT2-PNL", "BGT 2 · panel (belum operasi)"], ["BGT2-P", "BGT 2 · pompa (belum operasi)"], ["BGT2-GEN", "BGT 2 · genset (belum operasi)"], ["", "Lainnya / tidak spesifik"]];
  var JENIS = ["Trip pompa", "PLN padam", "Penggantian pompa", "Perbaikan / pemeliharaan", "Kebocoran pipa",
    "Gangguan panel / kelistrikan", "Kualitas air baku (keruh)", "Lainnya"];

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var app = $("#app");
  var simpan = function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  var ambil = function (k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var dua = function (n) { return ("0" + n).slice(-2); };
  var num = function (s) { if (s == null || String(s).trim() === "") return null; var n = Number(String(s).replace(",", ".")); return isFinite(n) ? n : NaN; };
  var fmt = function (n) { return n == null || n === "" ? "–" : String(n).replace(".", ","); };
  var uid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); };
  var isoTgl = function (d) { return d.getFullYear() + "-" + dua(d.getMonth() + 1) + "-" + dua(d.getDate()); };
  var tglLaporanSekarang = function () { var d = new Date(); if (d.getHours() < JAM_MULAI) d.setDate(d.getDate() - 1); return isoTgl(d); };
  var kunci = function (tgl, jam) { return Number(String(tgl).replace(/-/g, "")) * 100 + (jam < JAM_MULAI ? jam + 24 : jam); };
  var shift = function (jam) { return jam >= 23 || jam < 7 ? "Malam" : jam >= 15 ? "Siang" : "Pagi"; };  // jadwal kerja operator: P 07–15, S 15–23, M 23–07
  var tglIndo = function (s) { var p = s.split("-"); var b = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]; return Number(p[2]) + " " + b[Number(p[1]) - 1] + " " + p[0]; };

  // ---------- umum ----------
  function toast(t, ms) { var e = $("#toast"); e.textContent = t; e.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(function () { e.classList.remove("on"); }, ms || 2800); }
  function sheet(html) {
    $("#sheet").innerHTML = '<div class="in">' + html + "</div>"; $("#sheet").classList.add("on"); $("#ov").classList.add("on");
  }
  function tutupSheet() { $("#sheet").classList.remove("on"); $("#ov").classList.remove("on"); }
  $("#ov").onclick = tutupSheet;
  function net() { var on = navigator.onLine; var e = $("#net"); e.textContent = on ? "● Online" : "● Offline"; e.classList.toggle("off", !on); }
  window.addEventListener("online", function () { net(); kirimAntrean(); });
  window.addEventListener("offline", net);

  function panggil(data) {
    var akun = ambil("ops_akun", null);
    data.pin = data.pin || (akun && akun.pin);
    return fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (!j.ok && j.kode === "PIN" && data.aksi !== "masuk") { keluar(true); } return j; });
  }

  // ---------- antrean offline ----------
  function antrean() { return ambil("ops_antrean", []); }
  function kirimAntrean() {
    if (kirimAntrean.jalan || !navigator.onLine) return;
    var q = antrean(); if (!q.length) return;
    kirimAntrean.jalan = true;
    var item = q[0];
    panggil(item.req).then(function (j) {
      var q2 = antrean().filter(function (x) { return x.req.id !== item.req.id; });
      simpan("ops_antrean", q2);
      if (!j.ok) { var g = ambil("ops_gagal", []); g.push({ ket: item.ket, err: j.err, req: item.req }); simpan("ops_gagal", g); toast("Kiriman " + item.ket + " ditolak: " + j.err, 6000); }
      else toast("Terkirim dari antrean: " + item.ket);
      kirimAntrean.jalan = false; perbaruiInfoAntrean(); kirimAntrean();
    }).catch(function () { kirimAntrean.jalan = false; });
  }
  setInterval(kirimAntrean, 60000);
  function perbaruiInfoAntrean() { var e = $("#infoAntrean"); if (e) e.innerHTML = infoAntreanHtml(); }
  function infoAntreanHtml() {
    var q = antrean().length, g = ambil("ops_gagal", []).length, s = "";
    if (q) s += '<div class="note wr">⏳ ' + q + " kiriman menunggu sinyal. Akan terkirim otomatis.</div>";
    if (g) s += '<div class="note er">⚠ ' + g + ' kiriman ditolak server. <button class="btn sm sec" data-act="lihatGagal">Lihat</button></div>';
    return s;
  }
  function kirim(req, ket) {
    req.id = req.id || uid();
    if (!navigator.onLine) { var q = antrean(); q.push({ req: req, ket: ket }); simpan("ops_antrean", q); return Promise.resolve({ ok: true, antre: true }); }
    return panggil(req).catch(function () { var q = antrean(); q.push({ req: req, ket: ket }); simpan("ops_antrean", q); return { ok: true, antre: true }; });
  }

  // ---------- masuk ----------
  function layarMasuk() {
    $("#sub").textContent = "Logsheet operator SPAM";
    var pin = "";
    app.innerHTML = '<div class="card" style="text-align:center"><h2>Masuk</h2><p class="muted">Masukkan PIN operator Anda</p>' +
      '<div class="pin" id="dots"></div><div class="pad" id="pad"></div><p class="muted" id="pesan" style="margin-top:14px"></p></div>' +
      '<p class="muted" style="text-align:center">PIN diberikan oleh koordinator. Lupa PIN? Hubungi koordinator.</p>';
    var tombol = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "OK"];
    $("#pad").innerHTML = tombol.map(function (t) { return "<button>" + t + "</button>"; }).join("");
    var gambar = function () { var s = ""; for (var i = 0; i < 6; i++) s += '<span class="' + (i < pin.length ? "f" : "") + '"></span>'; $("#dots").innerHTML = s; };
    gambar();
    $("#pad").onclick = function (e) {
      var t = e.target.textContent; if (e.target.tagName !== "BUTTON") return;
      if (t === "⌫") pin = pin.slice(0, -1);
      else if (t === "OK") return coba();
      else if (pin.length < 8) pin += t;
      gambar();
      if (pin.length === 6) coba();
    };
    function coba() {
      if (pin.length < 4) return;
      $("#pesan").textContent = "Memeriksa…";
      panggil({ aksi: "masuk", pin: pin }).then(function (j) {
        if (!j.ok) { $("#pesan").textContent = j.err || "Gagal masuk"; pin = ""; gambar(); return; }
        simpan("ops_akun", { pin: pin, nama: j.nama, peran: j.peran, lokasi: j.lokasi });
        toast("Selamat bertugas, " + j.nama); beranda();
      }).catch(function () { $("#pesan").textContent = "Tidak ada sinyal. Masuk pertama kali perlu internet."; pin = ""; gambar(); });
    }
  }
  function keluar(paksa) {
    localStorage.removeItem("ops_akun");
    if (paksa) toast("PIN tidak berlaku lagi. Silakan masuk ulang.", 5000);
    layarMasuk();
  }

  // ---------- beranda ----------
  // ---------- data otomatis dari server (AWLR BWS & logger Onpoint) ----------
  var LIVE = ambil("ops_live", null);
  var POS_URL = "https://geospambanjarbakula.netlify.app/.netlify/functions/onpoint?mode=latest";
  function jamWita(ms) { var d = new Date(ms + 8 * 36e5); return dua(d.getUTCHours()) + "." + dua(d.getUTCMinutes()); }
  function muatLive(cb) {
    if (!navigator.onLine) { if (cb) cb(); return; }
    var hari = new Date(Date.now() + 8 * 36e5).toISOString().slice(0, 10), L = { t: Date.now() };
    var a = fetch(POS_URL, { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (j) {
      (j.channels || []).forEach(function (c) {
        var lg = c.logger_id && c.logger_id[0], tt = c.last_date ? Date.parse(c.last_date.replace(" ", "T") + "Z") : null, v = parseFloat(c.last_value);
        if (c.name === "Flow" && lg === 2) { L.dn900 = v; L.tDn = tt; }
        if (c.name === "Flow" && lg === 1) { L.pematang = v; L.tPm = tt; }
      });
    }).catch(function () {});
    var b = fetch("/api/awlr/GetChartDataAwlr", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ deviceId: "HGT1486", selectedTime: "minute", filterDate: hari, stationType: "AWLR" }) })
      .then(function (r) { return r.json(); }).then(function (j) {
        var rows = (j.data || []).filter(function (x) { return x.waterLevel != null; }).sort(function (x, y) { return Date.parse(y.readingAtUtc) - Date.parse(x.readingAtUtc); });
        if (rows[0]) { L.awlr = +rows[0].waterLevel; L.tAw = Date.parse(rows[0].readingAtUtc); }
      }).catch(function () {});
    Promise.all([a, b]).then(function () { if (L.dn900 != null || L.awlr != null) { LIVE = L; simpan("ops_live", L); } if (cb) cb(); });
  }
  function liveHtml() {
    if (!LIVE) return '<div class="card"><h3>' + I.sat + ' Data otomatis server</h3><p class="muted">Memuat… (perlu internet)</p></div>';
    var umur = (Date.now() - LIVE.t) / 6e4, v = function (x, d) { return x == null || isNaN(x) ? "–" : x.toFixed(d).replace(".", ","); };
    return '<div class="card live"><h3>' + I.sat + ' Data otomatis server <span class="tag">' + (umur > 30 ? "diambil " + Math.round(umur) + " mnt lalu" : "terbaru") + "</span></h3>" +
      '<div class="grid g3"><div class="lvv"><small>Muka air bendung</small><b>' + v(LIVE.awlr, 2) + " m</b><small>" + (LIVE.tAw ? jamWita(LIVE.tAw) + " · AWLR BWS" : "") + "</small></div>" +
      '<div class="lvv"><small>Debit masuk IPA (DN900)</small><b>' + v(LIVE.dn900, 0) + " L/dtk</b><small>" + (LIVE.tDn ? jamWita(LIVE.tDn) + " · logger" : "") + "</small></div>" +
      '<div class="lvv"><small>Debit Pematang</small><b>' + v(LIVE.pematang, 0) + " L/dtk</b><small>" + (LIVE.tPm ? jamWita(LIVE.tPm) + " · logger" : "") + "</small></div></div>" +
      '<p class="muted" style="margin-top:6px">Ikut tersimpan otomatis bersama logsheet jam ini. Bila debit anjlok atau muka air siaga, ikuti POS.08.TRS-09 (Penanggulangan Darurat Air Baku).</p></div>';
  }

  function bolehVerif() { var k = ambil("ops_akun", null); return !!(k && /koordinator|pengawas|kepala/i.test(k.peran || "")); }
  function tile(act, ic, judul, ket, kelas, badge) {
    return '<button class="tile ' + (kelas || "") + '"' + (act ? ' data-act="' + act + '"' : " disabled") + '><span class="ic">' + ic + "</span><span><b>" + judul +
      (badge ? ' <em class="bdg">' + badge + "</em>" : "") + "</b><small>" + ket + "</small></span></button>";
  }
  // ---------- jadwal shift (tab Jadwal_Shift) ----------
  var JAD = ambil("ops_jadwal", null), KODE = { P: "Pagi", S: "Siang", M: "Malam", X: "Libur" }, UNAMA = { intake: "Intake", bgt: "BGT 1" };
  function tglPlus(s, n) { var d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function muatJadwal(cb) {
    if (!navigator.onLine) { if (cb) cb(); return; }
    var hari = isoTgl(new Date());
    panggil({ aksi: "jadwal", dari: tglPlus(hari, -10), sampai: tglPlus(hari, 10) }).then(function (j) {
      if (j.ok) { JAD = { t: Date.now(), rows: j.jadwal || [] }; simpan("ops_jadwal", JAD); } if (cb) cb();
    }).catch(function () { if (cb) cb(); });
  }
  // shift kalender yang mencakup jam h pada tanggal kalender tgl
  function shiftDari(tgl, h) { if (h < 7) return { t: tglPlus(tgl, -1), k: "M" }; if (h >= 23) return { t: tgl, k: "M" }; return { t: tgl, k: h >= 15 ? "S" : "P" }; }
  function petugasShift(unit, t, k) { return (JAD ? JAD.rows : []).filter(function (r) { return r.u === unit && r.t === t && r.k === k; }).map(function (r) { return r.n; }); }
  // jam pada logsheet (tanggal laporan + jam) → nama petugas terjadwal
  function petugas(kode, tglLap, jam) { var u = UNITS[kode] || U, kal = jam < u.jamMulai ? tglPlus(tglLap, 1) : tglLap, s = shiftDari(kal, jam); return petugasShift(UNAMA[kode], s.t, s.k); }
  function petugasTeks(kode, tglLap, jam) { var p = petugas(kode, tglLap, jam); return p.length ? p.join(", ") : (JAD ? "tidak ada di jadwal" : "memuat jadwal…"); }
  function jadwalHtml() {
    var akun = ambil("ops_akun", null) || {}, now = new Date(), tgl = isoTgl(now), h = now.getHours(), cur = shiftDari(tgl, h);
    if (!JAD || !JAD.rows.length) return '<div class="card"><h3>' + I.cal + ' Jadwal shift</h3><p class="muted">' + (JAD ? "Jadwal bulan ini belum diisi di tab Jadwal_Shift." : "Memuat jadwal…") + "</p></div>";
    var units = /bgt/i.test(akun.lokasi || "") && !/intake/i.test(akun.lokasi || "") ? ["BGT 1"] : /intake/i.test(akun.lokasi || "") && !/bgt/i.test(akun.lokasi || "") ? ["Intake"] : ["Intake", "BGT 1"];
    var kol = [["P", tgl], ["S", tgl], ["M", tgl]];
    var tab = '<table class="jdw"><tr><th></th>' + kol.map(function (c) { return '<th class="' + (c[0] === cur.k && c[1] === cur.t ? "now" : "") + '">' + KODE[c[0]] + "<small>" + (c[0] === "P" ? "07–15" : c[0] === "S" ? "15–23" : "23–07") + "</small></th>"; }).join("") + "</tr>" +
      units.map(function (u) { return "<tr><td>" + u + "</td>" + kol.map(function (c) { var n = petugasShift(u, c[1], c[0]); return '<td class="' + (c[0] === cur.k && c[1] === cur.t ? "now" : "") + '">' + (n.length ? n.map(function (x) { return x === akun.nama ? "<b>" + esc(x) + "</b>" : esc(x); }).join("<br>") : "–") + "</td>"; }).join("") + "</tr>"; }).join("") + "</table>";
    var bertugas = units.map(function (u) { var n = petugasShift(u, cur.t, cur.k); return u + ": <b>" + (n.length ? esc(n.join(", ")) : "–") + "</b>"; }).join(" · ");
    var saya = "";
    if (/operator/i.test(akun.peran || "")) {
      var mine = JAD.rows.filter(function (r) { return r.n === akun.nama && r.k !== "X" && r.t >= tglPlus(tgl, -1); }).sort(function (a, b) { return a.t < b.t ? -1 : a.t > b.t ? 1 : "PSM".indexOf(a.k) - "PSM".indexOf(b.k); });
      var nx = mine.filter(function (r) { var mulai = r.k === "P" ? 7 : r.k === "S" ? 15 : 23, akhir = Date.parse(r.t + "T" + dua(mulai) + ":00:00+08:00") + 8 * 36e5; return akhir > Date.now(); })[0];
      if (nx) { var mulai = nx.k === "P" ? 7 : nx.k === "S" ? 15 : 23, ms = Date.parse(nx.t + "T" + dua(mulai) + ":00:00+08:00"), aktif = ms <= Date.now();
        saya = '<div class="note ' + (aktif ? "ok" : "bl") + '" style="margin:10px 0 0">' + (aktif ? "Anda sedang bertugas: <b>shift " + KODE[nx.k] + "</b> (" + nx.u + ")." : "Shift Anda berikutnya: <b>" + KODE[nx.k] + ", " + tglIndo(nx.t) + "</b> pukul " + dua(mulai) + ".00 (" + nx.u + ").") + "</div>"; }
    }
    return '<div class="card"><h3>' + I.cal + ' Jadwal shift hari ini <span class="tag">' + tglIndo(tgl) + "</span></h3>" +
      '<p class="muted" style="margin:-4px 0 8px">Bertugas sekarang (' + KODE[cur.k].toLowerCase() + "): " + bertugas + "</p>" + tab + saya + "</div>";
  }

  function beranda() {
    var akun = ambil("ops_akun", null); if (!akun) return layarMasuk();
    $("#sub").textContent = akun.nama + " · " + (akun.peran || "Operator");
    var jam = new Date().getHours(), sapa = jam < 11 ? "Selamat pagi" : jam < 15 ? "Selamat siang" : jam < 18 ? "Selamat sore" : "Selamat malam";
    app.innerHTML = '<section class="hero"><small>' + tglIndo(isoTgl(new Date())) + " · shift " + shift(jam).toLowerCase() + "</small><h2>" + sapa + ", " + esc(String(akun.nama).split(" ")[0]) + "</h2>" +
      '<p>Catat pembacaan per jam. Data masuk ke logsheet resmi dan dianalisa otomatis.</p></section>' +
      '<div id="infoAntrean">' + infoAntreanHtml() + '</div><div id="jdwBox">' + jadwalHtml() + '</div><div id="liveBox">' + liveHtml() + "</div>" +
      '<h3 class="sec">Logsheet per jam</h3><div class="tiles">' +
      tile("intake", I.intake, "Intake Mandi Kapau", "FM.08-TRS-01 · mulai 07.00", "c1") +
      tile("bgt", I.bgt, "BGT 1", "FM.08-TRS-12 · mulai 08.00", "c2", "Operasi") +
      tile("genset", I.genset, "Genset", "FM.08-TRS-04 / TRS-11 · saat genset jalan", "c3") +
      tile("", I.bgt, "BGT 2", "Belum beroperasi · form disiapkan", "c0", "Nonaktif") +
      '</div><h3 class="sec">Laporan & analisa</h3><div class="tiles">' +
      tile("kejadian", I.warn, "Lapor Kejadian", "Trip pompa, PLN padam, kebocoran", "c4") +
      tile("formh", I.doc, "Form Harian", "Logsheet sehari dalam format form kertas, siap cetak", "c1") +
      tile("analisa", I.chart, "Analisa Harian", "Korelasi logsheet dengan data server", "c5") +
      (bolehVerif() ? tile("verif", I.check, "Verifikasi Harian", "Paraf koordinator / pengawas", "c6") : "") +
      "</div>" + promoHtml() +
      '<div class="foot"><button class="btn sec sm" data-act="keluar">Keluar</button><span class="muted">OPS Bakula v3.1 · bagian dari GeoSPAM Bakula</span></div>';
    kirimAntrean();
    muatLive(function () { var e = $("#liveBox"); if (e) e.innerHTML = liveHtml(); });
    if (!JAD || Date.now() - JAD.t > 30 * 6e4) muatJadwal(function () { var e = $("#jdwBox"); if (e) e.innerHTML = jadwalHtml(); });
  }
  var I = {
    pln: '<svg viewBox="0 0 24 24"><path d="M13 2 5 13h6l-1 9 8-11h-6z"/></svg>',
    panel: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h3M14 12h2M8 16h8"/></svg>',
    pump: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="1.8"/><path d="M12 10.2C11 7 12.5 4.5 15 4M13.6 12.9c3.2-.4 5 1.6 4.9 4.2M10.4 12.9c-1.9 2.6-4.6 2.9-6.5 1.2"/></svg>',
    tank: '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="5" rx="7" ry="2.5"/><path d="M5 5v14c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V5M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5"/></svg>',
    pipe: '<svg viewBox="0 0 24 24"><path d="M2 9h8a3 3 0 0 1 3 3v9M2 15h5a1 1 0 0 1 1 1v5M17 3v4M21 3v4"/><path d="M13 21h8"/></svg>',
    sat: '<svg viewBox="0 0 24 24"><path d="M4 20a10 10 0 0 1 0-14M8 16a5 5 0 0 1 0-6"/><circle cx="12" cy="13" r="1.6"/><path d="M12 15v6"/></svg>',
    doc: '<svg viewBox="0 0 24 24"><path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h8M9 17h8"/></svg>',
    cal: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
    intake: '<svg viewBox="0 0 24 24"><path d="M12 3c3.5 4.2 6 7.4 6 10.5A6 6 0 0 1 6 13.5C6 10.4 8.5 7.2 12 3z"/></svg>',
    bgt: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><path d="M12 5v4M12 15v4M5 12h4M15 12h4"/></svg>',
    genset: '<svg viewBox="0 0 24 24"><path d="M13 2 5 13h6l-1 9 8-11h-6z"/></svg>',
    warn: '<svg viewBox="0 0 24 24"><path d="M12 3 2 20h20zM12 9v5M12 17v.5"/></svg>',
    chart: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M4 12l5 5L20 6"/></svg>'
  };

  // ---------- logsheet intake ----------
  var F = null;   // isian form
  var ST = null;  // status terakhir dari sheet per unit (juga dipakai saat offline)

  function formBaru() {
    var d = new Date();
    return { tanggal: tglLaporanSekarang(), jam: d.getHours(), lwbp: "", wbp: "", kvarh: "", v: "", a: "", hz: "", cos: "",
      pompa: Array.apply(null, Array(U.np)).map(function () { return { st: "", tek: "", v: "", a: "", hz: "" }; }), tekJar: "", level: "", debit: "", catatan: "" };
  }
  function simpanDraf() { simpan("ops_draf_" + U.kode, F); }

  function intake(k) {
    pakaiUnit(k || "intake");
    ST = ambil("ops_status_" + U.kode, null);
    F = ambil("ops_draf_" + U.kode, null) || formBaru();
    if (!F.pompa || F.pompa.length !== U.np) F = formBaru();
    gambarIntake();
    muatStatus();
    if (!JAD || Date.now() - JAD.t > 30 * 6e4) muatJadwal(function () { var e = $("#petTx"); if (e) e.textContent = petugasTeks(U.kode, F.tanggal, F.jam); });
  }
  function muatStatus() {
    if (!navigator.onLine) return;
    var kodeMinta = U.kode;
    panggil({ aksi: "status_" + U.kode, tanggal: F.tanggal }).then(function (j) {
      if (kodeMinta !== U.kode) return;
      if (!j.ok) return;
      j.tanggal = F.tanggal; ST = j; simpan("ops_status_" + U.kode, j); gambarChips(); cekLangsung();
    }).catch(function () {});
  }
  function inp(id, label, val, opt) {
    opt = opt || {};
    return '<label class="f" id="w_' + id + '">' + label + '<input id="' + id + '" inputmode="decimal" autocomplete="off" value="' + esc(val) + '"' +
      (opt.ph ? ' placeholder="' + esc(opt.ph) + '"' : "") + '><span class="hint" id="h_' + id + '">' + (opt.hint || "") + "</span></label>";
  }
  function gambarIntake() {
    var t = ST && ST.terakhir;
    var opsJam = URUT_JAM.map(function (h) { return '<option value="' + h + '"' + (h === Number(F.jam) ? " selected" : "") + ">" + dua(h) + ".00</option>"; }).join("");
    var h = '<button class="back" data-act="beranda">‹ Beranda</button><h2>' + U.judul + '</h2>' +
      '<div id="infoAntrean">' + infoAntreanHtml() + "</div>" +
      '<div class="card"><div class="grid"><label class="f">Tanggal laporan<input type="date" id="tanggal" value="' + F.tanggal + '"></label>' +
      '<label class="f">Jam pembacaan<select id="jam">' + opsJam + "</select></label></div>" +
      '<p class="muted" style="margin-top:8px"><b id="tglTx">' + tglIndo(F.tanggal) + '</b> · Shift <b id="shiftTx">' + shift(Number(F.jam)) + '</b> · Petugas terjadwal: <b id="petTx">' + esc(petugasTeks(U.kode, F.tanggal, Number(F.jam))) + "</b>. Pembacaan 00.00–" + dua(JAM_MULAI - 1) + ".00 tetap memakai tanggal laporan hari sebelumnya, sama seperti form kertas.</p>" +
      '<div style="margin-top:10px"><div class="muted" style="margin-bottom:6px">Jam yang sudah terisi:</div><div class="chips" id="chips"></div></div></div>' +
      (t ? '<button class="btn sec" data-act="salin" style="margin-bottom:12px">↻ Salin kondisi pompa dari jam terakhir (' + dua(t.jam) + ".00)</button>" : "") +
      '<div id="liveBox">' + liveHtml() + "</div>" +
      '<div class="card"><h3>' + I.pln + " " + U.pln + ' <span class="tag">stan meter kWh</span></h3><div class="grid g3">' +
      inp("lwbp", "LWBP", F.lwbp, { hint: t ? "lalu: " + fmt(t.lwbp) : "" }) + inp("wbp", "WBP", F.wbp, { hint: t ? "lalu: " + fmt(t.wbp) : "" }) +
      inp("kvarh", "kVARh", F.kvarh, { hint: t ? "lalu: " + fmt(t.kvarh) : "" }) + "</div></div>" +
      '<div class="card"><h3>' + I.panel + ' Panel utama</h3><div class="grid">' + inp("v", "Tegangan (V)", F.v) + inp("a", "Arus (A)", F.a) +
      inp("hz", "Frekuensi (Hz)", F.hz) + inp("cos", "Cos φ", F.cos) + "</div></div>";
    for (var i = 0; i < U.np; i++) {
      var p = F.pompa[i];
      h += '<div class="card pompa st-' + (p.st || "x") + '" id="pc' + i + '"><h3>' + I.pump + " " + U.label + ' ' + (i + 1) +
        '<span class="tag">' + (t && t.pompa[i].st ? "lalu: " + esc(t.pompa[i].st) : "") + '</span></h3><div class="seg" data-i="' + i + '">' +
        STATUS.map(function (s) { return '<button data-v="' + s + '" class="' + (p.st === s ? "on" : "") + '">' + s + "</button>"; }).join("") +
        '</div><div class="isi" id="pi' + i + '" style="display:' + (p.st === "ON" ? "block" : "none") + '"><div class="grid">' +
        inp("p" + i + "tek", "Tekanan (kg/cm²)", p.tek) + inp("p" + i + "v", "Tegangan (V)", p.v) + inp("p" + i + "a", "Arus (A)", p.a, { hint: ST && ST.batas ? "normal " + ST.batas.arusMin + "–" + ST.batas.arusMax + " A" : "" }) + inp("p" + i + "hz", "Frekuensi (Hz)", p.hz) +
        "</div></div></div>";
    }
    h += '<div class="card"><h3>' + I[U.ekIc] + " " + U.ekstraJudul + '</h3><div class="grid">' + U.ekstra.map(function (x) { return inp(x[0], x[1], F[x[0]], { hint: x[2] }); }).join("") +
      (U.otoPematang ? '<div class="oto"><small>Debit Pematang</small><b id="otoPm">–</b><small id="otoPmK">diisi otomatis dari logger Onpoint</small></div>' : "") + "</div></div>" +
      '<div class="card"><label class="f">Catatan (opsional)<textarea id="catatan" placeholder="Kondisi khusus, bunyi tidak normal, dsb.">' + esc(F.catatan) + "</textarea></label></div>" +
      '<div class="bar"><div class="in"><button class="btn sec" data-act="bersihkan" style="flex:0 0 32%">Kosongkan</button><button class="btn" data-act="kirimIntake">Kirim jam ' + dua(Number(F.jam)) + ".00</button></div></div>";
    app.innerHTML = h;
    gambarChips(); cekLangsung(); isiOtoPm();
    if (!LIVE || Date.now() - LIVE.t > 10 * 6e4) muatLive(function () { var e = $("#liveBox"); if (e) e.innerHTML = liveHtml(); isiOtoPm(); });
  }
  function gambarChips() {
    var e = $("#chips"); if (!e) return;
    var isi = {};
    if (ST && ST.tanggal === F.tanggal) (ST.terisi || []).forEach(function (x) { isi[x.jam] = x; });
    antrean().forEach(function (q) { if (q.req.aksi === "kirim_" + U.kode && q.req.data.tanggal === F.tanggal) isi[q.req.data.jam] = { antre: true }; });
    e.innerHTML = URUT_JAM.map(function (h) {
      var x = isi[h], c = x ? (x.antre ? "wr" : (x.cekStan === "OK" && x.cekArus === "OK") ? "ok" : "wr") : "";
      return '<span class="chip ' + c + (h === Number(F.jam) ? " sel" : "") + '" title="' + (x && x.operator ? esc(x.operator) : "") + '">' + dua(h) + "</span>";
    }).join("");
  }
  function baca() {
    if (!$("#tanggal")) return;
    F.tanggal = $("#tanggal").value; F.jam = Number($("#jam").value);
    ["lwbp", "wbp", "kvarh", "v", "a", "hz", "cos"].concat(U.ekstra.map(function (x) { return x[0]; })).forEach(function (k) { F[k] = $("#" + k).value.trim(); });
    F.catatan = $("#catatan").value;
    for (var i = 0; i < U.np; i++) ["tek", "v", "a", "hz"].forEach(function (k) { F.pompa[i][k] = $("#p" + i + k).value.trim(); });
  }
  // pemeriksaan: kembalikan {galat:[...], peringatan:[...]}
  function periksa() {
    var g = [], w = [], tandai = {};
    var wajib = [["lwbp", "Stan LWBP"], ["wbp", "Stan WBP"], ["kvarh", "Stan kVARh"], ["v", "Tegangan panel"], ["a", "Arus panel"], ["hz", "Frekuensi panel"]];
    if (!F.tanggal) g.push("Tanggal laporan belum diisi");
    wajib.forEach(function (x) { var n = num(F[x[0]]); if (n === null) { g.push(x[1] + " belum diisi"); tandai[x[0]] = "err"; } else if (isNaN(n)) { g.push(x[1] + " bukan angka"); tandai[x[0]] = "err"; } });
    ["cos"].concat(U.ekstra.map(function (x) { return x[0]; })).forEach(function (k) { if (isNaN(num(F[k]))) { g.push("Isian " + k + " bukan angka"); tandai[k] = "err"; } });
    var on = 0;
    F.pompa.forEach(function (p, i) {
      if (!p.st) g.push("Status pompa " + (i + 1) + " belum dipilih");
      if (p.st !== "ON") return;
      on++;
      [["tek", "tekanan"], ["a", "arus"], ["v", "tegangan"], ["hz", "frekuensi"]].forEach(function (x) {
        var n = num(p[x[0]]);
        if (n === null || isNaN(n)) { g.push("Pompa " + (i + 1) + ": " + x[1] + " belum diisi"); tandai["p" + i + x[0]] = "err"; }
      });
      var a = num(p.a);
      if (ST && ST.batas && a != null && !isNaN(a) && (a < ST.batas.arusMin || a > ST.batas.arusMax)) {
        w.push("Arus pompa " + (i + 1) + " = " + fmt(a) + " A, di luar batas " + ST.batas.arusMin + "–" + ST.batas.arusMax + " A");
        tandai["p" + i + "a"] = "warn";
      }
    });
    if (F.pompa.every(function (p) { return p.st; }) && on === 0) w.push("Tidak ada pompa yang ON");
    // batas wajar (tingkat mutu PLN: frekuensi 49,5–50,5 Hz, tegangan +5%/−10%; faktor daya min. 0,85 — Permen ESDM 7/2024)
    var cek = function (id, nama, v, lo, hi, ket) { var n = num(v); if (n == null || isNaN(n)) return; if (n < lo || n > hi) { w.push(nama + " " + fmt(n) + " di luar batas wajar " + fmt(lo) + "–" + fmt(hi) + (ket ? " (" + ket + ")" : "") + ". Periksa angka atau tulis kondisinya."); tandai[id] = "warn"; } };
    cek("v", "Tegangan panel", F.v, 342, 420, "380 V −10% s.d. 400 V +5%");
    cek("hz", "Frekuensi panel", F.hz, 49.5, 50.5);
    var cs = num(F.cos);
    if (cs != null && !isNaN(cs)) { if (cs <= 0 || cs > 1) { g.push("Cos φ harus antara 0 dan 1 (contoh: 0,86)"); tandai.cos = "err"; } else if (cs < 0.85) { w.push("Cos φ " + fmt(cs) + " di bawah 0,85: PLN mengenakan biaya kelebihan kVArh. Laporkan ke koordinator."); tandai.cos = "warn"; } }
    F.pompa.forEach(function (p, i) { if (p.st !== "ON") return; cek("p" + i + "v", "Tegangan pompa " + (i + 1), p.v, 342, 420); cek("p" + i + "hz", "Frekuensi pompa " + (i + 1), p.hz, 49.5, 50.5); cek("p" + i + "tek", "Tekanan pompa " + (i + 1), p.tek, 0.5, 15, "kg/cm²"); });
    if (U.kode === "intake") cek("tekJar", "Tekanan jaringan", F.tekJar, 0.3, 15, "kg/cm²");
    var t = ST && ST.terakhir;
    if (t && F.tanggal && kunci(t.tanggal, t.jam) < kunci(F.tanggal, Number(F.jam))) {
      [["lwbp", "LWBP"], ["wbp", "WBP"], ["kvarh", "kVARh"]].forEach(function (x) {
        var n = num(F[x[0]]), lalu = Number(t[x[0]]);
        if (n != null && !isNaN(n) && t[x[0]] !== "" && n < lalu) { w.push("Stan " + x[1] + " " + fmt(n) + " lebih kecil dari pembacaan lalu (" + fmt(lalu) + ")"); tandai[x[0]] = "warn"; }
        if (n != null && !isNaN(n) && t[x[0]] !== "" && n - lalu > 50) { w.push("Stan " + x[1] + " naik " + fmt(Math.round((n - lalu) * 100) / 100) + " sejak pembacaan lalu, periksa angka"); tandai[x[0]] = "warn"; }
      });
      // WBP PLN = 17.00–22.00: dalam satu jam di WBP, stan LWBP tidak bertambah; di luar WBP, stan WBP tidak bertambah
      if (t.tanggal === F.tanggal && kunci(F.tanggal, Number(F.jam)) - kunci(t.tanggal, t.jam) === 1) {
        var j = Number(F.jam), diWbp = j >= 18 && j <= 22, nl = num(F.lwbp), nw = num(F.wbp);
        if (diWbp && nl != null && !isNaN(nl) && t.lwbp !== "" && nl > Number(t.lwbp)) { w.push("Jam " + dua(j - 1) + "–" + dua(j) + " termasuk WBP (17.00–22.00), tetapi stan LWBP bertambah. Mungkin LWBP dan WBP tertukar."); tandai.lwbp = "warn"; }
        if (!diWbp && nw != null && !isNaN(nw) && t.wbp !== "" && nw > Number(t.wbp)) { w.push("Jam " + dua((j + 23) % 24) + "–" + dua(j) + " di luar WBP (17.00–22.00), tetapi stan WBP bertambah. Mungkin LWBP dan WBP tertukar."); tandai.wbp = "warn"; }
      }
    }
    var ak = ambil("ops_akun", null), pt = petugas(U.kode, F.tanggal, Number(F.jam));
    if (ak && /operator/i.test(ak.peran || "") && pt.length && pt.indexOf(ak.nama) < 0) w.push("Menurut jadwal, jam " + dua(Number(F.jam)) + ".00 adalah shift " + pt.join(", ") + ". Pastikan Anda memang menggantikan (tukar shift) dan tulis di catatan.");
    return { galat: g, peringatan: w, tandai: tandai };
  }
  function cekLangsung() {
    if (!$("#tanggal")) return;
    var r = periksa();
    document.querySelectorAll("label.f").forEach(function (l) { l.classList.remove("warn"); });
    Object.keys(r.tandai).forEach(function (k) { if (r.tandai[k] === "warn") { var l = $("#w_" + k); if (l) l.classList.add("warn"); } });
  }

  app.addEventListener("input", function (e) {
    if (!$("#tanggal")) return;
    var l = e.target.closest("label.f"); if (l) l.classList.remove("err");
    baca(); simpanDraf(); cekLangsung();
  });
  app.addEventListener("change", function (e) {
    if (e.target.id === "tanggal") { baca(); simpanDraf(); if (F.tanggal) $("#tglTx").textContent = tglIndo(F.tanggal); $("#petTx").textContent = petugasTeks(U.kode, F.tanggal, F.jam); gambarChips(); muatStatus(); }
    if (e.target.id === "jam") { baca(); simpanDraf(); $("#shiftTx").textContent = shift(F.jam); $("#petTx").textContent = petugasTeks(U.kode, F.tanggal, F.jam); gambarChips(); cekLangsung(); isiOtoPm();
      document.querySelector('[data-act=kirimIntake]').textContent = "Kirim jam " + dua(F.jam) + ".00"; }
  });
  app.addEventListener("click", function (e) {
    var sb = e.target.closest(".seg button");
    if (sb) {
      var i = Number(sb.parentNode.dataset.i), v = sb.dataset.v; baca();
      F.pompa[i].st = v; simpanDraf();
      sb.parentNode.querySelectorAll("button").forEach(function (b) { b.classList.toggle("on", b === sb); });
      $("#pi" + i).style.display = v === "ON" ? "block" : "none";
      $("#pc" + i).className = "card pompa st-" + v;
      cekLangsung(); return;
    }
    var a = e.target.closest("[data-act]"); if (!a) return;
    var act = a.dataset.act;
    if (act === "beranda") beranda();
    else if (act === "intake") intake("intake");
    else if (act === "bgt") intake("bgt");
    else if (act === "analisa") analisa();
    else if (act === "genset") genset();
    else if (act === "formh") formHarian();
    else if (act === "fhMuat") muatFormHarian();
    else if (act === "fhCetak") window.print();
    else if (act === "kirimGenset") kirimGenset();
    else if (act === "verif") verif();
    else if (act === "kirimVerif") kirimVerif();
    else if (act === "anlMuat") muatAnalisa();
    else if (act === "kejadian") kejadian();
    else if (act === "keluar") { if (confirm("Keluar dari akun ini?")) keluar(); }
    else if (act === "lihatGagal") lihatGagal();
    else if (act === "salin") salin();
    else if (act === "bersihkan") { if (confirm("Kosongkan semua isian?")) { var tg = F.tanggal, jm = F.jam; F = formBaru(); F.tanggal = tg; F.jam = jm; simpanDraf(); gambarIntake(); } }
    else if (act === "kirimIntake") kirimIntake();
    else if (act === "kirimKejadian") kirimKejadian();
  });
  function salin() {
    var t = ST && ST.terakhir; if (!t) return;
    baca();
    ["v", "hz", "cos"].concat(U.kode === "intake" ? ["tekJar"] : []).forEach(function (k) { if (!F[k]) F[k] = t[k] === "" || t[k] == null ? "" : String(t[k]); });
    F.pompa = t.pompa.map(function (p, i) { var o = F.pompa[i]; return { st: p.st || o.st, tek: String(p.tek === "" ? "" : p.tek), v: String(p.v === "" ? "" : p.v), a: String(p.a === "" ? "" : p.a), hz: String(p.hz === "" ? "" : p.hz) }; });
    simpanDraf(); gambarIntake();
    toast("Kondisi pompa disalin. Stan meter dan arus tetap harus dibaca ulang.", 4500);
  }
  // debit Pematang otomatis: bacaan logger Onpoint terdekat (±30 mnt) dari jam pembacaan
  var PMC = {};
  function pematangJam(tglLap, jam) {
    var Uu = UNITS.bgt, ms = wita(tglLap, jam, Uu.jamMulai), kal = new Date(ms + 8 * 36e5).toISOString().slice(0, 10), key = kal;
    if (LIVE && LIVE.pematang != null && LIVE.tPm && Math.abs(LIVE.tPm - ms) <= 30 * 6e4) return Promise.resolve({ v: LIVE.pematang, t: LIVE.tPm });
    if (!navigator.onLine) return Promise.resolve(null);
    var p = PMC[key] && Date.now() - PMC[key].at < 10 * 6e4 ? Promise.resolve(PMC[key].rows) :
      fetch(OP_RANGE + "&from=" + kal + "&to=" + kal).then(function (r) { return r.json(); }).then(function (j) {
        if (!j || j.from !== kal) return null;   // jaga-jaga respons cache yang salah
        var rows = (j.rows || []).filter(function (r) { return r[1] === "pematang_flow"; }); PMC[key] = { at: Date.now(), rows: rows }; return rows; });
    var cari = function (rows) { var best = null; (rows || []).forEach(function (r) { var d = Math.abs(r[0] - ms); if (d <= 30 * 6e4 && (!best || d < best.d)) best = { v: Number(r[2]), t: r[0], d: d }; }); return best; };
    // cadangan bila server Onpoint tidak bisa dijangkau: deret per jam dari bot Telegram (cabang telemetri)
    var tele = function () { return fetch("https://raw.githubusercontent.com/BPAMBanjarbakula/SkematikSPAM/telemetri/flow.json?t=" + Math.floor(Date.now() / 6e5), { cache: "no-store" })
      .then(function (r) { return r.json(); }).then(function (j) { var s = j && j.stations && j.stations.pematang; if (!s) return null;
        var b = cari((s.series || []).map(function (x) { return [x.t, "pematang_flow", x.flow]; }).concat(s.last ? [[s.last.t, "pematang_flow", s.last.flow]] : []));
        if (b) b.src = "Telegram"; return b; }).catch(function () { return null; }); };
    return p.then(function (rows) { return cari(rows); }).catch(function () { return null; }).then(function (b) { return b || tele(); });
  }
  function isiOtoPm() {
    if (!U.otoPematang || !$("#otoPm")) return;
    var k = F.tanggal + "|" + F.jam; $("#otoPm").textContent = "…";
    pematangJam(F.tanggal, Number(F.jam)).then(function (pm) {
      if (!$("#otoPm") || F.tanggal + "|" + F.jam !== k) return;
      $("#otoPm").textContent = pm ? fmt(Math.round(pm.v)) + " L/dtk" : "–";
      $("#otoPmK").textContent = pm ? (pm.src === "Telegram" ? "flowmeter (bot Telegram) " : "logger Onpoint ") + jamWita(pm.t) + " WITA · otomatis" : (Date.now() < wita(F.tanggal, Number(F.jam), U.jamMulai) + 60 * 6e4 ? "menunggu logger; terisi otomatis saat dikirim" : "data logger belum tersedia; kolom dikosongkan");
    });
  }
  function kirimIntake() {
    baca();
    var r = periksa();
    if (r.galat.length) {
      Object.keys(r.tandai).forEach(function (k) { if (r.tandai[k] === "err") { var l = $("#w_" + k); if (l) l.classList.add("err"); } });
      sheet("<h2>Belum bisa dikirim</h2><ul>" + r.galat.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") +
        '</ul><button class="btn" id="keIsian">Perbaiki</button>');
      $("#keIsian").onclick = function () { tutupSheet(); var e = document.querySelector("label.f.err input"); if (!e) { var sg = [].slice.call(document.querySelectorAll(".pompa .seg")).filter(function (x) { return !x.querySelector(".on"); })[0]; e = sg || null; } if (e) { e.scrollIntoView({ behavior: "smooth", block: "center" }); if (e.focus && e.tagName === "INPUT") setTimeout(function () { e.focus(); }, 350); } };
      return;
    }
    var isiCek = ST && ST.tanggal === F.tanggal && (ST.terisi || []).some(function (x) { return x.jam === F.jam; });
    var html = "<h2>Kirim jam " + dua(F.jam) + ".00?</h2><p class='muted'>" + tglIndo(F.tanggal) + " · shift " + shift(F.jam) + "</p>";
    if (isiCek) html += '<div class="note er" style="margin-top:10px">Jam ini sudah tercatat di sheet. Kiriman akan ditolak; hubungi koordinator bila perlu koreksi.</div>';
    if (r.peringatan.length) {
      html += '<div class="note wr" style="margin-top:10px"><b>Periksa dulu:</b><ul>' + r.peringatan.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") +
        '</ul>Bila angka sudah benar, tulis penjelasannya di catatan.</div><label class="f">Catatan<textarea id="catPeringatan">' + esc(F.catatan) + "</textarea></label>";
    }
    html += '<div class="row" style="margin-top:14px"><button class="btn sec" id="batal">Periksa lagi</button><button class="btn" id="yakin">Kirim</button></div>';
    sheet(html);
    $("#batal").onclick = tutupSheet;
    $("#yakin").onclick = function () {
      if (r.peringatan.length) {
        var c = $("#catPeringatan").value.trim();
        if (c.length < 5) { toast("Tulis penjelasan singkat di catatan dulu"); return; }
        F.catatan = c;
      }
      this.disabled = true;
      var data = JSON.parse(JSON.stringify(F)); data.jam = Number(data.jam);
      if (LIVE && Date.now() - LIVE.t < 90 * 6e4) data.otomatis = { awlr: LIVE.awlr, dn900: LIVE.dn900, pematang: LIVE.pematang, t: LIVE.t };
      var ket = U.pendek + " " + tglIndo(F.tanggal) + " jam " + dua(F.jam) + ".00", Ukirim = U;
      (U.otoPematang ? pematangJam(F.tanggal, F.jam) : Promise.resolve(null)).then(function (pm) {
      if (Ukirim.otoPematang) { data.debit = pm ? Math.round(pm.v * 10) / 10 : ""; if (pm) { data.otomatis = data.otomatis || {}; data.otomatis.pematang = pm.v; } }
      return kirim({ aksi: "kirim_" + Ukirim.kode, data: data }, ket); }).then(function (j) {
        tutupSheet();
        if (!j.ok) { sheet("<h2>Ditolak</h2><div class='note er'>" + esc(j.err) + '</div><button class="btn" onclick="document.getElementById(\'ov\').click()">Tutup</button>'); return; }
        toast(j.antre ? "Tidak ada sinyal. Tersimpan di HP, dikirim otomatis nanti." : "Terkirim: " + ket, 4000);
        // jam berikutnya: pompa tetap, angka dikosongkan
        var lanjut = formBaru(); lanjut.tanggal = F.tanggal; lanjut.jam = (F.jam + 1) % 24;
        if (lanjut.jam === JAM_MULAI) { var d = new Date(F.tanggal + "T00:00:00"); d.setDate(d.getDate() + 1); lanjut.tanggal = isoTgl(d); }
        lanjut.pompa = F.pompa.map(function (p) { return { st: p.st, tek: "", v: "", a: "", hz: "" }; });
        if (!j.antre) {
          ST = ST || { terisi: [] };
          ST.terakhir = { tanggal: F.tanggal, jam: F.jam, lwbp: num(F.lwbp), wbp: num(F.wbp), kvarh: num(F.kvarh), v: F.v, a: F.a, hz: F.hz, cos: F.cos,
            pompa: F.pompa.map(function (p) { return { st: p.st, tek: p.tek, v: p.v, a: p.a, hz: p.hz }; }), tekJar: F.tekJar, level: F.level, debit: F.debit };
          simpan("ops_status_" + U.kode, ST);
        }
        F = lanjut; simpanDraf(); gambarIntake(); muatStatus(); window.scrollTo(0, 0);
      });
    };
  }
  function lihatGagal() {
    var g = ambil("ops_gagal", []);
    sheet("<h2>Kiriman ditolak</h2>" + g.map(function (x) { return '<div class="note er"><b>' + esc(x.ket) + "</b><br>" + esc(x.err) + "</div>"; }).join("") +
      '<p class="muted">Sampaikan ke koordinator agar dicatat manual bila perlu.</p><button class="btn" id="hapusGagal">Hapus daftar ini</button>');
    $("#hapusGagal").onclick = function () { simpan("ops_gagal", []); tutupSheet(); perbaruiInfoAntrean(); };
  }

  // ---------- lapor kejadian ----------
  function kejadian() {
    var d = new Date();
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>Lapor Kejadian</h2>' +
      '<div class="card"><div class="grid"><label class="f">Tanggal<input type="date" id="kTgl" value="' + isoTgl(d) + '"></label>' +
      '<label class="f">Lokasi<select id="kLok"><option value="Intake Mandi Kapau">Intake</option><option>BGT 1</option><option>BGT 2</option><option>Pipa transmisi</option></select></label>' +
      '<label class="f">Jam mulai<input type="time" id="kMulai" value="' + dua(d.getHours()) + ":" + dua(d.getMinutes()) + '"></label>' +
      '<label class="f">Jam selesai<input type="time" id="kSelesai"><span class="hint">kosongkan bila belum selesai</span></label></div>' +
      '<label class="f" style="margin-top:10px">Aset<select id="kAset">' + asetOpsi("Intake") + "</select></label>" +
      '<label class="f" style="margin-top:10px">Jenis kejadian<select id="kJenis"><option value="">— pilih —</option>' + JENIS.map(function (j) { return "<option>" + j + "</option>"; }).join("") + "</select></label>" +
      '<label class="f" style="margin-top:10px">Uraian kejadian<textarea id="kUraian" placeholder="Apa yang terjadi, kapan diketahui, dampaknya"></textarea></label>' +
      '<label class="f" style="margin-top:10px">Tindakan yang dilakukan<textarea id="kTindakan" placeholder="Langkah yang sudah diambil"></textarea></label></div>' +
      '<div class="bar"><div class="in"><button class="btn" data-act="kirimKejadian">Kirim laporan</button></div></div>';
    $("#kLok").onchange = function () { $("#kAset").innerHTML = asetOpsi(this.value); };
  }
  function asetOpsi(lok) {
    var pre = /BGT 1/.test(lok) ? "BGT1-" : /BGT 2/.test(lok) ? "BGT2-" : /Intake/.test(lok) ? "INT-" : "";
    return ASET.filter(function (a) { return !pre || !a[0] || a[0].indexOf(pre) === 0; }).map(function (a) { return '<option value="' + a[0] + '">' + (a[0] ? a[0] + " · " : "") + a[1] + "</option>"; }).join("");
  }
  function kirimKejadian() {
    var data = { tanggal: $("#kTgl").value, mulai: $("#kMulai").value, selesai: $("#kSelesai").value, lokasi: $("#kLok").value,
      aset: $("#kAset").value, jenis: $("#kJenis").value, uraian: $("#kUraian").value.trim(), tindakan: $("#kTindakan").value.trim() };
    if (!data.tanggal || !data.jenis || data.uraian.length < 5) { toast("Isi tanggal, jenis, dan uraian kejadian"); return; }
    kirim({ aksi: "kirim_kejadian", data: data }, "Kejadian " + data.jenis).then(function (j) {
      if (!j.ok) { toast("Ditolak: " + j.err, 5000); return; }
      toast(j.antre ? "Tidak ada sinyal. Laporan tersimpan di HP, dikirim otomatis nanti." : "Laporan kejadian terkirim", 4000);
      beranda();
    });
  }

  // ---------- genset (FM.08-TRS-04 / FM.08-TRS-11) ----------
  var GLOK = [["Intake Mandi Kapau", "Genset Intake Darurat · FM.08-TRS-04"], ["BGT 1", "Genset BGT 1 · FM.08-TRS-11"]];
  var GF = [["hm", "Hour meter (jam)", "stan jam pada panel genset"], ["tek", "Tekanan oli (kg/cm²)", ""], ["temp", "Suhu (°C)", "suhu mesin / air pendingin"], ["v", "Tegangan (V)", ""],
    ["a", "Arus (A)", ""], ["hz", "Frekuensi (Hz)", ""], ["rpm", "Putaran (rpm)", ""], ["solar", "Pemakaian solar (L)", "isi bila ada pengisian/pemakaian"], ["oli", "Pemakaian oli (L)", ""]];
  var G = null, GS = null;
  function genset() {
    var d = new Date(), tl = new Date(d.getTime()); if (d.getHours() < 7) tl.setDate(tl.getDate() - 1);
    G = ambil("ops_draf_genset", null) || { lokasi: "BGT 1", tanggal: isoTgl(tl), jam: d.getHours(), ket: "" };
    gambarGenset(); muatGenset();
  }
  function muatGenset() {
    if (!navigator.onLine) return;
    panggil({ aksi: "status_genset", tanggal: G.tanggal, lokasi: G.lokasi }).then(function (j) { if (j.ok) { GS = j; var e = $("#gInfo"); if (e) e.innerHTML = gInfo(); } }).catch(function () {});
  }
  function gInfo() {
    if (!GS) return "";
    var t = GS.terakhir;
    return (GS.terisi.length ? "Jam terisi hari ini: <b>" + GS.terisi.sort(function (a, b) { return a - b; }).map(function (h) { return dua(h) + ".00"; }).join(", ") + "</b>. " : "Belum ada catatan genset di tanggal ini. ") +
      (t ? "Hour meter terakhir: <b>" + fmt(t.hm) + "</b> (" + tglIndo(t.tanggal) + " " + dua(t.jam) + ".00)." : "");
  }
  function gambarGenset() {
    var opsJam = ""; for (var q = 0; q < 24; q++) { var h = (q + 7) % 24; opsJam += '<option value="' + h + '"' + (h === Number(G.jam) ? " selected" : "") + ">" + dua(h) + ".00</option>"; }
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>Logsheet Genset</h2>' +
      '<div class="card"><div class="grid"><label class="f">Lokasi<select id="gLok">' + GLOK.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === G.lokasi ? " selected" : "") + ">" + x[1] + "</option>"; }).join("") + "</select></label>" +
      '<label class="f">Jam<select id="gJam">' + opsJam + '</select></label><label class="f" style="grid-column:1/-1">Tanggal laporan<input type="date" id="gTgl" value="' + G.tanggal + '"></label></div>' +
      '<p class="muted" style="margin-top:8px">Hari laporan genset mulai pukul 07.00, sama seperti form kertas; pembacaan 00.00–06.00 memakai tanggal hari sebelumnya.</p><p class="muted" id="gInfo" style="margin-top:6px">' + gInfo() + "</p>" +
      '<div class="note bl" style="margin-top:10px">Isi hanya saat genset berjalan (PLN padam, uji beban mingguan, atau pemanasan). Form kertas: FM.08-TRS-04 (intake) dan FM.08-TRS-11 (BGT).</div></div>' +
      '<div class="card"><h3>' + I.genset + " Pembacaan panel genset</h3><div class=\"grid\">" + GF.map(function (x) { return inp("g_" + x[0], x[1], G[x[0]] || "", { hint: x[2] }); }).join("") + "</div></div>" +
      '<div class="card"><label class="f">Keterangan<textarea id="gKet" placeholder="Alasan genset jalan: PLN padam / uji beban / pemanasan, kondisi mesin">' + esc(G.ket) + "</textarea></label></div>" +
      '<div class="bar"><div class="in"><button class="btn" data-act="kirimGenset">Kirim catatan genset</button></div></div>';
    ["gLok", "gTgl"].forEach(function (id) { $("#" + id).onchange = function () { bacaG(); simpan("ops_draf_genset", G); muatGenset(); }; });
  }
  function bacaG() {
    G.lokasi = $("#gLok").value; G.tanggal = $("#gTgl").value; G.jam = Number($("#gJam").value); G.ket = $("#gKet").value;
    GF.forEach(function (x) { G[x[0]] = $("#g_" + x[0]).value.trim(); });
  }
  function kirimGenset() {
    bacaG(); simpan("ops_draf_genset", G);
    var salah = GF.filter(function (x) { return isNaN(num(G[x[0]])); }).map(function (x) { return x[1]; });
    if (salah.length) { toast("Bukan angka: " + salah.join(", "), 5000); return; }
    if (num(G.hm) === null || num(G.v) === null) { toast("Hour meter dan tegangan wajib diisi"); return; }
    var t = GS && GS.terakhir;
    if (t && t.hm !== "" && num(G.hm) < Number(t.hm)) { toast("Hour meter lebih kecil dari catatan terakhir (" + fmt(t.hm) + "). Periksa lagi.", 5000); return; }
    var w = [], cek = function (k, nama, lo, hi, sat) { var n = num(G[k]); if (n != null && !isNaN(n) && (n < lo || n > hi)) w.push(nama + " " + fmt(n) + " " + sat + " di luar batas wajar " + fmt(lo) + "–" + fmt(hi) + " " + sat); };
    cek("v", "Tegangan", 342, 420, "V"); cek("hz", "Frekuensi", 49.5, 50.5, "Hz"); cek("rpm", "Putaran", 1425, 1575, "rpm"); cek("temp", "Suhu", 0, 95, "°C"); cek("tek", "Tekanan oli", 1, 7, "kg/cm²");
    if (w.length && !kirimGenset.ok) {
      sheet("<h2>Periksa dulu</h2><div class='note wr'><ul>" + w.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>Bila angka sudah benar, tulis kondisinya di keterangan.</div>" +
        '<div class="row" style="margin-top:14px"><button class="btn sec" id="gBatal">Periksa lagi</button><button class="btn" id="gYakin">Tetap kirim</button></div>');
      $("#gBatal").onclick = tutupSheet; $("#gYakin").onclick = function () { if ((G.ket || "").trim().length < 5) { toast("Tulis kondisinya di keterangan dulu"); tutupSheet(); return; } tutupSheet(); kirimGenset.ok = true; kirimGenset(); };
      return;
    }
    kirimGenset.ok = false;
    var data = {}; Object.keys(G).forEach(function (k) { data[k] = G[k]; });
    kirim({ aksi: "kirim_genset", data: data }, "Genset " + G.lokasi + " " + dua(G.jam) + ".00").then(function (j) {
      if (!j.ok) { toast("Ditolak: " + j.err, 5000); return; }
      toast(j.antre ? "Tidak ada sinyal. Tersimpan di HP, dikirim otomatis nanti." : "Catatan genset terkirim", 3500);
      GF.forEach(function (x) { if (x[0] !== "hm") G[x[0]] = ""; }); G.jam = (G.jam + 1) % 24; if (G.jam === 7) { var tt = new Date(G.tanggal + "T00:00:00"); tt.setDate(tt.getDate() + 1); G.tanggal = isoTgl(tt); } G.ket = ""; simpan("ops_draf_genset", G); gambarGenset(); muatGenset();
    });
  }

  // ---------- verifikasi harian (koordinator / pengawas) ----------
  var VU = [["intake", "Intake"], ["bgt", "BGT 1"], ["genset", "Genset"]];
  function verif() {
    if (!JAD || Date.now() - JAD.t > 30 * 6e4) muatJadwal(function () { if ($("#vRing")) ringVerif(); });
    var d = new Date(); d.setDate(d.getDate() - 1);
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>Verifikasi Harian</h2>' +
      '<div class="card"><p class="muted" style="margin-bottom:10px">Pengganti paraf koordinator di form kertas. Periksa jam yang terisi dan hasil cek otomatis, lalu setujui atau beri catatan perbaikan.</p>' +
      '<div class="grid"><label class="f">Logsheet<select id="vUnit">' + VU.map(function (x) { return '<option value="' + x[0] + '">' + x[1] + "</option>"; }).join("") + "</select></label>" +
      '<label class="f">Tanggal laporan<input type="date" id="vTgl" value="' + isoTgl(d) + '"></label></div><div id="vRing" style="margin-top:12px"></div></div>' +
      '<div class="card"><h3>' + I.check + ' Keputusan</h3><div class="seg" id="vSt"><button class="on" data-v="Disetujui">Disetujui</button><button data-v="Perlu perbaikan">Perlu perbaikan</button></div>' +
      '<label class="f" style="margin-top:10px">Catatan<textarea id="vCat" placeholder="Misal: jam 02.00 belum terisi, arus pompa 3 perlu dicek"></textarea></label></div>' +
      '<div class="card"><h3>Riwayat verifikasi</h3><div id="vRiw" class="muted">Memuat…</div></div>' +
      '<div class="bar"><div class="in"><button class="btn" data-act="kirimVerif">Simpan verifikasi</button></div></div>';
    $("#vSt").onclick = function (e) { var b = e.target.closest("button"); if (!b) return; e.stopPropagation(); this.querySelectorAll("button").forEach(function (x) { x.classList.toggle("on", x === b); }); };
    $("#vUnit").onchange = $("#vTgl").onchange = ringVerif;
    ringVerif(); riwVerif();
  }
  function ringVerif() {
    var u = $("#vUnit").value, t = $("#vTgl").value, box = $("#vRing"); box.innerHTML = '<span class="muted">Memeriksa…</span>';
    var q = u === "genset" ? { aksi: "status_genset", tanggal: t, lokasi: "BGT 1" } : { aksi: "status_" + u, tanggal: t };
    panggil(q).then(function (j) {
      if (!j.ok) { box.innerHTML = '<div class="note er">' + esc(j.err) + "</div>"; return; }
      var n = (j.terisi || []).length;
      if (u === "genset") { box.innerHTML = '<div class="kpi"><div><small>Jam genset tercatat (BGT 1)</small><b>' + n + "</b></div><div><small>Hour meter terakhir</small><b>" + (j.terakhir ? fmt(j.terakhir.hm) : "–") + "</b></div></div>"; return; }
      var ok = (j.terisi || []).filter(function (x) { return x.cekStan === "OK" && x.cekArus === "OK"; }).length, kosong = 24 - n;
      var isi = {}, uu = UNITS[u], grp = {}; (j.terisi || []).forEach(function (x) { isi[x.jam] = 1; });
      for (var q = 0; q < 24; q++) { var hh = (q + uu.jamMulai) % 24; if (isi[hh]) continue; var pp = petugas(u, t, hh).join(", ") || "tanpa jadwal"; (grp[pp] = grp[pp] || []).push(dua(hh)); }
      var ops = Array.from(new Set((j.terisi || []).map(function (x) { return x.operator; }).filter(Boolean)));
      box.innerHTML = '<div class="kpi k3"><div><small>Jam terisi</small><b>' + n + '/24</b></div><div><small>Lolos cek otomatis</small><b>' + ok + "</b></div><div><small>Belum terisi</small><b class=\"" + (kosong ? "w" : "") + '">' + kosong + "</b></div></div>" +
        (ops.length ? '<p class="muted">Operator: ' + esc(ops.join(", ")) + "</p>" : "") +
        (kosong ? '<div class="note wr" style="margin-top:8px"><b>Jam kosong menurut petugas terjadwal:</b><ul style="margin:4px 0 0 18px">' + Object.keys(grp).map(function (k) { return "<li>" + esc(k) + ": " + grp[k].map(function (x) { return x + ".00"; }).join(", ") + "</li>"; }).join("") + "</ul></div>" : "");
    }).catch(function () { box.innerHTML = '<div class="note er">Perlu internet.</div>'; });
  }
  function riwVerif() {
    panggil({ aksi: "status_verif" }).then(function (j) {
      var e = $("#vRiw"); if (!e) return;
      if (!j.ok) { e.innerHTML = esc(j.err); return; }
      var L = (j.daftar || []).slice(-8).reverse();
      e.innerHTML = L.length ? '<table class="anl"><tr><th>Tanggal</th><th>Logsheet</th><th>Status</th><th>Oleh</th></tr>' + L.map(function (x) {
        return "<tr><td>" + tglIndo(x.tanggal) + "</td><td>" + esc(x.unit) + '</td><td><span class="pill ' + (x.status === "Disetujui" ? "ok" : "wr") + '">' + esc(x.status) + "</span></td><td>" + esc(x.nama) + "</td></tr>"; }).join("") + "</table>" : "Belum ada verifikasi.";
    }).catch(function () {});
  }
  function kirimVerif() {
    var on = $("#vSt .on"), u = $("#vUnit");
    var data = { tanggal: $("#vTgl").value, unit: u.options[u.selectedIndex].text, status: on ? on.dataset.v : "Disetujui", catatan: $("#vCat").value.trim() };
    if (data.status === "Perlu perbaikan" && data.catatan.length < 5) { toast("Tuliskan catatan perbaikan"); return; }
    kirim({ aksi: "verifikasi", data: data }, "Verifikasi " + data.unit).then(function (j) {
      if (!j.ok) { toast("Ditolak: " + j.err, 5000); return; }
      toast(j.antre ? "Tersimpan di HP, dikirim otomatis nanti." : "Verifikasi tersimpan", 3000); $("#vCat").value = ""; riwVerif();
    });
  }

  // ---------- form harian: tampilan sama dengan form kertas FM.08-TRS-01 / FM.08-TRS-12 ----------
  var FMDOK = { intake: ["FM.08-TRS-01", "LAPORAN HARIAN OPERASIONAL POMPA INTAKE MANDI KAPAU (INTAKE BENDUNG)"], bgt: ["FM.08-TRS-12", "LAPORAN HARIAN OPERASIONAL POMPA BGT 1"] };
  function formHarian() {
    var d = new Date(), akun = ambil("ops_akun", null) || {}, u = /bgt/i.test(akun.lokasi || "") && !/intake/i.test(akun.lokasi || "") ? "bgt" : "intake";
    d.setHours(d.getHours() - 7);
    app.innerHTML = '<button class="back noprint" data-act="beranda">‹ Beranda</button><h2 class="noprint">Form Harian</h2>' +
      '<div class="card noprint"><div class="grid"><label class="f">Logsheet<select id="fhUnit"><option value="intake"' + (u === "intake" ? " selected" : "") + '>Intake</option><option value="bgt"' + (u === "bgt" ? " selected" : "") + '>BGT 1</option></select></label>' +
      '<label class="f">Tanggal laporan<input type="date" id="fhTgl" value="' + isoTgl(d) + '"></label></div>' +
      '<div class="row" style="margin-top:10px"><button class="btn" data-act="fhMuat">Tampilkan</button><button class="btn sec" data-act="fhCetak" style="flex:0 0 34%">Cetak</button></div>' +
      '<p class="muted" style="margin-top:8px">Susunan kolom sama dengan form kertas. Geser tabel ke samping di HP. Untuk arsip, pilih Cetak lalu "Simpan sebagai PDF".</p></div><div id="fhOut"></div>';
    muatFormHarian();
  }
  function muatFormHarian() {
    var u = $("#fhUnit").value, t = $("#fhTgl").value, out = $("#fhOut"), Uu = UNITS[u];
    out.innerHTML = '<div class="card"><p class="muted">Memuat logsheet…</p></div>';
    Promise.all([panggil({ aksi: "data_harian", unit: u, tanggal: t, hari: 1 }), panggil({ aksi: "status_verif" }).catch(function () { return null; })]).then(function (x) {
      var j = x[0]; if (!j.ok) { out.innerHTML = '<div class="note er">' + esc(j.err) + "</div>"; return; }
      out.innerHTML = fmTabel(u, Uu, t, (j.baris || []).filter(function (r) { return r.tanggal === t; }), x[1] && x[1].ok ? x[1].daftar : []);
    }).catch(function () { out.innerHTML = '<div class="note er">Perlu internet.</div>'; });
  }
  function fmTabel(u, Uu, tgl, rows, verif) {
    var by = {}; rows.forEach(function (r) { by[Number(r.jam)] = r; });
    var jam = []; for (var q = 0; q < 24; q++) jam.push((q + Uu.jamMulai) % 24);
    var v = function (x, d) { return x === "" || x == null ? "" : fmt(d != null ? Math.round(Number(x) * Math.pow(10, d)) / Math.pow(10, d) : x); };
    var ek = u === "intake" ? [["tekJar", "TEKANAN JARINGAN", "(Kg/cm²)"]] : [["level", "LEVEL RESERVOIR", ""], ["debit", "DEBIT PEMATANG", "(L/dtk) otomatis"]];
    var H1 = '<tr><th rowspan="3">JAM</th><th colspan="3">' + esc(Uu.pln.toUpperCase()) + '</th><th colspan="4">PANEL UTAMA</th>';
    for (var i = 0; i < Uu.np; i++) H1 += '<th colspan="4">' + (u === "intake" ? "POMPA AIR BAKU (Intake) " : "POMPA BGT ") + (i + 1) + "</th>";
    H1 += ek.map(function (e) { return '<th rowspan="2">' + e[1] + "</th>"; }).join("") + '<th rowspan="3">OPERATOR / CATATAN</th></tr>';
    var H2 = "<tr><th>LWBP</th><th>WBP</th><th>KVARH</th><th>TEG</th><th>ARUS</th><th>FREQ</th><th>COSφ</th>";
    for (i = 0; i < Uu.np; i++) H2 += "<th>TEKANAN</th><th>TEG</th><th>ARUS</th><th>FREQ</th>";
    H2 += "</tr><tr><th>STAN</th><th>STAN</th><th>STAN</th><th>(Volt)</th><th>(Amp)</th><th>(Hz)</th><th></th>";
    for (i = 0; i < Uu.np; i++) H2 += "<th>(Kg/cm²)</th><th>(Volt)</th><th>(Amp)</th><th>(Hz)</th>";
    H2 += ek.map(function (e) { return "<th>" + e[2] + "</th>"; }).join("") + "</tr>";
    var body = jam.map(function (h) {
      var r = by[h]; if (!r) return '<tr class="kos"><td>' + dua(h) + ".00</td>" + '<td colspan="' + (7 + Uu.np * 4 + ek.length + 1) + '"></td></tr>';
      var c = "<tr><td>" + dua(h) + ".00</td><td>" + v(r.lwbp) + "</td><td>" + v(r.wbp) + "</td><td>" + v(r.kvarh) + "</td><td>" + v(r.v) + "</td><td>" + v(r.a) + "</td><td>" + v(r.hz) + "</td><td>" + v(r.cos) + "</td>";
      (r.pompa || []).forEach(function (p) { c += p.st === "ON" ? "<td>" + v(p.tek) + "</td><td>" + v(p.v) + "</td><td>" + v(p.a) + "</td><td>" + v(p.hz) + "</td>" : '<td colspan="4" class="st">' + esc(p.st || "–") + "</td>"; });
      c += ek.map(function (e) { return "<td>" + v(r[e[0]], 1) + "</td>"; }).join("") + '<td class="op">' + esc(r.operator || "") + (r.catatan ? "<small>" + esc(r.catatan) + "</small>" : "") + "</td></tr>";
      return c;
    }).join("");
    // baris JLH: pemakaian = stan akhir − stan awal; pompa = jumlah jam ON
    var isi = jam.map(function (h) { return by[h]; }).filter(Boolean), dS = function (k) { var a = isi.filter(function (r) { return r[k] !== "" && r[k] != null; }); return a.length > 1 ? v(Number(a[a.length - 1][k]) - Number(a[0][k]), 2) : ""; };
    var jl = '<tr class="jlh"><td>JLH</td><td>' + dS("lwbp") + "</td><td>" + dS("wbp") + "</td><td>" + dS("kvarh") + '</td><td colspan="4"></td>';
    for (i = 0; i < Uu.np; i++) { var n = isi.filter(function (r) { return r.pompa && r.pompa[i] && r.pompa[i].st === "ON"; }).length; jl += '<td colspan="4">' + n + " jam ON</td>"; }
    jl += '<td colspan="' + (ek.length + 1) + '">' + isi.length + "/24 jam terisi</td></tr>";
    // paraf: operator per shift + verifikasi koordinator
    var sh = { Pagi: {}, Siang: {}, Malam: {} }; isi.forEach(function (r) { if (r.operator) sh[shift(Number(r.jam))][r.operator] = 1; });
    var nmU = u === "intake" ? "Intake" : "BGT 1", vf = (verif || []).filter(function (x) { return x.tanggal === tgl && String(x.unit).indexOf(nmU) >= 0; }).pop();
    var paraf = '<div class="fmttd"><div><b>OPERATOR ' + (u === "intake" ? "INTAKE AIR BAKU" : "BGT 1") + "</b>" + ["Pagi", "Siang", "Malam"].map(function (k) { var n = Object.keys(sh[k]); return "<p>Shift " + k.toLowerCase() + ": " + (n.length ? n.map(esc).join(", ") + ' <span class="ok">✓ via aplikasi</span>' : '<span class="kosong">–</span>') + "</p>"; }).join("") + "</div>" +
      "<div><b>KOORDINATOR TRANSMISI AIR BAKU</b>" + (vf ? "<p>" + esc(vf.nama) + ' <span class="' + (vf.status === "Disetujui" ? "ok" : "wr") + '">' + esc(vf.status) + "</span></p>" + (vf.catatan ? "<p><small>" + esc(vf.catatan) + "</small></p>" : "") : '<p><span class="kosong">belum diverifikasi</span></p>') + "</div></div>";
    var hari = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"][new Date(tgl + "T00:00:00").getDay()];
    return '<div class="fm"><div class="fmhd"><div><small>FORMULIR · BLU Balai Pengelolaan Air Minum Banjarbakula Provinsi Kalimantan Selatan</small><b>' + FMDOK[u][1] + "</b><span>HARI/TANGGAL: " + hari + ", " + tglIndo(tgl) + '</span></div><div class="fmno">No.Dok. : ' + FMDOK[u][0] + "<br>Edisi : 1 · Revisi : 0<br>Sumber : aplikasi OPS Bakula</div></div>" +
      '<div class="fmwrap"><table class="fmt">' + H1 + H2 + body + jl + "</table></div>" + paraf + "</div>";
  }

  // ---------- promosi GeoSPAM ----------
  var GEOSPAM = "https://geospambakula.netlify.app/";
  function promoHtml() {
    return '<a class="promo" href="' + GEOSPAM + '" target="_blank" rel="noopener">' +
      '<img class="shot" src="geospam_promo.jpg" alt="Tampilan GeoSPAM Bakula" loading="lazy">' +
      '<span class="pt"><img src="/GeoSPAM_Bakula_logo.png" alt="GeoSPAM Bakula" class="lg">' +
      '<span><b>Pantau jaringan di GeoSPAM Bakula</b><small>Peta pipa, muka air bendung, debit live, dan peringatan dalam satu layar. Data logsheet Anda ikut dianalisa di sana.</small></span>' +
      '<span class="go">Buka peta ›</span></span></a>';
  }

  // ---------- analisa harian: korelasi logsheet dengan data server ----------
  var OP_RANGE = "https://geospambanjarbakula.netlify.app/.netlify/functions/onpoint?mode=range";
  var PRASED = 60;   // estimasi debit prasedimentasi PTAM Intan Banjar (L/dtk), belum ada flowmeter
  var A = ambil("ops_anl", { unit: "intake", tanggal: "" });
  function tglTambah(s, n) { var d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function wita(tgl, jam, jm) { return Date.parse((jam < jm ? tglTambah(tgl, 1) : tgl) + "T" + dua(jam) + ":00:00+08:00"); }
  function rata(a) { a = a.filter(function (x) { return x != null && !isNaN(x); }); return a.length ? a.reduce(function (p, q) { return p + q; }, 0) / a.length : null; }
  function pearson(x, y) {
    var xs = [], ys = []; x.forEach(function (v, i) { if (v != null && y[i] != null && !isNaN(v) && !isNaN(y[i])) { xs.push(v); ys.push(y[i]); } });
    if (xs.length < 5) return null;
    var mx = rata(xs), my = rata(ys), a = 0, b = 0, c = 0;
    for (var i = 0; i < xs.length; i++) { a += (xs[i] - mx) * (ys[i] - my); b += Math.pow(xs[i] - mx, 2); c += Math.pow(ys[i] - my, 2); }
    return b && c ? a / Math.sqrt(b * c) : null;
  }
  function f1(x, d) { return x == null || isNaN(x) ? "–" : Number(x).toLocaleString("id-ID", { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }); }
  function kataR(r) { if (r == null) return "data kurang"; var a = Math.abs(r); return (a >= 0.7 ? "kuat" : a >= 0.4 ? "sedang" : "lemah") + (r < 0 ? " (berlawanan)" : ""); }

  function analisa() {
    if (!A.tanggal) { var d = new Date(); d.setDate(d.getDate() - 1); A.tanggal = isoTgl(d); }
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>Analisa Harian</h2>' +
      '<div class="card"><div class="grid"><label class="f">Unit<select id="aUnit"><option value="intake"' + (A.unit === "intake" ? " selected" : "") + '>Intake</option><option value="bgt"' + (A.unit === "bgt" ? " selected" : "") + '>BGT 1</option></select></label>' +
      '<label class="f">Tanggal laporan<input type="date" id="aTgl" value="' + A.tanggal + '"></label></div>' +
      '<button class="btn" data-act="anlMuat" style="margin-top:10px">Tampilkan analisa</button>' +
      '<p class="muted" style="margin-top:8px">Logsheet operator dicocokkan dengan logger Onpoint (DN900 & Pematang) dan AWLR bendung untuk hari laporan yang dipilih, dibandingkan dengan 6 hari sebelumnya.</p></div>' +
      '<div id="anlOut"></div>' + promoHtml();
  }
  function muatAnalisa() {
    A.unit = $("#aUnit").value; A.tanggal = $("#aTgl").value; simpan("ops_anl", A);
    var out = $("#anlOut"); out.innerHTML = '<div class="card"><p class="muted">Memuat logsheet dan data server…</p></div>';
    if (!navigator.onLine) { out.innerHTML = '<div class="note er">Analisa perlu internet.</div>'; return; }
    var Uu = UNITS[A.unit], t0 = tglTambah(A.tanggal, -6), t1 = tglTambah(A.tanggal, 1);
    var pLog = panggil({ aksi: "data_harian", unit: A.unit, tanggal: A.tanggal, hari: 7 });
    var pOp = fetch(OP_RANGE + "&from=" + t0 + "&to=" + t1).then(function (r) { return r.json(); }).catch(function () { return null; });
    var pAw = A.unit !== "intake" ? Promise.resolve(null) : fetch("/api/awlr/GetDataGrafikAwlr", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ deviceId: "HGT1486", startDate: t0, endDate: t1 }) }).then(function (r) { return r.json(); }).catch(function () { return null; });
    Promise.all([pLog, pOp, pAw]).then(function (x) {
      if (!x[0] || !x[0].ok) { out.innerHTML = '<div class="note er">' + esc((x[0] && x[0].err) || "Logsheet tidak terbaca") + "</div>"; return; }
      out.innerHTML = tampilAnalisa(Uu, x[0], x[1], x[2]);
    }).catch(function (e) { out.innerHTML = '<div class="note er">Gagal memuat: ' + esc(e.message || e) + "</div>"; });
  }
  // deret per jam dari data server
  function deretServer(op, aw) {
    var S = { dn900: {}, pematang: {}, awlr: {} };
    ((op && op.rows) || []).forEach(function (r) {
      var k = r[1]; if (k !== "dn900_flow" && k !== "pematang_flow") return;
      var j = Math.round(r[0] / 36e5) * 36e5, st = S[k.split("_")[0]]; (st[j] = st[j] || []).push(r[2]);
    });
    ((aw && aw.dataGrafik) || []).forEach(function (p) { if (p.value == null) return; var t = p.millis - 8 * 36e5, j = Math.round(t / 36e5) * 36e5; (S.awlr[j] = S.awlr[j] || []).push(+p.value); });
    return function (st, t) { var a = S[st][t]; return a ? rata(a) : null; };
  }
  function hitungHari(Uu, tgl, rows, srv, faktor) {
    var jm = Uu.jamMulai, H = [];
    for (var k = 0; k < 24; k++) {
      var jam = (k + jm) % 24, t = wita(tgl, jam, jm), r = null;
      rows.forEach(function (x) { if (x.tanggal === tgl && Number(x.jam) === jam) r = x; });
      var dn = srv("dn900", t), pm = srv("pematang", t);
      var Q = Uu.kode === "intake" ? (dn != null && pm != null ? dn + pm + PRASED : null) : pm;
      var on = r ? r.pompa.filter(function (p) { return p.st === "ON"; }).length : null;
      var arus = r ? r.pompa.reduce(function (a, p) { return a + (p.st === "ON" && p.a !== "" ? Number(p.a) : 0); }, 0) : null;
      var kw = r && r.v !== "" && r.a !== "" && r.cos !== "" ? Math.sqrt(3) * Number(r.v) * Number(r.a) * Number(r.cos) / 1000 : null;
      H.push({ jam: jam, t: t, r: r, Q: Q, dn: dn, pm: pm, on: on, arus: arus, kw: kw, aw: srv("awlr", t),
        lvl: r && r.level !== "" && r.level != null ? Number(r.level) : null, man: r && r.debit !== "" && r.debit != null ? Number(r.debit) : null,
        oto: r && r.oto ? (Uu.kode === "intake" ? r.oto.dn900 : r.oto.pematang) : null });
    }
    var isi = H.filter(function (h) { return h.r; }), qq = H.filter(function (h) { return h.Q != null; });
    var per = isi.filter(function (h) { return h.on > 0 && h.Q != null; }).map(function (h) { return h.Q / h.on; });
    var pw = rata(isi.map(function (h) { return h.kw; }));
    var vol = qq.length >= 20 ? rata(qq.map(function (h) { return h.Q; })) * 86.4 : null;   // m³/hari
    var pomp = []; for (var i = 0; i < Uu.np; i++) {
      var on = isi.filter(function (h) { return h.r.pompa[i].st === "ON"; });
      pomp.push({ jam: on.length, arus: rata(on.map(function (h) { return Number(h.r.pompa[i].a); })), tek: rata(on.map(function (h) { return Number(h.r.pompa[i].tek); })),
        rusak: isi.filter(function (h) { return h.r.pompa[i].st === "RUSAK"; }).length });
    }
    var st = isi.map(function (h) { return Number(h.r.lwbp) + Number(h.r.wbp); }).filter(function (x) { return !isNaN(x); });
    return { tgl: tgl, H: H, nIsi: isi.length, nSrv: qq.length, pompa: pomp, Qrata: rata(qq.map(function (h) { return h.Q; })), perPompa: rata(per),
      onRata: rata(isi.map(function (h) { return h.on; })), kwRata: pw, kwh: pw != null ? pw * 24 : null, vol: vol, sek: pw != null && vol ? pw * 24 / vol : null,
      kwhMeter: st.length >= 2 ? (st[st.length - 1] - st[0]) * (Number(faktor) || 1) : null,
      rOn: pearson(isi.map(function (h) { return h.on; }), isi.map(function (h) { return h.Q; })),
      rArus: pearson(isi.map(function (h) { return h.arus; }), isi.map(function (h) { return h.Q; })),
      rAw: pearson(H.map(function (h) { return h.aw; }), H.map(function (h) { return h.on > 0 && h.Q != null ? h.Q / h.on : null; })),
      rLvl: pearson(H.map(function (h) { return h.lvl; }), H.map(function (h) { return h.Q; })),
      aw: rata(H.map(function (h) { return h.aw; })),
      lvl0: (isi.find(function (h) { return h.lvl != null; }) || {}).lvl, lvl1: (isi.slice().reverse().find(function (h) { return h.lvl != null; }) || {}).lvl,
      selisihMan: rata(isi.filter(function (h) { return h.man != null && h.Q != null; }).map(function (h) { return h.man - (Uu.kode === "intake" ? h.dn : h.pm); })) };
  }
  function grafik(D, Uu) {
    var W = 320, Hh = 120, maxQ = Math.max.apply(null, D.H.map(function (h) { return h.Q || 0; }).concat([1])) * 1.1, bw = W / 24;
    var bars = D.H.map(function (h, i) { if (h.on == null) return '<rect x="' + (i * bw + 1) + '" y="' + (Hh - 4) + '" width="' + (bw - 2) + '" height="4" fill="#e9ecef"/>';
      var bh = h.on / Uu.np * (Hh - 20); return '<rect x="' + (i * bw + 1) + '" y="' + (Hh - bh) + '" width="' + (bw - 2) + '" height="' + bh + '" fill="#c5d8ec"/>'; }).join("");
    var pts = D.H.map(function (h, i) { return h.Q == null ? null : [(i + 0.5) * bw, Hh - h.Q / maxQ * (Hh - 10)]; });
    var d = "", nyala = false; pts.forEach(function (p) { if (!p) { nyala = false; return; } d += (nyala ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1); nyala = true; });
    var lab = [0, 6, 12, 18, 23].map(function (i) { return '<text x="' + ((i + 0.5) * bw) + '" y="' + (Hh + 12) + '" font-size="9" text-anchor="middle" fill="#6c7a89">' + dua(D.H[i].jam) + "</text>"; }).join("");
    return '<svg viewBox="0 0 ' + W + " " + (Hh + 16) + '" style="width:100%;height:auto;display:block">' + bars + '<path d="' + d + '" fill="none" stroke="#0c8599" stroke-width="2"/>' + lab + "</svg>" +
      '<div class="muted" style="font-size:11px"><span style="display:inline-block;width:10px;height:10px;background:#c5d8ec;margin-right:4px"></span>jumlah pompa ON (logsheet) · <span style="color:#0c8599;font-weight:700">—</span> ' +
      (Uu.kode === "intake" ? "debit keluar intake (DN900 + Pematang + prased ±" + PRASED + ")" : "debit Pematang (logger)") + "</div>";
  }
  function tampilAnalisa(Uu, L, op, aw) {
    var srv = deretServer(op, aw), hari = [];
    for (var k = 6; k >= 0; k--) hari.push(hitungHari(Uu, tglTambah(A.tanggal, -k), L.baris, srv, L.faktor));
    var D = hari[6], lalu = hari.slice(0, 6).filter(function (h) { return h.nIsi >= 12; });
    var ref = function (f) { return rata(lalu.map(f)); };
    if (!D.nIsi) return '<div class="note wr">Belum ada logsheet ' + Uu.pendek + " untuk " + tglIndo(A.tanggal) + ".</div>";
    var b = [], warn = function (t) { b.push('<li class="w">' + t + "</li>"); }, ok = function (t) { b.push("<li>" + t + "</li>"); };
    if (D.nIsi < 24) warn("Logsheet baru " + D.nIsi + " dari 24 jam. Analisa bisa bergeser bila jam yang kosong diisi.");
    if (D.nSrv < 20) warn("Data logger server hanya " + D.nSrv + " jam pada hari ini; angka debit dan volume kurang lengkap.");
    var pRef = ref(function (h) { return h.perPompa; });
    if (D.perPompa != null && pRef) { var dp = (D.perPompa - pRef) / pRef * 100;
      (Math.abs(dp) >= 8 ? warn : ok)("Debit per pompa ON " + f1(D.perPompa) + " L/dtk, " + (dp >= 0 ? "naik " : "turun ") + f1(Math.abs(dp), 1) + "% dari rata-rata 6 hari (" + f1(pRef) + " L/dtk)" +
        (dp <= -8 ? ". Periksa saringan/impeller, katup, atau kebocoran pipa." : "."));
    } else if (D.perPompa != null) ok("Debit per pompa ON ±" + f1(D.perPompa) + " L/dtk.");
    D.pompa.forEach(function (p, i) {
      if (!p.jam) return;
      var r7 = rata(lalu.map(function (h) { return h.pompa[i].arus; }));
      if (p.arus != null && r7) { var da = (p.arus - r7) / r7 * 100; if (Math.abs(da) >= 10) warn("Arus " + Uu.label.toLowerCase() + " " + (i + 1) + " rata-rata " + f1(p.arus) + " A, " + (da > 0 ? "naik " : "turun ") + f1(Math.abs(da)) + "% dari biasanya (" + f1(r7) + " A). " + (da > 0 ? "Bisa tanda beban berlebih, bantalan aus, atau tegangan turun." : "Bisa tanda pompa bekerja tanpa beban penuh (udara masuk, saringan tersumbat).")); }
      if (L.batas && p.arus != null && (p.arus < L.batas.arusMin || p.arus > L.batas.arusMax)) warn("Arus pompa " + (i + 1) + " di luar batas " + L.batas.arusMin + "–" + L.batas.arusMax + " A.");
      if (p.rusak) warn("Pompa " + (i + 1) + " tercatat RUSAK " + p.rusak + " jam.");
    });
    if (D.rOn != null) (Math.abs(D.rOn) >= 0.4 || D.onRata === Math.round(D.onRata) ? ok : warn)("Korelasi jumlah pompa ON dengan debit: r = " + f1(D.rOn, 2) + " (" + kataR(D.rOn) + ")" +
      (Math.abs(D.rOn) < 0.4 ? ". Perubahan pompa tidak terlihat di debit; cek jam pergantian pompa atau keandalan pencatatan." : "."));
    var sRef = ref(function (h) { return h.sek; });
    if (D.sek != null) (sRef && D.sek > sRef * 1.1 ? warn : ok)("Energi spesifik ±" + f1(D.sek, 3) + " kWh/m³ (dari daya panel)" + (sRef ? ", biasanya " + f1(sRef, 3) + " kWh/m³" : "") + (sRef && D.sek > sRef * 1.1 ? ". Boros energi: periksa efisiensi pompa dan cos φ." : "."));
    if (Uu.kode === "intake" && D.aw != null) ok("Muka air bendung rata-rata " + f1(D.aw, 2) + " m; hubungan dengan debit per pompa r = " + f1(D.rAw, 2) + " (" + kataR(D.rAw) + ").");
    if (Uu.kode === "bgt" && D.lvl0 != null) ok("Level reservoir " + f1(D.lvl0) + " → " + f1(D.lvl1) + (D.rLvl != null ? "; hubungan level dengan debit Pematang r = " + f1(D.rLvl, 2) + " (" + kataR(D.rLvl) + ")" : "") + ".");
    if (D.selisihMan != null && Math.abs(D.selisihMan) > 10) warn("Debit yang dicatat manual berbeda rata-rata " + f1(D.selisihMan) + " L/dtk dari logger. Pastikan pembacaan di alat yang sama.");
    if (D.kwhMeter != null && D.kwh && (L.faktor == 1 || L.faktor === "") && D.kwhMeter < D.kwh / 50) warn("Selisih stan meter kWh jauh lebih kecil dari energi panel. Isi faktor kali meter di tab Daftar sheet logsheet.");

    var kpi = [["Jam tercatat", D.nIsi + "/24"], ["Pompa ON rata-rata", f1(D.onRata, 1)], [Uu.kode === "intake" ? "Debit keluar intake" : "Debit Pematang", f1(D.Qrata) + " L/dtk"],
      ["Debit per pompa", f1(D.perPompa) + " L/dtk"], ["Volume", f1(D.vol) + " m³"], ["Energi (panel)", f1(D.kwh) + " kWh"], ["Energi spesifik", f1(D.sek, 3) + " kWh/m³"],
      [Uu.kode === "intake" ? "Muka air bendung" : "Level reservoir", Uu.kode === "intake" ? f1(D.aw, 2) + " m" : f1(D.lvl0) + " → " + f1(D.lvl1)]];
    var tab = '<table class="anl"><tr><th>Pompa</th><th>Jam ON</th><th>Arus (A)</th><th>Biasanya</th><th>Tekanan</th></tr>' + D.pompa.map(function (p, i) {
      var r7 = rata(lalu.map(function (h) { return h.pompa[i].arus; }));
      return "<tr><td>" + (i + 1) + "</td><td>" + p.jam + "</td><td>" + f1(p.arus) + "</td><td>" + f1(r7) + "</td><td>" + f1(p.tek, 1) + "</td></tr>"; }).join("") + "</table>";
    var tren = '<table class="anl"><tr><th>Tanggal</th><th>Jam</th><th>Pompa ON</th><th>Debit/pompa</th><th>kWh/m³</th></tr>' + hari.slice().reverse().map(function (h) {
      return "<tr" + (h.tgl === A.tanggal ? ' class="hl"' : "") + "><td>" + tglIndo(h.tgl).replace(/ \d{4}$/, "") + "</td><td>" + h.nIsi + "</td><td>" + f1(h.onRata, 1) + "</td><td>" + f1(h.perPompa) + "</td><td>" + f1(h.sek, 3) + "</td></tr>"; }).join("") + "</table>";
    return '<div class="card"><h3>📊 ' + Uu.pendek + " · " + tglIndo(A.tanggal) + '</h3><div class="kpi">' + kpi.map(function (k) { return "<div><small>" + k[0] + "</small><b>" + k[1] + "</b></div>"; }).join("") + "</div>" + grafik(D, Uu) + "</div>" +
      '<div class="card"><h3>Artinya</h3><ul class="anlb">' + b.join("") + "</ul></div>" +
      '<div class="card"><h3>Kondisi pompa</h3>' + tab + "</div>" +
      '<div class="card"><h3>Tren 7 hari</h3>' + tren + '<p class="muted" style="margin-top:6px">Debit dari logger Onpoint' + (Uu.kode === "intake" ? " ditambah estimasi prased ±" + PRASED + " L/dtk (belum ada flowmeter)" : "") +
      ". Energi dihitung dari tegangan × arus × cos φ panel utama; volume dari debit rata-rata. Angka ini estimasi untuk pemantauan, bukan angka resmi.</p></div>";
  }

  // ---------- mulai ----------
  net();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(function () {});
  beranda();
})();
