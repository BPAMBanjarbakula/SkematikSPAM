// OPS Bakula – aplikasi logsheet operator (Intake Mandi Kapau & BGT) + analisa harian
// Data dikirim ke /api/ops (Netlify) → Apps Script → Google Sheet "Logsheet Operasional Intake dan BGT".
// Bila sinyal hilang, kiriman disimpan di antrean HP dan dikirim otomatis saat sinyal kembali.
(function () {
  // ---- KEMBALI: usap dari tepi kiri (iPhone & Android) + tombol/gerakan back bawaan Android ----
  // Setiap layar yang punya tombol "‹ …" (.back) dicatat di riwayat; back = menekan tombol itu.
  (function () {
    var abaikan = false, ap = function () { return document.getElementById("app"); };
    var adaBack = function () { var b = document.querySelector("#app .back"); return b && b.offsetParent !== null ? b : null; };
    function sinkron() {
      var st = history.state && history.state.ops;
      if (adaBack() && !st) history.pushState({ ops: 1 }, "");
      else if (!adaBack() && st) { abaikan = true; history.back(); }
    }
    window.addEventListener("popstate", function () {
      if (abaikan) { abaikan = false; return; }
      var b = adaBack(); if (b) b.click();
      setTimeout(sinkron, 0);
    });
    var mo = new MutationObserver(function () { clearTimeout(mo.t); mo.t = setTimeout(sinkron, 30); });
    document.addEventListener("DOMContentLoaded", function () { if (ap()) mo.observe(ap(), { childList: true }); sinkron(); });
    if (ap()) mo.observe(ap(), { childList: true });

    // gerakan usap dari tepi kiri ke kanan
    var mandiri = window.navigator.standalone || (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || /; wv\)|TWA/i.test(navigator.userAgent) || document.referrer.indexOf("android-app://") === 0;
    var iosSafari = /iPhone|iPad|iPod/.test(navigator.userAgent) && !window.navigator.standalone;
    if (iosSafari) return;   // Safari biasa sudah punya usap-kembali bawaan
    var x0 = 0, y0 = 0, aktif = false, ind = null, TEPI = 28, AMBANG = 70;
    function panah() { if (!ind) { ind = document.createElement("div"); ind.className = "swb"; ind.innerHTML = "‹"; document.body.appendChild(ind); } return ind; }
    document.addEventListener("touchstart", function (e) {
      aktif = false; if (e.touches.length !== 1 || !adaBack()) return;
      var t = e.touches[0]; if (t.clientX > TEPI) return; x0 = t.clientX; y0 = t.clientY; aktif = true;
    }, { passive: true });
    document.addEventListener("touchmove", function (e) {
      if (!aktif) return; var t = e.touches[0], dx = t.clientX - x0, dy = Math.abs(t.clientY - y0);
      if (dy > 40 && dy > dx) { aktif = false; if (ind) ind.style.opacity = 0; return; }
      if (dx > 0) { if (e.cancelable) e.preventDefault(); var i = panah(), k = Math.min(dx, 120); i.style.transform = "translate(" + (k - 44) + "px," + (t.clientY - 22) + "px)"; i.style.opacity = Math.min(1, dx / AMBANG); i.classList.toggle("siap", dx >= AMBANG); }
    }, { passive: false });
    document.addEventListener("touchend", function (e) {
      if (!aktif) return; aktif = false; var dx = (e.changedTouches[0] || {}).clientX - x0;
      if (ind) { ind.style.opacity = 0; ind.classList.remove("siap"); }
      if (dx >= AMBANG) { if (navigator.vibrate) try { navigator.vibrate(8); } catch (x) {} if (history.state && history.state.ops) history.back(); else { var b = adaBack(); if (b) b.click(); } }
    });
    document.addEventListener("touchcancel", function () { aktif = false; if (ind) ind.style.opacity = 0; });
  })();
  // iPhone lama (sebelum iOS 13) & mode layar penuh: blok zoom ketuk-dua-kali dan cubit
  (function () {
    ["gesturestart", "gesturechange"].forEach(function (n) { document.addEventListener(n, function (e) { e.preventDefault(); }, { passive: false }); });
    if (window.CSS && CSS.supports && CSS.supports("touch-action", "manipulation")) return;   // iOS 13+: cukup CSS, ketukan cepat tetap jalan
    var akhir = 0;
    document.addEventListener("touchend", function (e) { var t = Date.now(); if (t - akhir < 320 && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || "")) e.preventDefault(); akhir = t; }, { passive: false });
  })();

  "use strict";
  var API = "/api/ops";
  // konfigurasi unit: kolom sheet ada di Apps Script (tools/apps-script/ops-logsheet.gs)
  var UNITS = {
    intake: { kode: "intake", judul: "Logsheet Intake Mandi Kapau", pendek: "Intake", pln: "PLN 1000 kVA", np: 4, jamMulai: 7, label: "Pompa air baku",
      ekstraJudul: "Jaringan", ekIc: "pipe", ekstra: [["tekJar", "Tekanan jaringan (kg/cm²)", ""]], otoDebit: true },
    darurat: { kode: "darurat", judul: "Logsheet Intake Darurat Saluran Irigasi", pendek: "Intake Darurat", pln: "PLN 1000 kVA", np: 4, jamMulai: 7, label: "Pompa intake darurat",
      ekstraJudul: "Jaringan", ekIc: "pipe", ekstra: [["tekJar", "Tekanan jaringan (kg/cm²)", ""], ["debit", "Debit (L/dtk)", "opsional · tidak ada di form kertas"]] },
    bgt: { kode: "bgt", judul: "Logsheet BGT 1", pendek: "BGT 1", pln: "PLN 500 kVA", np: 3, jamMulai: 8, label: "Pompa BGT",
      ekstraJudul: "Reservoir", ekIc: "tank", ekstra: [["level", "Level reservoir", "angka pada papan/indikator level"]], otoPematang: true },
    ipa: { kode: "ipa", judul: "Logsheet IPA Pinus", pendek: "IPA", jamMulai: 8, np: 0 }
  };
  var U = UNITS.intake;
  var JAM_MULAI = U.jamMulai, URUT_JAM = [];
  function pakaiUnit(k) { U = UNITS[k]; JAM_MULAI = U.jamMulai; URUT_JAM = []; for (var h = 0; h < 24; h++) URUT_JAM.push((h + JAM_MULAI) % 24); }
  pakaiUnit("intake");
  var STATUS = ["ON", "OFF", "STANDBY", "RUSAK"];
  var ASET = [["INT-PLN", "Sambungan PLN 1000 kVA"], ["INT-PNL", "Panel utama"], ["INT-P1", "Pompa intake 1"], ["INT-P2", "Pompa intake 2"],
    ["INT-P3", "Pompa intake 3"], ["INT-P4", "Pompa intake 4"], ["INT-GEN", "Genset intake"], ["DAR-P", "Intake darurat · pompa"], ["DAR-GEN", "Intake darurat · genset"], ["TRS-PIPA", "Pipa transmisi · perpipaan/katup"], ["BGT1-PLN", "BGT 1 · sambungan PLN 500 kVA"], ["BGT1-PNL", "BGT 1 · panel utama"],
    ["BGT1-P1", "BGT 1 · pompa 1"], ["BGT1-P2", "BGT 1 · pompa 2"], ["BGT1-P3", "BGT 1 · pompa 3"], ["BGT1-RES", "BGT 1 · reservoir"], ["BGT1-GEN", "BGT 1 · genset 500 kVA"],
    ["BGT2-PNL", "BGT 2 · panel (belum operasi)"], ["BGT2-P", "BGT 2 · pompa (belum operasi)"], ["BGT2-GEN", "BGT 2 · genset (belum operasi)"], ["", "Lainnya / tidak spesifik"]];
  var JENIS = ["Trip pompa", "PLN padam", "Penggantian pompa", "Perbaikan / pemeliharaan", "Kebocoran pipa",
    "Gangguan panel / kelistrikan", "Kualitas air baku (keruh)", "Lainnya"];

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var app = $("#app");
  var simpan = function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  var ambil0 = function (k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  // Mode pratinjau: koordinator/pengawas melihat aplikasi sebagai operator tertentu (baca saja, tidak bisa mengirim)
  var PRT = ambil0("ops_pratinjau", null);
  var ambil = function (k, d) { var v = ambil0(k, d); if (k === "ops_akun" && v && PRT) return { pin: v.pin, nama: PRT.nama, lokasi: PRT.lokasi, peran: "Operator", asli: v.nama, pratinjau: 1 }; return v; };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var dua = function (n) { return ("0" + n).slice(-2); };
  // angka boleh ditulis 2729,80 · 2729.80 · 2.729,80 · 2,729.80 (pemisah terakhir = desimal; titik/koma lebih dari satu = pemisah ribuan)
  var normAngka = function (s) { s = String(s).trim().replace(/\s/g, ""); var c = s.lastIndexOf(","), d = s.lastIndexOf(".");
    if (c >= 0 && d >= 0) s = c > d ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
    else if (c >= 0) s = s.split(",").length > 2 ? s.replace(/,/g, "") : s.replace(",", ".");
    else if (d >= 0 && s.split(".").length > 2) s = s.replace(/\./g, "");
    return s; };
  var num = function (s) { if (s == null || String(s).trim() === "") return null; var n = Number(normAngka(s)); return isFinite(n) ? n : NaN; };
  var rapikanAngka = function (o) { for (var k in o) { var v = o[k]; if (typeof v === "string" && /^\s*-?[\d.,\s]+\s*$/.test(v) && /\d/.test(v)) { var n = num(v); if (n != null && !isNaN(n)) o[k] = String(n); } else if (v && typeof v === "object") rapikanAngka(v); } return o; };
  var fmt = function (n) { return n == null || n === "" ? "–" : String(n).replace(".", ","); };
  var uid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); };
  var isoTgl = function (d) { return d.getFullYear() + "-" + dua(d.getMonth() + 1) + "-" + dua(d.getDate()); };
  var tglLaporanSekarang = function () { var d = new Date(); if (d.getHours() < JAM_MULAI) d.setDate(d.getDate() - 1); return isoTgl(d); };
  var kunci = function (tgl, jam) { return Number(String(tgl).replace(/-/g, "")) * 100 + (jam < JAM_MULAI ? jam + 24 : jam); };
  function lamaSekali(t) { var d = new Date(), h = jamAbs(tglLaporanSekarang(), d.getHours()); return !t || !t.tanggal || h - jamAbs(t.tanggal, t.jam) > 48; }
  function hintLalu(t, k) { if (!t) return ""; return lamaSekali(t) ? "terakhir " + tglIndo(t.tanggal).replace(/ \d{4}$/, "") + " (lama)" : "lalu: " + fmt(t[k]); }
  var jamAbs = function (tgl, jam) { jam = Number(jam); return Math.round(new Date(String(tgl) + "T00:00:00").getTime() / 3600000) + (jam < JAM_MULAI ? jam + 24 : jam); };   // jam absolut, untuk selisih antar-pembacaan
  var shift = function (jam) { return jam >= 23 || jam < 7 ? "Malam" : jam >= 15 ? "Siang" : "Pagi"; };  // jadwal kerja operator: P 07–15, S 15–23, M 23–07
  var tglIndo = function (s) { var p = s.split("-"); var b = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]; return Number(p[2]) + " " + b[Number(p[1]) - 1] + " " + p[0]; };

  // ---------- umum ----------
  function toast(t, ms) { var e = $("#toast"); e.textContent = t; e.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(function () { e.classList.remove("on"); }, ms || 2800); }
  // galat tak terduga: tampilkan pesan yang bisa di-screenshot operator, supaya penyebab "tidak bisa diklik" bisa dilacak
  var UAV = (function () { var u = navigator.userAgent, m = /(Chrome|Version)\/(\d+)/.exec(u), b = /(SamsungBrowser|MiuiBrowser|HeyTapBrowser|VivoBrowser|UCBrowser|OPR|HuaweiBrowser|Firefox|CriOS)/.exec(u); return (b ? b[1] + " " : "") + (m ? m[1] + " " + m[2] : "") + (/wv\)/.test(u) ? " webview" : ""); })();
  function galat(x, di) { try { var m = String((x && (x.message || x)) || "galat"); toast("Gagal " + (di || "memproses") + ": " + m.slice(0, 90) + " · " + UAV + ". Kirim screenshot ini ke Koordinator; sementara coba buka lewat Google Chrome.", 10000); } catch (y) {} }
  // galat dari skrip sisipan browser HP (mis. WebViewJavascriptBridge) diabaikan; hanya galat dari file OPS yang ditampilkan
  window.addEventListener("error", function (ev) { try { var m = String((ev && ev.message) || ""), f = String((ev && ev.filename) || "");
    if (!m || /ResizeObserver|Script error|WebViewJavascriptBridge|JSBridge|__gCrWeb|webkit\.messageHandlers/i.test(m) || (f && f.indexOf(location.origin) !== 0)) return;
    galat(m + (f ? " @" + f.split("/").pop().split("?")[0] + ":" + (ev.lineno || "") : ""), "menjalankan aplikasi"); } catch (x) {} });
  function sheet(html) {
    $("#sheet").innerHTML = '<div class="in">' + html + "</div>"; $("#sheet").classList.add("on"); $("#ov").classList.add("on");
  }
  function tutupSheet() { $("#sheet").classList.remove("on"); $("#ov").classList.remove("on"); }
  $("#ov").onclick = tutupSheet;
  // ---------- sinyal: navigator.onLine sering tetap "online" walau sinyal Intake hilang/lemah, jadi dipakai juga hasil panggilan terakhir ----------
  var LEMAH = 0;   // waktu terakhir panggilan server gagal/timeout
  function adaSinyal() { return navigator.onLine && !(LEMAH && Date.now() - LEMAH < 90000); }
  function net() { var on = navigator.onLine, lm = on && !adaSinyal(); var e = $("#net"); if (!e) return; e.textContent = !on ? "● Offline" : lm ? "● Sinyal lemah" : "● Online"; e.classList.toggle("off", !on || lm); e.title = !on ? "Tidak ada sinyal: isian disimpan di HP" : lm ? "Sinyal lemah: isian disimpan di HP lalu dikirim otomatis" : "Online"; if (typeof perbaruiInfoAntrean === "function") perbaruiInfoAntrean(); }
  function fetchT(url, opt, ms) { opt = opt || {}; var ac = window.AbortController ? new AbortController() : null, t;
    if (ac) { opt.signal = ac.signal; t = setTimeout(function () { ac.abort(); }, ms || 15000); }
    return fetch(url, opt).then(function (r) { clearTimeout(t); if (LEMAH) { LEMAH = 0; net(); } return r; }, function (e) { clearTimeout(t); LEMAH = Date.now(); net(); throw e; }); }
  window.addEventListener("online", function () { LEMAH = 0; net(); kirimAntrean(); setTimeout(kirimAntreanFoto, 1500); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden) { kirimAntrean(); setTimeout(kirimAntreanFoto, 2000); } });
  window.addEventListener("offline", net);

  // gangguan sementara di server (bukan penolakan): kiriman tetap di antrean dan dicoba lagi
  function sementara(err) { return /^Server sibuk|Terlalu banyak PIN salah|Balasan Google Sheet|Gagal menghubungi Google|timed out|Service (invoked|Spreadsheets|error|unavailable)|server error|try again|kesalahan server|(Layanan|Service).*(waktu|habis|time)/i.test(String(err || "")); }
  function batas(p, ms) { var t; return Promise.race([p, new Promise(function (ok, no) { t = setTimeout(function () { no(new Error("waktu habis")); }, ms); })]).then(function (v) { clearTimeout(t); return v; }, function (e) { clearTimeout(t); throw e; }); }
  function panggil(data) {
    var akun = ambil("ops_akun", null);
    data.pin = data.pin || (akun && akun.pin);
    var ms = /^unggah/.test(data.aksi || "") ? 90000 : /^kirim|verif/.test(data.aksi || "") ? 25000 : 15000;
    var baca = /^(masuk|jadwal|status_|riwayat|daftar_|serah_terakhir|kepatuhan|data_harian)/.test(data.aksi || "");
    var sekali = function () {
      return batas(fetchT(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }, ms)
        .then(function (r) { if (r.status === 502 || r.status === 504) throw new Error("server " + r.status); return r.json(); }), ms + 5000);
    };
    // permintaan baca dicoba ulang sekali bila server Google sedang sibuk; kiriman masuk antrean
    return sekali().catch(function (e) { if (!baca || !/^server/.test(e.message || "")) throw e; return new Promise(function (ok) { setTimeout(ok, 1500); }).then(sekali); })
      .then(function (j) { var k = ambil("ops_akun", null); if (!j.ok && j.kode === "PIN" && data.aksi !== "masuk" && k && String(k.pin) === String(data.pin)) { keluar(true); } return j; });
  }

  // ---------- antrean offline ----------
  function antrean() { return ambil("ops_antrean", []); }
  // tiap kiriman menyimpan PIN & nama pengisinya, supaya tidak tercatat atas nama orang lain bila HP dipakai bergantian
  function masukAntrean(req, ket) {
    var a = ambil("ops_akun", null); if (!req.pin && a) req.pin = a.pin;
    var q = antrean(); q.push({ req: req, ket: ket, nama: a ? a.nama : "" }); simpan("ops_antrean", q);
    if (!antrean().some(function (x) { return x.req.id === req.id; })) return { ok: false, err: "Penyimpanan HP penuh, isian belum tersimpan. Jangan tutup layar ini; kosongkan ruang HP atau cari sinyal lalu tekan Kirim lagi." };
    return { ok: true, antre: true };
  }
  function gantiPinAntrean(lama, baru) { simpan("ops_antrean", antrean().map(function (x) { if (x.req.pin === lama) x.req.pin = baru; return x; })); }
  function kirimAntrean() {
    if (kirimAntrean.jalan || !navigator.onLine) return;
    var a = ambil("ops_akun", null), punyaSaya = function (x) { return !!(a && x.nama && x.nama === a.nama); };
    // PIN pengisi tidak berlaku lagi (tahan): tunggu sampai orang yang sama masuk dengan PIN barunya
    var item = antrean().filter(function (x) { return x.tahan ? punyaSaya(x) && a.pin !== x.req.pin : x.req.pin || a; })[0]; if (!item) return;
    if (punyaSaya(item)) item.req.pin = a.pin;
    kirimAntrean.jalan = true;
    panggil(item.req).then(function (j) {
      kirimAntrean.jalan = false;
      if (!j.ok && sementara(j.err)) return;   // server sibuk: tetap di antrean, dicoba lagi otomatis
      if (!j.ok && j.kode === "PIN" && item.nama) {
        simpan("ops_antrean", antrean().map(function (x) { if (x.req.id === item.req.id) x.tahan = 1; return x; })); perbaruiInfoAntrean(); return kirimAntrean();
      }
      simpan("ops_antrean", antrean().filter(function (x) { return x.req.id !== item.req.id; }));
      if (!j.ok) { var g = ambil("ops_gagal", []); g.push({ ket: item.ket, err: j.err, req: item.req, nama: item.nama }); simpan("ops_gagal", g); toast("Kiriman " + item.ket + " ditolak: " + j.err, 6000); }
      else toast("Terkirim dari antrean: " + item.ket);
      perbaruiInfoAntrean(); kirimAntrean();
    }).catch(function () { kirimAntrean.jalan = false; });
  }
  setInterval(kirimAntrean, 30000);
  function perbaruiInfoAntrean() { var e = $("#infoAntrean"); if (e) e.innerHTML = infoAntreanHtml(); }
  function infoAntreanHtml() {
    var th = antrean().filter(function (x) { return x.tahan; }), q = antrean().length - th.length + (ambil("ops_fotoq", 0) || 0), g = ambil("ops_gagal", []).length, s = "";
    if (!adaSinyal()) s += '<div class="note wr">📴 ' + (navigator.onLine ? "Sinyal lemah" : "Tidak ada sinyal") + '. Tetap isi logsheet dan form seperti biasa: semua tersimpan di HP dan terkirim otomatis begitu sinyal kembali.</div>';
    if (q) s += '<div class="note wr">⏳ ' + q + " kiriman menunggu sinyal. Akan terkirim otomatis.</div>";
    if (th.length) s += '<div class="note wr">🔑 ' + th.length + " kiriman menunggu " + esc(th.map(function (x) { return x.nama; }).filter(function (n, i, a) { return a.indexOf(n) === i; }).join(", ")) + " masuk lagi dengan PIN barunya. Data aman di HP ini.</div>";
    if (g) s += '<div class="note er">⚠ ' + g + ' kiriman ditolak server. <button class="btn sm sec" data-act="lihatGagal">Lihat</button></div>';
    return s;
  }
  function kirim(req, ket) {
    if (bacaSaja()) { toast(BACA_INFO, 4500); return Promise.resolve({ ok: false, err: BACA_INFO }); }
    if (PRT) { toast("Mode pratinjau: data tidak dikirim. Keluar dari pratinjau untuk mengisi sungguhan.", 4500); return Promise.resolve({ ok: false, err: "Mode pratinjau (lihat sebagai " + PRT.nama + "): data tidak dikirim." }); }
    req.id = req.id || uid();
    if (!adaSinyal()) { setTimeout(kirimAntrean, 20000); return Promise.resolve(masukAntrean(req, ket)); }
    return panggil(req).then(function (j) { return !j.ok && sementara(j.err) ? masukAntrean(req, ket) : j; }, function () { return masukAntrean(req, ket); });
  }

  // ---------- masuk ----------
  function layarMasuk() {
    $("#sub").textContent = "Logsheet operator SPAM";
    var pin = "";
    app.innerHTML = '<div class="card login">' + lgTema("ops-bakula-logo", "OPS Bakula", "lops") + '<h2 class="sr">OPS Bakula</h2><p class="muted">Logsheet & pemeliharaan operator SPAM Regional Banjarbakula</p><p class="lsub">Masukkan PIN Anda</p>' +
      '<div class="pin" id="dots"></div><div class="pad" id="pad"></div><p class="muted" id="pesan" style="margin-top:14px"></p></div>' +
      '<p class="muted" style="text-align:center">PIN diberikan oleh koordinator. Lupa PIN? Hubungi koordinator.</p>' + duoLogo() +
      '<div class="row" style="justify-content:center;gap:8px;margin-top:12px"><button class="btn sec sm" data-act="petunjuk">Petunjuk</button><button class="btn sec sm" data-act="unduh">Pasang di HP</button></div>';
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
      }).catch(function (e) { $("#pesan").textContent = /^server|waktu habis/.test((e && e.message) || "") ? "Server sedang sibuk. Tunggu sebentar lalu coba lagi." : "Tidak ada sinyal. Masuk pertama kali perlu internet."; pin = ""; gambar(); });
    }
  }
  function keluar(paksa) {
    localStorage.removeItem("ops_akun"); localStorage.removeItem("ops_pratinjau"); PRT = null;
    if (paksa) toast("PIN tidak berlaku lagi. Silakan masuk ulang.", 5000);
    layarMasuk();
  }

  // ---------- beranda ----------
  // ---------- data otomatis dari server (AWLR BWS & logger Onpoint) ----------
  var LIVE = ambil("ops_live", null);
  // Server Onpoint dicoba lebih dulu lewat dua jalur Netlify; bot Telegram (laporan per jam dari Onpoint) hanya cadangan
  var OP_FN = ["https://geospambanjarbakula.netlify.app/.netlify/functions/onpoint", "/.netlify/functions/onpoint"];
  function opGet(q, i) { i = i || 0;
    return fetchT(OP_FN[i] + "?" + q, { cache: "no-store" }, 12000).then(function (r) { return r.json(); }).then(function (j) { if (!j || j.error) throw new Error((j && j.error) || "kosong"); return j; })
      .catch(function (e) { if (i + 1 < OP_FN.length) return opGet(q, i + 1); throw e; }); }
  var OPST = ambil("ops_opst", { ok: null, t: 0, putus: 0 });
  function catatOp(ok) { var now = Date.now(); OPST = { ok: ok, t: now, putus: ok ? 0 : (OPST.putus || now) }; simpan("ops_opst", OPST); }
  function jamWita(ms) { var d = new Date(ms + 8 * 36e5); return dua(d.getUTCHours()) + "." + dua(d.getUTCMinutes()); }
  function muatLive(cb) {
    if (!adaSinyal() || (LIVE && Date.now() - LIVE.t < 5 * 6e4 && !muatLive.paksa)) { if (cb) cb(); return; }   // hemat: server Onpoint cukup ditanya tiap 5 menit
    var hari = new Date(Date.now() + 8 * 36e5).toISOString().slice(0, 10), L = { t: Date.now() };
    var a = opGet("mode=latest").then(function (j) { catatOp(true);
      (j.channels || []).forEach(function (c) {
        var lg = c.logger_id && c.logger_id[0], tt = c.last_date ? Date.parse(c.last_date.replace(" ", "T") + "Z") : null, v = parseFloat(c.last_value);
        if (c.name === "Flow" && lg === 2) { L.dn900 = v; L.tDn = tt; }
        if (c.name === "Flow" && lg === 1) { L.pematang = v; L.tPm = tt; }
      });
    }).catch(function () { catatOp(false); });
    var b = fetchT("/api/awlr/GetChartDataAwlr", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ deviceId: "HGT1486", selectedTime: "minute", filterDate: hari, stationType: "AWLR" }) })
      .then(function (r) { return r.json(); }).then(function (j) {
        var rows = (j.data || []).filter(function (x) { return x.waterLevel != null; }).sort(function (x, y) { return Date.parse(y.readingAtUtc) - Date.parse(x.readingAtUtc); });
        if (rows[0]) { L.awlr = +rows[0].waterLevel; L.tAw = Date.parse(rows[0].readingAtUtc); }
      }).catch(function () {});
    Promise.all([a, b]).then(function () {
      if (L.dn900 != null && L.pematang != null && Date.now() - Math.min(L.tDn, L.tPm) < 3 * 36e5) return;
      return teleData().then(function (j) { var st = j && j.stations; if (!st) return;   // cadangan: flowmeter dari bot Telegram
        [["dn900", "tDn", "sDn"], ["pematang", "tPm", "sPm"]].forEach(function (k) { var x = st[k[0]] && st[k[0]].last; if (x && x.flow != null && (L[k[0]] == null || x.t > (L[k[1]] || 0))) { L[k[0]] = Number(x.flow); L[k[1]] = x.t; L[k[2]] = "Telegram"; } }); });
    }).then(function () { if (L.dn900 != null || L.awlr != null) { LIVE = L; simpan("ops_live", L); } if (cb) cb(); });
  }
  // pembacaan alat dianggap lama bila > 3 jam: tanggalnya ditampilkan dan tidak ikut dicatat di logsheet
  function segar(t) { return !!t && Date.now() - t < 3 * 36e5; }
  function jamData(t) { return segar(t) ? jamWita(t) : '<b class="lamaT">⚠ data lama ' + tglIndo(new Date(t + 8 * 36e5).toISOString().slice(0, 10)).replace(/ \d{4}$/, "") + " " + jamWita(t) + "</b>"; }
  function liveHtml() {
    if (!LIVE) return '<div class="card"><h3>' + I.sat + ' Data otomatis server</h3><p class="muted">Memuat… (perlu internet)</p></div>';
    var umur = (Date.now() - LIVE.t) / 6e4, v = function (x, d) { return x == null || isNaN(x) ? "–" : x.toFixed(d).replace(".", ","); };
    return '<div class="card live"><h3>' + I.sat + ' Data otomatis server <span class="tag">' + (umur > 30 ? "diambil " + Math.round(umur) + " mnt lalu" : "terbaru") + "</span></h3>" +
      '<div class="grid g3"><div class="lvv"><small>Muka air bendung</small><b>' + v(LIVE.awlr, 2) + " m</b><small>" + (LIVE.tAw ? jamData(LIVE.tAw) + " · AWLR BWS" : "") + "</small></div>" +
      '<div class="lvv"><small>Debit masuk IPA (DN900)</small><b>' + v(LIVE.dn900, 0) + " L/dtk</b><small>" + (LIVE.tDn ? jamData(LIVE.tDn) + (LIVE.sDn ? " · via Telegram" : " · server Onpoint") : "") + "</small></div>" +
      '<div class="lvv"><small>Debit Pematang</small><b>' + v(LIVE.pematang, 0) + " L/dtk</b><small>" + (LIVE.tPm ? jamData(LIVE.tPm) + (LIVE.sPm ? " · via Telegram" : " · server Onpoint") : "") + "</small></div></div>" +
      (OPST && OPST.ok === false && OPST.putus ? '<div class="note wr" style="margin:8px 0 0">Server Onpoint tidak bisa dihubungi sejak ' + tglIndo(new Date(OPST.putus + 8 * 36e5).toISOString().slice(0, 10)).replace(/ \d{4}$/, "") + " " + jamWita(OPST.putus) + ' WITA. Sementara debit diambil dari laporan per jam Onpoint di grup Telegram (angka sama, jeda ±20 menit). Kembali otomatis ke server Onpoint begitu tersambung.</div>' : "") +
      '<p class="muted" style="margin-top:6px">Ikut tersimpan otomatis bersama logsheet jam ini. Bila debit anjlok atau muka air siaga, ikuti POS.08.TRS-09 (Penanggulangan Darurat Air Baku).</p></div>';
  }

  // akun belajar (magang/tamu): hanya melihat; penolakan sesungguhnya ada di Apps Script
  var BACA_INFO = "Akun baca saja: data tidak bisa dikirim atau diubah.";
  function bacaSaja() { var k = ambil("ops_akun", null); return !!(k && /magang|tamu|baca saja/i.test(k.peran || "")); }
  function bolehVerif() { var k = ambil("ops_akun", null); return !!(k && /koordinator|pengawas|kepala/i.test(k.peran || "")); }
  function tile(act, ic, judul, ket, kelas, badge) {
    return '<button class="tile ' + (kelas || "") + '"' + (act ? ' data-act="' + act + '"' : " disabled") + '><span class="ic">' + ic + "</span><span><b>" + judul +
      (badge ? ' <em class="bdg">' + badge + "</em>" : "") + "</b><small>" + ket + "</small></span></button>";
  }
  // ---------- jadwal shift (tab Jadwal_Shift) ----------
  var JAD = ambil("ops_jadwal", null), KODE = { P: "Pagi", S: "Siang", M: "Malam", X: "Libur" }, UNAMA = { intake: "Intake", bgt: "BGT 1", darurat: "Intake Darurat", me: "M&E", dst: "Distribusi", pro: "Produksi", ipa: "Produksi" };
  function tglPlus(s, n) { var d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  // sama seperti muatRiwayat: gambar ulang hanya bila jadwal baru masuk; offline/gagal tidak memicu loop, maks. 1 percobaan/menit
  function muatJadwal(cb, selalu) {   // selalu: panggil cb juga bila offline/gagal (untuk layar yang menunggu, bukan beranda)
    if (!adaSinyal() || muatJadwal.jalan || Date.now() - (muatJadwal.coba || 0) < 6e4) { if (selalu && cb) setTimeout(cb, 0); return; } muatJadwal.jalan = true; muatJadwal.coba = Date.now();
    var hari = isoTgl(new Date());
    panggil({ aksi: "jadwal", dari: tglPlus(hari, -10), sampai: tglPlus(hari, 10) }).then(function (j) { muatJadwal.jalan = false;
      if (j.ok) { JAD = { t: Date.now(), rows: j.jadwal || [] }; simpan("ops_jadwal", JAD); } if (cb && (j.ok || selalu)) cb();
    }).catch(function () { muatJadwal.jalan = false; if (selalu && cb) cb(); });
  }
  // shift kalender yang mencakup jam h pada tanggal kalender tgl
  function shiftDari(tgl, h) { if (h < 7) return { t: tglPlus(tgl, -1), k: "M" }; if (h >= 23) return { t: tgl, k: "M" }; return { t: tgl, k: h >= 15 ? "S" : "P" }; }
  // Jadwal resmi Kepala Seksi Distribusi menyebut operator Intake sebagai "Operator Transmisi".
  // Di aplikasi unitnya tetap Intake (logsheet & form SOP Intake), jadi nama itu dipadankan.
  var UPAD = { "Transmisi": "Intake", "Transmisi Air Baku": "Intake" };
  function padanUnit(u) { return UPAD[String(u || "").trim()] || String(u || "").trim(); }
  function petugasShift(unit, t, k) { var q = padanUnit(unit); return (JAD ? JAD.rows : []).filter(function (r) { return padanUnit(r.u) === q && r.t === t && r.k === k; }).map(function (r) { return r.n; }); }
  // jam pada logsheet (tanggal laporan + jam) → nama petugas terjadwal
  function petugas(kode, tglLap, jam) { var u = UNITS[kode] || U, kal = jam < u.jamMulai ? tglPlus(tglLap, 1) : tglLap, s = shiftDari(kal, jam); return petugasShift(UNAMA[kode], s.t, s.k); }
  function petugasTeks(kode, tglLap, jam) { var p = petugas(kode, tglLap, jam); return p.length ? p.join(", ") : (JAD ? "tidak ada di jadwal" : "memuat jadwal…"); }
  function jadwalHtml() {
    var akun = ambil("ops_akun", null) || {}, now = new Date(), tgl = isoTgl(now), h = now.getHours(), cur = shiftDari(tgl, h);
    if (!JAD) return "";
    if (!JAD.rows.length) return bolehVerif() ? '<div class="note wr" style="margin-bottom:12px">Jadwal shift bulan ini belum diisi di tab Jadwal_Shift.</div>' : "";
    var URUT = ["Produksi", "Intake", "BGT 1", "M&E"], ada = {}; JAD.rows.forEach(function (r) { ada[padanUnit(r.u)] = 1; });
    var units = URUT.filter(function (u) { return ada[u]; }).concat(Object.keys(ada).filter(function (u) { return URUT.indexOf(u) < 0; }));
    var unitSaya = /produksi/i.test(akun.lokasi || "") ? "Produksi" : /m&e|mekanik|elektrik/i.test(akun.lokasi || "") ? "M&E" : /bgt/i.test(akun.lokasi || "") && !/intake/i.test(akun.lokasi || "") ? "BGT 1" : /intake/i.test(akun.lokasi || "") && !/bgt/i.test(akun.lokasi || "") ? "Intake" : "";
    var kol = [[cur.k, cur.t]]; while (kol.length < 3) { var l = kol[kol.length - 1]; kol.push(l[0] === "P" ? ["S", l[1]] : l[0] === "S" ? ["M", l[1]] : ["P", tglPlus(l[1], 1)]); }
    var lblK = function (c) { return (c[1] === tgl ? "" : "besok ") + KODE[c[0]]; };
    var tab = '<table class="jdw"><tr><th></th>' + kol.map(function (c) { return '<th class="' + (c[0] === cur.k && c[1] === cur.t ? "now" : "") + '">' + (c === kol[0] ? "Sekarang" : lblK(c)) + "<small>" + (c[0] === "P" ? "07–15" : c[0] === "S" ? "15–23" : "23–07") + "</small></th>"; }).join("") + "</tr>" +
      units.map(function (u) { return '<tr class="' + (u === unitSaya ? "unit-saya" : "") + '"><td>' + u + (u === "M&E" ? "<small>shift I/II</small>" : u === "Intake" ? "<small>transmisi</small>" : "") + "</td>" + kol.map(function (c) { var n = petugasShift(u, c[1], c[0]); return '<td class="' + (c[0] === cur.k && c[1] === cur.t ? "now" : "") + '">' + (n.length ? n.map(function (x) { return x === akun.nama ? "<b>" + esc(x) + "</b>" : esc(x); }).join("<br>") : "–") + "</td>"; }).join("") + "</tr>"; }).join("") + "</table>";
    var bertugas = units.map(function (u) { var n = petugasShift(u, cur.t, cur.k); return u + ": <b>" + (n.length ? esc(n.join(", ")) : "–") + "</b>"; }).join(" · ");
    var saya = "";
    if (false) {
      var mine = JAD.rows.filter(function (r) { return r.n === akun.nama && r.k !== "X" && r.t >= tglPlus(tgl, -1); }).sort(function (a, b) { return a.t < b.t ? -1 : a.t > b.t ? 1 : "PSM".indexOf(a.k) - "PSM".indexOf(b.k); });
      var nx = mine.filter(function (r) { var mulai = r.k === "P" ? 7 : r.k === "S" ? 15 : 23, akhir = Date.parse(r.t + "T" + dua(mulai) + ":00:00+08:00") + 8 * 36e5; return akhir > Date.now(); })[0];
      if (nx) { var mulai = nx.k === "P" ? 7 : nx.k === "S" ? 15 : 23, ms = Date.parse(nx.t + "T" + dua(mulai) + ":00:00+08:00"), aktif = ms <= Date.now();
        saya = '<div class="note ' + (aktif ? "ok" : "bl") + '" style="margin:10px 0 0">' + (aktif ? "Anda sedang bertugas: <b>shift " + KODE[nx.k] + "</b> (" + nx.u + ")." : "Shift Anda berikutnya: <b>" + KODE[nx.k] + ", " + tglIndo(nx.t) + "</b> pukul " + dua(mulai) + ".00 (" + nx.u + ").") + "</div>"; }
    }
    return '<div class="card"><h3>' + I.cal + ' Siapa bertugas <span class="tag">' + tglIndo(tgl) + "</span></h3>" +
      '<p class="muted" style="margin:-4px 0 8px">Shift sekarang (' + KODE[cur.k].toLowerCase() + ") dan dua shift berikutnya untuk semua unit. Nama Anda dicetak tebal." + (ada.Produksi ? "" : " Jadwal Produksi menyusul.") + "</p>" + tab + saya + "</div>";
  }

  function panggilan(n) { var t = String(n || "").replace(/[.,]/g, " ").split(/\s+/).filter(Boolean); return (t[0] && t[0].length <= 2 && t[1] ? t[1] : t[0]) || ""; }
  // ---------- Daftar SOP (POS.08) Transmisi & Distribusi: dokumen asli dibuka lewat server (cek PIN), tidak publik ----------
  var POSD = [
    { g: "Transmisi Air Baku (TRS)", d: [
      ["TRS-01", "Pengoperasian Bangunan Penyadap (Intake) Bendung", "187mYmcCBCk9a7oiWLOVdfjVMVzwDG9Q7", "1TdGc39ZA969MgamYZoS0vSMdrbl0RCiL"],
      ["TRS-02", "Pemeliharaan Bangunan Penyadap (Intake) Bendung", "1JDjhPm_hlm36AjcPTdp7h6jHJQd2zeoB", "1EkJyDDX91GkiwXRWiayY-TDTweiDecSb"],
      ["TRS-03", "Pengoperasian Intake Darurat Saluran Irigasi", "1fBzizdtCEKzNzh5Swh5Pvou0U4szUJB-", "1DnC_iQ4q_P5_JGUzPijRB_uiSfRh8I0r"],
      ["TRS-04", "Pemeliharaan Intake Darurat Saluran Irigasi", "1MkHTytiZVMHBb6aLb_-HOEGltxlJ1b3F", "1wXPtcL57J-uuHM3fh-1lgx21Xciqmc6W"],
      ["TRS-05", "Pengoperasian Pipa Transmisi Air Baku", "1gTGEDf_h9gtQBkNHcWSEIptNqr4pGXas", "1vG6KOnfao6GudgbiYJDhK4iA7e-38EX1"],
      ["TRS-06", "Pemeliharaan Pipa Transmisi Air Baku", "10VcEpJMXu3Sy7KK9dwTUJv8uuwRpNJsk", "1I0MSYd794UL9h_VQ-GAC5SPJtJFRv5_Y"],
      ["TRS-07", "Pengoperasian BGT (Booster Ground Transfer) Air Baku", "1_vrnw0hcdkUtqvW-OVgO3vHwKaoEgwWV", "1913R0w46LQNOaEVhbZd_dtWUuo-HLn4L"],
      ["TRS-08", "Pemeliharaan BGT (Booster Ground Transfer) Air Baku", "1d_qvJyxyxOOiR8raYhY4C_RylAmqg4Af", "13hQnYe65fp8KkTIWVyn86FYV4C1J3DZk"],
      ["TRS-09", "Penanggulangan Darurat untuk Air Baku", "1oOllfdz7uOrizYjWKk1OiUc5jd1mFfrK", "1-axtgbIJ82ycnTUnAodKbpu3wSu6a46B"]] },
    { g: "Produksi / IPA (PRO)", d: [
      ["PRO-01", "Pengoperasian Instalasi Pengolahan Air", "1b6ZGRAzM9Tka7zKwGDji9G-HwaYM8Ezp", "1fK7kHlRh8xetWpCfu4LmyCxufUyX3k9K"],
      ["PRO-02", "Pemeliharaan Instalasi Pengolahan Air", "1JdweB_kkaqqn6jAGHk04q7kVEgNdxBY3", "1Q_T71YfwU0gFkMWYgoVoZdXB2Vihe9Kl"],
      ["PRO-05", "Pengoperasian Instalasi Desinfeksi (Gas Klor)", "18fJTiUtdQaN1ekRYZkjLbKhkQLpE911H", "1l5x6N_vigbZhkvMIBfZLrXFIPbmZw3aF"],
      ["PRO-06", "Pemeliharaan Instalasi Desinfeksi (Gas Klor)", "1cwL4X0IWhWXR6MkZgke9GdK4dfrbeX7p", "1zhu0NQgJVndIJWXdDIT_z46s63XtbihJ"],
      ["PRO-07", "Pengoperasian Pengolahan dan Penanganan Lumpur", "1RBVwzAQgBnVswXkXXGxJl8N4efBr5_de", "1NlNK3l_ghmvS29lFEzZuvYCBEw7oC_bG"],
      ["PRO-08", "Pemeliharaan Pengolahan dan Penanganan Lumpur", "1MjV-ehfjibTi-Ik4IuoWhRKr6hW5HWnQ", "1IOe5fL2WVn8fsdFgsABpzneym2ya-RXq"],
      ["PRO-11", "Penerimaan Pengadaan Bahan Kimia", "17y1cgVxhrYJ97kSLclINgZTS0dQlkhHs", "1WM0IUjVgdvayowTFESGzSygfQ-J5VnTI"]] },
    { g: "Mekanikal & Elektrikal (M&E)", d: [
      ["PRO-03", "Pengoperasian Mekanikal dan Elektrikal", "1-U_xmZSJ4jKRRz8HtraeFDp4UIRsShQ7", "1-FZ6h__hXCbMipKg2YrMpVNJx3Gd--Hg"],
      ["PRO-04", "Pemeliharaan Mekanikal dan Elektrikal", "1JiBseTWyJyE8GeXLCIKYyl-oqm4pYPP3", "1yfY-SqwTAnSjeqDtzpKZHZwxXkZAhhGg"]] },
    { g: "Laboratorium (LAB)", d: [
      ["LAB-01", "Pengawas Kualitas Air", "1t7-Zu_L4Fq1uBw1EVCmoeZgglpJ6iLC9", "18vMlarh3Km07W3n3IYHKQeLqaYNL9H1D"],
      ["LAB-02", "Pengelolaan Sarana dan Prasarana Laboratorium", "156Hbs2JWZfTvmvxq_fF21-XXQPC9FH5b", "1tB6lTrPfYiPnAmgQxo2JJxXqu2EWhGud"]] },
    { g: "Tata Usaha & Pelayanan (TU)", d: [
      ["TU-01", "Pengiriman Air dengan Mobil Tangki", "1KpNDbF0uzFEhS_GSmQEejfA0lncGboGV", "1Xi38bi6xScw_aSY0FzYrykijBHxSS1yY"],
      ["TU-02", "Pembacaan Meter Air Off-taker / Pelanggan", "1Dgd1AZm-hgYR4b_UCH8CPsQpFRLFMcCh", "1OwhUw50Bw9-h1hgWyLFqlCdRbZJU30Y7"],
      ["TU-03", "Survei Kepuasan Pelanggan", "1PbS0USwzC6lzWPsYt41KqXxuBTDWA2YF", "15ms6V61kHiCaF-rgmdXw9paasoVRM5ri"]] },
    { g: "Distribusi Air Minum (DST)", d: [
      ["DST-01", "Pengoperasian Pipa Transmisi dan Distribusi Air Minum", "1sE9hD4wzStrxRhZ0XEUhhAr3Aji16n-3", "1-7rQX8CqCVMxjuVRlKKfpADi0GCP1YSE"],
      ["DST-02", "Pemeliharaan Pipa Distribusi Air Minum", "1IiHnCON6ijHJPlPMW2u8i3COcu2xWgtM", "1mlPByMbiZIq23jDPrUH-0p6obvFQiX-j"],
      ["DST-03", "Pengoperasian Reservoir", "1yHh7FYTVV6bIc2se6b34UYHQrt3Bm7GT", "179ullSMBuX1mprUNSSxrD_OqM9XHcVNS"],
      ["DST-04", "Pemeliharaan Reservoir", "1IpGhE8Di2lgg993_27_kBwiIsFwYng5s", "1uFGFScLWXhffrsLERlwfk3SRsgL1IMJ5"]] }];
  // Daftar lengkap paket POS 2026 (POS, Diagram Alur, IK, Formulir FM) dibaca dari folder Drive lewat server; disimpan di HP 1 hari
  var POSL = ambil("ops_posdaftar", null), PST = { b: null, q: "" }, POSBAG = [["TRS", "Transmisi"], ["PRO", "Produksi"], ["TU", "Tata Usaha & M&E"], ["DST", "Distribusi"], ["LAB", "Laboratorium"]];
  var JNSD = { POS: "POS", ALUR: "Alur", FM: "Form", IK: "IK" };
  function muatPosDaftar(paksa, cb) {
    if (!adaSinyal() || (!paksa && POSL && Date.now() - POSL.t < 864e5)) { if (cb) cb(false); return; }
    panggil({ aksi: "daftar_pos" }).then(function (j) {
      if (j.ok && j.daftar && j.daftar.length) { POSL = { t: Date.now(), d: j.daftar }; simpan("ops_posdaftar", POSL); if (cb) cb(true); } else if (cb) cb(false);
    }).catch(function () { if (cb) cb(false); });
  }
  function kodeN(k) { return String(k || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); }
  function posCari(k, j) { var n = kodeN(k); return POSL ? POSL.d.filter(function (x) { return kodeN(x.k) === n && (!j || x.j === j); }) : []; }
  // "IK.09.TRS-08 / TRS-09 / TU-13" → daftar kode IK lengkap
  function ikKode(t) { var m = String(t || "").match(/^(IK\.\d\d\.)/), pre = m ? m[1] : ""; return pre ? String(t).split("/").map(function (x) { x = x.trim(); return /^IK\./.test(x) ? x : pre + x; }) : []; }
  function posBaris(x) {
    return '<button class="pdi" data-pos="' + x.id + '" data-pj="' + esc((x.k ? x.k + " " : "") + x.n) + '"><span class="pjn j-' + x.j + '">' + JNSD[x.j] + '</span><span class="pdt"><b>' + esc(x.n) + "</b><small>" + esc(x.k) + '</small></span><span class="sa">›</span></button>';
  }
  function posMenu() {
    if (!PST.b) PST.b = timSaya() === "me" ? "TU" : timSaya() === "dst" ? "DST" : timSaya() === "pro" ? "PRO" : "TRS";
    var h = '<button class="back" data-act="beranda">‹ Beranda</button><h2>Daftar SOP (POS)</h2>' +
      '<p class="muted" style="margin:-4px 0 10px">Paket Prosedur Operasional Standar BPAM Banjarbakula 2026: naskah <b>POS</b>, <b>diagram alur</b>, <b>Instruksi Kerja (IK)</b>, dan <b>Formulir (FM)</b> asli. Dokumen yang sudah dibuka tersimpan di HP dan bisa dibaca tanpa sinyal.</p>';
    if (!POSL) {
      h += '<div class="note" style="margin-bottom:10px">Memuat daftar formulir & IK… (perlu sinyal sekali). Sementara ini tampil naskah POS dan diagram alur.</div>';
      POSD.forEach(function (G) {
        h += '<h3 class="sec">' + esc(G.g) + '</h3><div class="soplist">' + G.d.map(function (x) {
          return '<div class="sopi posi"><span class="sk">' + x[0] + '</span><span class="sj"><b>' + esc(x[1]) + "</b><small>POS.08." + x[0] + "</small></span>" +
            '<span class="posb"><button class="btn sm" data-pos="' + x[2] + '" data-pj="POS.08.' + x[0] + " " + esc(x[1]) + '">POS</button><button class="btn sec sm" data-pos="' + x[3] + '" data-pj="Diagram Alur ' + x[0] + '">Alur</button></span></div>'; }).join("") + "</div>"; });
      app.innerHTML = h; window.scrollTo(0, 0); posPasang();
      muatPosDaftar(true, function (ok) { if (ok && $("#posQ") === null && /Daftar SOP/.test(($("h2") || {}).textContent || "")) posMenu(); });
      return;
    }
    var D = POSL.d, jml = function (b, j) { return D.filter(function (x) { return x.b === b && x.j === j; }).length; };
    h += '<input id="posQ" class="posq" type="search" placeholder="Cari: kode atau kata, mis. genset, TRS-08, sampel…" value="' + esc(PST.q) + '">' +
      '<div class="posch">' + POSBAG.map(function (g) { return '<button class="chip' + (g[0] === PST.b ? " on" : "") + '" data-pbag="' + g[0] + '">' + g[1] + "</button>"; }).join("") + "</div><div id=\"posIsi\"></div>" +
      '<p class="muted" style="margin-top:12px;font-size:12px">Form isian yang diisi lewat aplikasi ada di menu <a data-act="sop">Form SOP</a>; tiap form memuat tautan ke formulir asli dan IK-nya. Daftar diperbarui otomatis dari folder Drive POS 2026 (Final) · ' + D.length + ' dokumen. <a data-act="posSegar">Muat ulang daftar</a></p>';
    app.innerHTML = h; window.scrollTo(0, 0);
    function isi() {
      var q = PST.q.trim().toLowerCase(), e = $("#posIsi"), o = "";
      if (q) {
        var kata = q.split(/\s+/), cocok = D.filter(function (x) { var t = (x.k + " " + x.n + " " + JNSD[x.j]).toLowerCase(); return kata.every(function (w) { return t.indexOf(w) >= 0 || kodeN(t).indexOf(kodeN(w)) >= 0; }); });
        o = cocok.length ? '<p class="muted" style="margin:8px 0">' + cocok.length + " dokumen cocok" + (cocok.length > 80 ? ", tampil 80 pertama" : "") + '</p><div class="pdl">' + cocok.slice(0, 80).map(posBaris).join("") + "</div>" : '<div class="note" style="margin-top:8px">Tidak ada dokumen yang cocok.</div>';
      } else {
        var B = PST.b, pos = D.filter(function (x) { return x.j === "POS" && (x.b === B || (B === "TU" && /mekanikal/i.test(x.n))); });   // POS M&E (PRO-03/04) ikut tampil di tab M&E
        o += '<h3 class="sec">Naskah POS & diagram alur</h3><div class="soplist">' + pos.map(function (x) {
          var al = D.filter(function (y) { return y.j === "ALUR" && kodeN(y.k) === kodeN(x.k); })[0], kk = x.k.replace(/^POS\.08\./, "");
          return '<div class="sopi posi"><span class="sk">' + esc(kk) + '</span><span class="sj"><b>' + esc(x.n) + "</b><small>" + esc(x.k) + "</small></span>" +
            '<span class="posb"><button class="btn sm" data-pos="' + x.id + '" data-pj="' + esc(x.k + " " + x.n) + '">POS</button>' + (al ? '<button class="btn sec sm" data-pos="' + al.id + '" data-pj="Diagram Alur ' + esc(kk) + '">Alur</button>' : "") + "</span></div>"; }).join("") + "</div>";
        [["FM", "Formulir (FM)", "Lembar isian asli untuk dicetak/diisi manual"], ["IK", "Instruksi Kerja (IK)", "Langkah kerja rinci per alat/kegiatan"]].forEach(function (z) {
          var L = D.filter(function (x) { return x.b === B && x.j === z[0]; });
          if (L.length) o += '<details class="pdx"' + (z[0] === "FM" ? " open" : "") + '><summary><b>' + z[1] + "</b> · " + L.length + "<small>" + z[2] + '</small></summary><div class="pdl">' + L.map(posBaris).join("") + "</div></details>";
        });
      }
      e.innerHTML = o; posPasang(e);
    }
    var t0; $("#posQ").oninput = function () { var v = this.value; clearTimeout(t0); t0 = setTimeout(function () { PST.q = v; isi(); }, 200); };
    app.querySelectorAll("[data-pbag]").forEach(function (b) { b.onclick = function () { PST.b = b.dataset.pbag; PST.q = ""; posMenu(); }; });
    isi();
    muatPosDaftar(false, function (ok) { if (ok && $("#posIsi")) isi(); });
  }
  document.addEventListener("click", function (e) { var b = e.target.closest && e.target.closest("[data-posl]"); if (b) { e.preventDefault(); posLembar(b.dataset.posl, b.dataset.pj); } });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") { var o = document.querySelector(".posov"); if (o) { o.remove(); document.body.style.overflow = ""; } } });
  function posPasang(el) { (el || app).querySelectorAll("[data-pos]").forEach(function (b) { b.onclick = function () { posBuka(b.dataset.pos, b.dataset.pj); }; }); }
  var PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/";
  function muatPdfJs() { return window.pdfjsLib ? Promise.resolve(window.pdfjsLib) : new Promise(function (ok, no) { var sc = document.createElement("script"); sc.src = PDFJS + "pdf.min.js"; sc.onload = function () { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js"; ok(window.pdfjsLib); }; sc.onerror = no; document.head.appendChild(sc); }); }
  function posBuka(id, judul) {
    app.innerHTML = '<button class="back" data-act="pos">‹ Daftar SOP</button><h2 style="font-size:17px">' + esc(judul) + '</h2><div id="posV" class="posv"><p class="muted">Membuka dokumen…</p></div>';
    window.scrollTo(0, 0); posTampil(id, judul, $("#posV"));
  }
  // dokumen dibuka di lembar melayang (mis. dari dalam form SOP) agar isian form tidak hilang
  function posLembar(id, judul) {
    var ov = document.createElement("div"); ov.className = "posov";
    ov.innerHTML = '<div class="posovh"><b>' + esc(judul) + '</b><button class="btn sec sm">Tutup ✕</button></div><div class="posv posovb"><p class="muted">Membuka dokumen…</p></div>';
    document.body.appendChild(ov); document.body.style.overflow = "hidden";
    ov.querySelector("button").onclick = function () { ov.remove(); document.body.style.overflow = ""; };
    posTampil(id, judul, ov.querySelector(".posovb"));
  }
  function posTampil(id, judul, v) {
    var tampil = function (b64) {
      if (!v.isConnected) return;
      var unduh = '<a class="btn sec sm" download="' + esc(judul) + '.pdf" href="data:application/pdf;base64,' + b64 + '">Simpan PDF ke HP</a>';
      muatPdfJs().then(function (L) {
        var raw = atob(b64), u = new Uint8Array(raw.length); for (var i = 0; i < raw.length; i++) u[i] = raw.charCodeAt(i);
        return L.getDocument({ data: u }).promise.then(function (doc) {
          v.innerHTML = '<p class="muted" style="margin:0 0 8px">' + doc.numPages + " halaman · gulir ke bawah untuk membaca. " + unduh + "</p>";
          var lebar = Math.min(v.clientWidth || 360, 900), seq = Promise.resolve();
          for (var n = 1; n <= doc.numPages; n++) (function (n) { seq = seq.then(function () { return doc.getPage(n).then(function (pg) {
            var vp0 = pg.getViewport({ scale: 1 }), sk = lebar / vp0.width * Math.min(2, window.devicePixelRatio || 1), vp = pg.getViewport({ scale: sk });
            var c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height; c.style.width = "100%"; c.className = "posp"; v.appendChild(c);
            return pg.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise; }); }); })(n);
          return seq; }); })
        .catch(function () { v.innerHTML = '<div class="note wr">Penampil PDF tidak bisa dimuat (perlu sinyal sekali). Simpan dokumennya lalu buka dengan aplikasi PDF di HP.</div>' + unduh; });
    };
    idbGet("pos|" + id).then(function (c) {
      if (c) return tampil(c);
      if (!adaSinyal()) { v.innerHTML = '<div class="note wr">Dokumen ini belum pernah dibuka di HP ini. Buka sekali saat ada sinyal.</div>'; return; }
      panggil({ aksi: "lihat_pos", id: id }).then(function (j) {
        if (!j.ok) { v.innerHTML = '<div class="note ' + (j.err === "Aksi tidak dikenal" ? 'wr">Dokumen sedang disiapkan admin di server dan belum bisa dibuka. Coba lagi nanti.' : 'er">' + esc(j.err || "Dokumen tidak bisa dibuka")) + "</div>"; return; }
        idbSet("pos|" + id, j.b64).catch(function () {}); tampil(j.b64); })
        .catch(function () { v.innerHTML = '<div class="note er">Gagal memuat dokumen. Periksa sinyal lalu coba lagi.</div>'; }); })
      .catch(function () { v.innerHTML = '<div class="note er">Penyimpanan HP tidak bisa dipakai.</div>'; });
  }
  function qtile(act, ic, judul, ket, kelas, badge) {
    return '<button class="qtile ' + (kelas || "") + '" data-act="' + act + '"><span class="ic">' + ic + "</span>" + (badge ? '<em class="bdg">' + badge + "</em>" : "") + "<b>" + judul + "</b><small>" + ket + "</small></button>";
  }
  function rtile(act, ic, judul, ket, kelas, badge) {
    return '<button class="rtile ' + (kelas || "") + '" data-act="' + act + '"><span class="ic">' + ic + '</span><span class="rt"><b>' + judul + (badge ? ' <em class="bdg">' + badge + "</em>" : "") + "</b><small>" + ket + '</small></span><span class="chev">›</span></button>';
  }
  function tugasHtml() {
    if (!RIW || bolehVerif() || (shiftSaya() || {}).nx) return ""; var L = tugasKini().sort(function (a, b) { return sayaPetugas(b) - sayaPetugas(a); }); if (!L.length) return "";
    return '<h3 class="sec">Tugas pemeliharaan shift ini</h3><div class="soplist" id="tugasBox">' + L.map(function (f) { var st = statusSop(f);
      return '<button class="sopi st-' + st + '" data-sop="' + f.k + '"><span class="sk">' + f.k.replace("FM.08-", "") + '</span><span class="sj"><b>' + esc(f.j) + "</b><small>" + esc(jadwalTeks(f)) + '<span class="jdw2">' + I.org + (sayaPetugas(f) ? "<b>Anda</b>" : esc(siapaSop(f).teks)) + '</span></small></span><em class="pill ' + STLBL[st][0] + '">' + STLBL[st][1] + "</em></button>"; }).join("") + "</div>";
  }
  // status shift operator dari tab Jadwal_Shift: shift yang sedang berjalan atau berikutnya
  function shiftSaya() {
    var akun = ambil("ops_akun", null) || {}; if (!JAD || !JAD.rows.length) return null;
    var tgl = isoTgl(new Date()), mine = JAD.rows.filter(function (r) { return samaNama(r.n, akun.nama) && r.k !== "X" && r.t >= tglPlus(tgl, -1); })
      .sort(function (a, b) { return a.t < b.t ? -1 : a.t > b.t ? 1 : "PSM".indexOf(a.k) - "PSM".indexOf(b.k); });
    var nx = mine.filter(function (r) { var m = r.k === "P" ? 7 : r.k === "S" ? 15 : 23; return Date.parse(r.t + "T" + dua(m) + ":00:00+08:00") + 8 * 36e5 > Date.now(); })[0];
    if (!nx) return { ada: !!mine.length, nx: null };
    var m0 = nx.k === "P" ? 7 : nx.k === "S" ? 15 : 23, ms = Date.parse(nx.t + "T" + dua(m0) + ":00:00+08:00");
    return { ada: true, nx: nx, m0: m0, aktif: ms <= Date.now(), tim: nx.u === "BGT 1" ? "bgt" : nx.u === "M&E" ? "me" : nx.u === "Produksi" ? "pro" : "intake", jamS: nx.k === "P" ? "07.00–15.00" : nx.k === "S" ? "15.00–23.00" : "23.00–07.00",
      hariT: nx.t === tgl ? "hari ini" : nx.t === tglPlus(tgl, 1) ? "besok" : ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"][new Date(nx.t + "T12:00:00").getDay()] + ", " + tglIndo(nx.t) };
  }
  // kartu "Mulai cepat": 4 langkah inti untuk operator baru; bisa ditutup, muncul lagi dari menu Petunjuk
  function mulaiCepat(koor) {
    if (koor || ambil("ops_mulai_tutup", false)) return "";
    var me = timSaya() === "me";
    var L = me ? [["Lihat “Tugas Anda di shift ini”", "Isinya form SOP M&E yang menjadi giliran Anda (label biru), lengkap dengan jamnya."],
        ["Kerjakan sesuai Panduan kerja", "Buka form dari agenda; langkah kerja ada di bagian atas form. Kabari operator jaga sebelum menyalakan genset atau mematikan pompa."],
        ["Isi butir + foto, lalu Kirim", "Pilih Ya/Tidak tiap butir, tulis temuan, ambil foto hasil, tekan Kirim. Tanpa sinyal tetap tersimpan."],
        ["Ada gangguan?", "Pompa trip, panel/genset bermasalah: telepon koordinator, lalu isi Lapor Kejadian."]]
      : timSaya() === "pro" ? [["Lihat “Tugas Anda di shift ini”", "Urutan pekerjaan dari awal sampai akhir shift."],
        ["Isi logsheet IPA tiap jam", "Stan flowmeter, setelan PAC, dan kondisi tiap tahap untuk WTP 250 dan 500."],
        ["Ada yang tidak normal?", "Ikuti langkah yang muncul, tulis tindakan di catatan, lalu buat laporan kejadian bila perlu."],
        ["Akhir shift", "Tulis catatan serah terima. Tanpa sinyal semua tetap tersimpan dan terkirim nanti."]]
      : [["Lihat “Tugas Anda di shift ini”", "Urutan pekerjaan per jam. Label biru “Giliran Anda” = Anda yang mengerjakan."],
        ["Isi logsheet tiap jam", "Ketuk tombol besar di atas. Debit terisi otomatis; isi status pompa, tekanan, arus."],
        ["Kerjakan form SOP giliran Anda", "Ikuti Panduan kerja di form, isi butir, foto hasil, lalu Kirim."],
        ["Ada gangguan?", "Telepon koordinator dulu, lalu isi Lapor Kejadian. Tanpa sinyal semua tetap tersimpan dan terkirim nanti."]];
    return '<div class="card mulai"><div class="mh"><h3>' + I.info + ' Mulai cepat</h3><button class="btn sec sm" data-act="mulaiTutup">Sudah paham</button></div><ol>' +
      L.map(function (x) { return "<li><b>" + esc(x[0]) + "</b><small>" + esc(x[1]) + "</small></li>"; }).join("") + '</ol><p class="muted" style="margin:6px 0 0;font-size:12px">Petunjuk lengkap ada di menu <a data-act="petunjuk">Petunjuk</a>.</p></div>';
  }
  function heroMe(koor) {
    var btn = '<button class="btn hb" data-act="sop">Buka form M&E ›</button>', tgl = isoTgl(new Date()), cur = shiftDari(tgl, new Date().getHours());
    if (koor) { var n = petugasShift("M&E", cur.t, cur.k);
      return '<p class="hst' + (n.length ? " on" : "") + '">' + (n.length ? '<span class="dot"></span>M&E bertugas sekarang: <b>' + esc(n.join(", ")) + "</b> (shift " + (cur.k === "S" ? "II" : "I") + ")" : "Tidak ada petugas M&E yang bertugas sekarang") + " · Koordinator M&E</p>" + btn; }
    var s = shiftSaya();
    if (!s || !s.nx) return '<p class="hst">' + (s ? "Nama Anda belum ada di jadwal shift M&E 7 hari ke depan. Tanyakan ke Koordinator." : "Memuat jadwal shift…") + "</p>" + btn;
    var nm = s.nx.k === "S" ? "II (15.00–23.00)" : "I (07.00–15.00)";
    return (s.aktif ? '<p class="hst on"><span class="dot"></span>Anda <b>sedang bertugas</b> · shift ' + nm + " · M&E</p>" : '<p class="hst">Anda <b>tidak sedang bertugas</b>. Shift berikutnya: <b>' + nm + ", " + s.hariT + "</b>.</p>") + btn;
  }
  function heroOperator(utama, jam) {
    var s = shiftSaya(), nmU = function (t) { return t === "bgt" ? "BGT 1" : t === "pro" || t === "ipa" ? "IPA" : "Intake"; }, aU = function (t) { return t === "pro" ? "ipa" : t; };
    if (!s || !s.nx) return '<button class="btn hb" data-act="' + utama + '">Isi logsheet ' + nmU(utama) + " jam " + dua(jam) + ".00 ›</button>" +
      (s && !s.nx ? '<p class="hst">Nama Anda belum ada di jadwal shift 7 hari ke depan. Tanyakan ke Koordinator.</p>' : "");
    if (s.aktif) return '<p class="hsl">SHIFT ' + String(KODE[s.nx.k]).toUpperCase() + " · " + s.jamS + '</p><p class="hst on"><span class="dot"></span>Anda <b>sedang bertugas</b> · ' + nmU(s.tim) + "</p>" +
      '<button class="btn hb" data-act="' + aU(s.tim) + '">Isi logsheet ' + nmU(s.tim) + " jam " + dua(jam) + ".00 ›</button>";
    return '<p class="hst">Anda <b>tidak sedang bertugas</b>. Shift berikutnya: <b>' + KODE[s.nx.k] + ", " + s.hariT + " pukul " + dua(s.m0) + ".00</b> di " + nmU(s.tim) + ".</p>" +
      '<button class="btn sec sm hb2" data-act="' + aU(s.tim) + '">Menggantikan rekan? Isi logsheet ' + nmU(s.tim) + " ›</button>";
  }
  function beranda() {
    var akun = ambil("ops_akun", null); if (!akun) return layarMasuk();
    $("#sub").textContent = akun.nama + " · " + (akun.peran || "Operator") + (akun.pratinjau ? " (pratinjau)" : "");
    var now = new Date(), jam = now.getHours(), sapa = jam < 11 ? "Selamat pagi" : jam < 15 ? "Selamat siang" : jam < 18 ? "Selamat sore" : "Selamat malam";
    var lok = akun.lokasi || "", diBgt = /bgt/i.test(lok) && !/intake/i.test(lok), diInt = /intake/i.test(lok) && !/bgt/i.test(lok), utama = diBgt ? "bgt" : "intake";
    var L = {
      intake: rtile("intake", I.intake, "Intake Mandi Kapau", "FM.08-TRS-01 · per jam mulai 07.00", "c1"),
      bgt: rtile("bgt", I.bgt, "BGT 1", "FM.08-TRS-12 · per jam mulai 08.00 · Pematang otomatis", "c2"),
      genset: rtile("genset", I.genset, "Genset", "FM.08-TRS-02 / 04 / 11 · hanya saat genset jalan", "c3"),
      darurat: DARURAT_AKTIF ? rtile("darurat", I.intake, "Intake Darurat", "FM.08-TRS-05 · saat intake darurat dioperasikan", "c4", "Siaga") : ""
    };
    var Q = {
      intake: qtile("intake", I.intake, "Logsheet Intake", "Per jam mulai 07.00", "c1"),
      bgt: qtile("bgt", I.bgt, "Logsheet BGT 1", "Per jam mulai 08.00", "c2"),
      genset: qtile("genset", I.genset, "Genset", "Saat genset jalan", "c3"),
      ipa: qtile("ipa", I.tank, "Logsheet IPA", "Per jam mulai 08.00", "c1"),
      darurat: DARURAT_AKTIF ? qtile("darurat", I.intake, "Intake Darurat", "Saat dioperasikan", "c4", "Siaga") : ""
    };
    var diMe = timSaya() === "me", diDst = timSaya() === "dst", diPro = timSaya() === "pro";
    var urut = diDst ? [] : diPro ? ["ipa", "genset"] : diMe ? ["genset", "intake", "bgt"] : diBgt ? ["bgt", "genset"] : diInt ? ["intake", "genset", "darurat"] : ["intake", "bgt", "ipa", "genset", "darurat"];
    var koor = bolehVerif();
    app.innerHTML = '<section class="hero"><small>' + ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"][now.getDay()] + ", " + tglIndo(isoTgl(now)) + " · pukul " + dua(jam) + "." + dua(now.getMinutes()) + "</small><h2>" + sapa + ", " + esc(panggilan(akun.nama)) + "</h2>" +
      (diPro ? (koor ? '<p>Pantau logsheet IPA, form pemeliharaan, desinfeksi gas klor, dan pengolahan lumpur.</p><button class="btn hb" data-act="verif">Verifikasi logsheet IPA ›</button>' : heroOperator("ipa", jam)) : diDst ? '<p>Form pemeliharaan reservoir & jaringan distribusi, serta pembacaan master meter off-taker.</p><button class="btn hb" data-act="sop">Buka form Distribusi ›</button>' : diMe ? heroMe(koor) :
        koor ? "<p>Pantau logsheet operator, verifikasi harian, dan form SOP dari satu tempat.</p>" : heroOperator(utama, jam)) + "</section>" +
      (akun.pratinjau ? '<div class="note bl prtb"><span><b>Mode pratinjau</b> · Anda (' + esc(akun.asli) + ') melihat aplikasi sebagai <b>' + esc(akun.nama) + '</b>. Data tidak bisa dikirim.</span><button class="btn sm" data-act="prtKeluar">Keluar pratinjau</button></div>' : "") +
      '' + (bacaSaja() ? '<div class="note"><b>👁 Akun baca saja</b> (magang/belajar). Semua logsheet dan formulir boleh dibuka, tetapi isian tidak akan dikirim.</div>' : '') + '<div id="infoAntrean">' + infoAntreanHtml() + '</div><div id="srhBox">' + serahBanner() + '</div><div id="pkBox">' + pkBanner() + '</div><div id="pushBox">' + pushKartu() + '</div><div id="agBox">' + agendaHtml() + "</div>" +
      (koor ? '<h3 class="sec">Koordinator</h3><div class="qgrid">' + qtile("verif", I.check, "Verifikasi", "Jam kosong & persetujuan", "c6") + qtile("prt", I.cal, "Lihat sebagai operator", "Uji agenda tiap nama", "c2") +
        qtile("formh", I.doc, "Form Harian", "Format kertas · PDF", "c1") + qtile("hasil", I.chart, "Hasil Pemeliharaan", "Rekap di WebGIS", "c5") + qtile("lapbln", I.doc, "Laporan Bulanan", "SOP + foto bukti · PDF", "c3") + qtile("temuan", I.warn, "Temuan & Kepatuhan", "Status temuan · % logsheet", "c4") + "</div>" : "") +
      tugasHtml() +
      '<h3 class="sec">Menu</h3><div class="qgrid">' + urut.map(function (k) { return Q[k]; }).join("") +
      qtile("sop", I.check, "Form SOP", "Harian · mingguan · bulanan", "c6", RIW && sopTertunda() ? sopTertunda() + " tugas" : "") +
      qtile("kejadian", I.warn, "Lapor Kejadian", "Trip, PLN padam, bocor", "c4") + (koor ? "" : qtile("temuan", I.check, "Temuan", "Status tindak lanjut", "c5")) +
      (koor ? "" : qtile("formh", I.doc, "Form Harian", "Format kertas · PDF", "c1") + qtile("hasil", I.chart, "Hasil Pemeliharaan", "Rekap di WebGIS", "c5")) +
      qtile("analisa", I.trend, "Analisa Logsheet", "Debit, pompa, energi", "c2") + qtile("pos", I.doc, "Daftar SOP", "Semua POS BPAM 2026", "c3") + qtile("petunjuk", I.info, "Petunjuk", "Cara memakai aplikasi", "c0") + "</div>" +
      ((!terpasang() && !koor) ? '<button class="pasang" data-act="unduh">' + I.unduh + '<span><b>Pasang OPS Bakula di HP</b><small>Buka dari layar utama seperti aplikasi biasa</small></span><span class="sa">›</span></button>' : "") +
      mulaiCepat(koor) +
      '<h3 class="sec">Kondisi & jadwal</h3><div id="liveBox">' + liveHtml() + '</div><div id="jdwBox">' + jadwalHtml() + "</div>" + promoHtml() + duoLogo() +
      '<div class="foot"><button class="btn sec sm" data-act="akun">Akun & PIN</button><button class="btn sec sm" data-act="keluar">Keluar</button><span class="muted">OPS Bakula v7.16.0 · BGT 2 belum beroperasi · bagian dari GeoSPAM Bakula</span></div>';
    kirimAntrean(); setTimeout(kirimAntreanFoto, 2000);
    muatLive(function () { var e = $("#liveBox"); if (e) e.innerHTML = liveHtml(); });
    if (!RIW || Date.now() - RIW.t > 10 * 6e4) muatRiwayat(function () { if ($("#agBox")) beranda(); });
    if (!JAD || Date.now() - JAD.t > 30 * 6e4) muatJadwal(function () { if ($("#agBox")) beranda(); });
    var stS = shiftSaya(); if (!koor && stS && stS.aktif && (!SERAH[stS.tim] || Date.now() - SERAH[stS.tim].t > 10 * 6e4)) muatSerah(stS.tim, function () { var e = $("#srhBox"); if (e) e.innerHTML = serahBanner(); });
    muatNotif(); gambarLonceng(); navGambar("beranda");
    var px = ambil("ops_push", null); if (pushDukung() && Notification.permission === "granted" && (!px || !samaNama(px.nama, namaSaya()) || Date.now() - px.t > 7 * 864e5)) aktifkanPush(true);
    if (!koor && adaSinyal() && V6 !== false && (!TEMUAN || Date.now() - TEMUAN.t > 10 * 6e4) && !beranda.pkJalan) { beranda.pkJalan = 1;
      panggil({ aksi: "daftar_temuan" }).then(function (j) { beranda.pkJalan = 0; if (!v6Tolak(j) && j.ok) { TEMUAN = { t: Date.now(), d: j.daftar || [] }; var e = $("#pkBox"); if (e) e.innerHTML = pkBanner(); } }).catch(function () { beranda.pkJalan = 0; }); }
  }
  var DARURAT_AKTIF = true;  // Apps Script Versi 5 (2 Des 2026) sudah memuat status_darurat/kirim_darurat
  var I = {
    pln: '<svg viewBox="0 0 24 24"><path d="M13 2 5 13h6l-1 9 8-11h-6z"/></svg>',
    panel: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h3M14 12h2M8 16h8"/></svg>',
    pump: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="1.8"/><path d="M12 10.2C11 7 12.5 4.5 15 4M13.6 12.9c3.2-.4 5 1.6 4.9 4.2M10.4 12.9c-1.9 2.6-4.6 2.9-6.5 1.2"/></svg>',
    tank: '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="5" rx="7" ry="2.5"/><path d="M5 5v14c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V5M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5"/></svg>',
    pipe: '<svg viewBox="0 0 24 24"><path d="M2 9h8a3 3 0 0 1 3 3v9M2 15h5a1 1 0 0 1 1 1v5M17 3v4M21 3v4"/><path d="M13 21h8"/></svg>',
    sat: '<svg viewBox="0 0 24 24"><path d="M4 20a10 10 0 0 1 0-14M8 16a5 5 0 0 1 0-6"/><circle cx="12" cy="13" r="1.6"/><path d="M12 15v6"/></svg>',
    doc: '<svg viewBox="0 0 24 24"><path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h8M9 17h8"/></svg>',
    trend: '<svg viewBox="0 0 24 24"><path d="M3 17l6-6 4 4 7-8"/><path d="M14 7h6v6"/></svg>',
    jam: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    org: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>',
    kunci: '<svg viewBox="0 0 24 24"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
    unduh: '<svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg>',
    cam: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v12H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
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
    if (!adaSinyal()) return;
    var kodeMinta = U.kode;
    panggil({ aksi: "status_" + U.kode, tanggal: F.tanggal }).then(function (j) {
      if (kodeMinta !== U.kode) return;
      if (!j.ok) return;
      j.tanggal = F.tanggal; ST = j; simpan("ops_status_" + U.kode, j); gambarChips(); cekLangsung();
      ["lwbp", "wbp", "kvarh"].forEach(function (k) { var h = $("#h_" + k); if (h) h.textContent = hintLalu(ST.terakhir, k); });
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
      inp("lwbp", "LWBP", F.lwbp, { hint: hintLalu(t, "lwbp") }) + inp("wbp", "WBP", F.wbp, { hint: hintLalu(t, "wbp") }) +
      inp("kvarh", "kVARh", F.kvarh, { hint: hintLalu(t, "kvarh") }) + "</div>" + (t && lamaSekali(t) ? '<p class="muted" style="margin-top:6px">Pembacaan terakhir di sistem ' + tglIndo(t.tanggal) + " (sudah lama), jadi tidak dipakai sebagai patokan. <b>Tulis persis angka di meter.</b></p>" : "") + "</div>" +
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
      (U.otoPematang ? '<div class="oto"><small>Debit Pematang</small><b id="otoPm">–</b><small id="otoPmK">diisi otomatis dari logger Onpoint</small></div>' : "") +
      (U.otoDebit ? '<div class="oto"><small>Debit keluar intake (estimasi, sama dengan WebGIS)</small><b id="otoQ">–</b><small id="otoQK">diisi otomatis dari flowmeter</small></div>' : "") + "</div></div>" +
      '<div class="card"><label class="f">Catatan (opsional)<textarea id="catatan" placeholder="Kondisi khusus, bunyi tidak normal, dsb.">' + esc(F.catatan) + "</textarea></label>" +
      '<div class="qnote"><span>Isi cepat:</span><button type="button" data-qn="hz">Hz diubah (permintaan Produksi)</button><button type="button" data-qn="rotasi">Rotasi pompa</button><button type="button" data-qn="pln">PLN padam</button></div></div>' +
      '<div id="cekBox"></div>' +
      '<div class="bar"><div class="in"><button class="btn sec" data-act="bersihkan" style="flex:0 0 32%">Kosongkan</button><button class="btn" data-act="kirimIntake">Kirim jam ' + dua(Number(F.jam)) + ".00</button></div></div>";
    app.innerHTML = h;
    gambarChips(); cekLangsung(); isiOtoPm(); isiOtoQ();
    app.querySelectorAll("[data-qn]").forEach(function (b) { b.onclick = function () { var c = $("#catatan"), d = new Date(), jm = dua(d.getHours()) + "." + dua(d.getMinutes());
      var t = { hz: "Frekuensi pompa diubah ke … Hz atas permintaan Produksi (" + jm + ").", rotasi: "Rotasi pompa: No. … → No. …, frekuensi … Hz (" + jm + ").", pln: "PLN padam " + jm + "–…, genset/pompa: …." }[b.dataset.qn];
      c.value = (c.value.trim() ? c.value.trim() + " " : "") + t; F.catatan = c.value; simpanDraf(); c.focus(); var i = c.value.indexOf("…"); if (i >= 0) c.setSelectionRange(i, i + 1); }; });
    if (!LIVE || Date.now() - LIVE.t > 10 * 6e4) muatLive(function () { var e = $("#liveBox"); if (e) e.innerHTML = liveHtml(); isiOtoPm(); isiOtoQ(); });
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
    var g = [], w = [], tandai = {}, pesan = {};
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
    var cek = function (id, nama, v, lo, hi, ket) { var n = num(v); if (n == null || isNaN(n)) return; if (n < lo || n > hi) { w.push(nama + " " + fmt(n) + " di luar batas wajar " + fmt(lo) + "–" + fmt(hi) + (ket ? " (" + ket + ")" : "") + ". Periksa angka atau tulis kondisinya."); tandai[id] = "warn"; pesan[id] = (n < lo ? "Di bawah" : "Di atas") + " batas wajar " + fmt(lo) + "–" + fmt(hi) + (ket ? " · " + ket : ""); } };
    cek("v", "Tegangan panel", F.v, 342, 440, "380 V −10% s.d. 415 V +6%");
    cek("hz", "Frekuensi panel", F.hz, 49.5, 50.5);
    var cs = num(F.cos);
    if (cs != null && !isNaN(cs)) { if (cs <= 0 || cs > 1) { g.push("Cos φ harus antara 0 dan 1 (contoh: 0,86)"); tandai.cos = "err"; } else if (cs < 0.85) { var tc = ST && ST.terakhir ? num(ST.terakhir.cos) : null; tandai.cos = "warn";
      if (cs < 0.6 || tc == null || isNaN(tc) || Math.abs(cs - tc) > 0.05) w.push("Cos φ " + fmt(cs) + " di bawah 0,85" + (tc != null && !isNaN(tc) ? " (jam lalu " + fmt(tc) + ")" : "") + ": PLN mengenakan biaya kelebihan kVArh. Laporkan ke koordinator."); } }
    F.pompa.forEach(function (p, i) { if (p.st !== "ON") return; cek("p" + i + "v", "Tegangan pompa " + (i + 1), p.v, 342, 440); cek("p" + i + "hz", "Frekuensi pompa " + (i + 1), p.hz, 25, 51, "keluaran inverter/VFD"); cek("p" + i + "tek", "Tekanan pompa " + (i + 1), p.tek, 0.5, 15, "kg/cm²"); });
    if (U.kode !== "bgt") cek("tekJar", "Tekanan jaringan", F.tekJar, 0.3, 15, "kg/cm²");
    var t = ST && ST.terakhir;
    if (t && F.tanggal && kunci(t.tanggal, t.jam) < kunci(F.tanggal, Number(F.jam))) {
      [["lwbp", "LWBP"], ["wbp", "WBP"], ["kvarh", "kVARh"]].forEach(function (x) {
        var n = num(F[x[0]]), lalu = Number(t[x[0]]), sel = jamAbs(F.tanggal, F.jam) - jamAbs(t.tanggal, t.jam);
        if (sel > 48) return;   // pembacaan terakhir sudah lama: tidak dijadikan patokan (operator cukup menulis angka meter apa adanya)
        if (n != null && !isNaN(n) && t[x[0]] !== "" && n < lalu) { w.push("Stan " + x[1] + " " + fmt(n) + " lebih kecil dari pembacaan " + dua(t.jam) + ".00 (" + fmt(lalu) + "). Periksa angka; bila meter memang begitu, tulis di catatan."); tandai[x[0]] = "warn"; }
        // stan meter naik ±0,2–0,3 per jam (data logsheet); batas peringatan 1,0 per jam sejak pembacaan lalu
        if (n != null && !isNaN(n) && t[x[0]] !== "" && n - lalu > Math.max(1, sel * 1.0)) { w.push("Stan " + x[1] + " naik " + fmt(Math.round((n - lalu) * 100) / 100) + " dalam " + sel + " jam (biasanya ±0,3 per jam). Periksa angka; bila meter memang begitu, kirim saja dan tulis di catatan."); tandai[x[0]] = "warn"; }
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
    return { galat: g, peringatan: w, tandai: tandai, pesan: pesan };
  }
  function cekLangsung() {
    if (!$("#tanggal")) return;
    var r = periksa();
    document.querySelectorAll("label.f").forEach(function (l) { l.classList.remove("warn"); var b = l.querySelector(".bts"); if (b) b.remove(); });
    Object.keys(r.tandai).forEach(function (k) { if (r.tandai[k] === "warn") { var l = $("#w_" + k); if (l) { l.classList.add("warn"); if (r.pesan[k]) { var b = document.createElement("small"); b.className = "bts"; b.textContent = r.pesan[k]; l.appendChild(b); } } } });
    var cb = $("#cekBox"); if (cb) cb.innerHTML = r.peringatan.length ? '<div class="note er cekb"><b>' + r.peringatan.length + " angka perlu dicek</b><small>Baca ulang alat ukur. Bila benar menyimpang, periksa di lokasi, foto alat ukurnya, lalu catat sebagai temuan.</small>" +
      '<button class="btn sm" type="button" id="cekTmn">Catat sebagai temuan ›</button></div>' : "";
    if ($("#cekTmn")) $("#cekTmn").onclick = function () { temuanDariPeringatan(periksa().peringatan); };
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
  // pilihan di lembar bawah (sheet) yang memakai data-act / data-sop
  $("#sheet").addEventListener("click", function (e) { var a = e.target.closest("[data-act=prtPilih],[data-sop]"); if (!a) return; e.stopPropagation();
    if (a.dataset.sop) { tutupSheet(); sopBuka(a.dataset.sop); return; }
    PRT = { nama: a.dataset.n, lokasi: { "BGT 1": "BGT 1", "M&E": "M&E", Produksi: "Produksi" }[a.dataset.u] || "Intake Mandi Kapau" }; simpan("ops_pratinjau", PRT); tutupSheet(); beranda(); window.scrollTo(0, 0); toast("Melihat sebagai " + PRT.nama, 3000); });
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
    var s2 = e.target.closest(".sg2 button");
    if (s2) { var bx = s2.parentNode, wk = bx.dataset.w, kk = bx.dataset.k; ipBaca(); IP.u[wk][kk] = s2.dataset.v; ipSimpan();
      bx.querySelectorAll("button").forEach(function (b) { b.classList.toggle("on", b === s2); b.setAttribute("aria-pressed", b === s2); });
      if (kk === "op") $("#ipu" + wk + " .ipisi").style.display = s2.dataset.v === "Berhenti" ? "none" : "block";
      ipTips(); ipCek(); return; }
    var so = e.target.closest("[data-sop]"); if (so) { try { sopBuka(so.dataset.sop); } catch (x) { galat(x, "membuka form " + so.dataset.sop.replace("FM.08-", "")); } return; }
    var tb = e.target.closest("[data-tmn]"); if (tb) { tmnAksi(tb.dataset.tmn, tb.dataset.op); return; }
    var a = e.target.closest("[data-act]"); if (!a) return;
    var act = a.dataset.act;
    if (act === "beranda") beranda();
    else if (act === "intake") intake("intake");
    else if (act === "darurat") intake("darurat");
    else if (act === "bgt") intake("bgt");
    else if (act === "analisa") analisa();
    else if (act === "ipa") ipa();
    else if (/^ip[A-Z]/.test(act)) ipAksi(act, a.dataset.w);
    else if (act === "genset") genset();
    else if (act === "sop") sopMenu();
    else if (act === "hasil") { window.open("/#pemeliharaan", "_blank", "noopener"); }
    else if (act === "sopKirim") sopKirim();
    else if (act === "formh") formHarian();
    else if (act === "lapbln") laporanBulanan();
    else if (act === "lbMuat") muatLapBln();
    else if (act === "fhMuat") muatFormHarian();
    else if (act === "fhCetak") window.print();
    else if (act === "kirimGenset") kirimGenset();
    else if (act === "verif") verif();
    else if (act === "prt") pilihPratinjau();
    else if (act === "akun") akunSaya();
    else if (act === "petunjuk") petunjuk();
    else if (act === "pos") posMenu();
    else if (act === "posSegar") { toast("Memuat ulang daftar…"); muatPosDaftar(true, function (ok) { toast(ok ? "Daftar dokumen diperbarui" : "Gagal memuat, periksa sinyal"); posMenu(); }); }
    else if (act === "mulaiTutup") { simpan("ops_mulai_tutup", true); beranda(); }
    else if (act === "mulaiBuka") { simpan("ops_mulai_tutup", false); beranda(); }
    else if (act === "unduh") unduh();
    else if (act === "prtPilih") { PRT = { nama: a.dataset.n, lokasi: { "BGT 1": "BGT 1", "M&E": "M&E", Produksi: "Produksi" }[a.dataset.u] || "Intake Mandi Kapau" }; simpan("ops_pratinjau", PRT); tutupSheet(); beranda(); window.scrollTo(0, 0); toast("Melihat sebagai " + PRT.nama, 3000); }
    else if (act === "prtKeluar") { PRT = null; localStorage.removeItem("ops_pratinjau"); beranda(); toast("Kembali ke akun Anda", 2500); }
    else if (act === "kirimVerif") kirimVerif();
    else if (act === "anlMuat") muatAnalisa();
    else if (act === "kejadian") kejadian();
    else if (act === "keluar") { if (confirm("Keluar dari akun ini?")) keluar(); }
    else if (act === "lihatGagal") lihatGagal();
    else if (act === "salin") salin();
    else if (act === "bersihkan") { if (confirm("Kosongkan semua isian?")) { var tg = F.tanggal, jm = F.jam; F = formBaru(); F.tanggal = tg; F.jam = jm; simpanDraf(); gambarIntake(); } }
    else if (act === "kirimIntake") kirimIntake();
    else if (act === "kirimKejadian") kirimKejadian();
    else if (act === "serah") serah();
    else if (act === "serahBaca") serahBaca();
    else if (act === "serahTulis") serahTulis();
    else if (act === "serahKirim") serahKirim();
    else if (act === "temuan") { TEMUAN = null; temuan(); }
    else if (act === "pushOn") aktifkanPush(false);
  });
  // ---------- v7.10 (Des 2026): serah terima shift, temuan berstatus, kepatuhan rondaan ----------
  // Pola dari aplikasi operator industri (mRounds, j5, Deswik, MaintainX). Butuh Apps Script Versi 6;
  // bila server masih versi lama, fitur ini menampilkan catatan "perlu pembaruan server" dan tidak mengganggu fitur lain.
  var V6 = null, SERAH = {}, TEMUAN = null, KEP = null;   // V6 false hanya untuk sesi ini, dicek ulang saat aplikasi dibuka lagi
  function v6Tolak(j) { if (j && !j.ok && /tidak dikenal/i.test(j.err || "")) { V6 = false; return true; } if (j && j.ok) V6 = true; return false; }
  var V6_CATATAN = '<div class="note bl">Fitur ini butuh pembaruan server (Apps Script versi 6). Hubungi Koordinator/Ade.</div>';
  var NAMA_TIM = { intake: "Intake", bgt: "BGT 1", me: "M&E", darurat: "Intake Darurat", pro: "IPA (Produksi)", ipa: "IPA (Produksi)" };
  function timSerah() { var s = shiftSaya(); return s && s.nx ? s.tim : timSaya() || "intake"; }
  function muatSerah(tim, cb) {
    if (!adaSinyal() || V6 === false) return cb && cb();
    panggil({ aksi: "serah_terakhir", unit: tim }).then(function (j) { if (v6Tolak(j)) return cb && cb(); if (j.ok) SERAH[tim] = { t: Date.now(), j: j }; if (cb) cb(); }).catch(function () { if (cb) cb(); });
  }
  // banner di beranda: catatan shift sebelumnya yang belum dikonfirmasi dibaca
  function serahBanner() {
    if (bolehVerif() || V6 === false) return ""; var s = shiftSaya(); if (!s || !s.nx || !s.aktif) return "";
    var d = SERAH[s.tim] && SERAH[s.tim].j; if (!d || !d.catatan) return "";
    if (d.sudahBaca) return '<button class="note ok serahb" data-act="serah"><b>Serah terima dibaca</b> · catatan dari ' + esc(panggilan(d.catatan.nama)) + ' ›</button>';
    var n = (d.catatan.perhatian ? 1 : 0) + (d.catatan.kondisi ? 1 : 0);
    return '<button class="note wr serahb" data-act="serah">' + I.warn + '<span><b>Catatan dari shift sebelumnya' + (n ? " (" + n + ")" : "") + '</b><small>Wajib dibaca sebelum mulai · dari ' + esc(panggilan(d.catatan.nama)) + "</small></span><span class=\"sa\">›</span></button>";
  }
  function serahKartu(c) {
    if (!c) return '<div class="card"><p class="muted" style="margin:0">Belum ada catatan serah terima untuk unit ini.</p></div>';
    var blok = function (judul, isi, kls) { return isi ? '<div class="note ' + kls + '" style="margin-top:8px"><b>' + judul + '</b><div style="white-space:pre-line;margin-top:4px">' + esc(isi) + "</div></div>" : ""; };
    return '<div class="card"><p class="muted" style="margin:0 0 4px">Ditulis <b>' + esc(c.nama) + "</b> · shift " + esc(KODE[c.shift] || c.shift || "") + " · " + esc(c.waktuTeks || "") + "</p>" +
      blok("Perlu perhatian", c.perhatian, "er") + blok("Kondisi umum", c.kondisi, "bl") + blok("Sudah beres di shift itu", c.beres, "ok") + "</div>";
  }
  function serah() {
    var tim = timSerah(), d = SERAH[tim] && SERAH[tim].j, c = d && d.catatan;
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>Serah terima shift</h2>' +
      '<p class="muted" style="margin:-4px 0 10px">' + esc(NAMA_TIM[tim] || tim) + " · catatan terakhir dari shift sebelumnya</p>" +
      serahRingkas(tim) +
      (V6 === false ? V6_CATATAN : !d ? '<div class="card"><p class="muted" style="margin:0">Memuat catatan…</p></div>' : serahKartu(c)) +
      (c && !d.sudahBaca ? '<div class="card stk"><label class="cek"><input type="checkbox" id="srhCek"> Saya sudah membaca semua catatan</label><button class="btn" style="margin-top:10px;width:100%" data-act="serahBaca">Konfirmasi &amp; mulai shift</button></div>' :
        c ? '<div class="note ok">Anda sudah mengonfirmasi catatan ini.</div>' : "") +
      '<h3 class="sec">Akhir shift Anda</h3><button class="btn sec" style="width:100%" data-act="serahTulis">Tulis catatan untuk shift berikutnya ›</button>';
    if (!d && V6 !== false && !serah.coba) { serah.coba = 1; muatSerah(tim, function () { if (!SERAH[tim]) SERAH[tim] = { t: Date.now(), j: { catatan: null } }; if (/Memuat catatan/.test(app.textContent)) serah(); serah.coba = 0; }); }
  }
  function serahRingkas(tim) {
    var v = function (x, d) { return x == null || x === "" ? "–" : fmt(Math.round(Number(x) * Math.pow(10, d)) / Math.pow(10, d)); };
    var st = ambil("ops_status_" + (tim === "bgt" ? "bgt" : "intake"), null), t = st && st.terakhir, on = t && t.pompa ? t.pompa.filter(function (p) { return p.st === "ON"; }).length : null;
    var segar = LIVE && Date.now() - LIVE.t < 3 * 36e5;
    var dn = segar && LIVE.dn900 != null, aw = segar && LIVE.awlr != null;
    return '<div class="srk"><div><small>Debit DN900</small><b>' + (dn ? v(LIVE.dn900, 0) + " <i>L/dtk</i>" : "–") + '</b></div><div><small>Pompa jalan</small><b>' + (on == null ? "–" : on + " <i>dari " + t.pompa.length + "</i>") +
      "</b></div><div><small>Muka air bendung</small><b>" + (aw ? v(LIVE.awlr, 2) + " <i>m</i>" : "–") + "</b></div></div>" +
      (t ? '<p class="muted" style="margin:-4px 0 10px;font-size:12px">Pompa dari logsheet ' + esc(tglIndo(t.tanggal)) + " jam " + dua(t.jam) + ".00" + (segar ? " · debit & muka air otomatis" : "") + "</p>" : "");
  }
  function serahBaca() {
    var tim = timSerah(), d = SERAH[tim] && SERAH[tim].j; if (!d || !d.catatan) return;
    if (!$("#srhCek").checked) { toast("Centang dulu: sudah membaca semua catatan"); return; }
    kirim({ aksi: "kirim_serah", data: { unit: tim, jenis: "baca", ref: d.catatan.id, shift: (shiftSaya() || {}).nx ? shiftSaya().nx.k : "" } }, "Konfirmasi serah terima").then(function (j) {
      if (!j.ok) { toast("Ditolak: " + j.err, 5000); return; }
      d.sudahBaca = true; toast(j.antre ? "Tersimpan di HP, dikirim saat ada sinyal" : "Terima kasih, selamat bertugas", 3000); beranda();
    });
  }
  function serahTulis() {
    var tim = timSerah(), dr = ambil("ops_draf_serah", {}) || {};
    app.innerHTML = '<button class="back" data-act="serah">‹ Serah terima</button><h2>Catatan untuk shift berikutnya</h2>' +
      '<p class="muted" style="margin:-4px 0 10px">' + esc(NAMA_TIM[tim] || tim) + ". Tulis singkat dan jelas; rekan shift berikutnya wajib membacanya.</p>" +
      '<div class="card"><label class="f">Perlu perhatian<textarea id="srhPer" placeholder="Contoh: pompa 2 bergetar sejak 13.00, sudah lapor Koordinator M&amp;E">' + esc(dr.perhatian || "") + "</textarea><span class=\"hint\">gangguan, temuan terbuka, hal yang harus dipantau</span></label>" +
      '<label class="f" style="margin-top:10px">Kondisi umum<textarea id="srhKon" placeholder="Contoh: 2 pompa jalan, sumber PLN, muka air normal">' + esc(dr.kondisi || "") + "</textarea></label>" +
      '<label class="f" style="margin-top:10px">Sudah beres di shift ini<textarea id="srhBrs" placeholder="Contoh: logsheet lengkap, barscreen dibersihkan 13.30">' + esc(dr.beres || "") + "</textarea></label></div>" +
      '<div class="bar"><div class="in"><button class="btn" data-act="serahKirim">Kirim catatan serah terima</button></div></div>';
    app.oninput = function (e) { if (/^srh/.test(e.target.id || "") && $("#srhPer")) simpan("ops_draf_serah", { perhatian: $("#srhPer").value, kondisi: $("#srhKon").value, beres: $("#srhBrs").value }); };
  }
  function serahKirim() {
    var tim = timSerah(), s = shiftSaya(), data = { unit: tim, jenis: "catatan", shift: s && s.nx ? s.nx.k : "", perhatian: $("#srhPer").value.trim(), kondisi: $("#srhKon").value.trim(), beres: $("#srhBrs").value.trim() };
    if ((data.perhatian + data.kondisi + data.beres).length < 10) { toast("Isi minimal satu catatan yang jelas"); return; }
    kirim({ aksi: "kirim_serah", data: data }, "Serah terima " + (NAMA_TIM[tim] || tim)).then(function (j) {
      if (!j.ok) { if (v6Tolak(j)) { toast("Server belum diperbarui (Apps Script versi 6)", 5000); return; } toast("Ditolak: " + j.err, 5000); return; }
      localStorage.removeItem("ops_draf_serah"); app.oninput = null;
      toast(j.antre ? "Tersimpan di HP, dikirim saat ada sinyal" : "Catatan serah terima terkirim", 3500); beranda();
    });
  }

  // ---------- temuan: dari Lapor Kejadian, berstatus Baru → Ditangani → Selesai ----------
  var TST = { "Baru": "no", "Ditangani": "wr", "Selesai": "ok" };
  function muatTemuan(cb) {
    var gagal = function () { if (!TEMUAN) TEMUAN = { t: Date.now(), d: [], gagal: 1 }; };
    if (!adaSinyal()) { toast("Tidak ada sinyal"); gagal(); return cb && cb(); }
    var koor = bolehVerif(), n = koor ? 2 : 1, sel = function () { if (--n === 0) { gagal(); if (cb) cb(); } };
    panggil({ aksi: "daftar_temuan" }).then(function (j) { if (!v6Tolak(j) && j.ok) TEMUAN = { t: Date.now(), d: j.daftar || [] }; sel(); }).catch(sel);
    if (koor) panggil({ aksi: "kepatuhan", bulan: isoTgl(new Date()).slice(0, 7) }).then(function (j) { if (!v6Tolak(j) && j.ok) KEP = j; sel(); }).catch(sel);
  }
  function kepHtml() {
    if (!KEP || !KEP.unit) return "";
    var bar = function (nm, x) { if (!x || !x.target) return ""; var p = Math.round(100 * x.isi / x.target), k = p >= 90 ? "ok" : p >= 75 ? "wr" : "er";
      return '<div class="kepr"><div class="kept"><span>' + nm + "</span><b class=\"t-" + k + "\">" + p + '%</b></div><div class="kepb"><i class="b-' + k + '" style="width:' + Math.min(100, p) + '%"></i></div><small class="muted">' + x.isi + " dari " + x.target + " jam terisi</small></div>"; };
    return '<div class="card"><h3 style="margin:0 0 4px">' + I.chart + ' Kepatuhan logsheet per shift</h3><p class="muted" style="margin:0 0 8px;font-size:12px">Jam terisi ÷ jam terjadwal, ' + esc(KEP.dari) + " s.d. sekarang</p>" +
      Object.keys(KEP.unit).map(function (u) { var x = KEP.unit[u]; return '<p style="margin:8px 0 2px;font-weight:700">' + esc(NAMA_TIM[u] || u) + "</p>" + bar("Shift pagi", x.P) + bar("Shift siang", x.S) + bar("Shift malam", x.M); }).join("") + "</div>";
  }
  // ---------- v7.11: temuan menjadi perintah kerja (ditugaskan, prioritas, tenggat, bukti selesai) ----------
  var PRIO = { Tinggi: 0, Sedang: 1, Rendah: 2 }, PRIO_K = { Tinggi: "no", Sedang: "wr", Rendah: "" };
  function namaSaya() { return (ambil("ops_akun", {}) || {}).nama || ""; }
  function telat(x) { return x.status !== "Selesai" && !!x.tenggat && x.tenggat < isoTgl(new Date()); }
  function untukSaya(x) { return x.status !== "Selesai" && samaNama(x.ditugaskan, namaSaya()); }
  function urutTemuan(a, b) {
    var pa = PRIO[a.prioritas] != null ? PRIO[a.prioritas] : 3, pb = PRIO[b.prioritas] != null ? PRIO[b.prioritas] : 3;
    if (telat(a) !== telat(b)) return telat(a) ? -1 : 1; if (pa !== pb) return pa - pb;
    var ta = a.tenggat || "9999", tb = b.tenggat || "9999"; return ta < tb ? -1 : ta > tb ? 1 : 0;
  }
  function tmnKartu(x, koor) {
    var saya = samaNama(x.ditugaskan, namaSaya()), tombol = "";
    if (x.status !== "Selesai") {
      if (koor) tombol += '<button class="btn sec sm" data-tmn="' + esc(x.id) + '" data-op="tugas">' + (x.ditugaskan ? "Ubah tugas" : "Tugaskan") + "</button>";
      if (saya && x.status === "Baru") tombol += '<button class="btn sec sm" data-tmn="' + esc(x.id) + '" data-op="mulai">Mulai kerjakan</button>';
      if (koor || saya) tombol += '<button class="btn sm" data-tmn="' + esc(x.id) + '" data-op="selesai">Selesai</button>';
    }
    return '<div class="card tmn' + (telat(x) ? " tlt" : "") + '"><div class="tmh"><b>' + esc(x.jenis) + (x.aset ? " · " + esc(x.aset) : "") + '</b><span class="tmp">' +
      (x.prioritas ? '<em class="pill ' + PRIO_K[x.prioritas] + '">' + esc(x.prioritas) + "</em>" : "") + '<em class="pill ' + (TST[x.status] || "") + '">' + esc(x.status) + "</em></span></div>" +
      '<p style="margin:4px 0">' + esc(x.uraian) + '</p><p class="muted" style="margin:0;font-size:12px">' + esc(x.lokasi) + " · " + esc(tglIndo(x.tanggal)) + (x.mulai ? " " + esc(x.mulai) : "") + " · pelapor " + esc(x.pelapor) + "</p>" +
      (x.ditugaskan ? '<p class="tmpk">Ditugaskan ke <b>' + esc(x.ditugaskan) + "</b>" + (x.tenggat ? " · tenggat " + esc(tglIndo(x.tenggat)) : "") + (telat(x) ? ' · <b class="t-er">terlambat</b>' : "") + "</p>" :
        (x.status !== "Selesai" ? '<p class="tmpk muted">Belum ditugaskan</p>' : "")) +
      (x.oleh ? '<p class="muted" style="margin:4px 0 0;font-size:12px">' + esc(x.status) + " oleh " + esc(x.oleh) + (x.waktuStatus ? " (" + esc(x.waktuStatus) + ")" : "") + (x.catatan ? ": " + esc(x.catatan) : "") + (x.foto ? " · foto bukti ✓" : "") + "</p>" : "") +
      (tombol ? '<div class="row" style="margin-top:8px">' + tombol + "</div>" : "") + "</div>";
  }
  function temuan() {
    var koor = bolehVerif(), D = TEMUAN ? TEMUAN.d : null, hit = { Baru: 0, Ditangani: 0, Selesai: 0 }, nTelat = 0;
    (D || []).forEach(function (x) { hit[x.status] = (hit[x.status] || 0) + 1; if (telat(x)) nTelat++; });
    var buka = (D || []).filter(function (x) { return x.status !== "Selesai"; }).sort(urutTemuan), tutup = (D || []).filter(function (x) { return x.status === "Selesai"; }).slice(0, 10);
    var saya = buka.filter(untukSaya), lain = buka.filter(function (x) { return !untukSaya(x); });
    var k = function (x) { return tmnKartu(x, koor); };
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>' + (koor ? "Temuan & Perintah Kerja" : "Temuan") + "</h2>" +
      '<p class="muted" style="margin:-4px 0 10px">Dari Lapor Kejadian dan angka di luar batas. ' + (koor ? "Tugaskan ke petugas dengan prioritas dan tenggat; petugas menutupnya dengan foto bukti." : "Perintah kerja untuk Anda ada di paling atas.") + "</p>" +
      (V6 === false ? V6_CATATAN : !D ? '<div class="card"><p class="muted" style="margin:0">Memuat…</p></div>' :
        (TEMUAN.gagal ? '<div class="note wr">Gagal memuat temuan. Periksa sinyal lalu buka lagi.</div>' : "") +
        '<div class="tmk"><div class="note er"><small>Baru</small><b>' + hit.Baru + '</b></div><div class="note wr"><small>Ditangani</small><b>' + hit.Ditangani + '</b></div><div class="note ok"><small>Selesai</small><b>' + hit.Selesai + "</b></div></div>" +
        (nTelat ? '<div class="note er" style="margin-top:8px"><b>' + nTelat + " perintah kerja melewati tenggat.</b></div>" : "") +
        (koor ? kepHtml() : "") +
        (saya.length ? '<h3 class="sec">Untuk Anda (' + saya.length + ")</h3>" + saya.map(k).join("") : "") +
        '<h3 class="sec">' + (saya.length ? "Temuan lain yang terbuka" : "Terbuka") + "</h3>" + (lain.length ? lain.map(k).join("") : '<p class="muted">Tidak ada temuan terbuka.</p>') +
        (tutup.length ? '<details class="card"><summary><b>Selesai terakhir</b></summary>' + tutup.map(k).join("") + "</details>" : "") +
        '<div id="pushBox" style="margin-top:10px">' + pushKartu() + "</div>") +
      '<button class="btn sec" style="width:100%;margin-top:12px" data-act="kejadian">+ Lapor kejadian / temuan baru</button>';
    if (!D && V6 !== false) muatTemuan(function () { if (/Memuat…/.test(app.textContent)) temuan(); });
  }
  function cariTemuan(id) { return (TEMUAN ? TEMUAN.d : []).filter(function (x) { return x.id === id; })[0]; }
  function tmnAksi(id, op) {
    var x = cariTemuan(id); if (!x) return;
    if (op === "mulai") return simpanTemuan(x, { status: "Ditangani", catatan: "Mulai dikerjakan" });
    if (op === "tugas") {
      var nama = {}; (JAD ? JAD.rows : []).forEach(function (r) { if (r.n && r.k !== "X") nama[r.n] = r.u; }); nama[namaSaya()] = "Koordinator";
      var opsi = Object.keys(nama).sort().map(function (n) { return '<option value="' + esc(n) + '"' + (samaNama(n, x.ditugaskan) ? " selected" : "") + ">" + esc(n) + " · " + esc(nama[n]) + "</option>"; }).join("");
      var hari = function (n) { return tglPlus(isoTgl(new Date()), n); };
      sheet("<h2>Tugaskan perintah kerja</h2><p class='muted'>" + esc(x.jenis) + (x.aset ? " · " + esc(x.aset) : "") + "</p>" +
        '<label class="f">Petugas<select id="tgN"><option value="">— pilih —</option>' + opsi + "</select></label>" +
        '<label class="f">Prioritas<select id="tgP"><option>Tinggi</option><option selected>Sedang</option><option>Rendah</option></select></label>' +
        '<label class="f">Tenggat<input type="date" id="tgT" value="' + esc(x.tenggat || hari(2)) + '"></label>' +
        '<label class="f">Instruksi untuk petugas<textarea id="tgC" placeholder="mis. cek bearing pompa 2, ganti bila aus"></textarea></label>' +
        '<div class="row" style="margin-top:12px"><button class="btn sec" id="tgB">Batal</button><button class="btn" id="tgK">Tugaskan</button></div>');
      if (x.prioritas) $("#tgP").value = x.prioritas;
      $("#tgP").onchange = function () { if (!x.tenggat) $("#tgT").value = hari({ Tinggi: 1, Sedang: 2, Rendah: 7 }[this.value]); };
      $("#tgB").onclick = tutupSheet;
      $("#tgK").onclick = function () {
        var n = $("#tgN").value; if (!n) return toast("Pilih petugas dulu");
        if (!$("#tgT").value) return toast("Isi tenggat");
        tutupSheet(); simpanTemuan(x, { status: x.status === "Baru" ? "Ditangani" : x.status, ditugaskan: n, prioritas: $("#tgP").value, tenggat: $("#tgT").value, catatan: $("#tgC").value.trim() });
      };
      return;
    }
    if (op === "selesai") {
      var koor = bolehVerif(), FT = null;
      sheet("<h2>Tutup perintah kerja</h2><p class='muted'>" + esc(x.jenis) + (x.aset ? " · " + esc(x.aset) : "") + "</p>" +
        '<label class="f">Apa yang dikerjakan<textarea id="slC" placeholder="mis. bearing pompa 2 diganti, getaran normal kembali"></textarea></label>' +
        '<label class="f">Foto bukti sesudah perbaikan' + (koor ? " (boleh dilewati koordinator)" : " (wajib)") + '<input type="file" accept="image/*" capture="environment" id="slF"></label><div id="slPv" class="muted" style="font-size:12px"></div>' +
        '<div class="row" style="margin-top:12px"><button class="btn sec" id="slB">Batal</button><button class="btn" id="slK">Tandai selesai</button></div>');
      $("#slB").onclick = tutupSheet;
      $("#slF").onchange = function () {
        var f = this.files && this.files[0]; if (!f) return; $("#slPv").textContent = "Memproses foto…"; FT = null;
        olahFoto(f, { k: "TMN-" + x.id, grup: x.lokasi }, "selesai").then(function (r) { FT = r; $("#slPv").innerHTML = '<img src="' + r.url + '" alt="Foto bukti" style="width:100%;border-radius:10px;margin-top:6px">'; })
          .catch(function (e) { $("#slPv").textContent = (e && e.message) || "Foto tidak terbaca"; });
      };
      $("#slK").onclick = function () {
        var c = $("#slC").value.trim(); if (c.length < 5) return toast("Tulis apa yang dikerjakan");
        if (!FT && !koor) return toast("Ambil foto bukti dulu");
        if (FT && !adaSinyal()) return toast("Perlu sinyal untuk mengunggah foto. Coba lagi saat ada sinyal.", 4500);
        var b = this; b.disabled = true; b.textContent = "Mengirim…";
        (FT ? panggil({ aksi: "unggah_foto", id: "tmn-" + x.id + "-" + Date.now(), foto: { kode: "TMN-" + x.id, tanggal: isoTgl(new Date()), slot: "selesai", meta: FT.meta, b64: FT.url.split(",")[1] } }) : Promise.resolve({ ok: true }))
          .then(function (j) { if (!j.ok) throw new Error(j.err); tutupSheet(); simpanTemuan(x, { status: "Selesai", catatan: c, foto: j.id || "" }); })
          .catch(function (e) { b.disabled = false; b.textContent = "Tandai selesai"; toast("Foto gagal diunggah: " + ((e && e.message) || "coba lagi"), 5000); });
      };
    }
  }
  function simpanTemuan(x, d) {
    d.id = x.id;
    kirim({ aksi: "ubah_temuan", data: d }, "Temuan " + x.jenis).then(function (j) {
      if (!j.ok) { toast("Ditolak: " + j.err, 5000); return; }
      x.status = d.status; x.oleh = namaSaya(); x.catatan = d.catatan || ""; x.waktuStatus = "baru saja";
      ["ditugaskan", "prioritas", "tenggat", "foto"].forEach(function (k) { if (d[k]) x[k] = d[k]; });
      toast(j.antre ? "Tersimpan di HP, dikirim saat ada sinyal" : d.ditugaskan ? "Perintah kerja dikirim ke " + d.ditugaskan : "Status diperbarui", 3000); temuan();
    });
  }
  // beranda operator: perintah kerja yang ditugaskan kepadanya
  function pkBanner() {
    if (bolehVerif() || !TEMUAN || !TEMUAN.d) return "";
    var L = TEMUAN.d.filter(untukSaya).sort(urutTemuan); if (!L.length) return "";
    var t = L.filter(telat).length, tg = L.some(function (x) { return x.prioritas === "Tinggi"; });
    return '<button class="note ' + (t || tg ? "er" : "wr") + ' serahb" data-act="temuan">' + I.warn + "<span><b>Perintah kerja untuk Anda (" + L.length + ")</b><small>" +
      (t ? t + " melewati tenggat · " : "") + esc(L[0].jenis) + (L[0].tenggat ? " · tenggat " + esc(tglIndo(L[0].tenggat)) : "") + '</small></span><span class="sa">›</span></button>';
  }
  // dari peringatan logsheet: buka Lapor Kejadian yang sudah terisi
  var PREF_KEJ = null;
  function temuanDariPeringatan(L) {
    PREF_KEJ = { lokasi: U && U.kode === "bgt" ? "BGT 1" : U && U.kode === "darurat" ? "Intake Darurat" : "Intake Mandi Kapau", jenis: "Angka di luar batas normal",
      uraian: "Logsheet " + (U ? U.pendek : "") + " " + tglIndo(F.tanggal) + " jam " + dua(F.jam) + ".00: " + L.join("; ") + "." };
    tutupSheet(); kejadian();
  }

  function salin() {
    var t = ST && ST.terakhir; if (!t) return;
    baca();
    ["v", "hz", "cos"].concat(U.kode !== "bgt" ? ["tekJar"] : []).forEach(function (k) { if (!F[k]) F[k] = t[k] === "" || t[k] == null ? "" : String(t[k]); });
    F.pompa = t.pompa.map(function (p, i) { var o = F.pompa[i]; return { st: p.st || o.st, tek: String(p.tek === "" ? "" : p.tek), v: String(p.v === "" ? "" : p.v), a: String(p.a === "" ? "" : p.a), hz: String(p.hz === "" ? "" : p.hz) }; });
    simpanDraf(); gambarIntake();
    toast("Kondisi pompa disalin. Stan meter dan arus tetap harus dibaca ulang.", 4500);
  }
  // Deret flowmeter dari bot Telegram (cabang telemetri), dipakai bila server Onpoint tidak bisa dijangkau
  var TELE_URL = "https://raw.githubusercontent.com/BPAMBanjarbakula/SkematikSPAM/telemetri/flow.json", TELE = null;
  function teleData() {
    if (TELE && Date.now() - TELE.at < 5 * 6e4) return Promise.resolve(TELE.j);
    return fetchT(TELE_URL + "?t=" + Math.floor(Date.now() / 3e5), { cache: "no-store" }, 12000).then(function (r) { return r.json(); })
      .then(function (j) { TELE = { at: Date.now(), j: j }; return j; }).catch(function () { return null; });
  }
  function teleRows() { return teleData().then(function (j) { var rows = [];
    ["dn900", "pematang"].forEach(function (k) { var s = j && j.stations && j.stations[k]; if (!s) return;
      (s.series || []).concat(s.last ? [s.last] : []).forEach(function (x) { if (x && x.t && x.flow != null) rows.push([x.t, k + "_flow", Number(x.flow), "tele"]); }); });
    return rows; }); }
  // debit flowmeter otomatis (DN900 / Pematang): bacaan terdekat (±30 mnt) dari jam pembacaan; Onpoint dulu, cadangan Telegram
  var PMC = {};
  function flowJam(kind, tglLap, jam, jm) {
    var ms = wita(tglLap, jam, jm), kal = new Date(ms + 8 * 36e5).toISOString().slice(0, 10), key = kal, kol = kind + "_flow";
    var lv = LIVE && LIVE[kind], lt = LIVE && LIVE[kind === "dn900" ? "tDn" : "tPm"];
    if (lv != null && lt && Math.abs(lt - ms) <= 30 * 6e4) return Promise.resolve({ v: lv, t: lt, src: LIVE[kind === "dn900" ? "sDn" : "sPm"] === "Telegram" ? "Telegram" : "" });
    if (!adaSinyal()) return Promise.resolve(null);
    var p = PMC[key] && Date.now() - PMC[key].at < 10 * 6e4 ? Promise.resolve(PMC[key].rows) :
      opGet("mode=range&from=" + kal + "&to=" + kal).then(function (j) {
        if (!j || j.from !== kal || !j.rows) return null;   // jaga-jaga respons cache yang salah
        PMC[key] = { at: Date.now(), rows: j.rows }; return j.rows; });
    var cari = function (rows) { var best = null; (rows || []).forEach(function (r) { if (r[1] !== kol) return; var d = Math.abs(r[0] - ms); if (d <= 30 * 6e4 && (!best || d < best.d)) best = { v: Number(r[2]), t: r[0], d: d, src: r[3] === "tele" ? "Telegram" : "" }; }); return best; };
    return p.then(cari).catch(function () { return null; }).then(function (b) { return b || teleRows().then(cari); });
  }
  function pematangJam(tglLap, jam) { return flowJam("pematang", tglLap, jam, UNITS.bgt.jamMulai); }
  // debit keluar Intake = DN900 + Pematang + Prased (estimasi ±60 L/dtk), sama dengan neraca debit di WebGIS
  function debitIntakeJam(tglLap, jam) {
    return Promise.all([flowJam("dn900", tglLap, jam, UNITS.intake.jamMulai), flowJam("pematang", tglLap, jam, UNITS.intake.jamMulai)]).then(function (x) {
      if (!x[0] || !x[1]) return { dn: x[0], pm: x[1], v: null };
      return { dn: x[0], pm: x[1], v: Math.round((x[0].v + x[1].v + PRASED) * 10) / 10, t: Math.max(x[0].t, x[1].t), src: x[0].src || x[1].src }; }); }
  function isiOtoQ() {
    if (!U.otoDebit || !$("#otoQ")) return;
    var k = F.tanggal + "|" + F.jam; $("#otoQ").textContent = "…";
    debitIntakeJam(F.tanggal, Number(F.jam)).then(function (q) {
      if (!$("#otoQ") || F.tanggal + "|" + F.jam !== k) return;
      var v = function (b) { return b ? fmt(Math.round(b.v)) : "–"; };
      $("#otoQ").textContent = q.v != null ? fmt(Math.round(q.v)) + " L/dtk" : "–";
      $("#otoQK").textContent = q.v != null ? "DN900 " + v(q.dn) + " + Pematang " + v(q.pm) + " + Prased ±" + PRASED + " · " + (q.src ? "laporan Onpoint via Telegram (server Onpoint terputus) " : "server Onpoint ") + jamWita(q.t) + " WITA" :
        (Date.now() < wita(F.tanggal, Number(F.jam), U.jamMulai) + 60 * 6e4 ? "menunggu flowmeter; terisi otomatis saat dikirim" : "data flowmeter belum tersedia (DN900 " + v(q.dn) + ", Pematang " + v(q.pm) + "); kolom dikosongkan");
    });
  }
  function isiOtoPm() {
    if (!U.otoPematang || !$("#otoPm")) return;
    var k = F.tanggal + "|" + F.jam; $("#otoPm").textContent = "…";
    pematangJam(F.tanggal, Number(F.jam)).then(function (pm) {
      if (!$("#otoPm") || F.tanggal + "|" + F.jam !== k) return;
      $("#otoPm").textContent = pm ? fmt(Math.round(pm.v)) + " L/dtk" : "–";
      $("#otoPmK").textContent = pm ? (pm.src === "Telegram" ? "laporan Onpoint via Telegram (server Onpoint terputus) " : "server Onpoint ") + jamWita(pm.t) + " WITA · otomatis" : (Date.now() < wita(F.tanggal, Number(F.jam), U.jamMulai) + 60 * 6e4 ? "menunggu logger; terisi otomatis saat dikirim" : "data logger belum tersedia; kolom dikosongkan");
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
        '</ul>Bila angka sudah benar, tulis penjelasannya di catatan.</div>' +
        '<div class="note er" style="margin-top:8px"><b>Yang harus dilakukan</b><ol style="margin:4px 0 0;padding-left:18px"><li>Baca ulang alat ukur; pastikan angka tidak salah ketik.</li><li>Bila benar menyimpang: periksa pompa/panel di lokasi dan foto alat ukurnya.</li><li>Telepon Koordinator, lalu catat sebagai temuan supaya ditindaklanjuti.</li></ol>' +
        '<button class="btn sm" style="margin-top:8px" id="tmnPer">Catat sebagai temuan ›</button></div>' +
        '<label class="f">Catatan<textarea id="catPeringatan">' + esc(F.catatan) + "</textarea></label>";
    }
    html += '<div class="row" style="margin-top:14px"><button class="btn sec" id="batal">Periksa lagi</button><button class="btn" id="yakin">Kirim</button></div>';
    sheet(html);
    $("#batal").onclick = tutupSheet;
    if ($("#tmnPer")) $("#tmnPer").onclick = function () { temuanDariPeringatan(r.peringatan); };
    $("#yakin").onclick = function () {
      if (r.peringatan.length) {
        var c = $("#catPeringatan").value.trim();
        if (c.length < 5) { toast("Tulis penjelasan singkat di catatan dulu"); return; }
        F.catatan = c;
      }
      this.disabled = true;
      var data = rapikanAngka(JSON.parse(JSON.stringify(F))); data.jam = Number(data.jam); if (r.peringatan.length) data.peringatan = r.peringatan.slice(0, 8);
      if (LIVE && Date.now() - LIVE.t < 90 * 6e4) data.otomatis = { awlr: segar(LIVE.tAw) ? LIVE.awlr : null, dn900: segar(LIVE.tDn) ? LIVE.dn900 : null, pematang: segar(LIVE.tPm) ? LIVE.pematang : null, t: LIVE.t };
      var ket = U.pendek + " " + tglIndo(F.tanggal) + " jam " + dua(F.jam) + ".00", Ukirim = U;
      (U.otoPematang ? pematangJam(F.tanggal, F.jam) : U.otoDebit ? debitIntakeJam(F.tanggal, F.jam) : Promise.resolve(null)).then(function (pm) {
      if (Ukirim.otoPematang) { data.debit = pm ? Math.round(pm.v * 10) / 10 : ""; if (pm) { data.otomatis = data.otomatis || {}; data.otomatis.pematang = pm.v; data.otomatis.sumber = pm.src ? "Telegram (laporan Onpoint)" : "Server Onpoint"; } }
      if (Ukirim.otoDebit) { data.debit = pm && pm.v != null ? pm.v : ""; data.otomatis = data.otomatis || {}; if (pm && pm.dn) data.otomatis.dn900 = pm.dn.v; if (pm && pm.pm) data.otomatis.pematang = pm.pm.v; if (pm && pm.v != null) data.otomatis.sumber = pm.src ? "Telegram (laporan Onpoint)" : "Server Onpoint"; }
      return kirim({ aksi: "kirim_" + Ukirim.kode, data: data }, ket); }).then(function (j) {
        tutupSheet();
        if (!j.ok) { sheet("<h2>Ditolak</h2><div class='note er'>" + esc(j.err) + '</div><button class="btn" onclick="document.getElementById(\'ov\').click()">Tutup</button>'); return; }
        toast(j.antre ? "Tidak ada sinyal. Tersimpan di HP, dikirim otomatis nanti." : "Terkirim: " + ket, 4000);
        if (ambil("ops_tanya_wa", true)) tawarWA(Ukirim, data);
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
      }).catch(function (e) { tutupSheet(); galat(e, "mengirim logsheet"); });
    };
  }
  function lihatGagal() {
    var g = ambil("ops_gagal", []);
    sheet("<h2>Kiriman ditolak</h2>" + g.map(function (x) { return '<div class="note er"><b>' + esc(x.ket) + "</b><br>" + esc(x.err) + "</div>"; }).join("") +
      '<p class="muted">Bila penyebabnya hanya gangguan server, tekan Kirim ulang (tidak akan tercatat ganda). Bila tetap ditolak, sampaikan ke koordinator agar dicatat manual.</p>' +
      '<div class="row" style="margin-top:12px"><button class="btn sec" id="hapusGagal">Hapus daftar</button><button class="btn" id="ulangGagal">Kirim ulang</button></div>');
    $("#ulangGagal").onclick = function () {
      var id = {}; antrean().forEach(function (x) { id[x.req.id] = 1; });
      simpan("ops_antrean", antrean().concat(g.filter(function (x) { return x.req && !id[x.req.id]; }).map(function (x) { return { req: x.req, ket: x.ket, nama: x.nama || "" }; })));
      simpan("ops_gagal", []); tutupSheet(); perbaruiInfoAntrean(); toast("Dikirim ulang…"); kirimAntrean(); };
    $("#hapusGagal").onclick = function () { simpan("ops_gagal", []); tutupSheet(); perbaruiInfoAntrean(); };
  }

  // ---------- lapor kejadian ----------
  function kejadian() {
    var d = new Date();
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>Lapor Kejadian</h2>' +
      '<div class="card"><div class="grid"><label class="f">Tanggal<input type="date" id="kTgl" value="' + isoTgl(d) + '"></label>' +
      '<label class="f">Lokasi<select id="kLok"><option value="Intake Mandi Kapau">Intake</option><option>Intake Darurat</option><option>BGT 1</option><option>BGT 2</option><option>Pipa transmisi</option><option>IPA Pinus</option></select></label>' +
      '<label class="f">Jam mulai<input type="time" id="kMulai" value="' + dua(d.getHours()) + ":" + dua(d.getMinutes()) + '"></label>' +
      '<label class="f">Jam selesai<input type="time" id="kSelesai"><span class="hint">kosongkan bila belum selesai</span></label></div>' +
      '<label class="f" style="margin-top:10px">Aset<select id="kAset">' + asetOpsi("Intake") + "</select></label>" +
      '<label class="f" style="margin-top:10px">Jenis kejadian<select id="kJenis"><option value="">— pilih —</option>' + JENIS.map(function (j) { return "<option>" + j + "</option>"; }).join("") + "</select></label>" +
      '<label class="f" style="margin-top:10px">Uraian kejadian<textarea id="kUraian" placeholder="Apa yang terjadi, kapan diketahui, dampaknya"></textarea></label>' +
      '<label class="f" style="margin-top:10px">Tindakan yang dilakukan<textarea id="kTindakan" placeholder="Langkah yang sudah diambil"></textarea></label></div>' +
      '<div class="bar"><div class="in"><button class="btn" data-act="kirimKejadian">Kirim laporan</button></div></div>';
    $("#kLok").onchange = function () { $("#kAset").innerHTML = asetOpsi(this.value); };
    if (PREF_KEJ) { var pf = PREF_KEJ; PREF_KEJ = null; $("#kLok").value = pf.lokasi; $("#kAset").innerHTML = asetOpsi(pf.lokasi);
      if (![].some.call($("#kJenis").options, function (o) { return o.value === pf.jenis; })) $("#kJenis").insertAdjacentHTML("beforeend", "<option>" + esc(pf.jenis) + "</option>");
      $("#kJenis").value = pf.jenis; $("#kUraian").value = pf.uraian; }
  }
  function asetOpsi(lok) {
    var pre = /BGT 1/.test(lok) ? "BGT1-" : /BGT 2/.test(lok) ? "BGT2-" : /Darurat/.test(lok) ? "DAR-" : /Pipa/.test(lok) ? "TRS-" : /IPA/.test(lok) ? "IPA-" : /Intake/.test(lok) ? "INT-" : "";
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
  var GLOK = [["Intake Mandi Kapau", "Genset Intake (Bendung) · FM.08-TRS-02"], ["Intake Darurat", "Genset Intake Darurat · FM.08-TRS-04"], ["BGT 1", "Genset BGT 1 · FM.08-TRS-11"], ["IPA Pinus", "Genset IPA · FM.08-PRO-02"]];
  var GF = [["hm", "Hour meter (jam)", "stan jam pada panel genset"], ["tek", "Tekanan oli (kg/cm²)", ""], ["temp", "Suhu (°C)", "suhu mesin / air pendingin"], ["v", "Tegangan (V)", ""],
    ["a", "Arus (A)", ""], ["hz", "Frekuensi (Hz)", ""], ["rpm", "Putaran (rpm)", ""], ["solar", "Pemakaian solar (L)", "isi bila ada pengisian/pemakaian"], ["oli", "Pemakaian oli (L)", ""]];
  var G = null, GS = null;
  function genset() {
    var d = new Date(), tl = new Date(d.getTime()); if (d.getHours() < 7) tl.setDate(tl.getDate() - 1);
    G = ambil("ops_draf_genset", null) || { lokasi: timSaya() === "pro" ? "IPA Pinus" : "BGT 1", tanggal: isoTgl(tl), jam: d.getHours(), ket: "" };
    gambarGenset(); muatGenset();
  }
  function muatGenset() {
    if (!adaSinyal()) return;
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
      '<div class="note bl" style="margin-top:10px">Isi hanya saat genset berjalan (PLN padam, uji beban mingguan, atau pemanasan). Form kertas: FM.08-TRS-02 (genset intake), FM.08-TRS-04 (genset intake darurat), FM.08-TRS-11 (genset BGT), FM.08-PRO-02 (genset IPA).</div></div>' +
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
    rapikanAngka(data); kirim({ aksi: "kirim_genset", data: data }, "Genset " + G.lokasi + " " + dua(G.jam) + ".00").then(function (j) {
      if (!j.ok) { toast("Ditolak: " + j.err, 5000); return; }
      toast(j.antre ? "Tidak ada sinyal. Tersimpan di HP, dikirim otomatis nanti." : "Catatan genset terkirim", 3500);
      GF.forEach(function (x) { if (x[0] !== "hm") G[x[0]] = ""; }); G.jam = (G.jam + 1) % 24; if (G.jam === 7) { var tt = new Date(G.tanggal + "T00:00:00"); tt.setDate(tt.getDate() + 1); G.tanggal = isoTgl(tt); } G.ket = ""; simpan("ops_draf_genset", G); gambarGenset(); muatGenset();
    });
  }

  // ---------- v7.16: logsheet per jam IPA untuk operator Produksi (FM.08-PRO-01 Laporan Harian Operasional + FM.08-PRO-13 Monitoring Harian) ----------
  // Satu isian per jam menggantikan dua lembar kertas. Hari laporan mulai pukul 08.00, sama seperti form.
  var IPW = [["250", "WTP 250"], ["500", "WTP 500"]];
  // titik pantau per tahap: [kunci, nama, pilihan [nilai, teks, normal?], petunjuk bila tidak normal (POS.08.PRO-01)]
  var IPT = [
    ["koag", "Koagulasi", [["Normal", "Normal", 1], ["Gangguan", "Gangguan"]], "Cek pompa dosing dan aliran PAC, lalu bak pengaduk cepat. Minta jar test ke Laboratorium bila perlu.", "IK.08.PRO-02"],
    ["flok", "Flokulasi", [["Baik", "Flok baik", 1], ["Halus", "Flok halus"], ["Terapung", "Flok terapung"]], "Flok tidak terbentuk wajar: cocokkan dosis PAC dengan hasil jar test dan periksa pengadukan lambat.", "IK.08.PRO-04"],
    ["sed", "Sedimentasi", [["Jernih", "Jernih", 1], ["Keruh", "Keruh"], ["Buang lumpur", "Perlu buang lumpur"]], "Atur pembuangan lumpur dan amati kekeruhan air keluar sedimentasi.", "IK.08.PRO-05"],
    ["filt", "Filtrasi", [["Normal", "Normal", 1], ["Perlu backwash", "Perlu backwash"], ["Gangguan", "Gangguan"]], "Periksa kehilangan tekanan (headloss) dan ketinggian air filter; lakukan backwash sesuai ketentuan.", "IK.08.PRO-06 / PRO-07"]];
  var IP = null, IPS = null;
  var IPJ = []; (function () { for (var h = 0; h < 24; h++) IPJ.push((h + 8) % 24); })();
  function ipTanggal() { var d = new Date(); if (d.getHours() < 8) d.setDate(d.getDate() - 1); return isoTgl(d); }
  function ipBaru(tgl, jam) { var u = {}; IPW.forEach(function (w) { u[w[0]] = { op: "Jalan", bak: "", stroke: "", kons: "", scu: "", level: "", koag: "", flok: "", sed: "", filt: "", head: "", bw: "Tidak" }; }); return { tanggal: tgl || ipTanggal(), jam: jam == null ? new Date().getHours() : jam, stan: "", debit: "", debitOto: false, hz: "", catatan: "", u: u }; }
  function ipa() {
    IP = ambil("ops_draf_ipa", null); if (!IP || !IP.u || !IP.u["250"]) IP = ipBaru();
    // draf kosong dari jam lampau: pindah ke jam sekarang supaya tidak salah jam
    if (!ipTerisi(IP)) { IP.tanggal = ipTanggal(); IP.jam = new Date().getHours(); }
    IPS = ambil("ops_status_ipa", null);
    ipGambar(); ipMuat();
    if (!JAD || Date.now() - JAD.t > 30 * 6e4) muatJadwal(function () { var e = $("#ipPet"); if (e) e.textContent = petugasTeks("ipa", IP.tanggal, IP.jam); });
    muatLive(function () { ipDebitOto(); });
  }
  function ipTerisi(d) { return !!(d.stan || d.hz || d.catatan || IPW.some(function (w) { var x = d.u[w[0]]; return x.op !== "Jalan" || x.bak || x.stroke || x.kons || x.scu || x.level || IPT.some(function (t) { return x[t[0]]; }); })); }
  function ipMuat() {
    if (!adaSinyal()) return; var tgl = IP.tanggal;
    panggil({ aksi: "status_ipa", tanggal: tgl }).then(function (j) {
      if (!$("#ipChips") || tgl !== IP.tanggal) return;
      if (!j.ok) { if (/tidak dikenal/i.test(j.err || "")) { var e = $("#ipSrv"); if (e) e.innerHTML = '<div class="note bl">Server logsheet IPA belum diperbarui. Isian tetap tersimpan di HP ini; hubungi Koordinator/Ade.</div>'; } return; }
      j.tanggal = tgl; IPS = j; simpan("ops_status_ipa", j); ipChips(); ipHint(); ipCek();
    }).catch(function () {});
  }
  function ipDebitOto() { // debit air baku dari logger DN900 (Onpoint); operator boleh mengganti dengan angka di alat
    if (!IP || !$("#ip_debit") || !LIVE || !segar(LIVE.tDn) || LIVE.dn900 == null) return;
    if (IP.tanggal !== ipTanggal() || Number(IP.jam) !== new Date().getHours()) return;
    if (!IP.debit || IP.debitOto) { IP.debit = String(Math.round(LIVE.dn900 * 10) / 10).replace(".", ","); IP.debitOto = true; $("#ip_debit").value = IP.debit; simpan("ops_draf_ipa", IP); }
    var h = $("#h_ip_debit"); if (h) h.textContent = IP.debitOto ? "otomatis dari logger, pukul " + jamWita(LIVE.tDn) : "logger: " + fmt(Math.round(LIVE.dn900 * 10) / 10);
  }
  function ipSeg(w, k, ops) { var v = IP.u[w][k]; return '<div class="sg2" data-w="' + w + '" data-k="' + k + '" role="group">' + ops.map(function (o) { return '<button type="button" data-v="' + esc(o[0]) + '" aria-pressed="' + (v === o[0]) + '" class="' + (v === o[0] ? "on" : "") + (o[2] ? " baik" : "") + '">' + esc(o[1]) + "</button>"; }).join("") + "</div>"; }
  function ipUnit(w) {
    var k = w[0], x = IP.u[k], t = IPS && IPS.terakhir && IPS.terakhir.u ? IPS.terakhir.u[k] : null, hl = function (f) { return t && t[f] !== "" && t[f] != null ? "lalu " + fmt(t[f]) : ""; };
    return '<div class="card ipu" id="ipu' + k + '"><h3>' + I.tank + " " + w[1] + '<span class="tag">IPA ' + k + ' L/dtk</span></h3>' +
      ipSeg(k, "op", [["Jalan", "Beroperasi", 1], ["Berhenti", "Berhenti"]]) +
      '<div class="ipisi" style="display:' + (x.op === "Berhenti" ? "none" : "block") + '">' +
      '<p class="ips">Pompa dosing PAC</p><div class="grid">' + inp("ip" + k + "bak", "No. bak", x.bak, { hint: hl("bak") }) + inp("ip" + k + "stroke", "Stroke / skala", x.stroke, { hint: hl("stroke") }) +
      inp("ip" + k + "kons", "Konsentrasi (%)", x.kons, { hint: hl("kons") }) + inp("ip" + k + "scu", "Nilai SCU", x.scu, { hint: hl("scu") }) + "</div>" +
      (t ? '<button type="button" class="btn sec sm" data-act="ipSalin" data-w="' + k + '" style="margin-top:8px">↻ Setelan PAC sama dengan jam lalu</button>' : "") +
      '<p class="ips">Kondisi tiap tahap <button type="button" class="lnk" data-act="ipNormal" data-w="' + k + '">Sudah dicek, semua normal</button></p>' +
      IPT.map(function (q) { return '<div class="ipt"><b>' + q[1] + "</b>" + ipSeg(k, q[0], q[2]) + '<div class="iptip" id="tip' + k + q[0] + '"></div></div>'; }).join("") +
      '<div class="grid" style="margin-top:6px">' + inp("ip" + k + "head", "Headloss filter", x.head, { hint: "bila terbaca" }) + inp("ip" + k + "level", "Level reservoir", x.level, { hint: hl("level") }) + "</div>" +
      '<div class="ipt"><b>Backwash pada jam ini?</b>' + ipSeg(k, "bw", [["Tidak", "Tidak"], ["Ya", "Ya"]]) + "</div></div></div>";
  }
  function ipGambar() {
    var t = IPS && IPS.terakhir;
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>Logsheet IPA Pinus</h2><div id="infoAntrean">' + infoAntreanHtml() + '</div><div id="ipSrv"></div>' +
      '<div class="card"><div class="grid"><label class="f">Tanggal laporan<input type="date" id="ipTgl" value="' + IP.tanggal + '"></label><label class="f">Jam pembacaan<select id="ipJam">' +
      IPJ.map(function (h) { return '<option value="' + h + '"' + (h === Number(IP.jam) ? " selected" : "") + ">" + dua(h) + ".00</option>"; }).join("") + "</select></label></div>" +
      '<p class="muted" style="margin-top:8px">Shift <b id="ipSh">' + shift(Number(IP.jam)) + '</b> · Petugas terjadwal: <b id="ipPet">' + esc(petugasTeks("ipa", IP.tanggal, Number(IP.jam))) + "</b>. Pembacaan 00.00–07.00 memakai tanggal hari sebelumnya, sama seperti form kertas.</p>" +
      '<div class="muted" style="margin:10px 0 6px">Jam yang sudah terisi:</div><div class="chips" id="ipChips"></div></div>' +
      '<div class="card"><h3>' + I.pipe + ' Air baku masuk</h3><div class="grid">' + inp("ip_stan", "Stan flowmeter (m³)", IP.stan, { hint: t ? hintLalu(t, "stan") : "" }) + inp("ip_debit", "Debit (L/dtk)", IP.debit) + inp("ip_hz", "Tekanan intake (Hz)", IP.hz, { hint: t && t.hz !== "" ? "lalu " + fmt(t.hz) : "" }) + "</div></div>" +
      IPW.map(ipUnit).join("") +
      '<div class="card"><label class="f">Catatan<textarea id="ipCat" placeholder="Wajib diisi bila ada tahap yang tidak normal: apa yang terjadi dan apa yang dilakukan">' + esc(IP.catatan) + "</textarea></label></div>" +
      '<div id="ipCek"></div><p class="muted" style="margin:0 0 12px;font-size:12.5px">Menggantikan FM.08-PRO-01 dan FM.08-PRO-13. Tahap-tahap ini juga titik yang dipantau dalam RPAM: setiap kondisi tidak normal tercatat beserta tindakannya.</p>' +
      '<div class="bar"><div class="in"><button class="btn sec" data-act="ipKosong" style="flex:0 0 32%">Kosongkan</button><button class="btn" id="ipKirimB" data-act="ipKirim">Kirim jam ' + dua(Number(IP.jam)) + ".00</button></div></div>";
    ipChips(); ipTips(); ipCek(); ipDebitOto();
    $("#ipTgl").onchange = function () { ipBaca(); if (!IP.tanggal) IP.tanggal = ipTanggal(); ipSimpan(); $("#ipPet").textContent = petugasTeks("ipa", IP.tanggal, IP.jam); ipChips(); ipMuat(); };
    $("#ipJam").onchange = function () { ipBaca(); if (IP.debitOto) { IP.debit = ""; IP.debitOto = false; $("#ip_debit").value = ""; $("#h_ip_debit").textContent = ""; } ipSimpan(); $("#ipSh").textContent = shift(IP.jam); $("#ipPet").textContent = petugasTeks("ipa", IP.tanggal, IP.jam); $("#ipKirimB").textContent = "Kirim jam " + dua(IP.jam) + ".00"; ipChips(); ipCek(); ipDebitOto(); };
    $("#ip_debit").addEventListener("input", function () { IP.debitOto = false; });
    app.oninput = function (e) { if ($("#ipCat") && /^ip/.test(e.target.id || "")) { ipBaca(); ipSimpan(); ipCek(); } };
  }
  function ipSimpan() { simpan("ops_draf_ipa", IP); }
  function ipBaca() {
    if (!$("#ipCat")) return; IP.tanggal = $("#ipTgl").value; IP.jam = Number($("#ipJam").value); IP.stan = $("#ip_stan").value.trim(); IP.debit = $("#ip_debit").value.trim(); IP.hz = $("#ip_hz").value.trim(); IP.catatan = $("#ipCat").value;
    IPW.forEach(function (w) { ["bak", "stroke", "kons", "scu", "head", "level"].forEach(function (f) { IP.u[w[0]][f] = $("#ip" + w[0] + f).value.trim(); }); });
  }
  function ipChips() {
    var e = $("#ipChips"); if (!e) return; var isi = {};
    if (IPS && IPS.tanggal === IP.tanggal) (IPS.terisi || []).forEach(function (x) { isi[x.jam] = x; });
    antrean().forEach(function (q) { if (q.req.aksi === "kirim_ipa" && q.req.data.tanggal === IP.tanggal) isi[q.req.data.jam] = { antre: true }; });
    e.innerHTML = IPJ.map(function (h) { var x = isi[h]; return '<span class="chip ' + (x ? (x.antre || x.cekArus !== "OK" || x.cekStan !== "OK" ? "wr" : "ok") : "") + (h === Number(IP.jam) ? " sel" : "") + '" title="' + (x && x.operator ? esc(x.operator) : "") + '">' + dua(h) + "</span>"; }).join("");
  }
  function ipHint() { var t = IPS && IPS.terakhir, h = $("#h_ip_stan"); if (t && h) h.textContent = hintLalu(t, "stan").replace(/<[^>]+>/g, ""); }
  function ipNormalkah(t, v) { return t[2].some(function (o) { return o[0] === v && o[2]; }); }
  function ipTips() { IPW.forEach(function (w) { IPT.forEach(function (t) { var e = $("#tip" + w[0] + t[0]), v = IP.u[w[0]][t[0]]; if (e) e.innerHTML = v && !ipNormalkah(t, v) ? '<div class="note wr">' + esc(t[3]) + ' <small>' + t[4] + "</small></div>" : ""; }); }); }
  function ipGangguan() { var g = []; IPW.forEach(function (w) { var x = IP.u[w[0]]; if (x.op === "Berhenti") return; IPT.forEach(function (t) { if (x[t[0]] && !ipNormalkah(t, x[t[0]])) g.push(w[1] + " " + t[1].toLowerCase() + ": " + x[t[0]].toLowerCase()); }); }); return g; }
  // yang belum lengkap (menahan kiriman) dan yang perlu diperiksa ulang (boleh dikirim bila sudah benar)
  function ipPeriksa() {
    var kurang = [], cek = [], ang = function (v, n, wajib) { if (v === "" || v == null) { if (wajib) kurang.push(n + " belum diisi"); return null; } var a = num(v); if (isNaN(a)) { kurang.push(n + " bukan angka"); return null; } return a; };
    if (!IP.tanggal) kurang.push("Tanggal laporan belum diisi");
    var d = new Date(), kini = kunciIpa(ipTanggal(), d.getHours()); if (IP.tanggal && kunciIpa(IP.tanggal, IP.jam) > kini) kurang.push("Jam " + dua(IP.jam) + ".00 belum tiba");
    if (IPS && IPS.tanggal === IP.tanggal && (IPS.terisi || []).some(function (x) { return Number(x.jam) === Number(IP.jam); })) kurang.push("Jam " + dua(IP.jam) + ".00 sudah terisi");
    var st = ang(IP.stan, "Stan flowmeter", 1), db = ang(IP.debit, "Debit", 1); ang(IP.hz, "Tekanan intake", 0);
    IPW.forEach(function (w) { var x = IP.u[w[0]]; if (x.op === "Berhenti") return;
      ["stroke:Stroke", "kons:Konsentrasi PAC", "scu:Nilai SCU", "level:Level reservoir", "head:Headloss"].forEach(function (f) { f = f.split(":"); ang(x[f[0]], w[1] + " · " + f[1], f[0] === "stroke" || f[0] === "kons" || f[0] === "level"); });
      IPT.forEach(function (t) { if (!x[t[0]]) kurang.push(w[1] + " · kondisi " + t[1].toLowerCase() + " belum dipilih"); });
      var k = num(x.kons); if (k != null && !isNaN(k) && (k <= 0 || k > 100)) cek.push(w[1] + ": konsentrasi PAC " + fmt(k) + "% tidak wajar"); });
    var g = ipGangguan(); if (g.length && IP.catatan.trim().length < 5) kurang.push("Tulis tindakan di catatan karena ada kondisi tidak normal");
    if (IPW.every(function (w) { return IP.u[w[0]].op === "Berhenti"; }) && IP.catatan.trim().length < 5) kurang.push("Kedua IPA berhenti: tulis alasannya di catatan");
    var t = IPS && IPS.terakhir;
    if (t && st != null && t.stan !== "" && t.stan != null) { var bh = kunciAbs(IP.tanggal, IP.jam) - kunciAbs(t.tanggal, t.jam), sel = st - Number(t.stan);
      if (bh > 0 && sel < 0) cek.push("Stan flowmeter lebih kecil dari pembacaan terakhir (" + fmt(t.stan) + ")");
      else if (bh > 0 && bh <= 6 && db) { var q = sel * 1000 / (bh * 3600); if (Math.abs(q - db) > Math.max(60, db * .25)) cek.push("Selisih stan setara ±" + Math.round(q) + " L/dtk, sedangkan debit tertulis " + fmt(db) + " L/dtk"); } }
    return { kurang: kurang, cek: cek, g: g };
  }
  function kunciIpa(t, j) { return Number(String(t).replace(/-/g, "")) * 100 + (Number(j) < 8 ? Number(j) + 24 : Number(j)); }
  function kunciAbs(t, j) { j = Number(j); return Math.round(new Date(t + "T00:00:00").getTime() / 36e5) + (j < 8 ? j + 24 : j); }
  function ipCek() {
    var e = $("#ipCek"); if (!e) return; var p = ipPeriksa(), mulai = ipTerisi(IP);
    e.innerHTML = (p.g.length ? '<div class="note er"><b>Kondisi tidak normal</b><br>' + p.g.map(esc).join("<br>") + '<br><button type="button" class="btn sec sm" style="margin-top:8px" data-act="ipLapor">Buat laporan kejadian</button></div>' : "") + (mulai && p.cek.length ? '<div class="note wr"><b>Periksa lagi</b><br>' + p.cek.map(esc).join("<br>") + "</div>" : "");
  }
  function ipKirim() {
    ipBaca(); ipSimpan(); var p = ipPeriksa();
    if (p.kurang.length) { sheet("<h2>Belum lengkap</h2><div class='note er'><ul style='margin:0 0 0 18px'>" + p.kurang.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul></div><div class='row' style='margin-top:14px'><button class='btn' id='ipOke'>Lengkapi</button></div>"); $("#ipOke").onclick = tutupSheet; return; }
    if (p.cek.length && !ipKirim.ok) {
      sheet("<h2>Periksa dulu</h2><div class='note wr'><ul style='margin:0 0 0 18px'>" + p.cek.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul></div><p class='muted'>Kalau angka di alat memang begitu, tetap kirim. Peringatan ini ikut tercatat.</p><div class='row' style='margin-top:14px'><button class='btn sec' id='ipBatal'>Periksa lagi</button><button class='btn' id='ipYakin'>Tetap kirim</button></div>");
      $("#ipBatal").onclick = tutupSheet; $("#ipYakin").onclick = function () { tutupSheet(); ipKirim.ok = true; ipKirim(); }; return;
    }
    ipKirim.ok = false; if (ipKirim.jalan) return; ipKirim.jalan = true;
    var data = JSON.parse(JSON.stringify(IP)); rapikanAngka(data); IPW.forEach(function (w) { rapikanAngka(data.u[w[0]]); });
    data.peringatan = p.g.concat(p.cek); data.otomatis = LIVE && segar(LIVE.tDn) ? { dn900: LIVE.dn900 } : {};
    var b = $("#ipKirimB"); if (b) { b.disabled = true; b.textContent = "Mengirim…"; }
    kirim({ aksi: "kirim_ipa", data: data }, "Logsheet IPA " + dua(IP.jam) + ".00").then(function (j) {
      ipKirim.jalan = false; if (b) { b.disabled = false; b.textContent = "Kirim jam " + dua(IP.jam) + ".00"; }
      if (!j.ok) { toast(/tidak dikenal/i.test(j.err || "") ? "Server IPA belum diperbarui. Isian tetap tersimpan di HP ini." : "Ditolak: " + j.err, 6000); return; }
      toast(j.antre ? "Tidak ada sinyal. Tersimpan di HP, dikirim otomatis nanti." : "Logsheet IPA jam " + dua(IP.jam) + ".00 terkirim", 3500);
      if (IPS && IPS.tanggal === IP.tanggal && !j.antre) IPS.terisi.push({ jam: IP.jam, operator: namaSaya(), cekStan: "OK", cekArus: p.g.length || p.cek.length ? "Cek" : "OK" });
      if (IPS) { IPS.terakhir = data; simpan("ops_status_ipa", IPS); }
      // jam berikutnya; pukul 08.00 berarti hari laporan baru
      var jb = (IP.jam + 1) % 24, tb = jb === 8 ? tglPlus(IP.tanggal, 1) : IP.tanggal, op = {}; IPW.forEach(function (w) { op[w[0]] = IP.u[w[0]].op; });
      IP = ipBaru(tb, jb); IPW.forEach(function (w) { IP.u[w[0]].op = op[w[0]]; }); ipSimpan(); ipGambar(); ipMuat(); window.scrollTo(0, 0);
    });
  }
  function ipLapor() { // teruskan kondisi tidak normal ke Lapor Kejadian
    ipBaca(); ipSimpan(); var c = IP.catatan.trim();
    PREF_KEJ = { lokasi: "IPA Pinus", jenis: "Lainnya", uraian: "Logsheet IPA jam " + dua(IP.jam) + ".00: " + ipGangguan().join("; ") + "." };
    kejadian(); var e = $("#kTindakan"); if (e) e.value = c; window.scrollTo(0, 0);
  }
  function ipAksi(act, w) {
    if (act === "ipKirim") return ipKirim();
    if (act === "ipLapor") return ipLapor();
    ipBaca();
    if (act === "ipKosong") { if (!confirm("Kosongkan semua isian?")) return; IP = ipBaru(IP.tanggal, IP.jam); }
    else if (act === "ipNormal") IPT.forEach(function (t) { IP.u[w][t[0]] = t[2][0][0]; });
    else if (act === "ipSalin") { var x = IPS && IPS.terakhir && IPS.terakhir.u && IPS.terakhir.u[w]; if (x) ["bak", "stroke", "kons"].forEach(function (f) { IP.u[w][f] = x[f] == null ? "" : fmt(x[f]).replace("–", ""); }); }
    ipSimpan(); var y = window.scrollY; ipGambar(); window.scrollTo(0, y);
  }
  // form harian: susunan FM.08-PRO-01 dan FM.08-PRO-13
  function ipTabel(tgl, rows, verif) {
    var by = {}; rows.forEach(function (r) { by[Number(r.jam)] = r; }); var v = function (x) { return x === "" || x == null ? "" : esc(fmt(x)); };
    var isi = IPJ.map(function (h) { return by[h]; }).filter(Boolean), hd = function (no, judul) { return '<div class="fmhd"><div><small>FORMULIR · BLU Balai Pengelolaan Air Minum Banjarbakula Provinsi Kalimantan Selatan</small><b>' + judul + "</b><span>HARI/TANGGAL: " + HRN[new Date(tgl + "T12:00:00").getDay()] + ", " + tglIndo(tgl) + '</span></div><div class="fmno">No.Dok. : ' + no + "<br>Edisi : 1 · Revisi : 0<br>Sumber : aplikasi OPS Bakula</div></div>"; };
    var a = '<tr><th rowspan="3">JAM</th><th colspan="2">FLOWMETER AIR BAKU UTAMA</th><th>TEKANAN INTAKE</th>' + IPW.map(function (w) { return '<th colspan="4">' + w[1].toUpperCase() + " LPS</th>"; }).join("") + '<th rowspan="3">OPERATOR / CATATAN</th></tr><tr><th rowspan="2">m³</th><th rowspan="2">Lps</th><th rowspan="2">Hz</th>' + IPW.map(function () { return '<th colspan="3">POMPA DOSING PAC</th><th rowspan="2">LEVEL RESV</th>'; }).join("") + "</tr><tr>" + IPW.map(function () { return "<th>No. Bak / Skala</th><th>Kons (%)</th><th>Nilai SCU</th>"; }).join("") + "</tr>" +
      IPJ.map(function (h) { var r = by[h]; if (!r) return '<tr class="kos"><td>' + dua(h) + '.00</td><td colspan="12"></td></tr>';
        return "<tr><td>" + dua(h) + ".00</td><td>" + v(r.stan) + "</td><td>" + v(r.debit) + "</td><td>" + v(r.hz) + "</td>" + IPW.map(function (w) { var x = r.u[w[0]]; return x.op === "Berhenti" ? '<td colspan="4" class="st">BERHENTI</td>' : "<td>" + (x.bak !== "" ? v(x.bak) + " / " : "") + v(x.stroke) + "</td><td>" + v(x.kons) + "</td><td>" + v(x.scu) + "</td><td>" + v(x.level) + "</td>"; }).join("") + '<td class="op">' + esc(r.operator || "") + (r.catatan ? "<small>" + esc(r.catatan) + "</small>" : "") + "</td></tr>"; }).join("");
    var b = '<tr><th rowspan="2">JAM</th>' + IPW.map(function (w) { return '<th colspan="5">' + w[1].toUpperCase() + "</th>"; }).join("") + "</tr><tr>" + IPW.map(function () { return "<th>Koag</th><th>Flok</th><th>Sed</th><th>Filt</th><th>BW</th>"; }).join("") + "</tr>" +
      IPJ.map(function (h) { var r = by[h]; if (!r) return '<tr class="kos"><td>' + dua(h) + '.00</td><td colspan="10"></td></tr>';
        return "<tr><td>" + dua(h) + ".00</td>" + IPW.map(function (w) { var x = r.u[w[0]]; return x.op === "Berhenti" ? '<td colspan="5" class="st">BERHENTI</td>' : IPT.map(function (t) { return "<td>" + (ipNormalkah(t, x[t[0]]) ? "✓" : "<b>" + esc(x[t[0]] || "") + "</b>") + (t[0] === "filt" && x.head !== "" && x.head != null ? "<small> " + v(x.head) + "</small>" : "") + "</td>"; }).join("") + "<td>" + (x.bw === "Ya" ? "Ya" : "Tdk") + "</td>"; }).join("") + "</tr>"; }).join("");
    var sh = { Pagi: {}, Siang: {}, Malam: {} }; isi.forEach(function (r) { if (r.operator) sh[shift(Number(r.jam))][r.operator] = 1; });
    var vf = (verif || []).filter(function (x) { return x.tanggal === tgl && String(x.unit) === "IPA (Produksi)"; }).pop();
    var ttd = '<div class="fmttd"><div><b>OPERATOR PRODUKSI</b>' + ["Pagi", "Siang", "Malam"].map(function (k) { var n = Object.keys(sh[k]); return "<p>Shift " + k.toLowerCase() + ": " + (n.length ? n.map(esc).join(", ") + ' <span class="ok">✓ via aplikasi</span>' : '<span class="kosong">–</span>') + "</p>"; }).join("") + "</div><div><b>KOORDINATOR PRODUKSI</b>" +
      (vf ? "<p>" + esc(vf.nama) + ' <span class="' + (vf.status === "Disetujui" ? "ok" : "wr") + '">' + esc(vf.status) + "</span></p>" + (vf.catatan ? "<p><small>" + esc(vf.catatan) + "</small></p>" : "") : '<p><span class="kosong">belum diverifikasi</span></p>') + "</div></div>";
    return '<div class="fm">' + hd("FM.08-PRO-01", "LAPORAN HARIAN OPERASIONAL IPA") + '<div class="fmwrap"><table class="fmt">' + a + "</table></div>" + ttd + '</div><div class="fm">' + hd("FM.08-PRO-13", "MONITORING HARIAN OPERASIONAL IPA") + '<div class="fmwrap"><table class="fmt">' + b + '</table></div><p class="muted" style="font-size:12px;margin:8px 0">✓ = normal. Koag: koagulasi · Flok: flokulasi · Sed: sedimentasi · Filt: filtrasi (angka = headloss) · BW: backwash.</p>' + ttd + "</div>";
  }
  // agenda operator Produksi pada shift berjalan
  function agendaPro() {
    var S = shiftSaya(), nx = S && S.nx; if (bolehVerif()) return ""; var j0 = !nx || nx.k === "P" ? 8 : S.m0, j1 = !nx ? 7 : nx.k === "P" ? 14 : nx.k === "S" ? 22 : 6;
    var L = [[nx ? dua(S.m0) + ".00" : "Awal", "Serah terima shift", "Baca catatan shift sebelumnya, lalu konfirmasi. Cek PAC, klor, dan level reservoir.", "serah"], [dua(j0) + ".00", "Isi logsheet IPA setiap jam", (nx ? dua(j0) + ".00 sampai " + dua(j1) + ".00 · " : "") + "WTP 250 dan WTP 500 dalam satu isian", "ipa"], ["Saat perlu", "Tabung klor diganti", "Isi PRO-05 sebelum membuka katup, termasuk uji kebocoran amonia.", "", "FM.08-PRO-05"], [nx ? dua((S.m0 + 7) % 24) + ".30" : "Akhir", "Tulis catatan untuk shift berikutnya", "Gangguan, setelan PAC, dan hal yang harus dipantau.", "serahTulis"]];
    return '<div class="card agd' + (S && S.aktif ? " on" : "") + '"><h3>' + I.cal + " Tugas Anda di shift ini</h3>" + (S && !nx || !S ? '<p class="agh">Jadwal shift Produksi belum diisi, jadi jam di bawah berlaku umum.</p>' : "") + '<ol class="agl">' + L.map(function (x) { return '<li class="pr-saya" ' + (x[4] ? 'data-sop="' + x[4] + '"' : 'data-act="' + x[3] + '"') + '><span class="agj">' + x[0] + '</span><span class="agt"><b>' + x[1] + "</b><small>" + x[2] + '</small></span><span class="sa">›</span></li>'; }).join("") + "</ol></div>";
  }

  // ---------- verifikasi harian (koordinator / pengawas) ----------
  var VU = [["intake", "Intake"], ["bgt", "BGT 1"], ["darurat", "Intake Darurat"], ["ipa", "IPA (Produksi)"], ["genset", "Genset"]].filter(function (x) { return x[0] !== "darurat" || DARURAT_AKTIF; });
  function verif() {
    if (!JAD || Date.now() - JAD.t > 30 * 6e4) muatJadwal(function () { if ($("#vRing")) ringVerif(); });
    var d = new Date(); d.setDate(d.getDate() - 1);
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>Verifikasi Harian</h2>' +
      '<div class="card"><p class="muted" style="margin-bottom:10px">Pengganti paraf koordinator di form kertas. Periksa jam yang terisi dan hasil cek otomatis, lalu setujui atau beri catatan perbaikan.</p>' +
      '<div class="grid"><label class="f">Logsheet<select id="vUnit">' + VU.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === "ipa" && timSaya() === "pro" ? " selected" : "") + ">" + x[1] + "</option>"; }).join("") + "</select></label>" +
      '<label class="f">Tanggal laporan<input type="date" id="vTgl" value="' + isoTgl(d) + '"></label></div><div id="vRing" style="margin-top:12px"></div></div>' +
      '<div class="card"><h3>' + I.check + ' Keputusan</h3><div class="seg" id="vSt"><button class="on" data-v="Disetujui">Disetujui</button><button data-v="Perlu perbaikan">Perlu perbaikan</button></div>' +
      '<label class="f" style="margin-top:10px">Catatan<textarea id="vCat" placeholder="Misal: jam 02.00 belum terisi, arus pompa 3 perlu dicek"></textarea></label></div>' +
      '<div class="card"><h3>' + I.doc + ' Form SOP pada tanggal ini</h3><div id="vSop" class="muted">Memuat…</div></div>' +
      '<div class="card"><h3>Riwayat verifikasi</h3><div id="vRiw" class="muted">Memuat…</div></div>' +
      '<div class="bar"><div class="in"><button class="btn" data-act="kirimVerif">Simpan verifikasi</button></div></div>';
    $("#vSt").onclick = function (e) { var b = e.target.closest("button"); if (!b) return; e.stopPropagation(); this.querySelectorAll("button").forEach(function (x) { x.classList.toggle("on", x === b); }); };
    $("#vUnit").onchange = ringVerif; $("#vTgl").onchange = function () { ringVerif(); sopVerif(); };
    ringVerif(); riwVerif(); sopVerif();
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
  function sopVerif() {
    var t = $("#vTgl").value, box = $("#vSop"); if (!box) return;
    Promise.all([panggil({ aksi: "riwayat_form", maks: 200, lengkap: 1 }), muatVerifSop()]).then(function (z) {
      var L = ((z[0] && z[0].daftar) || []).filter(function (x) { return x.tanggal === t; });
      if (!$("#vSop")) return;
      box.innerHTML = L.length ? L.map(function (x, i) { return '<button class="sriw" data-vi="' + i + '"><b>' + esc(x.kode.replace("FM.08-", "")) + " · " + esc(x.petugas) + " " + lencanaSop(x) + "</b><small>" + esc(x.judul) + "<br>" + esc(x.ringkasan) + "</small><span>Buka ›</span></button>"; }).join("") : "Tidak ada form SOP yang diisi pada tanggal ini.";
      box.querySelectorAll(".sriw").forEach(function (b) { b.onclick = function () { var x = L[b.dataset.vi]; sopCetak(cariSop(x.kode), x); }; });
    }).catch(function () { box.textContent = "Perlu internet."; });
  }
  function riwVerif() {
    panggil({ aksi: "status_verif" }).then(function (j) {
      var e = $("#vRiw"); if (!e) return;
      if (!j.ok) { e.innerHTML = esc(j.err); return; }
      var L = (j.daftar || []).slice(-8).reverse();
      e.innerHTML = L.length ? '<table class="anl"><tr><th>Tanggal</th><th>Logsheet</th><th>Status</th><th>Oleh</th></tr>' + L.map(function (x) {
        return "<tr><td>" + tglIndo(x.tanggal) + "</td><td>" + esc(String(x.unit).replace(/^SOP (FM\.08-)?/, "").replace(/ #.*$/, "")) + '</td><td><span class="pill ' + (x.status === "Disetujui" ? "ok" : "wr") + '">' + esc(x.status) + "</span></td><td>" + esc(x.nama) + "</td></tr>"; }).join("") + "</table>" : "Belum ada verifikasi.";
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
  var FMDOK = { intake: ["FM.08-TRS-01", "LAPORAN HARIAN OPERASIONAL POMPA INTAKE MANDI KAPAU (INTAKE BENDUNG)"], bgt: ["FM.08-TRS-12", "LAPORAN HARIAN OPERASIONAL POMPA BGT 1"], darurat: ["FM.08-TRS-05", "LAPORAN HARIAN OPERASIONAL POMPA INTAKE DARURAT SALURAN IRIGASI (INTAKE DARURAT)"] };
  function formHarian() {
    var d = new Date(), akun = ambil("ops_akun", null) || {}, u = timSaya() === "pro" ? "ipa" : /bgt/i.test(akun.lokasi || "") && !/intake/i.test(akun.lokasi || "") ? "bgt" : "intake";
    d.setHours(d.getHours() - 7);
    app.innerHTML = '<button class="back noprint" data-act="beranda">‹ Beranda</button><h2 class="noprint">Form Harian</h2>' +
      '<div class="card noprint"><div class="grid"><label class="f">Logsheet<select id="fhUnit"><option value="intake"' + (u === "intake" ? " selected" : "") + '>Intake</option><option value="bgt"' + (u === "bgt" ? " selected" : "") + '>BGT 1</option>' + (DARURAT_AKTIF ? '<option value="darurat">Intake Darurat</option>' : "") + '<option value="ipa"' + (u === "ipa" ? " selected" : "") + '>IPA (Produksi)</option></select></label>' +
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
      if (u === "ipa") { out.innerHTML = ipTabel(t, (j.baris || []).filter(function (r) { return r.tanggal === t; }), x[1] && x[1].ok ? x[1].daftar : []); return; }
      out.innerHTML = fmTabel(u, Uu, t, (j.baris || []).filter(function (r) { return r.tanggal === t; }), x[1] && x[1].ok ? x[1].daftar : []);
    }).catch(function () { out.innerHTML = '<div class="note er">Perlu internet.</div>'; });
  }
  function fmTabel(u, Uu, tgl, rows, verif) {
    var by = {}; rows.forEach(function (r) { by[Number(r.jam)] = r; });
    var jam = []; for (var q = 0; q < 24; q++) jam.push((q + Uu.jamMulai) % 24);
    var v = function (x, d) { return x === "" || x == null ? "" : fmt(d != null ? Math.round(Number(x) * Math.pow(10, d)) / Math.pow(10, d) : x); };
    var ek = u !== "bgt" ? [["tekJar", "TEKANAN JARINGAN", "(Kg/cm²)"]] : [["level", "LEVEL RESERVOIR", ""], ["debit", "DEBIT PEMATANG", "(L/dtk) otomatis"]];
    var H1 = '<tr><th rowspan="3">JAM</th><th colspan="3">' + esc(Uu.pln.toUpperCase()) + '</th><th colspan="4">PANEL UTAMA</th>';
    for (var i = 0; i < Uu.np; i++) H1 += '<th colspan="4">' + (u === "intake" ? "POMPA AIR BAKU (Intake) " : u === "darurat" ? "POMPA INTAKE DARURAT " : "POMPA BGT ") + (i + 1) + "</th>";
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
    var nmU = UNAMA[u], vf = (verif || []).filter(function (x) { return x.tanggal === tgl && String(x.unit) === nmU; }).pop();
    var paraf = '<div class="fmttd"><div><b>OPERATOR ' + (u === "intake" ? "INTAKE AIR BAKU" : u === "darurat" ? "INTAKE DARURAT" : "BGT 1") + "</b>" + ["Pagi", "Siang", "Malam"].map(function (k) { var n = Object.keys(sh[k]); return "<p>Shift " + k.toLowerCase() + ": " + (n.length ? n.map(esc).join(", ") + ' <span class="ok">✓ via aplikasi</span>' : '<span class="kosong">–</span>') + "</p>"; }).join("") + "</div>" +
      "<div><b>KOORDINATOR TRANSMISI AIR BAKU</b>" + (vf ? "<p>" + esc(vf.nama) + ' <span class="' + (vf.status === "Disetujui" ? "ok" : "wr") + '">' + esc(vf.status) + "</span></p>" + (vf.catatan ? "<p><small>" + esc(vf.catatan) + "</small></p>" : "") : '<p><span class="kosong">belum diverifikasi</span></p>') + "</div></div>";
    var hari = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"][new Date(tgl + "T00:00:00").getDay()];
    return '<div class="fm"><div class="fmhd"><div><small>FORMULIR · BLU Balai Pengelolaan Air Minum Banjarbakula Provinsi Kalimantan Selatan</small><b>' + FMDOK[u][1] + "</b><span>HARI/TANGGAL: " + hari + ", " + tglIndo(tgl) + '</span></div><div class="fmno">No.Dok. : ' + FMDOK[u][0] + "<br>Edisi : 1 · Revisi : 0<br>Sumber : aplikasi OPS Bakula</div></div>" +
      '<div class="fmwrap"><table class="fmt">' + H1 + H2 + body + jl + "</table></div>" + paraf + "</div>";
  }

  // ---------- Form SOP 2026 (paket POS.08, Edisi 1 Rev 0, 4 Sep 2026) ----------
  // jenis: r = rutin (Ya/Baik · Tidak/Rusak), b = berkala (A status · B kerusakan · C permintaan barang), m = monitoring (Baik/Normal/Rusak + nilai alat ukur), d = tanggap darurat
  var SOP = [
    { g: "Intake Bendung", lok: "Bangunan Penyadap (Intake) Bendung", ic: "intake", f: [
      { k: "FM.08-TRS-03", p: "H", tim: "intake", sh: "P", j: "Pemeliharaan Rutin Bangunan Penyadap (Intake) Bendung", t: "r", oleh: "Operator Intake Air Baku", tahu: "Koordinator Transmisi Air Baku",
        a: ["Membersihkan sampah di sekitar bar screen", "Membersihkan rumput dan lumpur di sekitar bangunan penyadap (intake)", "Mengontrol sistem perpipaan, katup, dan aksesorisnya dari kebocoran", "Mengecek alat-alat ukur agar debit pengambilan dapat terpantau", "Menjaga kebersihan alat monitoring papan duga"] },
      { k: "FM.08-TU-01", p: "M", tim: "me", sh: "P", hr: 1, j: "Pemeliharaan Rutin M&E Bangunan Penyadap (Intake) Bendung", t: "r", me: 1, lok: "Rumah Pompa / Intake",
        a: ["Membersihkan dan memeriksa kebocoran pada pompa", "Membersihkan genset (power supply utama / stand by)", "Memeriksa instrumen kelistrikan / panel kontrol indikator (visual)"] },
      { k: "FM.08-TU-02", p: "B", tim: "me", sh: "P", mg: 1, j: "Pemeliharaan Berkala M&E Bangunan Penyadap (Intake) Bendung", t: "b", me: 1, lok: "Rumah Pompa / Intake",
        a: ["Mengecek kinerja operasi pompa secara menyeluruh (debit, getaran, suhu)", "Test run genset / pemanasan rutin mesin", "Pengecekan motor pompa dan panel kontrol listrik"],
        b: ["Pompa / Motor Pompa", "Genset", "Kontrol Panel Listrik", "Lain-lain"], c: "Barang / BBM (misal: solar, oli, sparepart)" }] },
    { g: "BGT 1", lok: "BGT Air Baku", ic: "bgt", f: [
      { k: "FM.08-TRS-14", p: "H", tim: "bgt", sh: "P", j: "Pemeliharaan Rutin (Booster Ground Transfer) Air Baku", t: "r", oleh: "Operator BGT", tahu: "Koordinator Transmisi Air Baku",
        a: ["Membersihkan sampah, rumput liar, kotoran di luar stasiun BGT & atas pelat reservoir", "Menjaga kebersihan & ventilasi ruang panel kontrol serta ruang pompa dari debu/genangan air", "Mengontrol sistem instalasi perpipaan (header), fitting, dan katup (valve) dari rembesan/kebocoran"] },
      { k: "FM.08-TRS-13", p: "B", tim: "bgt", sh: "P", mg: 2, j: "Pemeliharaan Berkala (Booster Ground Transfer) Air Baku", t: "b", oleh: "Operator BGT", tahu: "Koordinator Transmisi Air Baku",
        a: ["Pengurasan (wash out) endapan lumpur & pembersihan dinding dalam reservoir BGT", "Mengecat ulang pipa header, katup, serta pelindung logam di ruang BGT", "Memberikan pelumas (grease/gemuk) pada ulir poros pergerakan katup (valve)"],
        b: ["Bangunan Sipil (Reservoir/Atap)", "Pipa Header & Fitting", "Katup (Valve)", "Lain-lain"], c: "Barang / Material (misal: cat, kuas, gemuk/pelumas)" },
      { k: "FM.08-TU-24", p: "M", tim: "me", sh: "S", hr: 1, j: "Pemeliharaan Rutin M&E (Booster Ground Transfer) Air Baku", t: "r", me: 1,
        a: ["Memeriksa & membersihkan instrumen ukur (kaca manometer, flow meter, water level indicator)", "Memeriksa secara visual kondisi mesin pompa dan motor dari keausan eksternal", "Memanaskan (warming up) & memeriksa level BBM, air radiator, serta aki genset cadangan"] },
      { k: "FM.08-TU-25", p: "I", sv: 1, tim: "me", sh: "P", j: "Pemeliharaan Berkala M&E (Booster Ground Transfer) Air Baku", t: "b", me: 1,
        a: ["Memberikan pelumas (grease/gemuk) pada bantalan poros (bearing) pompa motor", "Memeriksa dan mengencangkan koneksi kabel pada terminal panel listrik", "Servis berkala pada genset (penggantian oli, filter oli, filter bahan bakar)", "Kalibrasi alat ukur debit & tekanan (koordinasi pihak ketiga/lab)"],
        b: ["Pompa / Motor Pompa", "Genset Cadangan", "Kontrol Panel Listrik", "Instrumen Alat Ukur"], c: "Barang / BBM (misal: solar, oli, filter, sparepart)" }] },
    { g: "Pipa Transmisi", lok: "Jalur Transmisi Air Baku", ic: "pipe", f: [
      { k: "FM.08-TRS-08", p: "B", tim: "intake", sh: "P", mg: 2, j: "Monitoring Pipa Transmisi Air Baku", t: "m", oleh: "Operator Intake Air Baku", tahu: "Koordinator Transmisi Air Baku",
        a: ["Alat ukur tekanan air (manometer) pada pipa transmisi", "Alat ukur aliran air (water meter / flow meter)", "Kondisi fisik perpipaan dan aksesoris (cek kebocoran)", "Jalur transmisi, jembatan pipa, trust block, abutmen", "Kebersihan bak katup/stratpot dari kotoran/sampah/akar", "Kondisi katup pelepas udara (air valve)", "Kondisi gate valve dan katup penguras (wash out valve)", "Kondisi fisik bangunan jembatan pipa & sarana penunjang"] },
      { k: "FM.08-TRS-09", p: "B", tim: "intake", sh: "P", mg: 2, j: "Pemeliharaan Rutin Pipa Transmisi Air Baku", t: "r", oleh: "Operator Intake Air Baku", tahu: "Koordinator Transmisi Air Baku",
        a: ["Memeriksa kondisi perpipaan dan aksesorisnya dari kerusakan", "Memeriksa jalur transmisi, jembatan pipa, bak, katup, dan trust block", "Membersihkan bak katup/stratpot, trust block, dan abutmen jembatan pipa dari kotoran/akar", "Memeriksa kondisi katup pelepas udara, gate valve, dan katup penguras", "Memeriksa kondisi fisik bangunan jembatan pipa dan bangunan penunjang lainnya"] },
      { k: "FM.08-TRS-10", p: "B", tim: "intake", sh: "P", mg: 3, j: "Pemeliharaan Berkala Pipa Transmisi Air Baku", t: "b", oleh: "Operator Intake Air Baku", tahu: "Koordinator Transmisi Air Baku",
        a: ["Mengganti gasket, mur atau baut pada sistem perpipaan yang rusak/bocor", "Memperbaiki kebocoran pada bangunan air", "Mengecat bangunan air, pipa besi/baja, dan jembatan pipa", "Memperbaiki atau mengganti komponen jembatan pipa dan katup rusak"],
        b: ["Perpipaan & Aksesoris", "Jembatan Pipa", "Bangunan Penunjang", "Lain-lain"], c: "Barang / Material (misal: gasket, cat, mur/baut)" },
      { k: "FM.08-TU-27", p: "B", tim: "me", sh: "P", mg: 2, j: "Pemeliharaan Rutin M&E Pipa Transmisi Air Baku", t: "r", me: 1, lok: "Pipa Transmisi Air Baku",
        a: ["Memeriksa fisik & alat ukur tekanan air (manometer) pada pipa transmisi", "Memeriksa fisik & operasi alat ukur aliran air (water meter/flow meter)", "Memeriksa kondisi dan pengoperasian pompa (opsional jika sistem pompa)", "Memeriksa panel kontrol kelistrikan dan instrumen"] },
      { k: "FM.08-TU-26", p: "B", tim: "me", sh: "P", mg: 3, j: "Pemeliharaan Berkala M&E Pipa Transmisi Air Baku", t: "b", me: 1, lok: "Pipa Transmisi Air Baku",
        a: ["Kalibrasi / pengecekan fungsi alat-alat ukur (manometer, flow meter)", "Pengecekan kinerja operasi pompa (debit, getaran, suhu motor)", "Pengecekan & perawatan komponen panel kontrol listrik"],
        b: ["Alat Ukur (Manometer/Flowmeter)", "Pompa / Motor Pompa", "Kontrol Panel Listrik", "Lain-lain"], c: "Barang / BBM (misal: sparepart alat ukur, solar, oli)" }] },
    { g: "Intake Darurat", lok: "Bangunan Penyadap (Intake) Darurat Saluran Irigasi", ic: "intake", f: [
      { k: "FM.08-TRS-06", p: "H", tim: "bgt", sh: "P", j: "Pemeliharaan Rutin Bangunan Penyadap (Intake) Darurat Saluran Irigasi", t: "r", oleh: "Operator BGT", tugas: "Tugas tambahan Operator BGT: sampah bar screen Intake Darurat dibersihkan setiap hari (IK.09.TRS-23).", tahu: "Koordinator Transmisi Air Baku",
        a: ["Membersihkan sampah di sekitar bar screen", "Membersihkan rumput dan lumpur di sekitar bangunan penyadap (intake)", "Mengontrol sistem perpipaan, katup, dan aksesorisnya dari kebocoran", "Mengecek alat-alat ukur agar debit pengambilan dapat terpantau", "Menjaga kebersihan alat monitoring papan duga"] },
      { k: "FM.08-TRS-07", p: "B", tim: "intake", sh: "P", mg: 4, j: "Pemeliharaan Berkala Bangunan Penyadap (Intake) Darurat Saluran Irigasi", t: "b", oleh: "Operator Intake Air Baku", tahu: "Koordinator Transmisi Air Baku",
        a: ["Mengecat bangunan sipil umum, papan duga, bar screen, & perlengkapan logam", "Pengerukan lumpur akibat pendangkalan sungai di sekitar intake", "Memberi gemuk atau pelumas pada katup dan pintu air"],
        b: ["Bangunan Utama/Sipil", "Pipa & Aksesoris", "Lain-lain"], c: "Barang / Material (misal: cat, kuas, pelumas)" },
      { k: "FM.08-TU-03", p: "M", tim: "me", sh: "S", hr: 3, j: "Pemeliharaan Rutin M&E Intake Darurat Saluran Irigasi", t: "r", me: 1, lok: "Rumah Pompa / Intake Darurat",
        a: ["Membersihkan dan memeriksa kebocoran pada pompa", "Membersihkan genset (power supply utama / stand by)", "Memeriksa instrumen kelistrikan / panel kontrol indikator (visual)"] },
      { k: "FM.08-TU-04", p: "B", tim: "me", sh: "P", mg: 1, j: "Pemeliharaan Berkala M&E Intake Darurat Saluran Irigasi", t: "b", me: 1, lok: "Rumah Pompa / Intake Darurat Saluran Irigasi",
        a: ["Mengecek kinerja operasi pompa secara menyeluruh (debit, getaran, suhu)", "Test run genset / pemanasan rutin mesin", "Pengecekan motor pompa dan panel kontrol listrik"],
        b: ["Pompa / Motor Pompa", "Genset", "Kontrol Panel Listrik", "Lain-lain"], c: "Barang / BBM (misal: solar, oli, sparepart)" }] },
    { g: "IPA & Desinfeksi (M&E)", lok: "IPA Pinus (pompa, pembubuh, desinfeksi)", ic: "bgt", f: [
      { k: "FM.08-TU-06", p: "M", tim: "me", sh: "P", hr: 2, j: "Pemeliharaan Rutin M&E Instalasi Pengolahan Air (IPA)", t: "r", me: 1, lok: "Instalasi Pengolahan Air (IPA)",
        a: ["Pompa Pembubuh: membersihkan pompa dosing kimia, saringan pompa & ruang pompa", "Saluran Pembubuh: membilas dengan air bersih, periksa & atasi kebocoran", "Peralatan Netralisasi & Desinfeksi: cek & bersihkan alat pembubuhan sebelum pakai", "Pompa & Genset Utama: pemeriksaan dan pemanasan (sesuai POS)", "Panel Listrik: pemeriksaan visual panel kontrol & kelistrikan"] },
      { k: "FM.08-TU-05", p: "I", sv: 1, tim: "me", sh: "P", j: "Pemeliharaan Berkala M&E Instalasi Pengolahan Air (IPA)", t: "b", me: 1, lok: "Instalasi Pengolahan Air (IPA)",
        a: ["Memeriksa tingkat akurasi (kalibrasi) pompa pembubuh kimia", "Membersihkan endapan zat kimia pada peralatan netralisasi & desinfeksi", "Mengecek & mengatasi penyumbatan saluran pembubuh (Kapur/Soda Ash/Chlor)", "Pemeliharaan/servis berkala pada Pompa Utama, Genset, dan Panel Kontrol"],
        b: ["Pompa Dosing / Pembubuh", "Peralatan Desinfeksi", "Pompa Utama / Genset", "Panel Kontrol Listrik"], c: "Barang / Suku Cadang (misal: sparepart pompa, BBM)" },
      { k: "FM.08-TU-11", p: "M", tim: "me", sh: "P", hr: 2, j: "Pemeliharaan Rutin M&E Instalasi Desinfeksi (Gas Klor)", t: "r", me: 1, lok: "Instalasi Desinfeksi (Ruang Klorinasi & Scrubber)",
        a: ["Pompa Booster Injektor: cek kondisi pompa booster air pendorong, katup perpipaan, & panel listrik", "Sistem Sensor Gas Klor: cek status standby & fungsi operasional sensor kebocoran gas", "Mesin Scrubber: cek status standby pada panel mesin Scrubber (penetralisir gas)"] },
      { k: "FM.08-TU-12", p: "I", sv: 1, tim: "me", sh: "P", j: "Pemeliharaan Berkala M&E Instalasi Desinfeksi (Gas Klor)", t: "b", me: 1, lok: "Instalasi Desinfeksi (Ruang Klorinasi & Scrubber)",
        a: ["Sistem Scrubber: uji fungsi simulasi, kuras & ganti larutan penetralisir (NaOH/soda api) dalam tangki", "Pompa Booster Klorinasi: memberi pelumas pada bantalan (bearing) pompa booster pendorong"],
        b: ["Pompa Booster & Sirkulasi", "Exhaust Fan & Sensor Gas"], c: "Barang / Suku Cadang (misal: NaOH, gemuk, sparepart)" }] },
    { g: "Pengolahan Lumpur (M&E)", lok: "Unit Pengolahan Lumpur (Pompa & Panel)", ic: "bgt", f: [
      { k: "FM.08-TU-13", p: "M", tim: "me", sh: "P", hr: 4, j: "Pemeliharaan Rutin M&E Pengolahan dan Penanganan Lumpur", t: "r", me: 1,
        a: ["Saluran Pipa & Perpipaan Lumpur: membersihkan pipa dan peralatannya dari pengendapan lumpur", "Pompa Penyedot Lumpur: membersihkan unit pompa dari pengendapan lumpur", "Katup & Panel: pemeriksaan katup dan kontrol panel kelistrikan"] },
      { k: "FM.08-TU-14", p: "I", sv: 1, tim: "me", sh: "P", j: "Pemeliharaan Berkala M&E Pengolahan dan Penanganan Lumpur", t: "b", me: 1,
        a: ["Pompa & Peralatan ME: memeriksa dan memperbaiki kerusakan peralatan ME serta pompa", "Pelumasan Mekanikal: memberi pelumas pada sistem mekanikal pompa, katup (valve)", "Katup & Kontrol Panel: servis katup, pengecekan komponen panel kelistrikan", "Genset: pengecekan, pemanasan, dan servis genset (oli, filter, radiator)"],
        b: ["Pompa & Sistem Pemompaan", "Panel Kontrol, Katup & Genset"], c: "Barang / Suku Cadang / BBM (oli, solar, sparepart pompa/panel/genset)" }] },
    { g: "Reservoir & Distribusi (M&E)", lok: "Reservoir & pompa distribusi", ic: "pipe", f: [
      { k: "FM.08-TU-15", p: "M", tim: "me", sh: "S", hr: 2, j: "Pemeliharaan Rutin M&E Reservoir", t: "r", me: 1, lok: "Reservoir · Pompa Distribusi & Instrumen ME",
        a: ["Pompa & Genset: identifikasi kondisi dan fungsi dasar operasi pompa distribusi & genset", "Katup: cek fungsi buka/tutup katup (valve) jaringan distribusi", "Instrumen & Panel Kontrol: pemeriksaan visual panel listrik, lampu indikator, dan komponen kelistrikan", "Alat Ukur & Instrumentasi: periksa fungsi alat ukur tekanan/debit/meter air"] },
      { k: "FM.08-TU-17", p: "B", tim: "me", sh: "P", j: "Pemeliharaan Rutin M&E Jaringan Distribusi", t: "r", me: 1, lok: "Unit Pompa Distribusi, Genset & Instrumen",
        a: ["Sistem Perpompaan: memeriksa fisik & operasional unit pompa sesuai POS Pemeliharaan ME", "Genset: memeriksa & memelihara genset sesuai POS Pemeliharaan ME", "Instrumen Ukur (ME): memeriksa fungsi alat ukur tekanan air (manometer) & aliran (flow meter)", "Panel & Hidrofor: pemantauan elektrikal, panel kontrol, dan tangki hydrophor"] },
      { k: "FM.08-TU-18", p: "I", sv: 1, tim: "me", sh: "P", j: "Pemeliharaan Berkala M&E Jaringan Distribusi", t: "b", me: 1, lok: "Unit Pompa Distribusi, Genset & Instrumen",
        a: ["Servis pompa, fitting, panel kontrol (sesuai POS Pemeliharaan ME)", "Servis rutin genset (sesuai POS Pemeliharaan ME)", "Kalibrasi/tera ulang alat ukur tekanan & flow meter", "Perbaikan/pelumasan katup (valve) pompa & tangki hydrophor"],
        b: ["Unit Pompa / Hidrofor", "Genset / Panel / Alat Ukur"], c: "Barang / Suku Cadang (oli, solar, sparepart pompa, panel, alat ukur)" }] },
    { g: "M&E Umum (saat diperlukan)", lok: "Instalasi / Stasiun Pompa & Panel", ic: "warn", f: [
      { k: "FM.08-TU-07", p: "I", tim: "me", j: "Monitoring & Pengoperasian Sistem Mekanikal & Elektrikal", t: "m", me: 1,
        a: ["Pompa/Panel: sistem pengkabelan, terminal, & kabel grounding", "Pompa/Panel: power supply & posisi MCB (ON) / tegangan RST (380V)", "Pompa/Panel: katup pompa (suction & discharge tertutup awal)", "Pompa/Panel: pengoperasian pompa (sentrifugal, submersible, dosing) & buka katup tekan",
          "Genset: bahan bakar (solar), oli mesin, & air radiator", "Genset: kelistrikan starter, aki, & panel kontrol genset", "Genset: pengoperasian saat gangguan listrik PLN / pemadaman", "Genset: suhu mesin, voltase, frekuensi, & pemadaman genset setelah PLN normal (catat hour meter)",
          "Agitator: kesiapan larutan bahan kimia & tangki pengaduk", "Agitator: gearbox, motor pengaduk, & poros (shaft/impeller)", "Agitator: menjalankan alat pengaduk dengan tombol ON/Starter pada panel", "Agitator: pengaturan kecepatan (RPM) & penghentian operasi"] },
      { k: "FM.08-TU-08", p: "I", tim: "me", j: "Pemeliharaan Rutin & Monitoring Mekanikal & Elektrikal", t: "m", me: 1,
        a: ["Sistem Pengkabelan: perkabelan pompa, pengaduk, genset, PLN, panel dari kabel terbuka / potensi hubung singkat", "Pompa: tekanan, suhu, arus & tegangan listrik, kebocoran air, getaran & kebisingan", "Pompa: katup-katup pompa pada posisi & kondisi sesuai operasional", "Pompa: tinggi muka air cukup untuk dipompa (air baku/distribusi)", "Alat Pengaduk Mekanik: larutan bahan kimia siap diaduk dan dibubuhkan", "Genset: genset berfungsi dengan baik (catat jam hidup/mati)", "Panel Kontrol: posisi & kondisi tombol, indikator beroperasi/menyala", "Panel Kontrol: bersihkan bagian dalam panel termasuk sisi belakang pintu"] },
      { k: "FM.08-TU-09", p: "I", tim: "me", j: "Pemeliharaan Berkala Mekanikal & Elektrikal", t: "b", me: 1,
        a: ["Sistem Pengkabelan: ganti kabel rusak/terkelupas/lama & rapikan instalasi", "Pompa: periksa/ganti bantalan, motor, poros kopling, tahanan isolasi & gasket", "Pompa: beri pelumas bagian aus, cek impeler, overhaul & cat pompa", "Alat Pengaduk: perbaikan dinamo & beri pelumas pada bagian yang mudah aus", "Genset: ganti oli mesin, air radiator, timing belt, servis/perbaikan dinamo/mesin", "Panel Kontrol: cek sambungan kabel, ukur tahanan isolasi, cat ulang rumah panel", "Panel Kontrol: periksa/ganti komponen (lampu indikator, sakelar, voltmeter, ampermeter, relay, MCB)"],
        b: ["Pengkabelan / Terminal", "Pompa / Unit Pumping", "Dinamo / Motor Listrik", "Panel Kontrol Listrik"], c: "Barang / Suku Cadang / BBM (oli, pelumas, filter, solar, sparepart ME)" }] },
    { g: "Produksi", lok: "Instalasi Pengolahan Air (IPA)", ic: "tank", f: [
      { k: "FM.08-PRO-04", kd: "FM.08.PRO-04", p: "M", tim: "pro", sh: "P", hr: 1, j: "Pemeliharaan Rutin Instalasi Pengolahan Air", t: "r", oleh: "Koordinator Produksi", tahu: "Kepala Seksi Produksi", lok: "Instalasi Pengolahan Air (IPA)",
        a: ["Membersihkan unit pembubuh bahan kimia dan bak pengaduk kimia", "Memeriksa pipa penyalur koagulasi & kondisi kerja katup", "Flokulasi: membersihkan bak, busa/lumut yang mengapung, & pelihara katup lumpur", "Sedimentasi: membersihkan bak pengendap & memastikan kedudukan gutter", "Filtrasi & Reservoir: membersihkan bak filter, media, & jaga dari kebocoran reservoir"] },
      { k: "FM.08-PRO-06", kd: "FM.08.PRO-06", p: "M", tim: "pro", sh: "P", hr: 2, j: "Monitoring Rutin Pemeliharaan Instalasi Desinfeksi (Gas Klor)", t: "r", oleh: "Koordinator Produksi", tahu: "Kepala Seksi Produksi", lok: "Instalasi Desinfeksi (Ruang Klorinasi)",
        a: ["Sirkulasi udara: menghidupkan exhaust fan sebelum mulai pekerjaan", "Deteksi kebocoran gas klor: periksa katup tabung, header, chlorinator dengan larutan amonia (NH3) — Ya/Baik = aman/negatif", "Kebersihan fisik: membersihkan chlorinator, tabung gas klor, timbangan silinder, & lantai", "Chlorinator & rotameter: memeriksa rotameter dari kerak/kristalisasi klorin"] },
      { k: "FM.08-PRO-09", kd: "FM.08.PRO-09", p: "M", tim: "pro", sh: "P", hr: 3, j: "Pengoperasian & Penanganan Lumpur", t: "m", oleh: "Koordinator Produksi", tahu: "Kepala Seksi Produksi", lok: "Unit Pengolahan Lumpur (Bak Pengumpul, Thickening, Dewatering)",
        a: ["Persiapan peralatan, perlengkapan ME, & perpipaan lumpur", "Pengaliran limbah lumpur IPA dari sedimentasi ke bak pengumpul", "Pengoperasian proses penebalan lumpur (thickening)", "Pengoperasian unit pengeringan lumpur (dewatering)", "Kualitas efluen air buangan (pH, kekeruhan) — tulis hasil ukur", "Kuantitas/volume efluen yang keluar dari dewatering — tulis hasil ukur", "Total volume lumpur basah yang dihasilkan (m³) — tulis hasil hitung", "Visual & kondisi fisik lumpur; kadar air 10–20% bila diangkat — tulis kadar air"] },
      { k: "FM.08-PRO-10", kd: "FM.08.PRO-10", p: "M", tim: "pro", sh: "P", hr: 4, j: "Pemeliharaan Rutin Pengolahan dan Penanganan Lumpur", t: "r", oleh: "Koordinator Produksi", tahu: "Kepala Seksi Produksi", lok: "Unit Pengolahan Lumpur (Sludge Treatment)",
        a: ["Saluran pipa & pembuangan lumpur: membersihkan kotoran di saluran & lingkungan sekitar", "Unit thickening (pemekatan): membersihkan bak pemekatan", "Unit dewatering (penghilangan air): membersihkan bak dewatering"] },
      { k: "FM.08-PRO-03", kd: "FM.08.PRO-03", p: "B", tim: "pro", sh: "P", j: "Pemeliharaan Berkala Instalasi Pengolahan Air", t: "b", oleh: "Koordinator Produksi", tahu: "Kepala Seksi Produksi", lok: "Instalasi Pengolahan Air (IPA)",
        a: ["Memberi pelumas pada katup pembuangan lumpur & pintu air", "Membersihkan, menata plat settler sedimentasi, & membersihkan ruang lumpur", "Memelihara kondisi media filter & memeriksa aliran under drain", "Mengecat bak pengolahan, pintu, perlengkapan sipil & memperbaiki kerusakan"],
        b: ["Bak Pengaduk / Koagulasi", "Bak Flokulasi / Sedimentasi", "Bak Filter / Reservoir", "Pipa & Aksesoris Sipil"], c: "Barang / Material (misal: cat, media filter, pelumas)" },
      { k: "FM.08-PRO-07", kd: "FM.08.PRO-07", p: "B", tim: "pro", sh: "P", j: "Monitoring Berkala Pemeliharaan Instalasi Desinfeksi (Gas Klor)", t: "b", oleh: "Koordinator Produksi", tahu: "Kepala Seksi Produksi", lok: "Instalasi Desinfeksi (Ruang Klorinasi)",
        a: ["Gasket tabung: periksa & ganti paking/seal timah (lead gasket) atau teflon setiap ganti silinder", "Strainer & injektor: bersihkan strainer pada jalur chlorinator & nozzle injektor", "Pengecatan antikarat (epoxy): fasilitas bangunan, dudukan tabung, katup baja, pipa besi"],
        b: ["Tabung Silinder & Struktur (karat, katup macet, retak)", "Saluran Vakum / Rotameter (bocor, kaca retak, injektor)"], c: "Barang / Material (misal: lead gasket, teflon, cat epoxy)" },
      { k: "FM.08-PRO-11", kd: "FM.08.PRO-11", p: "B", tim: "pro", sh: "P", j: "Pemeliharaan Berkala Pengolahan dan Penanganan Lumpur", t: "b", oleh: "Koordinator Produksi", tahu: "Kepala Seksi Produksi", lok: "Unit Pengolahan Lumpur (Sludge Treatment)",
        a: ["Saluran pipa: membersihkan bak lumpur", "Unit thickening: bersihkan pipa lumpur pekat ke bak dewatering, periksa bangunan & cat bak pemekatan", "Unit dewatering: angkat lumpur kering tiap kompartemen (kadar air 10–20% agar tidak berabu)", "Unit dewatering: ganti/tambah pasir media pengering, periksa fisik bangunan & cat bak"],
        b: ["Saluran Pipa & Bak Lumpur (penyumbatan)", "Fisik Bangunan Thickening & Dewatering (retak/bocor)"], c: "Barang / Bahan (misal: pasir media pengering, cat, pipa, seal)" },
      { k: "FM.08-PRO-05", kd: "FM.08.PRO-05", p: "I", tim: "pro", sh: "P", j: "Monitoring Persiapan & Pengoperasian Desinfeksi (Gas Klor)", t: "r", oleh: "Koordinator Produksi", tahu: "Kepala Seksi Produksi", lok: "Instalasi Desinfeksi (Ruang Klorinasi)",
        a: ["Persiapan: menghidupkan exhaust fan ruang klorinasi", "Persiapan: memeriksa berat tabung gas klor pada timbangan & sambungan perpipaan", "Persiapan: menyiapkan larutan amonia (NH3) untuk deteksi kebocoran", "Persiapan: memeriksa panel listrik, booster pump klorinasi, & suplai air pendorong", "Operasi: menghidupkan pompa booster & memastikan indikator vakum di zona aman", "Operasi: membuka katup utama tabung (¼–1 putaran) perlahan", "Operasi: tes kebocoran tabung dengan larutan amonia (NH3)", "Operasi: membuka rate valve & mengatur rotameter sesuai dosis laboratorium — tulis angka rotameter"] },
      { k: "FM.08-PRO-12", kd: "FM.08.PRO-12", p: "I", tim: "pro", sh: "P", j: "Penerimaan, Uji Kualitas & Keputusan Bahan Kimia", t: "r", oleh: "Koordinator Produksi", tahu: "Kepala Seksi Produksi", lok: "Gudang Bahan Kimia IPA",
        a: ["Komunikasi dengan bagian gudang terkait jadwal kedatangan (tulis suplier, jenis, jumlah di catatan)", "Kondisi fisik kemasan utuh, tidak bocor/rusak", "Segel kemasan sesuai, diperiksa petugas gudang", "Sampel bahan kimia diambil untuk uji laboratorium", "Hasil uji lab memenuhi spesifikasi (MS) — tulis parameter & hasil di keterangan", "Keputusan: disetujui dibongkar & disimpan di gudang (Tidak = retur ke suplier, buat Berita Acara Retur)"] }] },
    { g: "Distribusi", lok: "Unit Distribusi & Reservoir", ic: "pipe", f: [
      { k: "FM.08-DST-01", p: "M", tim: "dst", sh: "P", hr: 1, j: "Pemeliharaan Rutin & Monitoring Reservoir", t: "r", oleh: "Koordinator Distribusi", tahu: "Kepala Seksi Distribusi",
        a: ["Lingkungan Reservoir: membersihkan dari tanaman liar, sampah, sisa bahan kimia & kotoran", "Fisik Bangunan & Sipil: memeriksa reservoir, rumah pompa, & genset dari rembesan/bocor/retak", "Ruang Operator & Gudang: membersihkan ruang operator, rumah jaga, gudang bahan kimia", "Rumah Pompa / Genset (Sipil): mengeringkan area bangunan dari sampah, tumbuhan liar & genangan air", "Identifikasi Awal: cek tutup manhole, bak katup, trust block & bangunan penunjang lainnya"] },
      { k: "FM.08-DST-05", p: "M", tim: "dst", sh: "P", hr: 3, j: "Pengoperasian & Monitoring Jaringan Pipa Distribusi", t: "m", oleh: "Koordinator Distribusi", tahu: "Kepala Seksi Distribusi", lok: "Jaringan Pipa Transmisi & Distribusi",
        a: ["Pipa transmisi dan jaringan pipa distribusi beserta perlengkapannya", "Bangunan penunjang (jembatan pipa, bak katup, booster pump)", "Alat ukur terpasang (manometer & flow meter)", "Katup penguras (wash out): kondisi chamber/strat pot & pembuangan endapan", "Katup udara (air valve): kondisi & pembuangan kantong udara terjebak"] },
      { k: "FM.08-DST-06", p: "B", tim: "dst", sh: "P", j: "Pemeliharaan Rutin Jaringan Distribusi", t: "r", oleh: "Koordinator Distribusi", tahu: "Kepala Seksi Distribusi", lok: "Jaringan Pipa Distribusi & Sipil",
        a: ["Kondisi Pipa & Aksesoris: periksa rembesan/bocor, retakan & karat pada pipa transmisi/distribusi", "Lingkungan: bersihkan pipa luar, bak katup, tutup bak/manhole dari kotoran/sampah/tumbuhan liar", "Pengurasan: washout/blow off untuk membuang endapan kotoran pipa", "Kualitas Air: pantau visual/uji kekeruhan, warna, pH, dan sisa khlor di jaringan", "Instrumen (Sipil): bersihkan fisik luar alat ukur (manometer/meter air) agar mudah dibaca"] },
      { k: "FM.08-DST-02", p: "B", tim: "dst", sh: "P", j: "Pemeliharaan Berkala Reservoir", t: "b", oleh: "Koordinator Distribusi", tahu: "Kepala Seksi Distribusi",
        a: ["Perbaikan Sipil: periksa & perbaiki retak/bocor konstruksi reservoir, rumah pompa, genset", "Pengecatan: mengecat reservoir, rumah pompa, genset beserta sarana penunjang / pipa", "Pengurasan Reservoir: menguras, membersihkan screener & sterilisasi (klorinasi) setelah pengurasan", "Fasilitas Pendukung: pemeliharaan & pemeriksaan fisik bak katup, tutup manhole, trust block"],
        b: ["Struktur Reservoir", "Sarana Penunjang (Sipil)"], c: "Barang / Material Sipil (misal: semen, cat, alat kebersihan, klorin)" },
      { k: "FM.08-DST-07", p: "B", tim: "dst", sh: "P", j: "Pemeliharaan Berkala Jaringan Distribusi", t: "b", oleh: "Koordinator Distribusi", tahu: "Kepala Seksi Distribusi", lok: "Jaringan Pipa Distribusi & Sipil",
        a: ["Perbaikan/Ganti Aksesoris: perbaiki pipa/katup/aksesoris bocor, ganti/kencangkan mur, baut & gasket", "Pengecatan: mengecat pipa logam tidak tertanam (jembatan pipa), bak katup, manhole", "Pembersihan Khusus: bersihkan bak katup & trust block dari akar pohon & timbunan tanah/sampah"],
        b: ["Pipa Distribusi / Transmisi", "Bak Katup & Bangunan Penunjang"], c: "Barang / Suku Cadang (misal: gasket, mur/baut, cat, pipa PVC/HDPE)" },
      { k: "FM.08-DST-08", p: "B", tim: "dst", sh: "P", j: "Pembacaan Master Meter Air Curah & Baku Off-taker", t: "m", oleh: "Koordinator Distribusi", tahu: "Kepala Seksi Distribusi", lok: "Titik serah off-taker",
        a: ["Koordinasi jadwal pembacaan akhir bulan dengan narahubung off-taker", "Pembagian rute & penyiapan formulir BAPM serta dokumentasi", "Perlengkapan K3L (APD, wearpack, sepatu boot)", "Master meter titik serah 1: segel, bodi/layar, stand (m³) di keterangan", "Master meter titik serah 2: segel, bodi/layar, stand (m³) di keterangan", "Master meter titik serah 3: segel, bodi/layar, stand (m³) di keterangan", "Master meter titik serah 4: segel, bodi/layar, stand (m³) di keterangan", "Kendala/kerusakan meter & volume estimasi yang disepakati (bila ada)"] }] },
    { g: "Tanggap Darurat", lok: "", ic: "warn", f: [
      { k: "FM.08-TRS-15", p: "I", tim: "semua", j: "Tanggap Darurat Penanggulangan Gangguan Air Baku", t: "d", oleh: "Petugas / Tim Tanggap Darurat", tahu: "Koordinator",
        a: ["Menginformasikan adanya gangguan air baku ke bagian terkait", "Melaksanakan rapat koordinasi internal maupun eksternal", "Menyiapkan peralatan dan perlengkapan penanggulangan darurat"],
        b: ["Faktor penyebab gangguan (eksternal: bencana/pencemaran · internal: kerusakan)", "Pengaruh terhadap kualitas, kuantitas, & kontinuitas air baku", "Pengaruh langsung terhadap tingkat pelayanan ke unit produksi / pelanggan"],
        c: ["Peninjauan lapangan, pemberitahuan pelanggan, & koordinasi lintas instansi (SDA/LH/Pemda)", "Optimalisasi sisa kapasitas air baku, cek reservoir distribusi, & pengerahan mobil tangki", "Perbaikan / penggantian instalasi rusak atau pembangunan sarana baru"] }] },

    { g: "Kebersihan Intake", lok: "Intake Mandikapau (rumah jaga, panel pompa, genset)", ic: "intake", f: [
      { k: "FM.08-KBR-01", p: "H", tim: "intake", sh: "P", t: "k", no: ["1.2", "1.3", "1.7"], j: "Kebersihan Harian Intake Mandikapau · Shift Pagi (luar ruang)", oleh: "Operator Intake Air Baku", tahu: "Koordinator Transmisi Air Baku",
        a: ["Membersihkan sekitaran halaman rumah jaga, pipa transmisi, dan tutup manhole pompa", "Membersihkan kolam penampungan air baku", "Membuang sampah dari bak sampah ke TPA (tempat pembuangan sampah) terdekat"] },
      { k: "FM.08-KBR-02", p: "H", tim: "intake", sh: "S", t: "k", no: ["2.1", "2.2", "2.3", "2.4", "2.5", "2.6", "3.1", "3.2"], bk: [6, 7], j: "Kebersihan Harian Intake Mandikapau · Shift Siang (panel & genset)", oleh: "Operator Intake Air Baku", tahu: "Koordinator Transmisi Air Baku",
        a: ["Membersihkan ruangan panel pompa, termasuk bagian dalam panel pompa yang sedang tidak dinyalakan, dan plafon ruangan", "Membersihkan WC di ruangan panel pompa", "Membersihkan ruangan genset (lantai, dinding, bagian luar tangki solar) dan plafon ruangan", "Membersihkan jendela, kusen, dan kaca ruangan panel pompa",
          "Membersihkan halaman ruangan panel pompa dan genset, serta halaman belakangnya", "Membersihkan ruangan kubikal dan plafon ruangan",
          "Berkala: merondap rumput halaman kompleks Intake Mandikapau bila rumput sudah tinggi", "Berkala: mencuci dan menjemur karpet, alas istirahat, keset, rompi, helm safety, sepatu bot, dan alas tidur"] },
      { k: "FM.08-KBR-03", p: "H", tim: "intake", sh: "M", t: "k", no: ["1.1", "1.4", "1.5", "1.6"], j: "Kebersihan Harian Intake Mandikapau · Shift Malam (dalam ruang)", oleh: "Operator Intake Air Baku", tahu: "Koordinator Transmisi Air Baku",
        a: ["Membersihkan ruang rumah jaga, termasuk WC, gudang, dan plafon ruangan", "Membersihkan jendela, kusen, dan kaca rumah jaga", "Membersihkan TV, meja, tempat absen, dan meja kerja", "Mencuci tempat makan dan minum"] }] },
    { g: "Kebersihan BGT", lok: "BGT 1 (rumah jaga, panel pompa, genset)", ic: "bgt", f: [
      { k: "FM.08-KBR-04", p: "H", tim: "bgt", sh: "P", t: "k", no: ["1.2", "1.3", "1.6", "1.7"], j: "Kebersihan Harian BGT · Shift Pagi (luar ruang)", oleh: "Operator BGT", tahu: "Koordinator Transmisi Air Baku",
        a: ["Membersihkan halaman rumah jaga depan dan belakang", "Membersihkan bak valve di dalam dan di luar", "Membuang sampah dari bak sampah ke TPA (tempat pembuangan sampah) terdekat", "Membersihkan bagian depan pagar BGT"] },
      { k: "FM.08-KBR-05", p: "H", tim: "bgt", sh: "S", t: "k", no: ["2.2", "2.4", "2.5", "3.1", "3.2"], bk: [3, 4], j: "Kebersihan Harian BGT · Shift Siang (genset & kubikal)", oleh: "Operator BGT", tahu: "Koordinator Transmisi Air Baku",
        a: ["Membersihkan ruangan genset (mesin dan tangki solar) dan plafon ruangan",
          "Membersihkan halaman ruangan genset dan kubikal, serta halaman belakang rumah jaga", "Membersihkan ruangan kubikal dan plafon ruangan",
          "Berkala: merondap rumput halaman kompleks BGT bila rumput sudah tinggi", "Berkala: mencuci dan menjemur karpet, alas istirahat, keset, rompi, helm safety, sepatu bot, dan alas tidur"] },
      { k: "FM.08-KBR-06", p: "H", tim: "bgt", sh: "M", t: "k", no: ["1.1", "1.4", "1.5"], j: "Kebersihan Harian BGT · Shift Malam (dalam ruang)", oleh: "Operator BGT", tahu: "Koordinator Transmisi Air Baku",
        a: ["Membersihkan ruangan rumah jaga, termasuk WC dan plafon ruangan", "Membersihkan jendela, kusen, dan kaca rumah jaga", "Mencuci tempat makan dan minum"] }] },
  ];
  SOP.forEach(function (g) { g.f.forEach(function (f) { f.grup = g.g; f.lok = f.lok || g.lok; if (f.me) { f.oleh = "Operator Pemeliharaan Mekanikal/Elektrikal"; f.tahu = "Koordinator Pemeliharaan Mekanikal/Elektrikal"; } }); });
  // Panduan kerja per form: jam pelaksanaan (jm), siapa (sp), langkah (pd), diringkas dari IK.09 terkait.
  var APD = "Pakai APD: helm, sepatu bot, sarung tangan; rompi/jas hujan bila hujan. Jangan bekerja sendirian di tepi saluran.";
  var KBRP = ["Ini jadwal kebersihan harian pos (pengganti lembar kertas \u201cJadwal Kegiatan Kebersihan Harian\u201d). Paraf diganti nama akun Anda.", "Bagi butir dengan rekan satu shift; pos & logsheet jangan ditinggal kosong.", "Pilih Sudah untuk butir yang selesai; bila tidak sempat/ada kendala pilih Belum dan tulis alasannya.", "Ambil satu foto hasil (sesudah) yang paling mewakili, lalu kirim."];
  var PAND = {
    "FM.08-KBR-01": { jm: "10.00–11.30", sp: "s", ik: "Jadwal Kebersihan Harian Intake", pd: KBRP.concat(["Pagi khusus pekerjaan luar ruang (halaman, pipa, manhole, kolam, buang sampah) karena butuh terang.", "Tidak diulang di sini: bar screen/screen luar, rumput & lumpur di bangunan penyadap sudah dikerjakan dan dicatat di TRS-03 (08.15)."]) },
    "FM.08-KBR-02": { jm: "15.30–17.30", sp: "s", ik: "Jadwal Kebersihan Harian Intake", pd: KBRP.concat(["Butir 3.1 dan 3.2 berkala: pilih Dikerjakan bila hari ini dikerjakan, atau Tidak perlu. Tanggal tercatat otomatis.", "Bersihkan panel yang sedang TIDAK menyala saja; jangan membuka panel bertegangan.", "Tidak diulang di sini: mesin genset dan badan pompa dibersihkan Petugas M&E (TU-01, Senin); operator cukup ruangan genset & bagian luar tangki solar."]) },
    "FM.08-KBR-03": { jm: "05.00–06.30", sp: "s", ik: "Jadwal Kebersihan Harian Intake", pd: KBRP.concat(["Malam khusus dalam ruang (rumah jaga, WC, gudang, kaca, meja, tempat makan), selesai sebelum serah terima 07.00.", "Tanggal form = tanggal shift malam dimulai (diisi otomatis)."]) },
    "FM.08-KBR-04": { jm: "10.00–11.30", sp: "s", ik: "Jadwal Kebersihan Harian BGT", pd: KBRP.concat(["Pagi khusus pekerjaan luar ruang (halaman rumah jaga, bak valve, pagar depan, buang sampah) karena butuh terang.", "Tidak diulang di sini: sampah/rumput di sekitar stasiun pompa & pelat reservoir dan pipa header sudah dikerjakan dan dicatat di TRS-14 (08.30)."]) },
    "FM.08-KBR-05": { jm: "15.30–17.30", sp: "s", ik: "Jadwal Kebersihan Harian BGT", pd: KBRP.concat(["Butir 3.1 dan 3.2 berkala: pilih Dikerjakan bila hari ini dikerjakan, atau Tidak perlu. Tanggal tercatat otomatis.", "Tidak diulang di sini: ruang panel pompa, panel, jendela/kaca ruang panel, dan halaman stasiun pompa sudah dikerjakan dan dicatat di TRS-14 (pagi)."]) },
    "FM.08-KBR-06": { jm: "05.00–06.30", sp: "s", ik: "Jadwal Kebersihan Harian BGT", pd: KBRP.concat(["Malam khusus dalam ruang (rumah jaga, WC, kaca, tempat makan), selesai sebelum serah terima 07.00.", "Tanggal form = tanggal shift malam dimulai (diisi otomatis)."]) },
    "FM.08-TRS-03": { jm: "08.15–09.30", sp: "u", ik: "IK.09.TRS-08 / TRS-09 / TRS-11", pd: [APD, "Isi logsheet jam 08.00 dulu, baru turun ke bar screen.", "Angkat sampah yang menyangkut di bar screen dengan garu; kumpulkan di tong/karung, jangan dibuang lagi ke sungai.", "Bersihkan rumput dan lumpur permukaan di lantai kerja dan mulut inlet.", "Periksa pipa, katup, dan sambungan dari rembesan; baca alat ukur dan bersihkan papan duga.", "Isi form ini; foto dan tulis di catatan bila ada kerusakan."] },
    "FM.08-TRS-14": { jm: "08.30–09.30", sp: "u", ik: "IK.09.TRS-47 / TU-13", pd: [APD, "Isi logsheet BGT jam 08.00 dulu.", "Bersihkan sampah, rumput, dan kotoran di luar stasiun dan di atas pelat reservoir.", "Sapu ruang panel dan ruang pompa (termasuk plafon, jendela/kaca, dan bagian dalam panel yang TIDAK menyala); buka ventilasi; keringkan genangan air. Ruang panel tidak dibersihkan lagi di kebersihan siang (KBR-05).", "Periksa header, fitting, dan katup dari rembesan.", "Isi form ini sebelum kembali ke pos."] },
    "FM.08-TRS-06": { jm: "09.30–10.30", sp: "u", ik: "IK.09.TRS-23 / TRS-24", pd: [APD + " Beri tahu rekan di pos sebelum berangkat ke Intake Darurat.", "Angkat sampah di bar screen Intake Darurat sampai aliran masuk lancar; sampah dikumpulkan dan diangkut, bukan ditimbun di tepi saluran.", "Bersihkan rumput/lumpur di sekitar bangunan penyadap; cek papan duga dan alat ukur.", "Cek pipa dan katup dari bocor.", "Setelah hujan deras, cek bar screen sekali lagi pada shift Siang (catat di catatan).", "Isi form ini; foto sebelum–sesudah bila sampah banyak."] },
    "FM.08-TU-01": { jm: "09.00–11.00", sp: "e", ik: "IK.09.TU-04 / TRS-37 / TU-14", pd: ["Lap badan pompa; periksa rembesan mechanical seal dan flange.", "Bersihkan mesin genset (debu, oli tercecer); ruangan genset sudah dibersihkan operator tiap siang (KBR-02).", "Genset: cek oli (dipstick), air radiator, solar, terminal aki.", "Panel genset ke MANUAL → Start, panaskan 10–15 menit tanpa beban; cek bocor dan asap.", "Stop, kembalikan ke AUTO. Catat jam operasi di menu Genset.", "Periksa lampu indikator panel (visual saja, jangan buka panel bertegangan).", "Kabari operator jaga sebelum menghidupkan genset/mematikan pompa; operator tetap fokus di logsheet.", "Isi form ini setelah selesai."] },
    "FM.08-TU-24": { jm: "15.30–17.00", sp: "e", ik: "IK.09.TU-13 / TU-14 / TU-11", pd: ["Bersihkan kaca manometer, flow meter, dan indikator level agar mudah dibaca.", "Cek visual pompa dan motor: suara, getaran, panas berlebih, rembesan seal.", "Genset cadangan: cek oli, radiator, solar, aki → MANUAL → Start, panaskan 10–15 menit tanpa beban → Stop → AUTO.", "Catat jam operasi di menu Genset.", "Kabari operator jaga sebelum menghidupkan genset/mematikan pompa; operator tetap fokus di logsheet.", "Isi form ini setelah selesai."] },
    "FM.08-TU-03": { jm: "15.30–17.00", sp: "e", ik: "IK.09.TU-06 / TU-07", pd: ["Beri tahu operator BGT yang jaga sebelum ke Intake Darurat; bekerja berdua bila memungkinkan.", "Lap pompa intake darurat; cek rembesan seal dan sambungan.", "Bersihkan genset/power supply; cek oli, solar, aki.", "Cek lampu indikator panel (visual).", "Isi form ini setelah selesai."] },
    "FM.08-TRS-08": { jm: "09.00–12.00", sp: "u", jaga: 1, ik: "IK.09.TRS-32 / TRS-36", pd: [APD, "Isi logsheet jam 09.00 dulu. Bila ada rekan, ia tetap di pos; bila bertugas sendiri, kabari Koordinator, patroli maksimal 2 jam, lalu isi jam yang terlewat dengan angka panel saat kembali (tulis di catatan).", "Bawa HP terisi penuh, kunci bak katup, senter.", "Patroli jalur pipa SEBULAN SEKALI: Kamis minggu ke-2 (tgl 8–14), TRS-08 + TRS-09 sekali jalan (+ TU-27 oleh Petugas M&E). Kondisi pipa, jalur, bak katup, katup, dan jembatan cukup diperiksa sekali: butir yang sama terisi otomatis dari form yang dikirim lebih dulu hari itu.", "Telusuri jalur dari Intake ke arah BGT: catat angka manometer dan flow meter tiap titik di kolom keterangan.", "Cek pipa, jembatan pipa, trust block, air valve, gate valve, wash out.", "Bila ada bocor: foto + titik lokasi, lapor Koordinator, isi juga Lapor Kejadian."] },
    "FM.08-TRS-09": { jm: "09.00–12.00", sp: "u", jaga: 1, ik: "IK.09.TRS-34 / TRS-35 / TRS-38", pd: [APD, "Isi logsheet jam 09.00 dulu. Bila bertugas sendiri, kabari Koordinator dan kembali sebelum 11.00; isi jam yang terlewat saat kembali (tulis di catatan).", "Bersihkan bak katup/stratpot, trust block, dan abutmen dari sampah, tanah, dan akar.", "Uji gerak katup sedikit buka–tutup (jangan memutus aliran utama).", "Periksa fisik jembatan pipa dan bangunan penunjang.", "Patroli sebulan sekali (Kamis minggu ke-2): isi TRS-09 dan TRS-08 (butir yang sama terisi otomatis dari form yang dikirim lebih dulu), lalu TU-27 oleh M&E."] },
    "FM.08-TU-27": { jm: "09.00–12.00", sp: "e", ik: "IK.09.TU-21 / TU-23", pd: ["Dikerjakan bersamaan dengan patroli operator (TRS-08/TRS-09, sebulan sekali Kamis minggu ke-2) agar sekali jalan; koordinasikan dengan Koordinator Transmisi.", "Angka manometer & flow meter terisi otomatis dari TRS-08 hari itu (bila sudah dikirim); M&E cukup memeriksa fungsi/fisik alat dan membersihkannya.", "Cek panel/instrumen di titik yang punya kelistrikan (visual).", "Isi form ini setelah selesai."] },
    "FM.08-TU-02": { jm: "09.00–12.00", sp: "k", ik: "IK.09.TRS-37 / TU-04 / TU-05", pd: ["Dikerjakan petugas M&E bersama Koordinator; operator jaga cukup diberi tahu dan tetap mengisi logsheet.", "Ukur kinerja tiap pompa: debit, ampere, getaran, suhu bearing; bandingkan dengan bulan lalu.", "Test run genset dengan beban bila diizinkan Koordinator.", "Panel: pemeriksaan dan pengencangan terminal hanya oleh teknisi kompeten, panel dipadamkan dan diberi tanda.", "Isi bagian B (kerusakan) dan C (permintaan barang) bila ada."] },
    "FM.08-TU-04": { jm: "13.00–15.00", sp: "k", ik: "IK.09.TU-06 / TU-07 / TU-08", pd: ["Petugas M&E bersama Koordinator; operator BGT jaga diberi tahu sebelum mulai.", "Ukur kinerja pompa intake darurat (debit, ampere, getaran, suhu).", "Test run genset; cek panel (teknisi kompeten).", "Isi bagian B dan C bila ada."] },
    "FM.08-TRS-13": { jm: "09.00–14.00", sp: "k", ik: "IK.09.TRS-47 / TRS-39 / TU-12", pd: ["Seluruh petugas shift Pagi BGT bersama Koordinator Transmisi.", "Pelumasan ulir poros katup; pengecatan bagian yang mengelupas (cat dasar → cat akhir).", "Pengurasan reservoir HANYA bila dijadwalkan Koordinator: tutup inlet, habiskan air lewat pompa, buka wash out, sikat dinding, bilas, tutup wash out, isi bertahap.", "Pekerjaan yang belum sempat: pilih Belum/Tunda dan tulis alasannya.", "Isi bagian B dan C bila ada."] },
    "FM.08-TU-06": { jm: "09.00–11.00", sp: "e", ik: "IK.09.TU-15 / TU-16 / TU-19", pd: ["Kabari operator produksi IPA yang jaga sebelum mulai; jangan mematikan pompa dosing tanpa izin produksi.", "Bersihkan pompa dosing, saringan, dan ruang pompa; bilas saluran pembubuh dengan air bersih.", "Cek kebocoran sambungan dan alat pembubuh netralisasi/desinfeksi.", "Pompa & genset utama: cek suara, getaran, panas; panaskan genset 10–15 menit tanpa beban lalu kembali AUTO.", "Panel: cek visual lampu indikator (jangan buka panel bertegangan).", "Isi form ini setelah selesai."] },
    "FM.08-TU-11": { jm: "13.00–14.30", sp: "e", ik: "IK.09.TU-34 / TU-35 / TU-36", pd: ["Masuk ruang klorinasi berdua; nyalakan exhaust fan dulu dan siapkan masker gas.", "Cek pompa booster injektor, katup, dan panel listrik.", "Cek sensor gas klor berstatus standby (lampu normal).", "Cek panel scrubber berstatus standby.", "Bau klor/alarm menyala: keluar ruangan, ikuti IK penanganan kebocoran gas klor, kabari Koordinator."] },
    "FM.08-TU-13": { jm: "09.00–11.00", sp: "e", ik: "IK.09.TU-37 / TU-38 / TU-39", pd: ["Koordinasi dengan operator produksi sebelum menghentikan pompa lumpur.", "Bersihkan pipa dan pompa penyedot lumpur dari endapan.", "Cek katup dan panel kontrol (visual).", "Isi form ini setelah selesai."] },
    "FM.08-TU-15": { jm: "15.30–17.00", sp: "e", ik: "IK.09.TU-41 / TU-42", pd: ["Kabari operator yang jaga di reservoir/pompa distribusi sebelum mulai.", "Cek pompa distribusi dan genset (suara, getaran, panas, rembesan).", "Uji buka/tutup katup secara perlahan agar tidak terjadi pukulan air.", "Cek panel dan lampu indikator; cek fungsi manometer, flow meter, meter air.", "Isi form ini setelah selesai."] },
    "FM.08-TU-05": { jm: "09.00–14.00", sp: "k", ik: "IK.09.TU-15 / TU-16 / TU-19", pd: ["Dikerjakan petugas M&E bersama Koordinator M&E; jadwal diatur bersama Koordinator Produksi.", "Kalibrasi pompa dosing (bandingkan setelan dengan debit tampungan).", "Bersihkan endapan kimia dan atasi sumbatan saluran pembubuh.", "Servis berkala pompa utama, genset, dan panel sesuai jam operasi.", "Isi bagian B bila ada kerusakan dan C bila perlu barang/BBM."] },
    "FM.08-TU-12": { jm: "09.00–12.00", sp: "k", ik: "IK.09.TU-35 / TU-36 / TU-32", pd: ["Bersama Koordinator M&E; pakai APD lengkap (masker gas, sarung tangan, kacamata) saat mengganti NaOH.", "Uji fungsi scrubber (simulasi), kuras dan ganti larutan penetralisir.", "Beri gemuk bearing pompa booster klorinasi (pompa mati, listrik diputus).", "Isi bagian B bila ada kerusakan."] },
    "FM.08-TU-14": { jm: "09.00–14.00", sp: "k", ik: "IK.09.TU-39 / TU-40 / TU-38", pd: ["Bersama Koordinator M&E; koordinasi dengan produksi sebelum menghentikan unit lumpur.", "Periksa dan perbaiki pompa/peralatan ME, beri pelumas pompa dan katup.", "Servis katup dan cek komponen panel; servis genset (oli, filter, radiator).", "Isi bagian B dan C bila perlu."] },
    "FM.08-TU-17": { jm: "09.00–12.00", sp: "e", ik: "IK.09.DST-13 / DST-14 / IK.08.DST-10", pd: ["Koordinasi dengan Koordinator Distribusi sebelum ke lokasi pompa/hidrofor jaringan.", "Periksa pompa, genset, alat ukur tekanan dan aliran, panel serta tangki hidrofor.", "Catat nilai tekanan/aliran di keterangan.", "Isi form ini setelah selesai."] },
    "FM.08-TU-18": { jm: "09.00–14.00", sp: "k", ik: "IK.09.DST-13 / DST-14 / IK.09.TU-24", pd: ["Bersama Koordinator M&E dan Koordinator Distribusi.", "Servis pompa, fitting, panel; servis genset sesuai jam operasi.", "Kalibrasi/tera ulang alat ukur (koordinasi pihak ketiga bila perlu).", "Perbaiki/beri pelumas katup pompa dan tangki hidrofor.", "Isi bagian B dan C bila perlu."] },
    "FM.08-TU-07": { jm: "", sp: "d", ik: "IK.08.TU-01 / TU-02 / TU-06", pd: ["Dipakai saat menjalankan/mengganti operasi pompa, genset (mis. PLN padam), atau agitator di unit yang tidak punya form khusus.", "Ikuti urutan butir: cek kabel & MCB, posisi katup, baru jalankan.", "Genset: catat jam hidup/mati (hour meter) di keterangan dan di menu Genset bila ada.", "Tandai Rusak bila tidak normal, tulis tindakannya."] },
    "FM.08-TU-08": { jm: "", sp: "d", ik: "IK.09.TU-24 / TU-25 / TU-29", pd: ["Dipakai untuk pemeriksaan rutin ME di stasiun pompa/panel yang tidak punya form khusus (Intake, BGT, IPA, reservoir sudah punya form sendiri).", "Catat jam hidup/mati pompa & genset serta nilai tekanan, suhu, arus, tegangan di keterangan.", "Bersihkan panel hanya bila panel dipadamkan dan oleh teknisi kompeten."] },
    "FM.08-TU-09": { jm: "", sp: "d", ik: "IK.09.TU-24 / TU-27 / TU-28", pd: ["Dipakai untuk pemeliharaan berkala/perbaikan besar ME di luar jadwal bulanan unit (mis. overhaul pompa, ganti kabel).", "Catat suku cadang yang diganti di kolom hasil.", "Isi bagian B (gangguan) dan C (permintaan barang/BBM) bila perlu."] },
    "FM.08-PRO-04": { jm: "08.30–11.00", sp: "e", ik: "IK.09.PRO-02 / PRO-04 / IK.08.PRO-07", pd: ["Koordinasikan dengan operator IPA yang jaga; pembersihan bak dilakukan bergantian agar produksi tetap jalan.", "Bersihkan unit pembubuh & bak pengaduk kimia, cek pipa koagulan & katup.", "Bersihkan busa/lumut flokulasi, bak sedimentasi (gutter rata), dan bak filter.", "Foto sebelum & sesudah; temuan rusak difoto."] },
    "FM.08-PRO-06": { jm: "08.30–10.00", sp: "e", ik: "IK.09.PRO-06 / PRO-07 / IK.08.PRO-20", pd: ["Nyalakan exhaust fan dulu, pakai masker/APD sebelum masuk ruang klorinasi.", "Uji amonia di katup tabung, header, dan chlorinator: asap putih = bocor, keluar ruangan dan ikuti IK penanganan kebocoran.", "Bersihkan chlorinator, tabung, timbangan, lantai; cek kerak di rotameter."] },
    "FM.08-PRO-09": { jm: "09.00–12.00", sp: "e", ik: "IK.09.PRO-10 / IK.08.PRO-22 / PRO-23", pd: ["Cek peralatan & perpipaan lumpur, alirkan lumpur sedimentasi ke bak pengumpul.", "Pantau thickening dan dewatering; tulis kondisi di keterangan.", "Ukur pH & kekeruhan efluen, volume efluen dan lumpur basah; tulis angkanya.", "Lumpur kering diangkat bila kadar air 10–20%."] },
    "FM.08-PRO-10": { jm: "09.00–11.00", sp: "e", ik: "IK.09.PRO-12 / PRO-11", pd: ["Bersihkan saluran pembuangan lumpur dan sekitarnya.", "Bersihkan bak thickening dan dewatering.", "Foto hasil; kerusakan difoto sebagai temuan."] },
    "FM.08-PRO-03": { jm: "08.30–14.00", sp: "e", ik: "IK.09.PRO-03 / PRO-04", pd: ["Pekerjaan berkala sebulan sekali; atur hari bersama operator IPA (hindari jam beban puncak).", "Pelumasan katup lumpur & pintu air, plat settler, media filter & under drain, pengecatan.", "Butir yang belum dikerjakan pilih Belum/Tunda dan tulis rencananya.", "Isi bagian B bila ada kerusakan dan C bila perlu material."] },
    "FM.08-PRO-07": { jm: "08.30–12.00", sp: "e", ik: "IK.09.PRO-06 / PRO-08 / PRO-09", pd: ["Ganti gasket timah/teflon setiap ganti silinder.", "Bersihkan strainer chlorinator dan nozzle injektor (aliran klor dihentikan dulu, sesuai IK).", "Cat antikarat epoxy bagian logam bila mulai berkarat.", "Isi bagian B dan C bila perlu."] },
    "FM.08-PRO-11": { jm: "08.30–14.00", sp: "e", ik: "IK.09.PRO-11 / PRO-12", pd: ["Bersihkan bak lumpur dan pipa lumpur pekat.", "Angkat lumpur kering di kompartemen dewatering yang sudah matang (kadar air 10–20%).", "Tambah/ganti pasir media pengering; periksa dan cat bak.", "Isi bagian B dan C bila perlu."] },
    "FM.08-PRO-05": { jm: "saat ganti tabung", sp: "e", ik: "IK.08.PRO-21 / PRO-19 / PRO-16", pd: ["Diisi setiap ganti tabung gas klor atau menyalakan klorinasi setelah berhenti.", "Wajib APD dan larutan amonia siap sebelum membuka katup tabung.", "Atur rotameter sesuai dosis dari laboratorium; tulis angkanya di butir terakhir."] },
    "FM.08-PRO-12": { jm: "saat bahan kimia datang", sp: "e", ik: "POS.08.PRO-11", pd: ["Diisi setiap kedatangan bahan kimia (tawas, PAC, kaporit, kapur, soda ash).", "Cek kemasan dan segel bersama petugas gudang, ambil sampel untuk laboratorium.", "Bongkar ke gudang hanya bila hasil uji memenuhi spesifikasi; bila tidak, buat Berita Acara Retur."] },
    "FM.08-DST-01": { jm: "09.00–11.00", sp: "e", ik: "IK.08.DST-06 / IK.09.DST-04", pd: ["Keliling area reservoir: bersihkan tanaman liar, sampah, dan sisa bahan kimia.", "Cek fisik reservoir, rumah pompa, genset dari rembesan/retak; foto bila ada temuan.", "Cek tutup manhole, bak katup, trust block.", "Isi form ini setelah selesai."] },
    "FM.08-DST-05": { jm: "09.00–12.00", sp: "e", ik: "IK.09.DST-06 / DST-07 / IK.08.DST-09", pd: ["Telusuri jalur pipa distribusi; perhatikan genangan/rembesan sebagai tanda bocor.", "Cek jembatan pipa, bak katup, booster; baca manometer & flow meter, catat nilainya di keterangan.", "Buka katup penguras dan air valve perlahan sampai air jernih/udara habis, lalu tutup kembali.", "Kabari offtaker bila washout dapat menurunkan tekanan sementara."] },
    "FM.08-DST-06": { jm: "09.00–12.00", sp: "e", ik: "IK.09.DST-11 / DST-12 / DST-15", pd: ["Cek pipa & aksesoris dari bocor, retak, karat; bersihkan bak katup dan manhole.", "Washout/blow off untuk membuang endapan.", "Ukur kekeruhan, warna, pH, sisa klor di jaringan (alat lab lapangan); catat nilainya.", "Bersihkan kaca manometer/meter air."] },
    "FM.08-DST-02": { jm: "09.00–14.00", sp: "e", ik: "IK.08.DST-04 / IK.09.DST-03 / DST-04", pd: ["Pekerjaan berkala reservoir; butir yang tidak dikerjakan bulan ini pilih Belum/Tunda dan tulis rencananya.", "Pengurasan reservoir dikoordinasikan dengan produksi dan offtaker (suplai sementara).", "Setelah pengurasan lakukan sterilisasi (klorinasi) sebelum reservoir dipakai lagi.", "Isi bagian B bila ada kerusakan dan C bila perlu material."] },
    "FM.08-DST-07": { jm: "09.00–14.00", sp: "e", ik: "IK.09.DST-08 / DST-16 / DST-15", pd: ["Perbaiki kebocoran, ganti/kencangkan mur-baut dan gasket.", "Cat pipa logam terbuka (jembatan pipa), bak katup, manhole.", "Bersihkan bak katup dan trust block dari akar dan timbunan.", "Isi bagian B dan C bila perlu."] },
    "FM.08-DST-08": { jm: "09.00–15.00", sp: "e", ik: "IK.08.DST-15 / IK.09.DST-18 / DST-20", pd: ["Dilakukan akhir bulan bersama petugas off-taker; koordinasikan jadwalnya lebih dulu.", "Tiap titik serah: cek segel dan layar meter, foto stand meter, tulis stand (m³) di keterangan.", "Tulis nama titik serah dan nomor meter di keterangan tiap butir.", "Ada kerusakan meter: tulis metode estimasi dan volume yang disepakati pada butir terakhir.", "Berita Acara Pembacaan Meter (BAPM) tetap ditandatangani kedua pihak di kertas."] },
    "FM.08-TU-25": { jm: "09.00–14.00", sp: "k", ik: "IK.09.TU-13 / TU-11 / TU-14", pd: ["Petugas M&E; operator BGT jaga diberi tahu sebelum mulai.", "Grease bearing pompa sesuai takaran pabrikan (motor mati, listrik diputus dari panel).", "Kencangkan terminal kabel panel (panel padam, teknisi kompeten).", "Servis genset (oli, filter oli, filter solar) mengikuti hour meter dan buku manual.", "Kalibrasi alat ukur: koordinasi pihak ketiga, catat di keterangan."] },
    "FM.08-TRS-10": { jm: "09.00–14.00", sp: "k", ik: "IK.09.TRS-34 / TRS-39 / TRS-40", pd: [APD, "Petugas shift Pagi Intake bersama Koordinator; satu orang tetap jaga pos.", "Ganti gasket/mur/baut yang bocor; perbaiki kebocoran bangunan air.", "Cat pipa baja dan jembatan pipa yang berkarat.", "Pekerjaan yang butuh pihak ketiga: pilih Belum/Tunda + tulis usulan di bagian B."] },
    "FM.08-TU-26": { jm: "09.00–14.00", sp: "k", ik: "IK.09.TRS-36 / TU-21 / TU-23", pd: ["Teknisi M&E bersama Koordinator.", "Cek fungsi/kalibrasi manometer dan flow meter jalur.", "Cek kinerja pompa jalur bila ada; rawat panel (teknisi kompeten).", "Isi bagian B dan C bila ada."] },
    "FM.08-TRS-07": { jm: "09.00–14.00", sp: "k", ik: "IK.09.TRS-26 / TRS-39 / TU-06", pd: [APD, "Petugas shift Pagi bersama Koordinator.", "Cat bangunan, papan duga, bar screen yang berkarat.", "Pengerukan lumpur sekitar intake bila dangkal (alat/pihak ketiga sesuai arahan Koordinator).", "Gemuk katup dan pintu air.", "Isi bagian B dan C bila ada."] },
    "FM.08-TRS-15": { jm: "segera saat kejadian", sp: "d", ik: "POS.08.TRS-09", pd: ["Amankan diri dan peralatan dulu; jangan mendekati kabel/air bila ada bahaya listrik.", "Telepon/WA Koordinator saat itu juga.", "Isi Lapor Kejadian di beranda (jam mulai, uraian, tindakan).", "Isi form ini setelah koordinasi awal; lengkapi bagian B dan C saat penanganan berjalan."] }
  };
  function hariKe(t) { var d = new Date(t + "T12:00:00"); return Math.floor((d - new Date(d.getFullYear(), 0, 1)) / 864e5); }
  function tglTugas(f) { // tanggal pelaksanaan terdekat yang belum lewat shift-nya
    var now = new Date(), t = f.p === "I" ? isoTgl(now) : tglJadwal(f, now), akhir = function (x) { return f.sh === "M" ? Date.parse(tglPlus(x, 1) + "T07:00:00+08:00") : Date.parse(x + "T" + (f.sh === "S" ? "23" : "15") + ":00:00+08:00"); };
    if (f.sh === "M" && now.getHours() < 7) t = tglPlus(t, -1);
    if (f.p === "H" && akhir(t) <= Date.now()) t = tglPlus(t, 1);
    else if (f.p === "M" && akhir(t) <= Date.now()) t = tglPlus(t, 7);
    else if (f.p === "B" && f.hr && akhir(t) <= Date.now()) { var nb = new Date(t + "T12:00:00"); nb.setMonth(nb.getMonth() + 1, 1); t = tglJadwal(f, nb); }
    return t; }
  // Giliran: semua form (bukan bersama Koordinator) dalam satu unit-tanggal-shift dibagi bergantian ke nama di shift itu,
  // titik mulai bergeser tiap hari agar adil. Shift malam hanya mendapat form shift malam (dalam ruang), tidak pernah form pagi/siang.
  var GIL = {};
  function giliran(tim, t, sh) {
    var key = tim + "|" + t + "|" + sh + "|" + (JAD ? JAD.t : 0); if (GIL[key]) return GIL[key];
    var n = petugasShift(UNAMA[tim], t, sh), out = {};
    if (n.length) {
      var L = semuaSop().filter(function (f) { var sp = (PAND[f.k] || {}).sp; return f.tim === tim && f.sh === sh && f.p !== "I" && (sp === "u" || sp === "s" || sp === "e") && sopPadaTgl(f, t); })
        .sort(function (a, b) { var x = (PAND[a.k] || {}).jm || "", y = (PAND[b.k] || {}).jm || ""; return x < y ? -1 : x > y ? 1 : a.k < b.k ? -1 : 1; });
      var mulai = (hariKe(t) + { P: 0, S: 1, M: 2 }[sh]) % n.length, j = 0;
      L.forEach(function (f) { if ((PAND[f.k] || {}).jaga && PASANGF[f.k]) { var pas = PASANGF[f.k][0].src; if (out[pas]) { out[f.k] = out[pas]; return; } } out[f.k] = n[(mulai + j++) % n.length]; });
    }
    GIL[key] = out; return out; }
  function siapaSop(f, tglX) { // {utama, jaga, teks}: rotasi nama dari jadwal shift agar adil dan pasti
    var P = PAND[f.k] || {}, tj = tglX || tglTugas(f), pre = !tglX && tj !== isoTgl(new Date()) && f.p !== "B" ? (tj === tglPlus(isoTgl(new Date()), 1) ? "besok: " : tglIndo(tj).replace(/ \d{4}$/, "") + ": ") : "";
    if (P.sp === "d") return { teks: "Petugas yang sedang bertugas saat kejadian" };
    if (f.tim === "dst") return { utama: "", semua: [], teks: "Koordinator Distribusi (sementara dikerjakan sendiri) · jam kerja Senin–Jumat" };
    if (f.tim === "pro") return { utama: "", semua: [], teks: "Koordinator Produksi bersama operator IPA · jam kerja Senin–Jumat" };
    if (f.tim === "me" && !(JAD && JAD.rows.some(function (r) { return r.u === "M&E" && r.t === tj; }))) return { utama: "", teks: pre + (P.sp === "k" ? "Petugas M&E + Koordinator" : "Petugas M&E") + " · shift " + SHN[f.sh] + " (jadwal M&E belum diisi)" };
    var unit = f.tim === "intake" || f.tim === "bgt" || f.tim === "me" ? UNAMA[f.tim] : f.grup === "BGT 1" || f.grup === "Intake Darurat" ? "BGT 1" : "Intake";
    var n = JAD && f.sh ? petugasShift(unit, tj, f.sh) : [];
    var lead = P.sp === "k" ? (f.tim === "me" ? "Koordinator M&E" : "Koordinator Transmisi") : "";
    if (f.p === "B") return { utama: "", semua: n, teks: (lead ? lead + " · " : "") + "petugas shift " + SHN[f.sh] + " " + unit + " pada hari yang dipilih" + (n.length ? " (hari ini: " + n.join(", ") + ")" : "") };
    if (!n.length) { var adaTgl = JAD && JAD.rows.some(function (r) { return r.t === tj && r.u === unit; });
      return { teks: pre + (lead ? lead + " · " : "") + "petugas shift " + SHN[f.sh] + " " + unit + (!JAD ? "" : adaTgl ? " (tidak ada nama di shift ini)" : " (jadwal " + tglIndo(tj).replace(/ \d{4}$/, "") + " belum diisi)") }; }
    if (P.sp === "k") return { utama: "", semua: n, teks: pre + lead + " · bersama " + n.join(", ") };
    var a = giliran(f.tim, tj, f.sh)[f.k] || n[0], lain = n.filter(function (x) { return x !== a; }), b = lain[0] || "";
    if (P.sp === "s") return { utama: a, bantu: lain, teks: pre + "giliran " + a + (lain.length ? " · dibantu " + lain.join(", ") : "") };
    return { utama: a, jaga: P.jaga ? b : "", teks: pre + "giliran " + a + (b ? (P.jaga ? " (rekan jaga pos: " + b + ")" : " · cadangan: " + b) : "") };
  }
  function panduanHtml(f) {
    var P = PAND[f.k] || {}, w = siapaSop(f);
    return '<details class="card pand"><summary>Panduan kerja · kapan, siapa, langkah <small>' + esc(P.ik || "") + '</small></summary><div class="pkv"><span>Kapan</span><b>' + esc(jadwalTeks(f)) + '</b><span>Siapa</span><b>' + esc(w.teks) + (sayaPetugas(f) ? ' <em class="pill ok">Anda</em>' : "") + "</b></div>" +
      '<ol class="plg">' + (P.pd || []).map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ol>" +
      '<p class="muted" style="margin:6px 0 0;font-size:12px">Berhalangan atau tidak sempat? Kabari rekan cadangan/Koordinator dan tulis alasannya di catatan. Jadwal ini bisa digeser Koordinator.</p></details>';
  }
  function pilihPratinjau() {
    var tampil = function () { var tgl = isoTgl(new Date()), M = {};
      (JAD ? JAD.rows : []).forEach(function (r) { if (r.k === "X" || r.t < tgl || r.t > tglPlus(tgl, 7) || !r.n) return; var k = r.u + "|" + r.n; M[k] = M[k] || { n: r.n, u: r.u, s: [] }; if (M[k].s.length < 3) M[k].s.push(KODE[r.k] + " tgl " + Number(r.t.slice(8))); });
      var L = Object.keys(M).map(function (k) { return M[k]; }).sort(function (a, b) { return a.u < b.u ? -1 : a.u > b.u ? 1 : a.n < b.n ? -1 : 1; });
      sheet("<h2>Lihat sebagai operator</h2><p class='muted'>Pilih nama dari jadwal shift 7 hari ke depan. Mode ini hanya untuk melihat; data tidak bisa dikirim.</p>" +
        (L.length ? '<div class="soplist" style="margin-top:10px">' + L.map(function (x) { return '<button class="sopi" data-act="prtPilih" data-n="' + esc(x.n) + '" data-u="' + esc(x.u) + '"><span class="sk">' + esc(x.u === "BGT 1" ? "BGT" : x.u === "M&E" ? "M&E" : x.u === "Produksi" ? "IPA" : "INT") + '</span><span class="sj"><b>' + esc(x.n) + "</b><small>" + esc(x.u) + " · " + esc(x.s.join(", ")) + '</small></span><span class="sa">›</span></button>'; }).join("") + "</div>" : '<div class="note wr">Jadwal shift 7 hari ke depan belum ada di tab Jadwal_Shift.</div>')); };
    if (!JAD || Date.now() - JAD.t > 10 * 6e4) { toast("Memuat jadwal…", 1500); muatJadwal(tampil, true); } else tampil();
  }
  function samaNama(a, b) { return !!(a && b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase()); }
  function sayaPetugas(f, tglX) { var akun = ambil("ops_akun", null) || {}, s = siapaSop(f, tglX); return s.utama ? samaNama(s.utama, akun.nama) : (s.semua || []).some(function (x) { return samaNama(x, akun.nama); }); }
  function tglBerlaku(f) { var now = new Date(); if (f.sh === "M" && now.getHours() < 7) return tglPlus(isoTgl(now), -1); return f.p === "H" || (f.p === "B" && !f.hr) ? isoTgl(now) : tglJadwal(f, now); }
  function milikSaya(f) { // form ini giliran akun ini (operator), berdasarkan tanggal & shift form itu sendiri
    var tm = timSaya(); if (tm !== "intake" && tm !== "bgt" && !(tm === "me" && !bolehVerif())) return true; if (f.tim !== tm) return false;
    if (!JAD) return true; return sayaPetugas(f, tglBerlaku(f)); }
  // ---------- agenda pribadi di beranda: shift saya + rutinitas per jam ----------
  function sopPadaTgl(f, t) { // apakah form f terjadwal pada tanggal t
    if (f.p === "H") return true; var d = new Date(t + "T12:00:00");
    if (f.p === "M") return ((d.getDay() + 6) % 7) + 1 === f.hr; return false; }   // bulanan (B): fleksibel, tidak punya tanggal → tampil di kotak "Tugas bulanan", bukan agenda per jam
  var AKSI = { // nama tugas yang mudah dipahami operator
    "FM.08-TU-06": "Cek pompa dosing, pembubuh & genset IPA", "FM.08-TU-05": "Servis M&E IPA: kalibrasi dosing, sumbatan, pompa & genset",
    "FM.08-TU-11": "Cek booster injektor, sensor gas & scrubber klorinasi", "FM.08-TU-12": "Servis scrubber & bearing booster klorinasi",
    "FM.08-TU-13": "Bersihkan pompa & pipa lumpur, cek katup panel", "FM.08-TU-14": "Servis M&E unit lumpur: pompa, katup, panel, genset",
    "FM.08-TU-15": "Cek pompa distribusi, genset, katup & alat ukur reservoir", "FM.08-TU-17": "Cek pompa, genset, alat ukur & hidrofor jaringan distribusi",
    "FM.08-TU-18": "Servis pompa, genset, kalibrasi alat ukur distribusi", "FM.08-TU-07": "Monitoring pengoperasian pompa, genset, agitator",
    "FM.08-TU-08": "Pemeriksaan rutin ME (stasiun tanpa form khusus)", "FM.08-TU-09": "Pemeliharaan berkala/perbaikan besar ME",
    "FM.08-PRO-04": "Bersihkan pembubuh, bak flokulasi, sedimentasi & filter", "FM.08-PRO-06": "Cek kebocoran gas klor & bersihkan ruang klorinasi",
    "FM.08-PRO-09": "Operasikan & ukur pengolahan lumpur", "FM.08-PRO-10": "Bersihkan saluran, bak thickening & dewatering",
    "FM.08-PRO-03": "Berkala IPA: pelumasan katup, plat settler, media filter, cat", "FM.08-PRO-07": "Berkala klorinasi: gasket, strainer, injektor, cat epoxy",
    "FM.08-PRO-11": "Berkala lumpur: angkat lumpur kering, pasir media, cat bak", "FM.08-PRO-05": "Persiapan & operasi klorinasi (ganti tabung)",
    "FM.08-PRO-12": "Penerimaan & uji bahan kimia",
    "FM.08-DST-01": "Kebersihan & cek fisik reservoir", "FM.08-DST-05": "Inspeksi jalur pipa distribusi, washout & air valve",
    "FM.08-DST-06": "Rutin jaringan: bersihkan bak katup, washout, cek kualitas air", "FM.08-DST-02": "Berkala reservoir: perbaikan sipil, cat, kuras",
    "FM.08-DST-07": "Berkala jaringan: perbaikan bocor, cat, bersihkan bak katup", "FM.08-DST-08": "Baca master meter off-taker (akhir bulan)",
    "FM.08-TRS-03": "Bersihkan sampah bar screen, rumput & lumpur Intake Bendung", "FM.08-TRS-14": "Bersihkan stasiun BGT 1, ruang pompa & cek kebocoran",
    "FM.08-TRS-06": "Bersihkan sampah bar screen Intake Darurat", "FM.08-TU-01": "Cek pompa & panaskan genset Intake",
    "FM.08-TU-24": "Bersihkan alat ukur & panaskan genset BGT 1", "FM.08-TU-03": "Cek pompa, genset & panel Intake Darurat",
    "FM.08-TRS-08": "Patroli jalur pipa & baca manometer/flow meter (bulanan)", "FM.08-TRS-09": "Bersihkan bak katup & cek air valve jalur pipa (bulanan)",
    "FM.08-TU-27": "Bersihkan & cek alat ukur jalur pipa (bulanan)", "FM.08-TU-02": "Uji kinerja pompa & genset Intake (bulanan)",
    "FM.08-TU-04": "Uji kinerja pompa & genset Intake Darurat (bulanan)", "FM.08-TRS-13": "Pemeliharaan berkala BGT 1: pelumasan, cat, kuras",
    "FM.08-TU-25": "Servis M&E BGT 1: bearing, panel, genset", "FM.08-TRS-10": "Perbaikan berkala jalur pipa: gasket, cat, katup",
    "FM.08-TU-26": "Kalibrasi alat ukur jalur pipa", "FM.08-TRS-07": "Pemeliharaan berkala Intake Darurat: cat, keruk, gemuk", "FM.08-TRS-15": "Tanggap darurat gangguan air baku",
    "FM.08-KBR-01": "Kebersihan pos Intake: halaman, pipa, kolam, buang sampah", "FM.08-KBR-02": "Kebersihan Intake: ruang panel, WC, genset, kubikal",
    "FM.08-KBR-03": "Kebersihan Intake: rumah jaga, kaca, meja, tempat makan", "FM.08-KBR-04": "Kebersihan pos BGT: halaman, bak valve, pagar, sampah",
    "FM.08-KBR-05": "Kebersihan BGT: genset, kubikal, halaman belakang", "FM.08-KBR-06": "Kebersihan BGT: rumah jaga, kaca, tempat makan" };
  // ---------- agenda M&E: belum ada jadwal shift, pakai jam kerja Senin–Jumat 08.00–16.00 ----------
  var ME_JAM = [8, 16];
  function hariKerjaMe() { var d = new Date(), h = d.getHours(); d.setHours(12, 0, 0, 0); if (h >= ME_JAM[1]) d.setDate(d.getDate() + 1);
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1); return isoTgl(d); }
  // ---------- agenda Distribusi: jam kerja Senin–Jumat 08.00–16.00, sementara dikerjakan Koordinator Distribusi ----------
  function agendaDst(tim) { tim = tim || "dst"; var NM = tim === "pro" ? "Produksi" : "Distribusi";
    var t = hariKerjaMe(), tgl = isoTgl(new Date()), hm = new Date().getHours(), aktif = t === tgl && hm >= ME_JAM[0] && hm < ME_JAM[1];
    var lw = function (f) { var tj = f.p === "M" ? tglJadwal(f, new Date(t + "T12:00:00")) : ""; return f.p === "M" && tj < t && tj >= SOP_MULAI && statusSop(f) !== "ok"; };
    var L = semuaSop().filter(function (f) { return f.tim === tim && (sopPadaTgl(f, t) || lw(f)); }).map(function (f) { return { f: f, jm: ((PAND[f.k] || {}).jm || "").split(" ")[0], st: t === tgl ? statusSop(f) : "jadwal", lewat: lw(f) }; })
      .sort(function (a, b) { return a.jm < b.jm ? -1 : 1; });
    var hariT = t === tgl ? "hari ini" : t === tglPlus(tgl, 1) ? "besok" : HRN[new Date(t + "T12:00:00").getDay()] + ", " + tglIndo(t).replace(/ \d{4}$/, "");
    var li = function (x) { var f = x.f;
      return '<li class="pr-saya' + (x.st === "ok" ? " done" : "") + '" data-sop="' + f.k + '"><span class="agj">' + x.jm.split("–")[0] + (x.jm.split("–")[1] ? "<small>–" + x.jm.split("–")[1] + "</small>" : "") + '</span><span class="agt"><b>' + esc(AKSI[f.k] || f.j) + '</b><span class="agk">' + f.k.replace("FM.08-", "") + "</span>" +
        (x.lewat ? "<small>Jadwal " + HRN[f.hr % 7] + " belum dikerjakan; selesaikan sebelum Minggu.</small>" : "") + "</span>" + (x.st === "ok" ? '<em class="pill ok">Sudah</em>' : x.st === "due" ? '<em class="pill wr">Kerjakan</em>' : "") + '<span class="sa">›</span></li>'; };
    return '<div class="card agd' + (aktif ? " on" : "") + '"><h3>' + I.cal + " Tugas " + NM + " " + hariT + '</h3><p class="agh">Jam kerja Senin–Jumat 08.00–16.00 · ' + (L.length ? L.length + " pekerjaan mingguan" : "tidak ada pekerjaan mingguan terjadwal") + "</p>" +
      (L.length ? '<ol class="agl">' + L.map(li).join("") + "</ol>" : "") + bulananHtml(tim) +
      (tim === "pro" ? '<p class="agf">Persiapan klorinasi (PRO-05) diisi setiap ganti tabung gas klor; penerimaan bahan kimia (PRO-12) setiap bahan datang: buka dari Form SOP › Insidental. Laporan per jam dan monitoring harian IPA (PRO-01/13) diisi operator di Logsheet IPA; genset IPA (PRO-02) di menu Genset.</p></div>' : '<p class="agf">Form Distribusi sementara diisi Koordinator Distribusi. Laporan harian operasional pompa distribusi (FM DST-03/04) masih memakai format kertas.</p></div>');
  }
  function agendaMe() {
    var akun = ambil("ops_akun", null) || {}, t = hariKerjaMe(), tgl = isoTgl(new Date()), now = new Date(), hm = now.getHours();
    var aktif = t === tgl && hm >= ME_JAM[0] && hm < ME_JAM[1], koor = bolehVerif();
    var lw = function (f) { var tj = f.p === "M" ? tglJadwal(f, new Date(t + "T12:00:00")) : ""; return f.p === "M" && tj < t && tj >= SOP_MULAI && statusSop(f) !== "ok"; };
    var L = semuaSop().filter(function (f) { return f.tim === "me" && (sopPadaTgl(f, t) || lw(f)); }).map(function (f) { var P = PAND[f.k] || {};
      return { f: f, jm: (P.jm || "").split(" ")[0], st: t === tgl ? statusSop(f) : "jadwal", lewat: lw(f) }; }).sort(function (a, b) { return a.jm < b.jm ? -1 : 1; });
    var telat = tugasKini().filter(function (f) { return f.tim === "me" && statusSop(f) === "late"; });
    var hariT = t === tgl ? "hari ini" : t === tglPlus(tgl, 1) ? "besok" : HRN[new Date(t + "T12:00:00").getDay()] + ", " + tglIndo(t).replace(/ \d{4}$/, "");
    var li = function (x) { var f = x.f, P = PAND[f.k] || {};
      return '<li class="pr-saya' + (x.st === "ok" ? " done" : "") + '" data-sop="' + f.k + '"><span class="agj">' + x.jm.split("–")[0] + (x.jm.split("–")[1] ? "<small>–" + x.jm.split("–")[1] + "</small>" : "") + '</span><span class="agt"><b>' + esc(AKSI[f.k] || f.j) + "</b>" +
        '<span class="agp ' + (P.sp === "k" ? "saya" : "rekan") + '">' + (P.sp === "k" ? (koor ? "Anda + petugas M&E" : "Bersama Koordinator M&E") : esc(siapaSop(f, t).utama ? "Giliran " + panggilan(siapaSop(f, t).utama) + " · shift " + (f.sh === "S" ? "II" : "I") : "Petugas M&E")) + '</span><span class="agk">' + f.k.replace("FM.08-", "") + "</span>" +
        (f.p === "M" && x.lewat ? "<small>Jadwal " + HRN[f.hr % 7] + " belum dikerjakan; selesaikan sebelum Minggu.</small>" : "") + "</span>" +
        (x.st === "ok" ? '<em class="pill ok">Sudah</em>' : x.st === "late" ? '<em class="pill no">Terlewat</em>' : x.st === "due" ? '<em class="pill wr">Kerjakan</em>' : "") + '<span class="sa">›</span></li>'; };
    return '<div class="card agd' + (aktif ? " on" : "") + '"><h3>' + I.cal + " Tugas M&E " + hariT + '</h3><p class="agh">Petugas M&E 2 shift: I 07.00–15.00 &amp; II 15.00–23.00, Senin–Jumat (Sabtu–Minggu libur) · ' + (L.length ? L.length + " pekerjaan" : "tidak ada pemeliharaan terjadwal") + "</p>" +
      (telat.length ? '<div class="note er" style="margin:0 0 8px">Belum dikirim dari jadwal sebelumnya: ' + telat.map(function (f) { return '<a data-sop="' + f.k + '">' + esc(AKSI[f.k] || f.k) + "</a>"; }).join(", ") + ".</div>" : "") +
      (L.length ? '<ol class="agl">' + L.map(li).join("") + "</ol>" : "") + servisHtml() + bulananHtml("me") +
      '<p class="agf">Sebelum menyalakan genset atau mematikan pompa, kabari operator jaga Intake/BGT. Semua form M&E ada di Form SOP › Mingguan/Bulanan.' + (t < SOP_MULAI ? " Jadwal berlaku mulai 3 Desember 2026." : "") + "</p></div>";
  }
  // Tugas bulanan: tanpa tanggal tetap; boleh dikerjakan hari apa saja dalam bulan berjalan (hari diatur bersama Koordinator).
  // Tampil sebagai daftar periksa "x dari y selesai"; ditandai "Segera" pada 7 hari terakhir bulan.
  function bulananHtml(tim) {
    var now = new Date(); if (isoTgl(now) < SOP_MULAI) return "";
    var L = semuaSop().filter(function (f) { return f.p === "B" && f.tim === tim; }); if (!L.length) return "";
    var akhir = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(), sisa = akhir - now.getDate() + 1;
    var X = L.map(function (f) { return { f: f, s: statusSop(f) }; }), sudah = X.filter(function (x) { return x.s === "ok"; }).length;
    X.sort(function (a, b) { return (a.s === "ok") - (b.s === "ok"); });
    return '<div class="agbl"><div class="agbh"><b>Tugas bulanan · ' + BLN[now.getMonth()] + '</b><small>' + sudah + " dari " + L.length + " selesai · sisa " + sisa + " hari · hari bebas, atur bersama Koordinator</small></div>" +
      '<ol class="agl">' + X.map(function (x) { var f = x.f, P = PAND[f.k] || {};
        var ket = (/TRS-0[89]|TU-27/.test(f.k) ? "Sekali jalan saat patroli pipa (TRS-08, TRS-09, TU-27). " : "") + (P.sp === "k" ? "Bersama Koordinator. " : "") + (P.jm ? "Perkiraan " + P.jm + "." : "");
        return '<li class="pr-sama' + (x.s === "ok" ? " done" : "") + '" data-sop="' + f.k + '"><span class="agj">' + (x.s === "ok" ? "✓" : "•") + '</span><span class="agt"><b>' + esc(AKSI[f.k] || f.j) + '</b><span class="agk">' + f.k.replace("FM.08-", "") + "</span><small>" + esc(ket) + "</small></span>" +
          (x.s === "ok" ? '<em class="pill ok">Sudah</em>' : x.s === "due" ? '<em class="pill wr">Segera</em>' : '<em class="pill">Belum</em>') + '<span class="sa">›</span></li>'; }).join("") + "</ol></div>";
  }
  function agendaHtml() {
    var akun = ambil("ops_akun", null) || {}; if (timSaya() === "me" && bolehVerif()) return agendaMe(); if (timSaya() === "dst") return agendaDst(); if (timSaya() === "pro") return agendaPro() + agendaDst("pro"); if (bolehVerif()) return "";
    var S = shiftSaya(); if (!S) return ""; var nm = esc(panggilan(akun.nama));
    if (!S.nx) return "";
    var nx = S.nx, tgl = isoTgl(new Date()), tim = S.tim, uk = UNITS[tim] || { jamMulai: 7 }, now = new Date(), hm = now.getHours() * 60 + now.getMinutes();
    var mnt = function (x) { var m = /^(\d{2})\.(\d{2})/.exec(x || ""); return m ? +m[1] * 60 + +m[2] : null; };
    var L = [];   // {jam, judul, ket, peran, kls, sop, act, mulai, selesai}
    L.push({ jam: dua(S.m0) + ".00", judul: "Serah terima shift", ket: tim === "me" ? "Terima catatan gangguan M&E dari shift sebelumnya (pompa, panel, genset, kubikal)." : "Baca catatan shift sebelumnya, lalu konfirmasi. Cek kondisi pompa dan panel.", act: "serah" });
    if (tim !== "me") {
    var j0 = nx.k === "P" ? uk.jamMulai : S.m0, j1 = nx.k === "P" ? 14 : nx.k === "S" ? 22 : 6;
    L.push({ jam: dua(j0) + ".00", judul: "Isi logsheet " + UNAMA[tim] + " setiap jam tepat", ket: dua(j0) + ".00 sampai " + dua(j1) + ".00 · " + (tim === "bgt" ? "debit Pematang terisi otomatis" : "debit intake terisi otomatis"), act: tim });
    var rot = tim === "bgt" ? { P: "09.00", S: "21.00" }[nx.k] : { P: "14.00", S: "22.00", M: "06.00" }[nx.k];
    if (rot) L.push({ jam: rot, judul: tim === "bgt" ? "Rotasi pompa BGT (±12 jam sekali)" : "Rotasi pompa Intake sebelum serah terima", ket: tim === "bgt" ? "Ganti pompa yang sudah jalan ±12 jam; catat di logsheet (isi cepat “Rotasi pompa”)." : "Tanyakan frekuensi (Hz) ke Produksi di grup WA INTAKE - PRODUKSI, lalu catat di logsheet (isi cepat)." , act: tim });
    }
    semuaSop().forEach(function (f) {
      var tjM = f.p === "M" ? tglJadwal(f, new Date(nx.t + "T12:00:00")) : "", lewatM = f.p === "M" && tjM < nx.t && tjM >= SOP_MULAI && statusSop(f) !== "ok";   // mingguan yang terlewat: tetap muncul sampai Minggu
      if (f.p === "I" || f.sh !== nx.k || !(sopPadaTgl(f, nx.t) || lewatM)) return;
      var ikut = f.tim === tim;  // tugas M&E dipisah ke petugas M&E (tidak masuk agenda operator)
      if (!ikut) return;
      var P = PAND[f.k] || {}, w = siapaSop(f, nx.t), saya = samaNama(w.utama, akun.nama), jaga = samaNama(w.jaga, akun.nama);
      var st = nx.t === (f.sh === "M" && now.getHours() < 7 ? tglPlus(tgl, -1) : tgl) ? statusSop(f) : "jadwal", jm = (P.jm || "").split(" ")[0], a = mnt(jm), b = mnt((jm.split("–")[1]) || "");
      var peran = P.sp === "k" ? ["sama", "Bersama Koordinator" + (f.tim === "me" ? " & teknisi M&E" : "")] : saya ? ["saya", "Giliran Anda"] : jaga ? ["jaga", "Anda jaga pos & logsheet"] : w.utama ? ["rekan", "Giliran " + panggilan(w.utama)] : ["sama", "Petugas shift ini"];
      var ket = (jaga ? esc(w.utama) + " ke lapangan; Anda tetap di pos mengisi logsheet." : saya && w.jaga ? "Rekan " + esc(w.jaga) + " jaga pos selama Anda di lapangan." : saya && P.sp === "s" && (w.bantu || []).length ? "Anda yang mengisi form; bagi pekerjaannya dengan " + esc(w.bantu.join(", ")) + "." :
        !saya && P.sp === "s" && w.utama ? "Bantu " + esc(panggilan(w.utama)) + " bila pekerjaan Anda selesai; form diisi " + esc(panggilan(w.utama)) + "." : !saya && !jaga && w.utama && P.sp !== "k" ? "Anda cadangan bila " + esc(panggilan(w.utama)) + " berhalangan." : "") +
        (lewatM ? (ket ? " " : "") + "Jadwal " + HRN[f.hr % 7] + " belum dikerjakan; selesaikan sebelum Minggu." : "");
      if (saya || P.sp === "k") ket = (ket ? ket + " " : "") + "Selesai dikerjakan → isi form " + f.k.replace("FM.08-", "") + " + foto.";
      L.push({ jam: jm.split("–")[0], sampai: jm.split("–")[1] || "", judul: "Isi form: " + (AKSI[f.k] || f.j), kode: f.k.replace("FM.08-", ""), ket: ket, peran: peran, sop: f.k, st: st, mulai: a, selesai: b });
    });
    if (tim === "me" && !L.some(function (x) { return x.sop; })) {
      var nxt = semuaSop().filter(function (f) { return f.tim === "me" && f.p !== "I"; }).map(function (f) { for (var d = 1; d <= 35; d++) { var t2 = tglPlus(nx.t, d); if (sopPadaTgl(f, t2) && petugasShift("M&E", t2, f.sh).some(function (n) { return samaNama(n, akun.nama); })) return { f: f, t: t2 }; } return null; })
        .filter(Boolean).sort(function (a, b) { return a.t < b.t ? -1 : 1; })[0];
      L.push({ jam: dua(S.m0 + 1) + ".00", judul: "Tidak ada form harian/mingguan di shift ini", ket: (nx.k === "P" ? "Tugas bulanan di bawah boleh dikerjakan hari ini bila diatur Koordinator. " : "") + (nxt ? "Form mingguan berikutnya untuk Anda: " + nxt.f.k.replace("FM.08-", "") + " (" + esc(AKSI[nxt.f.k] || nxt.f.j) + "), " + HRN[new Date(nxt.t + "T12:00:00").getDay()] + " " + tglIndo(nxt.t).replace(/ \d{4}$/, "") + "." : "Lihat jadwal form M&E di menu Form SOP."), act: "sop" });
    }
    var daftarForm = L.filter(function (x) { return x.sop && x.peran && (x.peran[0] === "saya" || x.peran[0] === "sama"); });
    if (daftarForm.length) { var jSel = nx.k === "P" ? "14.30" : nx.k === "S" ? "22.30" : "06.30";
      L.push({ jam: jSel, judul: "Cek semua form di atas sudah terkirim", ket: "Sebelum serah terima, buka menu Form SOP: tidak ada yang berstatus Kerjakan/Terlewat.", act: "sop" }); }
    L.push({ jam: nx.k === "P" ? "14.45" : nx.k === "S" ? "22.45" : "06.45", judul: "Tulis catatan serah terima", ket: "Perlu perhatian, kondisi umum, dan yang sudah beres, untuk shift berikutnya.", act: "serahTulis" });
    var urut = function (x) { var m = mnt(x.jam) || 0; return nx.k === "M" && m < 720 ? m + 1440 : m; };
    L.sort(function (x, y) { return urut(x) - urut(y); });
    var hariIni = S.aktif && nx.t === tgl || (S.aktif && nx.k === "M");
    var item = function (x) {
      var sek = S.aktif && x.mulai != null && hm >= x.mulai && hm < (x.selesai || x.mulai + 60), lewat = S.aktif && x.selesai != null && hm >= x.selesai;
      var pill = x.st === "ok" ? '<em class="pill ok">Sudah</em>' : sek ? '<em class="pill wr">Sekarang</em>' : lewat && nx.t >= SOP_MULAI && x.sop && x.peran && (x.peran[0] === "saya" || x.peran[0] === "sama") ? '<em class="pill no">Belum dikirim</em>' : "";
      var tlt = !sek && x.st !== "ok" && lewat && nx.t >= SOP_MULAI && x.sop && x.peran && (x.peran[0] === "saya" || x.peran[0] === "sama");
      return '<li class="' + (x.peran ? "pr-" + x.peran[0] : "") + (x.st === "ok" ? " done" : "") + (sek ? " now" : "") + (tlt ? " late" : "") + '"' + (x.sop ? ' data-sop="' + x.sop + '"' : x.act ? ' data-act="' + x.act + '"' : "") + ">" +
        '<span class="agj">' + x.jam + (x.sampai ? "<small>–" + x.sampai + "</small>" : "") + '</span><span class="agt"><b>' + esc(x.judul) + "</b>" +
        (x.peran ? '<span class="agp ' + x.peran[0] + '">' + esc(x.peran[1]) + "</span>" : "") + (x.kode ? '<span class="agk">' + x.kode + "</span>" : "") +
        (x.ket ? "<small>" + x.ket + "</small>" : "") + "</span>" + pill + (x.sop || x.act ? '<span class="sa">›</span>' : "") + "</li>"; };
    var tugasSaya = daftarForm.length;
    var telat = tugasKini().filter(function (f) { return statusSop(f) === "late" && (f.tim === tim) && samaNama(siapaSop(f).utama, akun.nama); });
    var judul = S.aktif ? "Tugas Anda di shift ini" : "Tugas Anda shift berikutnya";
    var sub = (S.aktif ? "Shift " + KODE[nx.k] + " " + S.jamS + " · " + UNAMA[tim] : "Shift " + KODE[nx.k] + ", " + S.hariT + " " + S.jamS + " · " + UNAMA[tim]) +
      (tugasSaya ? " · " + tugasSaya + " pekerjaan pemeliharaan" : " · tidak ada pemeliharaan terjadwal");
    var rekan = petugasShift(UNAMA[tim], nx.t, nx.k).filter(function (n) { return !samaNama(n, akun.nama); });
    sub += rekan.length ? "<br>Rekan satu shift: <b>" + esc(rekan.join(", ")) + "</b>" : "<br>Anda bertugas sendiri di shift ini.";
    if (daftarForm.length) sub += '<br>Giliran Anda mengisi form: <b>' + daftarForm.map(function (x) { return x.kode; }).join(", ") + "</b>";
    var gRekan = L.filter(function (x) { return x.sop && x.peran && x.peran[0] === "rekan"; });
    if (gRekan.length) sub += '<br>Giliran rekan: ' + gRekan.map(function (x) { return x.kode + " (" + esc(x.peran[1].replace("Giliran ", "")) + ")"; }).join(", ");
    var prog = daftarForm.length && S.aktif ? (function () { var ok = daftarForm.filter(function (x) { return x.st === "ok"; }).length, pc = Math.round(100 * ok / daftarForm.length);
      return '<div class="prog"><div class="prt"><span>Progres pemeliharaan shift ini</span><b>' + ok + " / " + daftarForm.length + ' selesai</b></div><div class="prb"><i style="width:' + pc + '%"></i></div></div>'; })() : "";
    return '<div class="card agd' + (S.aktif ? " on" : "") + '"><h3>' + I.cal + " " + judul + '</h3>' + prog + '<p class="agh">' + sub + "</p>" +
      (telat.length ? '<div class="note er" style="margin:0 0 8px">Belum dikirim dari jadwal sebelumnya: ' + telat.map(function (f) { return '<a data-sop="' + f.k + '">' + esc(AKSI[f.k] || f.k) + "</a>"; }).join(", ") + ".</div>" : "") +
      '<ol class="agl">' + L.map(item).join("") + "</ol>" + (nx.k === "P" ? bulananHtml(tim) : "") +
      '<p class="agf">Ketuk baris untuk membuka logsheet atau form. Langkah kerja ada di tiap form. ' + (nx.t < SOP_MULAI ? "Jadwal pemeliharaan berlaku mulai 3 Desember 2026." : "Berhalangan? Kabari rekan/Koordinator.") + "</p></div>";
  }

  var JNS = { k: "Kebersihan harian", r: "Rutin", b: "Berkala", m: "Monitoring", d: "Darurat" };
  function cariSop(k) { if (k === "FM.08-TU-28") k = "FM.08-TU-27"; var x = null; SOP.forEach(function (g) { g.f.forEach(function (f) { if (f.k === k) x = f; }); }); return x; }
  var RIW = ambil("ops_riwform", null);
  // muat riwayat form dari server; tampilan digambar ulang hanya bila data baru benar-benar masuk (cegah loop saat offline), maks. 1 percobaan/menit
  function muatRiwayat(cb) { if (!adaSinyal() || muatRiwayat.jalan || Date.now() - (muatRiwayat.coba || 0) < 6e4) return; muatRiwayat.jalan = true; muatRiwayat.coba = Date.now();
    panggil({ aksi: "riwayat_form", maks: 400 }).then(function (j) { muatRiwayat.jalan = false; if (j.ok) { RIW = { t: Date.now(), d: j.daftar || [] }; simpan("ops_riwform", RIW); if (cb) cb(); } }).catch(function () { muatRiwayat.jalan = false; }); }
  function segarkanRiwayat() { if (RIW) RIW.t = 0; muatRiwayat.coba = 0; }
  function terakhirSop(k) { var r = (RIW ? RIW.d : []).filter(function (x) { return x.kode === k; }); antrean().forEach(function (q) { if (q.req.aksi === "kirim_form" && q.req.data.kode === k) r.push({ tanggal: q.req.data.tanggal, antre: 1 }); });
    ambil("ops_pkantre", []).forEach(function (q) { if (q.kode === k) r.push({ tanggal: q.tanggal, ringkasan: q.ring, antre: 1 }); }); return r.reduce(function (m, x) { return !m || String(x.tanggal) >= String(m.tanggal) ? x : m; }, null); }
  // Servis M&E tidak dijadwalkan: muncul hanya bila pengecekan rutin terakhir mencatat temuan (Tidak/Rusak) dan belum ada form servis sesudahnya.
  var SERVIS = { "FM.08-TU-05": ["FM.08-TU-06"], "FM.08-TU-12": ["FM.08-TU-11"], "FM.08-TU-14": ["FM.08-TU-13"], "FM.08-TU-18": ["FM.08-TU-15", "FM.08-TU-17"], "FM.08-TU-25": ["FM.08-TU-24"] };
  function servisDari(kCek) { for (var k in SERVIS) if (SERVIS[k].indexOf(kCek) >= 0) return k; return ""; }
  function cekServis(ks) { var cek = SERVIS[ks]; if (!cek) return null;
    var r = (RIW ? RIW.d : []).filter(function (x) { return cek.indexOf(x.kode) >= 0; });
    antrean().forEach(function (q) { if (q.req.aksi === "kirim_form" && cek.indexOf(q.req.data.kode) >= 0) r.push(q.req.data); });
    var c = r.reduce(function (m, x) { return !m || String(x.tanggal) >= String(m.tanggal) ? x : m; }, null);
    if (!c || !/\d+ temuan/.test(String(c.ringkasan || ""))) return null;
    var s = terakhirSop(ks); return s && String(s.tanggal).slice(0, 10) >= String(c.tanggal).slice(0, 10) ? null : c; }
  function tawarServis(f, tem) { var ks = servisDari(f.k); if (!ks || !tem || !tem.length) return; var fs = cariSop(ks) || { j: ks };
    sheet("<h2>Ada temuan</h2><p>" + tem.length + " butir pengecekan " + f.k.replace("FM.08-", "") + " tercatat Tidak/Rusak. Bila perlu diservis, kerjakan bersama Koordinator M&E lalu isi form servisnya. Form ini juga muncul di Tugas M&E sampai dikirim.</p>" +
      '<button class="btn" data-sop="' + ks + '">Buka form servis ' + ks.replace("FM.08-", "") + "</button>"); }
  function servisHtml() { var L = semuaSop().filter(function (f) { return f.sv; }).map(function (f) { return { f: f, c: cekServis(f.k) }; }).filter(function (x) { return x.c; });
    if (!L.length) return "";
    return '<div class="agbl sv"><div class="agbh"><b>Perlu servis</b><small>Pengecekan rutin menemukan kerusakan. Periksa temuannya; servis bila memang perlu, bersama Koordinator M&E.</small></div><ol class="agl">' + L.map(function (x) { var f = x.f;
      return '<li class="pr-sama" data-sop="' + f.k + '"><span class="agj">!</span><span class="agt"><b>' + esc(AKSI[f.k] || f.j) + '</b><span class="agk">' + f.k.replace("FM.08-", "") + "</span><small>Temuan " + esc(String(x.c.kode).replace("FM.08-", "")) + " " + tglIndo(String(x.c.tanggal).slice(0, 10)) + (x.c.temuan ? ": " + esc(String(x.c.temuan).split("\n").slice(0, 2).join("; ")) : "") + "</small></span>" +
        '<em class="pill wr">Servis</em><span class="sa">›</span></li>'; }).join("") + "</ol></div>"; }
  // Periode pengisian: H harian · M mingguan (Senin–Minggu) · B bulanan · I insidental. Dasar: POS.08.TRS-08 (rutin harian/mingguan, berkala bulanan/tahunan),
  // IK.09.TRS-08/TRS-11/TRS-23 (sampah bar screen & lumpur harian), IK.09.TU-13 (cek visual pompa harian), IK.09.TU-14 (pemanasan genset min. seminggu sekali).
  var PER = { H: { n: "Harian", k: "hari ini", t: "sekali sehari, sebaiknya shift pagi" }, M: { n: "Mingguan", k: "minggu ini", t: "sekali seminggu (Senin–Minggu)" },
    B: { n: "Bulanan", k: "bulan ini", t: "sekali sebulan; pekerjaan besar (kuras, cat, kalibrasi) dicatat Selesai/Belum" }, I: { n: "Insidental", k: "", t: "hanya saat ada gangguan/kejadian, atau servis M&E bila pengecekan rutin menemukan kerusakan" } };
  var TIM = { intake: "Operator Intake", bgt: "Operator BGT", me: "Petugas M&E", dst: "Petugas Distribusi", pro: "Petugas Produksi", semua: "Semua petugas" };
  function awalPer(p, d) { d = new Date(d); d.setHours(12, 0, 0, 0);
    if (p === "M") d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); else if (p === "B") d.setDate(1); return isoTgl(d); }
  function awalPerLalu(p) { var d = new Date(awalPer(p, new Date()) + "T12:00:00"); if (p === "H") d.setDate(d.getDate() - 1); else if (p === "M") d.setDate(d.getDate() - 7); else d.setMonth(d.getMonth() - 1); return isoTgl(d); }
  var HRN = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"], SHN = { P: "Pagi", S: "Siang", M: "Malam" }, SHJ = { P: "07–15", S: "15–17 (sebelum gelap & WBP)", M: "23–07" };
  var MGR = { 1: [1, 7], 2: [8, 14], 3: [15, 21], 4: [22, 31] }, SOP_MULAI = "2026-12-03";  // jadwal SOP berlaku mulai 3 Des 2026
  function tglJadwal(f, now) { // tanggal jadwal pada periode berjalan
    var d = new Date(now); d.setHours(12, 0, 0, 0);
    if (f.p === "M") { d = new Date(awalPer("M", now) + "T12:00:00"); d.setDate(d.getDate() + f.hr - 1); }
    return isoTgl(d); }   // bulanan: tidak punya tanggal tetap (hari ini)
  function jadwalTeks(f) { if (f.sv) return "tidak terjadwal · hanya bila pengecekan rutin (" + SERVIS[f.k].map(function (k) { return k.replace("FM.08-", ""); }).join("/") + ") menemukan hal yang perlu diservis · bersama Koordinator M&E";
    if (f.p === "I") return "saat ada gangguan · shift yang sedang bertugas";
    return (f.p === "H" ? "setiap hari" : f.p === "M" ? "seminggu sekali, disarankan " + HRN[f.hr % 7] + " (boleh sampai Minggu)" : "sebulan sekali, hari bebas (diatur bersama Koordinator)") + (f.tim === "me" ? " · shift " + (f.sh === "S" ? "II (15–23)" : "I (07–15)") + " M&E" : " · shift " + SHN[f.sh]) + " · pukul " + ((PAND[f.k] || {}).jm || SHJ[f.sh]); }
  function statusSop(f) { // ok = sudah · jadwal = belum waktunya · due = waktunya sekarang/hari ini · late = jadwal sudah lewat
    if (f.p === "I") return f.sv && cekServis(f.k) ? "due" : "na"; var t = terakhirSop(f.k), now = new Date(), hari = isoTgl(now), a0 = awalPer(f.p, now);
    if (f.sh === "M") { var hm0 = now.getHours(), kmrn = tglPlus(hari, -1), tt = t ? String(t.tanggal).slice(0, 10) : "";
      if (hm0 < 7) return tt >= kmrn ? "ok" : kmrn < SOP_MULAI ? "jadwal" : "due";
      if (tt >= hari) return "ok"; if (kmrn >= SOP_MULAI && tt < kmrn) return "late"; return hari < SOP_MULAI || hm0 < 23 ? "jadwal" : "due"; }
    if (t && String(t.tanggal).slice(0, 10) >= a0) return "ok";
    if (hari < SOP_MULAI || (f.p === "M" && tglJadwal(f, now) < SOP_MULAI)) return "jadwal";
    // Bulanan: boleh dikerjakan hari apa saja dalam bulan berjalan; baru ditandai "Segera" pada 7 hari terakhir bulan
    if (f.p === "B") { var akhir = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(); return akhir - now.getDate() < 7 ? "due" : "bulan"; }
    // Mingguan: hari yang disarankan; bila terlewat tetap boleh dikerjakan sampai Minggu (tidak dianggap terlewat dalam minggu yang sama)
    var tj = tglJadwal(f, now); if (hari < tj) return "jadwal"; if (hari > tj) return "due";
    var h = now.getHours(); if (h < 7 || (f.sh === "S" && h < 15)) return "jadwal"; return (f.sh === "P" && h >= 15) || h >= 23 ? "late" : "due"; }
  function petugasSop(f) { // nama di jadwal shift untuk tanggal & shift tugas (Intake / BGT 1)
    if (!JAD || f.p === "B" || f.p === "I" || (f.tim !== "intake" && f.tim !== "bgt")) return "";
    var n = petugasShift(UNAMA[f.tim], tglJadwal(f, new Date()), f.sh); return n.length ? n.join(", ") : ""; }
  function tugasKini() { // form yang harus dikerjakan shift yang sedang berjalan (dan yang terlewat) untuk tim pengguna
    var tm = timSaya(); return semuaSop().filter(function (f) { var st = statusSop(f); return (st === "due" || st === "late") && (!tm || f.tim === tm) && milikSaya(f); }); }
  function timSaya() { var akun = ambil("ops_akun", null) || {}, lok = akun.lokasi || "", pr = akun.peran || "";
    if (/mekanik|elektrik|m&e/i.test(lok + pr)) return "me"; if (/kepala|pengawas/i.test(pr)) return "";
    if (/distribusi/i.test(lok + pr)) return "dst"; if (/produksi/i.test(lok + pr)) return "pro"; if (/koordinator/i.test(pr)) return "";
    return /bgt/i.test(lok) && !/intake/i.test(lok) ? "bgt" : /intake/i.test(lok) && !/bgt/i.test(lok) ? "intake" : ""; }
  function semuaSop() { var r = []; SOP.forEach(function (g) { g.f.forEach(function (f) { r.push(f); }); }); return r; }
  function sopTertunda() { return tugasKini().length; }
  var STLBL = { ok: ["ok", "Sudah"], jadwal: ["", "Terjadwal"], bulan: ["", "Bulan ini"], due: ["wr", "Kerjakan"], late: ["no", "Terlewat"], na: ["", "Saat perlu"] };
  var SOPTAB = ambil("ops_soptab", "H");
  function sopMenu() {
    var tm = timSaya(), semua = semuaSop();
    var hit = function (p) { return semua.filter(function (f) { var st = statusSop(f); return f.p === p && (!tm || f.tim === tm) && (st === "due" || st === "late") && milikSaya(f); }).length; };
    var h = '<button class="back" data-act="beranda">‹ Beranda</button><h2>Form SOP 2026</h2>' +
      '<p class="muted" style="margin:-4px 0 10px">Jadwal pemeliharaan sesuai paket POS BPAM 2026. Isi di HP; hasil tersimpan di sheet dan bisa dicetak format FM.</p>' +
      '<div class="ptab">' + ["H", "M", "B", "I"].map(function (p) { var n = hit(p);
        return '<button data-ptab="' + p + '" class="' + (SOPTAB === p ? "on" : "") + '">' + PER[p].n + (n ? "<i>" + n + "</i>" : "") + "</button>"; }).join("") + "</div>" +
      '<p class="muted pket">' + esc(PER[SOPTAB].t) + (tm ? " · ditampilkan tugas " + TIM[tm] + " dulu" : "") + "</p>";
    var daftar = semua.filter(function (f) { return f.p === SOPTAB; });
    var opr = tm === "intake" || tm === "bgt", mine = daftar.filter(function (f) { return opr ? milikSaya(f) : !tm || f.tim === tm || f.tim === "semua"; }), lain = daftar.filter(function (f) { return mine.indexOf(f) < 0; });
    var baris = function (f) { var t = terakhirSop(f.k), st = statusSop(f); if (opr && (st === "due" || st === "late") && !milikSaya(f)) st = "jadwal"; var L = STLBL[st];
      return '<button class="sopi st-' + st + '" data-sop="' + f.k + '"><span class="sk">' + f.k.replace("FM.08-", "") + '</span><span class="sj"><b>' + esc(AKSI[f.k] || f.j) + "</b><small>" + esc(f.j) + "</small><small>" + esc(f.grup) + " · " + TIM[f.tim] +
        (t ? " · terakhir " + tglIndo(t.tanggal) + (t.antre ? " (antre)" : "") : " · belum pernah diisi") + '<span class="jdw2">' + I.jam + esc(jadwalTeks(f)) + "</span>" + '<span class="jdw2">' + I.org + esc(siapaSop(f).teks) + (sayaPetugas(f) ? ' <em class="agp saya">Giliran Anda</em>' : "") + "</span>" + '</small></span><em class="pill ' + L[0] + '">' + L[1] + '</em></button>'; };
    var blok = function (judul, arr) { return arr.length ? '<h3 class="sec">' + judul + '</h3><div class="soplist">' + arr.map(baris).join("") + "</div>" : ""; };
    h += tm ? blok((opr ? "Giliran Anda" : "Tugas " + TIM[tm]) + " · " + PER[SOPTAB].n.toLowerCase(), mine) + blok(opr ? "Giliran petugas/shift lain" : "Petugas lain", lain) : blok(PER[SOPTAB].n, daftar);
    if (!tm && RIW && RIW.d.length) { var r30 = {}, b30 = isoTgl(new Date(Date.now() - 30 * 864e5));
      RIW.d.forEach(function (x) { if (String(x.tanggal) < b30) return; var k = x.petugas || "?"; r30[k] = r30[k] || { n: 0, t: 0 }; r30[k].n++; var m = String(x.ringkasan || "").match(/(\d+) temuan/); if (m) r30[k].t += +m[1]; });
      h += '<details class="card" style="margin-top:12px"><summary><b>Rekap per petugas, 30 hari</b> <small class="muted">(khusus koordinator, tidak tampil di WebGIS)</small></summary><table class="jdw" style="margin-top:8px"><tr><th>Petugas</th><th>Form terisi</th><th>Temuan</th></tr>' +
        Object.keys(r30).sort(function (a, b) { return r30[b].n - r30[a].n; }).map(function (k) { return "<tr><td>" + esc(k) + "</td><td>" + r30[k].n + "</td><td>" + r30[k].t + "</td></tr>"; }).join("") + "</table></details>"; }
    if (tm === "bgt" && SOPTAB === "H") h += '<div class="note bl" style="margin-top:12px">Tugas tambahan Operator BGT: bersihkan sampah bar screen Intake Darurat setiap hari, lalu isi TRS-06.</div>';
    h += '<div class="note" style="margin-top:14px"><b>Pembagian shift:</b> pekerjaan luar ruang (sampah bar screen, rumput, patroli pipa bulanan, berkala) oleh shift <b>Pagi</b>, dibagi bergiliran antar petugas pagi; shift <b>Siang</b> kebersihan ruang panel/genset; shift <b>Malam</b> hanya logsheet per jam, tanggap darurat, dan kebersihan dalam ruang menjelang pagi (tidak mengerjakan form shift Pagi/Siang). Tiap form punya satu penanggung jawab menurut giliran; lihat “Giliran Anda” di beranda. Semua form <b>TU</b> (M&E: pompa, genset, panel, alat ukur) dipisah untuk <b>petugas M&E</b> pada jam kerja; operator cukup diberi tahu dan tetap di logsheet. Jumat dan akhir pekan sengaja kosong dari jadwal mingguan.<br>Status: <b>Kerjakan</b> = waktunya sekarang · <b>Terjadwal</b> = belum waktunya · <b>Terlewat</b> = jadwal sudah lewat, tetap isi secepatnya · <b>Sudah</b> = terisi ' + (PER[SOPTAB].k || "saat kejadian") + '.</div>';
    h += '<button class="pasang" data-act="pos" style="margin-top:12px">' + I.doc + '<span><b>Untuk melihat lebih lengkap semua SOP bisa dicek di sini</b><small>Naskah POS & diagram alur semua bagian (transmisi, produksi, M&E, lab, TU, distribusi)</small></span><span class="sa">›</span></button>';
    h += '<button class="btn sec" data-act="hasil" style="width:100%;margin-top:12px">Lihat hasil & analisa pemeliharaan di WebGIS ›</button>';
    app.innerHTML = h; window.scrollTo(0, 0);
    app.querySelectorAll("[data-ptab]").forEach(function (b) { b.onclick = function () { SOPTAB = b.dataset.ptab; simpan("ops_soptab", SOPTAB); sopMenu(); }; });
    if (!RIW || Date.now() - RIW.t > 5 * 6e4) muatRiwayat(function () { if ($(".ptab")) sopMenu(); });
    if (!JAD || Date.now() - JAD.t > 30 * 6e4) muatJadwal(function () { if ($(".ptab")) sopMenu(); });
  }
  var S = null;
  // kepala form: sama seperti baris agenda (jam · apa yang dikerjakan · giliran · kode), nama resmi FM di bawahnya
  function sopKepala(f) {
    var P = PAND[f.k] || {}, jm = P.jm || "", w = siapaSop(f, S && S.tanggal), akun = ambil("ops_akun", null) || {};
    var saya = samaNama(w.utama, akun.nama), jaga = samaNama(w.jaga, akun.nama);
    var peran = P.sp === "d" ? ["sama", "Petugas yang bertugas"] : f.tim === "dst" ? ["saya", "Koordinator Distribusi"] : f.tim === "pro" ? ["saya", "Koordinator Produksi"] : P.sp === "k" ? ["sama", "Bersama Koordinator"] : saya ? ["saya", "Giliran Anda"] : jaga ? ["jaga", "Anda jaga pos"] : w.utama ? ["rekan", "Giliran " + panggilan(w.utama)] : f.tim === "me" ? ["saya", "Petugas M&E"] : ["sama", "Petugas shift ini"];
    var ket = saya && w.jaga ? "Rekan " + esc(w.jaga) + " jaga pos selama Anda di lapangan." : saya && (w.bantu || []).length ? "Bagi pekerjaannya dengan " + esc(w.bantu.join(", ")) + "." : !saya && w.utama && P.sp !== "k" ? "Anda mengisi bila " + esc(panggilan(w.utama)) + " berhalangan (tulis alasannya di catatan)." : "";
    return '<div class="agl sopk"><div class="li pr-' + peran[0] + '"><span class="agj">' + esc(jm.split("–")[0] || "—") + (jm.split("–")[1] ? "<small>–" + esc(jm.split("–")[1]) + "</small>" : "") + "</span>" +
      '<span class="agt"><b>' + esc(AKSI[f.k] || f.j) + '</b><span class="agp ' + peran[0] + '">' + esc(peran[1]) + '</span><span class="agk">' + f.k.replace("FM.08-", "") + "</span>" +
      "<small>" + (ket ? ket + " " : "") + "Kerjakan butir di bawah, lalu foto hasil dan kirim.</small></span></div></div>" +
      '<small class="sopr">' + f.k + " · " + esc(f.j) + " · " + JNS[f.t] + " · " + esc(f.lok || f.grup || "") + "</small>" + sopDok(f);
  }
  // tombol dokumen resmi terkait form: formulir asli (FM), POS, dan IK yang dirujuk Panduan kerja
  function sopDok(f) {
    if (!POSL) { muatPosDaftar(false); return ""; }
    var P = PAND[f.k] || {}, L = [].concat(posCari(f.k, "FM").slice(0, 1));
    if (/^POS\./.test(P.ik || "")) L = L.concat(posCari(P.ik, "POS")); else ikKode(P.ik).forEach(function (k) { L = L.concat(posCari(k, "IK").slice(0, 1)); });
    if (!L.length) return "";
    return '<div class="sopdok"><small>Dokumen resmi:</small>' + L.map(function (x) { return '<button class="chip" data-posl="' + x.id + '" data-pj="' + esc(x.k + " " + x.n) + '" title="' + esc(x.n) + '">' + (x.j === "FM" ? "Formulir asli " : "") + esc(x.k.replace(/^(FM|IK|POS)\.0\d[.-]/, x.j === "IK" ? "IK " : "")) + "</button>"; }).join("") + "</div>";
  }
  // ---- tampilan butir ringkas: judul pendek tebal + rincian FM (bisa dibuka) + petunjuk; teks resmi tetap tersimpan & tercetak utuh ----
  function ringkas(t) { t = String(t || ""); var hint = "", m = t.match(/\s+—\s+(.+)$/); if (m) { hint = m[1]; t = t.slice(0, m.index); }
    var h, d = ""; m = t.match(/^([^:]{3,60}):\s+(.+)$/);
    if (m) { h = m[1]; d = m[2]; } else { var w = t.split(" "); if (w.length <= 7) h = t; else { var cut = -1, re = /,|\s(dan|serta|agar|untuk|sesuai|dari|pada)\s|\s\(/g, mm, dep = function (p) { return (t.slice(0, p).match(/\(/g) || []).length - (t.slice(0, p).match(/\)/g) || []).length; };
      while ((mm = re.exec(t))) { if (mm.index >= 18 && mm.index <= 60 && !dep(mm.index)) { cut = mm.index; break; } }
      if (cut < 0) { h = t; } else { h = t.slice(0, cut).replace(/[,\s]+$/, ""); d = t.slice(cut).replace(/^[,\s]+/, ""); } } }
    if (/Ya\/Baik\s*=/.test(hint)) hint = "";
    return { h: h, d: d, hint: hint }; }
  // label tombol menyesuaikan isi butir (nilai yang disimpan tetap ok/no, cetakan tetap Ya/Baik · Tidak/Rusak)
  function opsiButir(f, t, opsi) {
    if (f.t !== "r") return opsi; t = String(t).toLowerCase();
    if (/(deteksi|tes|uji|cek|periksa|memeriksa)[^.]{0,40}(bocor|kebocoran)/.test(t) && !/^membersihkan/.test(t)) return [["ok", "Aman, tidak bocor"], ["no", "Ada bocor"]];
    if (/^(membersihkan|mengecat|menjaga|membuang|mencuci|memberi|memberikan|menghidupkan|menyiapkan|membuka|mengatur|mengganti|mengangkat|merondap|memanaskan|memasang|pengurasan|sirkulasi)/.test(t) || /^[^:]{0,40}:\s*(membersihkan|mengecat|menghidupkan|membuka|menyiapkan|mengatur|bersihkan|memberi)/.test(t)) return [["ok", "Sudah"], ["no", "Belum / kendala"]];
    if (/^(memeriksa|mengecek|mengontrol|periksa|cek|kondisi|pemeriksaan|identifikasi|monitoring|pantau)/.test(t) || /:\s*(memeriksa|mengecek|cek|periksa|pemeriksaan|identifikasi|pantau)/.test(t) || /^(persiapan|operasi):/.test(t)) return [["ok", "Normal"], ["no", "Ada masalah"]];
    return [["ok", "Sudah / baik"], ["no", "Belum / masalah"]]; }
  function sopBuka(k) {
    var f = cariSop(k); if (!f) return;
    var d = new Date(), akun = ambil("ops_akun", null) || {};
    S = ambil("ops_draf_" + k, null) || { kode: k, tanggal: f.sh === "M" && d.getHours() < 7 ? tglPlus(isoTgl(d), -1) : isoTgl(d), shift: f.sh ? SHN[f.sh] : shift(d.getHours()), catatan: "", lokasiD: "", klas: "" };
    ["a", "ak", "b", "c2", "c2k"].forEach(function (x) { S[x] = S[x] || {}; }); if (!S.c || !S.c.length) S.c = [{}, {}, {}];
    var opsi = f.t === "k" ? [["ok", "Sudah"], ["no", "Belum / kendala"]] : f.t === "r" ? [["ok", "Ya / Baik"], ["no", "Tidak / Rusak"]] : f.t === "m" ? [["ok", "Baik"], ["nm", "Normal"], ["no", "Rusak"]] : f.t === "d" ? [["ok", "Ya"], ["no", "Tidak"]] : [["ok", "Selesai"], ["no", "Belum / Tunda"]];
    var item = function (pre, i, teks, op, ph) { var v = S[pre][i] || "", R = ringkas(teks), kv = (S[pre + "k"] || {})[i] || "", wajibK = f.t === "m" || /tulis/i.test(teks);
      op = op === opsi ? opsiButir(f, teks, opsi) : op;
      return '<div class="sitem' + (v ? " v-" + v : "") + '" data-pre="' + pre + '" data-i="' + i + '"><div class="sit"><span>' + (pre === "a" && f.no ? f.no[i] : i + 1) + '</span><div class="sitx"><b>' + esc(R.h) + "</b>" + (R.d ? '<small class="sitd">' + esc(R.d) + "</small>" : "") + (R.hint ? '<em class="sith">✎ ' + esc(R.hint) + "</em>" : "") + '</div></div><div class="sop-seg">' +
      op.map(function (o) { return '<button type="button" data-v="' + o[0] + '" class="' + (v === o[0] ? "on" : "") + '">' + o[1] + "</button>"; }).join("") + '</div>' +
      (wajibK ? "" : '<button type="button" class="skt-tg"' + (kv || v === "no" ? " hidden" : "") + ">+ catatan</button>") +
      '<input class="sket' + (wajibK ? " wk" : kv || v === "no" ? "" : " sh") + '" data-k="' + pre + "k" + '" data-i="' + i + '" placeholder="' + esc(R.hint ? R.hint : v === "no" ? "Tulis masalahnya (wajib)" : ph) + '" value="' + esc(kv) + '">' + (pre === "a" && adaButir(k) ? fotoMini(k, i) : "") + "</div>"; };
    var h = '<button class="back" data-act="sop">‹ Form SOP</button><div class="sophd">' + sopKepala(f) + "</div>" + panduanHtml(f) + (S.dari ? '<div class="note">Butir yang sama sudah terisi dari ' + esc(S.dari) + ' hari ini, jadi tidak diperiksa dua kali. Ubah bila kondisinya berbeda.</div>' : "") + (f.tugas ? '<div class="note bl">' + esc(f.tugas) + "</div>" : "") +
      '<div class="card"><div class="grid"><label class="f">Hari/Tanggal<input type="date" id="sTgl" value="' + S.tanggal + '"></label><label class="f">Waktu shift<select id="sShift">' + ["Pagi", "Siang", "Malam"].map(function (x) { return "<option" + (S.shift === x ? " selected" : "") + ">" + x + "</option>"; }).join("") + "</select></label></div>" +
      '<p class="muted" style="margin-top:8px">Petugas: <b>' + esc(akun.nama || "") + "</b> · Lokasi: <b>" + esc(f.lok || "lihat isian lokasi gangguan") + "</b></p></div>";
    if (f.t === "d") h += '<div class="card"><label class="f">Lokasi gangguan<input id="sLokD" inputmode="text" value="' + esc(S.lokasiD) + '" placeholder="mis. pipa GRP km 3,2 / Intake Karang Intan"></label>' +
      '<div class="muted" style="margin:10px 0 6px">Klasifikasi</div><div class="sop-seg" id="sKlas">' + ["Internal", "Eksternal / Force Majeure"].map(function (x) { return '<button type="button" data-v="' + x + '" class="' + (S.klas === x ? "on" : "") + '">' + x + "</button>"; }).join("") + "</div></div>";
    var judA = f.t === "k" ? "Butir kebersihan" : f.t === "b" ? "A. Pemeliharaan berkala" : f.t === "d" ? "A. Persiapan & koordinasi darurat" : f.t === "m" ? "Objek / lokasi pemeriksaan" : "Pemeriksaan & pembersihan";
    var lblSemua = f.t === "k" ? "Semua sudah" : f.t === "b" ? "Semua selesai" : f.t === "d" ? "" : "Semua normal";
    h += '<div class="card"><h3>' + judA + '<span class="tag" id="sProg"></span></h3>' + (lblSemua ? '<button type="button" class="btn sec sm semuaok" id="sSemua">✓ ' + lblSemua + '</button><p class="muted semuaket">Lalu ubah hanya butir yang bermasalah, beri catatan & foto.</p>' : "") + f.a.map(function (t, i) { return item("a", i, t, f.bk && f.bk.indexOf(i) >= 0 ? [["ok", "Dikerjakan"], ["nm", "Tidak perlu"]] : opsi, f.t === "m" ? "Keterangan / nilai alat ukur" : f.t === "b" ? "Keterangan / hasil pelaksanaan" : "Keterangan / catatan temuan"); }).join("") + "</div>";
    if (f.t === "b") {
      h += '<div class="card"><h3>B. Identifikasi & tingkat kerusakan</h3><p class="muted" style="margin:-4px 0 8px">Isi hanya objek yang rusak.</p>' + f.b.map(function (o, i) { var x = S.b[i] || {};
        return '<div class="skr' + (x.ada ? " on" : "") + '" data-i="' + i + '"><label class="chk"><input type="checkbox" class="sbAda"' + (x.ada ? " checked" : "") + "> <b>" + esc(o) + '</b></label><div class="skrisi"><input class="sbF" data-f="id" placeholder="Identifikasi kerusakan (fisik / bocor / malfungsi)" value="' + esc(x.id || "") + '">' +
          '<div class="sop-seg tk">' + ["Ringan", "Sedang", "Berat"].map(function (t) { return '<button type="button" data-v="' + t + '" class="' + (x.tk === t ? "on" : "") + '">' + t + "</button>"; }).join("") + '</div><input class="sbF" data-f="us" placeholder="Usulan perbaikan / tindak lanjut" value="' + esc(x.us || "") + '"></div></div>'; }).join("") + "</div>";
      h += '<div class="card"><h3>C. Permintaan barang / material</h3><div id="sC">' + S.c.map(function (x, i) { return cRow(x, i, f.c); }).join("") + '</div><button type="button" class="btn sec sm" id="sCTambah" style="margin-top:8px">+ Tambah baris</button></div>';
    }
    if (f.t === "d") {
      h += '<div class="card"><h3>B. Identifikasi penyebab & dampak</h3>' + f.b.map(function (t, i) { var x = S.b[i] || {}; return '<div class="sitem" data-i="' + i + '"><div class="sit"><span>' + (i + 1) + "</span>" + esc(t) + '</div><textarea class="sbD" data-i="' + i + '" placeholder="Analisa penyebab / dampak faktual">' + esc(x.an || "") + '</textarea><label class="chk"><input type="checkbox" class="sbDs" data-i="' + i + '"' + (x.sel ? " checked" : "") + "> Selesai</label></div>"; }).join("") + "</div>";
      h += '<div class="card"><h3>C. Tindakan tanggap darurat & perbaikan</h3>' + f.c.map(function (t, i) { return item("c2", i, t, opsi, "Keterangan / instansi terkait"); }).join("") + "</div>";
    }
    h += fotoHtml(f);
    h += '<div class="card"><label class="f">Catatan khusus / temuan<textarea id="sCat" placeholder="Opsional">' + esc(S.catatan) + "</textarea></label></div>" +
      '<div class="card"><h3>Riwayat ' + f.k.replace("FM.08-", "") + '</h3><div id="sRiw" class="muted">Memuat…</div></div>' +
      '<div class="bar"><div class="in"><button class="btn" data-act="sopKirim">Kirim ' + f.k.replace("FM.08-", "") + "</button></div></div>";
    app.innerHTML = h; window.scrollTo(0, 0); sopProg(); sopRiw(k);
    sopIkat(f); ikatFoto(f);
    if (PASANGF[k]) sopPasang(k);   // hanya mengisi butir yang masih kosong; aman dipanggil tiap form dibuka
  }
  // Butir yang sama di beberapa form diperiksa SEKALI: nilai dan keterangan disalin dari form sumber yang dikirim lebih dulu pada tanggal yang sama.
  // peta: indeks butir form tujuan -> indeks butir form sumber
  var PASANGF = {
    "FM.08-TRS-08": [{ src: "FM.08-TRS-09", map: { 2: 0, 3: 1, 4: 2, 5: 3, 6: 3, 7: 4 } }],
    "FM.08-TRS-09": [{ src: "FM.08-TRS-08", map: { 0: 2, 1: 3, 3: 5, 4: 7 } }],
    "FM.08-TU-27": [{ src: "FM.08-TRS-08", map: { 0: 0, 1: 1 } }] };
  function nilaiPasang(v, f) { if (!v) return ""; if (f.t === "m") return v; return v === "nm" ? "ok" : v; }
  function sopPasang(k) {
    var aturan = PASANGF[k], f = cariSop(k); if (!aturan || !S || S.kode !== k) return;
    aturan.forEach(function (r) {
      var pakai = function (x) { if (!x || x.tanggal !== S.tanggal || !S || S.kode !== k) return; var isi = x.isi || x, A = isi.a || {}, AK = isi.ak || {}, n = 0;
        Object.keys(r.map).forEach(function (ti) { var si = r.map[ti]; if (S.a[ti] || !A[si]) return; S.a[ti] = nilaiPasang(A[si], f); if (!(S.ak[ti] || "").trim() && AK[si]) S.ak[ti] = AK[si]; n++; });
        if (!n) return; var sk = r.src.replace("FM.08-", ""); if ((S.dari || "").indexOf(sk) < 0) S.dari = (S.dari ? S.dari + ", " : "") + sk; sopSimpan(); if (!$("#sTgl")) return; sopBuka(k); toast(n + " butir terisi otomatis dari " + r.src.replace("FM.08-", "") + " hari ini (tidak perlu diperiksa ulang). Cek dan ubah bila berbeda.", 5000); };
      var lok = ambil("ops_terkirim_" + r.src, null); if (lok && lok.tanggal === S.tanggal) return pakai(lok);
      if (navigator.onLine && !PRT) panggil({ aksi: "riwayat_form", kode: r.src, maks: 3, lengkap: 1 }).then(function (j) { ((j && j.daftar) || []).some(function (x) { if (x.tanggal === S.tanggal) { pakai(x); return true; } }); }).catch(function () {});
    });
  }
  function cRow(x, i, ph) { return '<div class="crow" data-i="' + i + '"><span>' + (i + 1) + '</span><input class="scF" data-f="n" placeholder="' + esc(ph) + '" value="' + esc(x.n || "") + '"><input class="scF" data-f="j" placeholder="Jumlah" value="' + esc(x.j || "") + '"><input class="scF" data-f="u" placeholder="Keterangan / urgensi" value="' + esc(x.u || "") + '"></div>'; }
  function sopSimpan() { simpan("ops_draf_" + S.kode, S); }
  function sopProg() { var f = cariSop(S.kode), n = f.a.filter(function (t, i) { return S.a[i]; }).length; var e = $("#sProg"); if (e) e.textContent = n + "/" + f.a.length + " terisi"; }
  function sopIkat(f) {
    $("#sTgl").onchange = function () { S.tanggal = this.value; sopSimpan(); }; $("#sShift").onchange = function () { S.shift = this.value; sopSimpan(); };
    $("#sCat").oninput = function () { S.catatan = this.value; sopSimpan(); };
    if ($("#sLokD")) $("#sLokD").oninput = function () { S.lokasiD = this.value; sopSimpan(); };
    app.querySelectorAll(".sitem[data-pre] .sop-seg button").forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); var it = b.closest(".sitem"), pre = it.dataset.pre, i = it.dataset.i, v = b.dataset.v;
      S[pre][i] = v; it.querySelectorAll("button").forEach(function (x) { x.classList.toggle("on", x === b); }); it.className = "sitem v-" + v; sopSimpan(); sopProg();
      var inp = it.querySelector(".sket"), tg = it.querySelector(".skt-tg"); if (v === "no") { inp.classList.remove("sh"); if (tg) tg.hidden = true; inp.placeholder = "Tulis masalahnya (wajib)"; inp.focus(); } }; });
    app.querySelectorAll(".sket").forEach(function (x) { x.oninput = function () { var k = x.dataset.k; S[k] = S[k] || {}; S[k][x.dataset.i] = x.value; sopSimpan(); }; });
    app.querySelectorAll(".skt-tg").forEach(function (b) { b.onclick = function () { var inp = b.parentNode.querySelector(".sket"); inp.classList.remove("sh"); b.hidden = true; inp.focus(); }; });
    app.querySelectorAll(".sitd").forEach(function (x) { x.onclick = function () { x.classList.toggle("full"); }; });
    if ($("#sSemua")) $("#sSemua").onclick = function () { var n = 0;
      app.querySelectorAll('.sitem[data-pre="a"]').forEach(function (it) { var i = it.dataset.i; if (S.a[i]) return; var b = it.querySelector('.sop-seg button[data-v="ok"]'); if (!b) return; S.a[i] = "ok"; n++;
        it.querySelectorAll(".sop-seg button").forEach(function (x) { x.classList.toggle("on", x === b); }); it.className = "sitem v-ok"; });
      sopSimpan(); sopProg(); toast(n ? n + " butir ditandai. Ubah butir yang bermasalah bila ada." : "Semua butir sudah terisi.", 3500); };
    if ($("#sKlas")) $("#sKlas").querySelectorAll("button").forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); S.klas = b.dataset.v; $("#sKlas").querySelectorAll("button").forEach(function (x) { x.classList.toggle("on", x === b); }); sopSimpan(); }; });
    app.querySelectorAll(".skr").forEach(function (r) { var i = r.dataset.i; S.b[i] = S.b[i] || {};
      r.querySelector(".sbAda").onchange = function () { S.b[i].ada = this.checked; r.classList.toggle("on", this.checked); sopSimpan(); };
      r.querySelectorAll(".sbF").forEach(function (x) { x.oninput = function () { S.b[i][x.dataset.f] = x.value; sopSimpan(); }; });
      r.querySelectorAll(".tk button").forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); S.b[i].tk = b.dataset.v; r.querySelectorAll(".tk button").forEach(function (x) { x.classList.toggle("on", x === b); }); sopSimpan(); }; }); });
    var ikatC = function () { app.querySelectorAll(".crow").forEach(function (r) { var i = r.dataset.i; r.querySelectorAll(".scF").forEach(function (x) { x.oninput = function () { S.c[i] = S.c[i] || {}; S.c[i][x.dataset.f] = x.value; sopSimpan(); }; }); }); };
    if ($("#sC")) { ikatC(); $("#sCTambah").onclick = function () { S.c.push({}); $("#sC").insertAdjacentHTML("beforeend", cRow({}, S.c.length - 1, f.c)); ikatC(); sopSimpan(); }; }
    app.querySelectorAll(".sbD").forEach(function (x) { x.oninput = function () { var i = x.dataset.i; S.b[i] = S.b[i] || {}; S.b[i].an = x.value; sopSimpan(); }; });
    app.querySelectorAll(".sbDs").forEach(function (x) { x.onchange = function () { var i = x.dataset.i; S.b[i] = S.b[i] || {}; S.b[i].sel = x.checked; sopSimpan(); }; });
  }
  // ---------- foto bukti pekerjaan (disimpan di Drive BPAM, bukan publik) ----------
  // wajib: pembersihan = sebelum + sesudah; pekerjaan berkala = hasil; lainnya opsional. Slot "temuan" selalu opsional.
  var FOTO = { "FM.08-KBR-01": ["sesudah"], "FM.08-KBR-02": ["sesudah"], "FM.08-KBR-03": ["sesudah"], "FM.08-KBR-04": ["sesudah"], "FM.08-KBR-05": ["sesudah"], "FM.08-KBR-06": ["sesudah"], "FM.08-TRS-03": ["sebelum", "sesudah"], "FM.08-TRS-06": ["sebelum", "sesudah"], "FM.08-TRS-14": ["sebelum", "sesudah"], "FM.08-TRS-09": ["sebelum", "sesudah"],
    "FM.08-TRS-07": ["sesudah"], "FM.08-TRS-10": ["sesudah"], "FM.08-TRS-13": ["sesudah"], "FM.08-TU-02": ["sesudah"], "FM.08-TU-04": ["sesudah"], "FM.08-TU-25": ["sesudah"], "FM.08-TU-26": ["sesudah"] };
  var SLOT = { sebelum: "Sebelum dikerjakan", sesudah: "Sesudah dikerjakan", sesudah2: "Sesudah (2)", sesudah3: "Sesudah (3)", sesudah4: "Sesudah (4)", temuan: "Temuan / kerusakan" };
  // foto per butir: slot p0, p1, … tepat di bawah tiap poin pekerjaan. Kebersihan harian (KBR) wajib 1 foto untuk tiap butir yang Sudah/Dikerjakan.
  // Aturan foto: kebersihan harian (KBR) = 1–2 foto umum (maks 2). Form SOP pemeliharaan SPAM (TRS/TU) = foto di tiap butir yang dikerjakan
  // (bahan Laporan Bulanan); butir Rusak juga wajib foto. Form darurat: foto per butir opsional.
  // Aturan foto (2 Des 2026): semua form cukup MAKS. 2 foto di bawah form, tidak per butir.
  // Pembersihan lapangan (sebelum di FOTO) = sebelum + sesudah wajib; darurat = opsional; lainnya = 1 sesudah wajib + 1 opsional.
  function adaButir() { return false; }
  function butirWajib() { return false; }
  function butirPerluFoto() { return false; }
  function slotSop(k) {
    var f = cariSop(k) || { a: [] }, seb = (FOTO[k] || []).indexOf("sebelum") >= 0;
    var umum = seb ? ["sebelum", "sesudah"] : ["sesudah", "sesudah2"], w = f.t === "d" ? [] : seb ? ["sebelum", "sesudah"] : ["sesudah"];
    return { wajib: w, umum: umum, butir: [], semua: umum }; }
  function slotNama(x, f) { var m = /^p(\d+)$/.exec(x || ""); if (!m) return SLOT[x] || x; f = f || cariSop(S && S.kode) || {}; return "Butir " + (f.no ? f.no[+m[1]] : +m[1] + 1); }
  function slotWajibTeks(x) { return /^p\d+$/.test(x) ? (butirWajib(S.kode) ? "wajib" : "opsional") : slotSop(S.kode).wajib.indexOf(x) >= 0 ? "wajib" : "opsional"; }
  function fotoMini(k, i) { var x = "p" + i;
    return '<div class="fslot fmini" id="fs_' + x + '"><div class="fimg"><span class="fph">' + I.cam + "<small>" + (butirWajib(k) ? "wajib" : "opsional") + "</small></span></div>" +
      '<label class="btn sec sm fbtn">Foto butir ini<input type="file" accept="image/*" capture="environment" data-slot="' + x + '" hidden></label><button type="button" class="fdel" data-slot="' + x + '" hidden>Hapus</button></div>'; }
  // IndexedDB kecil untuk foto draf & antrean kirim (localStorage terlalu kecil untuk foto)
  var IDB = null;
  function idb() { if (IDB) return IDB; IDB = new Promise(function (ok, no) { var r = indexedDB.open("ops_bakula", 1); r.onupgradeneeded = function () { r.result.createObjectStore("foto"); }; r.onsuccess = function () { ok(r.result); }; r.onerror = function () { no(r.error); }; }); return IDB; }
  function idbOp(mode, fn) { return idb().then(function (db) { return new Promise(function (ok, no) { var t = db.transaction("foto", mode), st = t.objectStore("foto"), r = fn(st); t.oncomplete = function () { ok(r && r.result); }; t.onerror = function () { no(t.error); }; }); }); }
  function idbSet(k, v) { return idbOp("readwrite", function (st) { return st.put(v, k); }); }
  function idbGet(k) { return idbOp("readonly", function (st) { return st.get(k); }); }
  function idbDel(k) { return idbOp("readwrite", function (st) { return st.delete(k); }); }
  function idbKeys() { return idbOp("readonly", function (st) { return st.getAllKeys(); }); }
  function posisi() { return new Promise(function (ok) { if (!navigator.geolocation) return ok(null); var sel = false, t = setTimeout(function () { if (!sel) { sel = true; ok(null); } }, 7000);
    navigator.geolocation.getCurrentPosition(function (p) { if (sel) return; sel = true; clearTimeout(t); ok({ lat: +p.coords.latitude.toFixed(6), lon: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy) }); },
      function () { if (sel) return; sel = true; clearTimeout(t); ok(null); }, { enableHighAccuracy: true, timeout: 6500, maximumAge: 60000 }); }); }
  // baca file foto jadi gambar: coba blob URL dulu, bila gagal (sebagian Safari/WebView) pakai FileReader (data URL)
  function bacaGambar(file) {
    var muat = function (src) { return new Promise(function (ok, no) { var im = new Image(), t = setTimeout(function () { no(new Error("x")); }, 12000); im.onload = function () { clearTimeout(t); ok(im); }; im.onerror = function () { clearTimeout(t); no(new Error("x")); }; im.src = src; }); };
    var viaReader = function () { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(r.result); }; r.onerror = function () { no(new Error("x")); }; r.readAsDataURL(file); }).then(muat); };
    var u = null; try { u = URL.createObjectURL(file); } catch (x) {}
    return (u ? muat(u).catch(function () { return viaReader(); }) : viaReader()).then(function (im) { if (u) setTimeout(function () { URL.revokeObjectURL(u); }, 0); return im; })
      .catch(function () { throw new Error(/hei[cf]/i.test(file.type || file.name || "") ? "Format foto HEIC tidak terbaca. Ubah kamera iPhone ke 'Paling Kompatibel' (JPG) atau ambil ulang." : "Foto tidak terbaca. Coba ambil ulang dari kamera."); });
  }
  // kecilkan foto (maks 1280 px) dan beri cap: kode, tahap, lokasi, petugas, waktu, GPS — agar bukti tidak bisa dipakai ulang
  function olahFoto(file, f, slot) {
    var akun = ambil("ops_akun", null) || {}, kini = new Date(), umur = Date.now() - (file.lastModified || Date.now()), galeri = umur > 30 * 6e4;
    return Promise.all([bacaGambar(file), posisi()]).then(function (z) {
      var im = z[0], gps = z[1], sk = Math.min(1, 1280 / Math.max(im.naturalWidth, im.naturalHeight)), w = Math.round(im.naturalWidth * sk), h = Math.round(im.naturalHeight * sk);
      var cv = document.createElement("canvas"); cv.width = w; cv.height = h; var c = cv.getContext("2d"); c.drawImage(im, 0, 0, w, h);
      var fs = Math.max(13, Math.round(w / 48)), baris = [f.k.replace("FM.08-", "") + " · " + slotNama(slot, f).toUpperCase() + " · " + (f.grup || ""),
        (akun.nama || "") + " · " + ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"][kini.getDay()] + " " + dua(kini.getDate()) + "/" + dua(kini.getMonth() + 1) + "/" + kini.getFullYear() + " " + dua(kini.getHours()) + "." + dua(kini.getMinutes()) + " WITA",
        (gps ? "GPS " + gps.lat + ", " + gps.lon + " (±" + gps.acc + " m)" : "GPS tidak aktif") + (galeri ? " · foto galeri, diambil " + new Date(file.lastModified).toLocaleString("id-ID", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "")];
      var bh = Math.round(fs * 1.45 * baris.length + fs * .8); c.fillStyle = "rgba(0,0,0,.58)"; c.fillRect(0, h - bh, w, bh);
      c.fillStyle = "#fff"; c.font = "600 " + fs + "px sans-serif"; c.textBaseline = "top"; baris.forEach(function (t, i) { c.fillText(t, Math.round(fs * .6), h - bh + Math.round(fs * .4) + i * Math.round(fs * 1.45)); });
      return { url: cv.toDataURL("image/jpeg", 0.72), meta: { waktu: kini.getTime(), lat: gps ? gps.lat : null, lon: gps ? gps.lon : null, acc: gps ? gps.acc : null, galeri: galeri ? file.lastModified : 0, w: w, h: h } };
    });
  }
  var FD = {};   // foto draf form yang sedang dibuka: slot -> {url, meta}
  function fotoHtml(f) {
    var sl = slotSop(f.k);
    return '<div class="card"><h3>' + I.cam + ' Foto bukti <span class="tag">' + (sl.wajib.length ? "wajib " + sl.wajib.length + " · maks. 2" : "opsional · maks. 2") + '</span></h3>' +
      '<p class="muted" style="margin:-4px 0 10px">' + (f.t === "k" ? "Cukup 1–2 foto hasil kebersihan yang paling mewakili. " : "Maksimal 2 foto yang paling mewakili pekerjaan (bila ada kerusakan, foto kerusakannya). Foto masuk Laporan Bulanan. ") + 'Ambil langsung dari kamera di lokasi. Foto otomatis diberi cap waktu, nama, dan GPS, lalu disimpan di Drive BPAM (tidak publik).</p><div class="fgrid">' +
      sl.umum.map(function (x) { var wj = sl.wajib.indexOf(x) >= 0;
        return '<div class="fslot" id="fs_' + x + '"><div class="fimg">' + '<span class="fph">' + I.cam + "<b>" + SLOT[x] + "</b><small>" + (wj ? "wajib" : "opsional") + "</small></span></div>" +
          '<label class="btn sec sm fbtn">Ambil foto<input type="file" accept="image/*" capture="environment" data-slot="' + x + '" hidden></label><button type="button" class="fdel" data-slot="' + x + '" hidden>Hapus</button></div>'; }).join("") + "</div></div>";
  }
  function gambarSlot(slot) { var e = $("#fs_" + slot); if (!e) return; var d = FD[slot];
    var mini = /^p\d+$/.test(slot);
    e.querySelector(".fimg").innerHTML = d ? '<img src="' + d.url + '" alt="' + slotNama(slot) + '">' + (d.meta.galeri ? '<em class="pill wr fgal">dari galeri</em>' : "") : '<span class="fph">' + I.cam + (mini ? "" : "<b>" + slotNama(slot) + "</b>") + "<small>" + slotWajibTeks(slot) + "</small></span>";
    e.querySelector(".fbtn").firstChild.nodeValue = d ? "Ganti foto" : mini ? "Foto butir ini" : "Ambil foto"; e.querySelector(".fdel").hidden = !d; e.classList.toggle("ada", !!d); }
  function ikatFoto(f) {
    FD = {}; slotSop(f.k).semua.forEach(function (x) { idbGet("draf|" + f.k + "|" + x).then(function (d) { if (d && S && S.kode === f.k) { FD[x] = d; gambarSlot(x); } }).catch(function () {}); });
    app.querySelectorAll(".fslot input[type=file]").forEach(function (inp) { inp.onchange = function () { var file = inp.files && inp.files[0], slot = inp.dataset.slot; if (!file) return;
      var e = $("#fs_" + slot); e.classList.add("proses"); toast("Memproses foto…", 1500);
      olahFoto(file, f, slot).then(function (d) { FD[slot] = d; gambarSlot(slot); e.classList.remove("proses"); idbSet("draf|" + f.k + "|" + slot, d).catch(function () {});
        if (d.meta.galeri) toast("Foto ini dari galeri, bukan baru diambil. Sebaiknya ambil langsung dari kamera.", 5000); })
        .catch(function (er) { e.classList.remove("proses"); toast(er.message || "Foto gagal diproses", 4000); }); inp.value = ""; }; });
    app.querySelectorAll(".fdel").forEach(function (b) { b.onclick = function () { var slot = b.dataset.slot; delete FD[slot]; gambarSlot(slot); idbDel("draf|" + f.k + "|" + slot).catch(function () {}); }; });
  }
  // kirim paket form + foto; bila gagal/offline, paket disimpan di HP dan dicoba lagi otomatis
  function kirimPaket(pk) {
    var foto = pk.foto || [], hasil = [], i = 0;
    var naik = function () { if (i >= foto.length) return Promise.resolve();
      var x = foto[i];
      return panggil({ aksi: "unggah_foto", pin: pk.pin, id: pk.id + "-" + x.slot, foto: { kode: pk.data.kode, tanggal: pk.data.tanggal, slot: /^p(\d+)$/.test(x.slot) ? (((pk.data.isi || {}).a || {})[x.slot.slice(1)] === "no" ? "temuan" : "sesudah") : x.slot.replace(/\d$/, ""), meta: x.meta, b64: x.url.split(",")[1] } }).then(function (j) {
        if (!j.ok) throw tolakan(j, "Foto ditolak"); hasil.push({ s: x.slot, id: j.id, w: x.meta.waktu, lat: x.meta.lat, lon: x.meta.lon, gal: x.meta.galeri || 0 }); i++; return naik(); }); };
    return naik().then(function () { pk.data.isi.foto = hasil; return panggil({ aksi: "kirim_form", pin: pk.pin, id: pk.id, data: pk.data }); });
  }
  function tolakan(j, ganti) { var e = new Error(j.err || ganti || "ditolak"); e.tolak = !sementara(j.err); e.pin = j.kode === "PIN"; return e; }
  function simpanPaket(pk) { return idbSet("kirim|" + pk.id, pk).then(function () { var n = (ambil("ops_fotoq", 0) || 0) + 1; simpan("ops_fotoq", n);
    var d = pk.data || {}, l = ambil("ops_pkantre", []).filter(function (x) { return x.id !== pk.id; }); l.push({ id: pk.id, kode: d.kode, tanggal: d.tanggal, ring: d.ringkasan }); simpan("ops_pkantre", l); }); }
  function lepasPaket(id) { simpan("ops_pkantre", ambil("ops_pkantre", []).filter(function (x) { return x.id !== id; })); }
  function kirimAntreanFoto() {
    if (kirimAntreanFoto.jalan || !navigator.onLine || PRT || !window.indexedDB) return; kirimAntreanFoto.jalan = true;
    idbKeys().then(function (ks) { ks = (ks || []).filter(function (k) { return String(k).indexOf("kirim|") === 0; }); simpan("ops_fotoq", ks.length); simpan("ops_pkantre", ambil("ops_pkantre", []).filter(function (x) { return ks.indexOf("kirim|" + x.id) >= 0; }));
      var satu = function () { if (!ks.length) { kirimAntreanFoto.jalan = false; return; } var k = ks.shift();
        return idbGet(k).then(function (pk) { var a = ambil("ops_akun", null), saya = !!(a && pk.nama && pk.nama === a.nama);
          if (saya) { if (pk.tahan === a.pin) return satu(); pk.pin = a.pin; } else if (pk.tahan || !(pk.pin || a)) return satu();
          return kirimPaket(pk).then(function (j) { if (!j.ok) throw tolakan(j);
          return idbDel(k).then(function () { simpan("ops_fotoq", Math.max(0, (ambil("ops_fotoq", 1) || 1) - 1)); lepasPaket(pk.id); toast("Terkirim dari antrean: " + pk.ket, 3500); segarkanRiwayat(); return satu(); }); })
            .catch(function (e) { if (!e.tolak) throw e;   // ditolak server: paket tetap disimpan, paket berikutnya tidak ikut tertahan
              if (e.pin) { pk.tahan = pk.pin || "-"; return idbSet(k, pk).then(satu); }
              toast("Form " + pk.ket + " ditolak: " + e.message, 6000); return satu(); }); })
          .catch(function () { kirimAntreanFoto.jalan = false; }); };
      return satu(); }).catch(function () { kirimAntreanFoto.jalan = false; });
  }
  function sopKirim() {
    var f = cariSop(S.kode), g = [], tem = [];
    var lbl = f.t === "k" ? { ok: "Sudah", no: "Belum/kendala", nm: "Tidak perlu" } : f.t === "r" ? { ok: "Ya/Baik", no: "Tidak/Rusak" } : f.t === "m" ? { ok: "Baik", nm: "Normal", no: "Rusak" } : f.t === "d" ? { ok: "Ya", no: "Tidak" } : { ok: "Selesai", no: "Belum/Tunda" };
    f.a.forEach(function (t, i) { var v = S.a[i], k = (S.ak[i] || "").trim(); if (!v) g.push("Butir " + (i + 1) + " belum dipilih"); else if (v === "no") { if (k.length < 3) g.push("Butir " + (i + 1) + ": tulis keterangan " + lbl.no.toLowerCase()); tem.push((i + 1) + ". " + t + " — " + lbl.no + (k ? ": " + k : "")); } });
    if (f.t === "b") f.b.forEach(function (o, i) { var x = S.b[i] || {}; if (!x.ada) return; if (!(x.id || "").trim() || !x.tk) g.push("Kerusakan " + o + ": isi identifikasi dan tingkat"); else tem.push(o + ": " + x.id + " (" + x.tk + ")" + (x.us ? " → " + x.us : "")); });
    if (f.t === "d") { if (!(S.lokasiD || "").trim()) g.push("Lokasi gangguan belum diisi"); if (!S.klas) g.push("Klasifikasi gangguan belum dipilih"); f.c.forEach(function (t, i) { if (!S.c2[i]) g.push("Tindakan C" + (i + 1) + " belum dipilih"); }); }
    if (!S.tanggal) g.push("Tanggal belum diisi");
    slotSop(f.k).wajib.forEach(function (x) { if (!FD[x]) g.push("Foto " + SLOT[x].toLowerCase() + " belum diambil"); });
    f.a.forEach(function (t, i) { if (butirPerluFoto(f, S.a[i]) && !FD["p" + i]) g.push("Foto butir " + (f.no ? f.no[i] : i + 1) + " belum diambil"); });
    var fotoNo = f.a.some(function (t, i) { return S.a[i] === "no" && FD["p" + i]; });
    if (tem.length && !Object.keys(FD).length && (f.t === "r" || f.t === "m")) g.push("Ada kondisi Tidak/Rusak: ambil foto kerusakannya sebagai bukti");
    if (PRT) g.push("Mode pratinjau: data tidak bisa dikirim");
    if (bacaSaja()) g.unshift(BACA_INFO);
    if (g.length) { sheet("<h2>Belum bisa dikirim</h2><ul>" + g.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + '</ul><button class="btn" onclick="document.getElementById(\'ov\').click()">Lengkapi</button>'); return; }
    var nOk = f.a.filter(function (t, i) { return S.a[i] === "ok" || S.a[i] === "nm"; }).length, ring = nOk + "/" + f.a.length + " " + (f.t === "k" ? "bersih" : f.t === "b" ? "selesai" : f.t === "d" ? "dilaksanakan" : "baik") + (tem.length ? " · " + tem.length + " temuan" : "");
    var isi = { a: S.a, ak: S.ak, b: S.b, c: (S.c || []).filter(function (x) { return x && (x.n || "").trim(); }), c2: S.c2, c2k: S.c2k, catatan: S.catatan, lokasiD: S.lokasiD, klas: S.klas };
    var data = { tanggal: S.tanggal, kode: f.k, judul: f.j, lokasi: f.t === "d" ? S.lokasiD : f.lok, shift: S.shift, ringkasan: ring, temuan: tem.join("\n"), isi: isi };
    simpan("ops_terkirim_" + f.k, { tanggal: S.tanggal, a: S.a, ak: S.ak });
    var ak = ambil("ops_akun", null) || {}, pk = { id: uid(), pin: ak.pin, nama: ak.nama, ket: f.k + " " + tglIndo(S.tanggal), data: data, foto: Object.keys(FD).map(function (x) { return { slot: x, url: FD[x].url, meta: FD[x].meta }; }) };
    var btn = document.querySelector('[data-act="sopKirim"]'); if (btn) { btn.disabled = true; btn.textContent = pk.foto.length ? "Mengunggah " + pk.foto.length + " foto…" : "Mengirim…"; }
    var bersih = function () { localStorage.removeItem("ops_draf_" + f.k); slotSop(f.k).semua.forEach(function (x) { idbDel("draf|" + f.k + "|" + x).catch(function () {}); }); FD = {}; segarkanRiwayat(); };
    var keAntre = function (alasan) { return simpanPaket(pk).then(function () { try { bersih(); toast(alasan + " Form dan foto tersimpan di HP, dikirim otomatis saat sinyal/server siap.", 6000); sopMenu(); tawarServis(f, tem); } catch (x) { galat(x, "sesudah simpan"); } })
      .catch(function () { if (btn) { btn.disabled = false; btn.textContent = "Kirim " + f.k.replace("FM.08-", ""); } toast("Gagal menyimpan di HP. Coba kirim lagi.", 5000); }); };
    if (!adaSinyal()) { keAntre("Tidak ada sinyal."); return; }
    kirimPaket(pk).then(function (j) {
      if (!j.ok) throw tolakan(j);
      bersih(); toast(f.k + " terkirim · " + ring + (pk.foto.length ? " · " + pk.foto.length + " foto" : "") + ". Hasilnya bisa dilihat di menu Hasil Pemeliharaan.", 5000); sopMenu(); tawarServis(f, tem);
    }).catch(function (e) {
      var m = String(e && e.message || e);
      if (e && e.tolak && !/Aksi tidak dikenal/.test(m)) { if (btn) { btn.disabled = false; btn.textContent = "Kirim " + f.k.replace("FM.08-", ""); } toast("Ditolak: " + m, 6000); return; }
      keAntre(/Aksi tidak dikenal/.test(m) ? "Server foto belum aktif." : "Sinyal/server bermasalah.");
    });
  }
  var VSOP = {};
  function kunciSop(x) { return "SOP " + x.kode + " #" + String(x.id || "").slice(0, 10); }
  function muatVerifSop() { return panggil({ aksi: "status_verif" }).then(function (v) { VSOP = {}; ((v && v.daftar) || []).forEach(function (y) { if (/^SOP /.test(y.unit)) VSOP[y.unit] = y; }); }).catch(function () {}); }
  function lencanaSop(x) { var v = VSOP[kunciSop(x)]; return v ? '<em class="pill ' + (v.status === "Disetujui" ? "ok" : "wr") + '">' + esc(v.status) + "</em>" : '<em class="pill">menunggu koordinator</em>'; }
  function sopRiw(k) {
    Promise.all([panggil({ aksi: "riwayat_form", kode: k, maks: 10, lengkap: 1 }), muatVerifSop()]).then(function (z) {
      var j = z[0], e = $("#sRiw"); if (!e) return; if (!j.ok) { e.textContent = j.err; return; }
      var L = (j.daftar || []).slice().reverse(); sopRiw.L = L;
      e.innerHTML = L.length ? L.map(function (x, i) { return '<button class="sriw" data-ri="' + i + '"><b>' + tglIndo(x.tanggal) + " · " + esc(x.shift || "") + " " + lencanaSop(x) + "</b><small>" + esc(x.petugas) + " · " + esc(x.ringkasan) + ((x.isi && x.isi.foto && x.isi.foto.length) ? " · 📷 " + x.isi.foto.length : "") + '</small><span>Lihat ›</span></button>'; }).join("") : "Belum ada isian.";
      e.querySelectorAll(".sriw").forEach(function (b) { b.onclick = function () { sopCetak(cariSop(k), L[b.dataset.ri]); }; });
    }).catch(function () { var e = $("#sRiw"); if (e) e.textContent = "Perlu internet untuk melihat riwayat."; });
  }
  // ---------- Laporan Bulanan Pemeliharaan SPAM: capaian jadwal SOP + isian per butir + foto bukti (bahan laporan kinerja tiap bulan) ----------
  var BLN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
  function laporanBulanan() {
    var d = new Date(); if (d.getDate() <= 5) d.setMonth(d.getMonth() - 1);
    var ym = d.getFullYear() + "-" + dua(d.getMonth() + 1), tm = timSaya();
    app.innerHTML = '<button class="back noprint" data-act="beranda">‹ Beranda</button><h2 class="noprint">Laporan Bulanan</h2>' +
      '<div class="card noprint"><div class="grid"><label class="f">Bulan<input type="month" id="lbBln" value="' + ym + '"></label>' +
      '<label class="f">Unit<select id="lbTim"><option value="">Semua unit</option><option value="intake"' + (tm === "intake" ? " selected" : "") + '>Intake & pipa transmisi</option><option value="bgt"' + (tm === "bgt" ? " selected" : "") + '>BGT 1 & Intake Darurat</option><option value="me"' + (tm === "me" ? " selected" : "") + '>M&E</option></select></label></div>' +
      '<label class="chk" style="margin-top:8px"><input type="checkbox" id="lbFoto" checked> Tampilkan foto bukti (lebih lama dimuat)</label>' +
      '<div class="row" style="margin-top:10px"><button class="btn" data-act="lbMuat">Tampilkan</button><button class="btn sec" data-act="fhCetak" style="flex:0 0 34%">Cetak / PDF</button></div>' +
      '<p class="muted" style="margin-top:8px">Berisi capaian jadwal form SOP pemeliharaan SPAM, isian tiap butir, temuan, dan foto bukti per butir. Kebersihan pos hanya diringkas. Cetak lalu pilih "Simpan sebagai PDF" (kertas Folio).</p></div><div id="lbOut"></div>';
  }
  function jadwalBulan(f, ym) { // jumlah pelaksanaan yang dijadwalkan dalam bulan (sejak SOP berlaku, sampai hari ini)
    if (f.p === "I") return null; var y = +ym.slice(0, 4), m = +ym.slice(5) - 1, akhir = new Date(y, m + 1, 0).getDate(), hari = isoTgl(new Date()), n = 0;
    if (f.p === "B") return (ym + "-" + dua(akhir)) < SOP_MULAI || (ym + "-01") > hari ? 0 : 1;   // bulanan: hari bebas
    for (var dd = 1; dd <= akhir; dd++) { var t = ym + "-" + dua(dd); if (t < SOP_MULAI || t > hari) continue; if (t === hari && statusSop(f) === "jadwal") continue; if (sopPadaTgl(f, t)) n++; }
    return n; }
  function muatLapBln() {
    var ym = $("#lbBln").value, tim = $("#lbTim").value, foto = $("#lbFoto").checked, out = $("#lbOut"); if (!ym) return;
    out.innerHTML = '<div class="card"><p class="muted">Memuat form SOP bulan ' + BLN[+ym.slice(5) - 1] + " " + ym.slice(0, 4) + "…</p></div>";
    panggil({ aksi: "riwayat_form", bulan: ym, lengkap: 1, maks: 5000 }).then(function (j) {
      if (!j.ok) { out.innerHTML = '<div class="note er">' + esc(j.err || "Gagal memuat") + "</div>"; return; }
      var D = (j.daftar || []).filter(function (x) { return String(x.tanggal).slice(0, 7) === ym; });
      var ikut = function (f) { return !tim || f.tim === tim || (f.tim === "semua"); };
      var forms = semuaSop().filter(function (f) { return f.t !== "k" && ikut(f); }), kbr = semuaSop().filter(function (f) { return f.t === "k" && ikut(f); });
      var per = function (k) { return D.filter(function (x) { return x.kode === k; }).sort(function (a, b) { return a.tanggal < b.tanggal ? -1 : 1; }); };
      var nBln = BLN[+ym.slice(5) - 1] + " " + ym.slice(0, 4), totJ = 0, totT = 0, totTem = 0, totF = 0;
      var baris = forms.map(function (f) { var L = per(f.k), jd = jadwalBulan(f, ym), tgl = {}, tem = 0, nf = 0;
        L.forEach(function (x) { tgl[x.tanggal] = 1; var m = String(x.ringkasan || "").match(/(\d+) temuan/); if (m) tem += +m[1]; nf += ((x.isi || {}).foto || []).length; });
        var isi = f.p === "H" ? Object.keys(tgl).length : L.length, cap = jd ? Math.min(100, Math.round(isi / jd * 100)) : null;
        if (jd) { totJ += jd; totT += Math.min(isi, jd); } totTem += tem; totF += nf;
        return "<tr><td>" + f.k.replace("FM.08-", "") + '</td><td class="l">' + esc(AKSI[f.k] || f.j) + "</td><td>" + PER[f.p].n + "</td><td>" + (jd == null ? "–" : jd) + "</td><td>" + isi + '</td><td class="' + (cap == null ? "" : cap >= 90 ? "cok" : cap >= 60 ? "cwr" : "cno") + '">' + (cap == null ? "–" : cap + "%") + "</td><td>" + tem + "</td><td>" + nf + "</td></tr>"; }).join("");
      var kb = kbr.map(function (f) { var L = per(f.k), jd = jadwalBulan(f, ym), tg = {}; L.forEach(function (x) { tg[x.tanggal] = 1; }); var n = Object.keys(tg).length;
        return "<tr><td>" + f.k.replace("FM.08-", "") + '</td><td class="l">' + esc(AKSI[f.k] || f.j) + "</td><td>" + jd + "</td><td>" + n + "</td><td>" + (jd ? Math.min(100, Math.round(n / jd * 100)) + "%" : "–") + "</td></tr>"; }).join("");
      var capT = totJ ? Math.round(totT / totJ * 100) : null;
      var h = '<div class="lap"><div class="lphd"><img src="logo-bpam-light.png" alt=""><div><small>UPTD Balai Pengelolaan Air Minum Banjarbakula · Dinas PUPR Provinsi Kalimantan Selatan</small><b>LAPORAN BULANAN PEMELIHARAAN SPAM</b><span>Bulan ' + nBln + (tim ? " · " + { intake: "Intake & Pipa Transmisi", bgt: "BGT 1 & Intake Darurat", me: "Mekanikal/Elektrikal" }[tim] : " · Semua unit") + "</span></div></div>" +
        '<div class="lpst"><div><b>' + (capT == null ? "–" : capT + "%") + "</b><span>capaian jadwal SOP</span></div><div><b>" + D.filter(function (x) { return !/-KBR-/.test(x.kode) && (!tim || ikut(cariSop(x.kode) || {})); }).length + "</b><span>form SOP terisi</span></div><div><b>" + totTem + "</b><span>temuan/kerusakan</span></div><div><b>" + totF + "</b><span>foto bukti</span></div></div>" +
        '<p class="lpsub">A. Capaian jadwal form SOP pemeliharaan</p><table class="lpt"><tr><th>Kode</th><th>Pekerjaan</th><th>Periode</th><th>Jadwal</th><th>Terisi</th><th>Capaian</th><th>Temuan</th><th>Foto</th></tr>' + baris + "</table>" +
        '<p class="lpnote">Jadwal dihitung sejak SOP berlaku ' + tglIndo(SOP_MULAI) + " sampai hari laporan. Capaian harian dihitung per tanggal terisi.</p>" +
        (kb ? '<p class="lpsub">B. Kebersihan pos (ringkas)</p><table class="lpt"><tr><th>Kode</th><th>Kebersihan</th><th>Jadwal (hari)</th><th>Terisi</th><th>Capaian</th></tr>' + kb + "</table>" : "") +
        '<p class="lpsub">' + (kb ? "C" : "B") + ". Rincian pelaksanaan dan foto bukti per butir</p>";
      forms.forEach(function (f) { var L = per(f.k); if (!L.length) return;
        h += '<div class="lpf"><h4>' + f.k.replace("FM.08-", "") + " · " + esc(f.j) + " <small>" + esc(f.grup) + "</small></h4>";
        L.forEach(function (x) { var I2 = x.isi || {}, fo = {}; (I2.foto || []).forEach(function (z) { (fo[z.s] = fo[z.s] || []).push(z); }); var v = VSOP[kunciSop(x)];
          var lb = f.t === "m" ? { ok: "Baik", nm: "Normal", no: "Rusak" } : f.t === "b" ? { ok: "Selesai", no: "Belum/Tunda" } : f.t === "d" ? { ok: "Ya", no: "Tidak" } : { ok: "Ya/Baik", no: "Tidak/Rusak" };
          h += '<div class="lpx"><p class="lpm"><b>' + HRN[new Date(x.tanggal + "T12:00:00").getDay()] + ", " + tglIndo(x.tanggal) + "</b> · shift " + esc(x.shift || "") + " · " + esc(x.petugas || "") + " · " + esc(x.ringkasan || "") + (v ? ' · <span class="' + (v.status === "Disetujui" ? "cok" : "cwr") + '">' + esc(v.status) + " (" + esc(v.nama) + ")</span>" : ' · <span class="cwr">belum diverifikasi</span>') + "</p>" +
            '<table class="lpt lpb"><tr><th>No</th><th>Butir pekerjaan</th><th>Hasil</th><th>Keterangan</th></tr>' +
            f.a.map(function (t, i) { var hv = (I2.a || {})[i] || "", ft = fo["p" + i] || [];
              return "<tr><td>" + (f.no ? f.no[i] : i + 1) + '</td><td class="l">' + esc(t) + '</td><td class="' + (hv === "no" ? "cno" : "cok") + '">' + (lb[hv] || "–") + '</td><td class="l">' + esc(((I2.ak || {})[i]) || "") + "</td></tr>"; }).join("") + "</table>";
          var lain = Object.keys(fo);
          if (foto && lain.length) h += '<div class="lpfl">' + lain.map(function (k) { return fo[k].map(function (z) { return '<figure><img data-fid="' + esc(z.id) + '" alt=""><figcaption>' + esc(slotNama(k, f)) + "</figcaption></figure>"; }).join(""); }).join("") + "</div>";
          if (x.temuan) h += '<p class="lptem"><b>Temuan:</b> ' + esc(x.temuan).replace(/\n/g, "<br>") + "</p>";
          if (I2.catatan) h += '<p class="lptem"><b>Catatan:</b> ' + esc(I2.catatan) + "</p>";
          h += "</div>"; });
        h += "</div>"; });
      h += '<p class="lpnote" style="margin-top:14px">Dibuat dari aplikasi OPS Bakula pada ' + tglIndo(isoTgl(new Date())) + ". Foto asli tersimpan di Google Drive BPAM; setiap tanggal 3 laporan bulan sebelumnya dibuat otomatis (Word + PDF); foto asli disimpan 6 bulan, lalu dibuang dari Drive.</p>" +
        '<div class="lpttd"><div>Mengetahui,<br>Kepala Seksi Distribusi<span class="lpsp"></span><b><u>WAHIDAH, S.A.P.</u></b><br>NIP. 19770105 199703 2 002</div><div>Banjarbaru, ' + tglIndo(isoTgl(new Date())) + '<br>Koordinator Transmisi Air Baku<span class="lpsp"></span><b><u>BOBI YANUAR, S.T.</u></b><br>&nbsp;</div></div></div>';
      out.innerHTML = h;
      if (foto) { var ims = [].slice.call(out.querySelectorAll("img[data-fid]")), jalan = 0, ambilF = function () { while (jalan < 3 && ims.length) { var im = ims.shift(); jalan++;
          panggil({ aksi: "lihat_foto", idFoto: im.dataset.fid }).then(function (q) { if (q.ok) this.src = "data:" + (q.mime || "image/jpeg") + ";base64," + q.b64; else this.alt = q.err; }.bind(im)).catch(function () {}).then(function () { jalan--; ambilF(); }); } };
        ambilF(); }
    }).catch(function () { out.innerHTML = '<div class="note er">Perlu internet untuk menyusun laporan.</div>'; });
  }
  function sopCetak(f, x) {
    var I2 = x.isi || {}, lbl = f.t === "k" ? [["ok", "Sudah"], ["no", "Belum"]] : f.t === "r" ? [["ok", "Ya / Baik"], ["no", "Tidak / Rusak"]] : f.t === "m" ? [["ok", "Baik"], ["nm", "Normal"], ["no", "Rusak"]] : f.t === "d" ? [["ok", "Ya"], ["no", "Tdk"]] : [["ok", "Selesai"], ["no", "Belum/Tunda"]];
    var cb = function (v, i) { if (f.bk && f.bk.indexOf(i) >= 0) return [["ok", "Dikerjakan"], ["nm", "Tidak perlu"]].map(function (o) { return (v === o[0] ? "☑" : "☐") + " " + o[1]; }).join("<br>"); return lbl.map(function (o) { return (v === o[0] ? "☑" : "☐") + " " + o[1]; }).join("<br>"); };
    var tbl = function (judul, kol, rows, lebar) { lebar = lebar || [7, 45, 20, 28]; return (judul ? '<p class="fmsub">' + judul + "</p>" : "") + '<table class="fmt fms"><colgroup>' + lebar.map(function (w) { return '<col style="width:' + w + '%">'; }).join("") + "</colgroup><tr>" + kol.map(function (c) { return "<th>" + c + "</th>"; }).join("") + "</tr>" + rows + "</table>"; };
    var rowsA = function (pre, items) { return items.map(function (t, i) { return "<tr><td>" + (pre === "a" && f.no ? f.no[i] : i + 1) + '</td><td class="l">' + esc(t) + "</td><td class=\"l\">" + cb((I2[pre] || {})[i], i) + '</td><td class="l">' + esc(((I2[pre + "k"] || {})[i]) || "") + "</td></tr>"; }).join(""); };
    var hari = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"][new Date(x.tanggal + "T00:00:00").getDay()];
    var body = '<div class="fmhd"><div><small>FORMULIR · BLU Balai Pengelolaan Air Minum Banjarbakula Provinsi Kalimantan Selatan</small><b>' + esc(f.j.toUpperCase()) + '</b></div><div class="fmno">' + (f.t === "k" ? "Jadwal Kebersihan Harian<br>Kode aplikasi : " + f.k.replace("FM.08-", "") + "<br>(lembar internal, bukan FM POS)" : "No.Dok. : " + (f.kd || f.k) + "<br>Edisi : 1 · Revisi : 0<br>Tanggal : 04 September 2026") + "</div></div>" +
      '<table class="fmmeta"><tr><td>Hari/Tanggal</td><td>: ' + hari + ", " + tglIndo(x.tanggal) + "</td><td>Lokasi</td><td>: " + esc(x.lokasi || f.lok) + "</td></tr><tr><td>Waktu Shift</td><td>: " + esc(x.shift || "") + "</td><td>Petugas</td><td>: " + esc(x.petugas) + "</td></tr>" + (f.t === "d" ? "<tr><td>Klasifikasi</td><td colspan=3>: " + esc(I2.klas || "") + "</td></tr>" : "") + "</table>";
    if (f.t === "k") body += tbl("", ["No", "Deskripsi Tugas Kebersihan", "Dilaksanakan", "Keterangan"], rowsA("a", f.a)) + '<p style="font-size:10px;margin:4px 0 0">Butir berkala (3.x) yang dikerjakan tercatat dengan hari/tanggal form ini. Jadwal rutin kebersihan menjadi bahan pertimbangan kinerja karyawan.</p>';
    if (f.t === "r") body += tbl("", ["No", "Objek / Lokasi Pemeriksaan & Pembersihan", "Kondisi / Dilaksanakan", "Keterangan / Catatan Temuan"], rowsA("a", f.a));
    if (f.t === "m") body += tbl("", ["No", "Objek / Lokasi Pemeriksaan", "Kondisi (Baik / Rusak / Normal)", "Keterangan (nilai alat ukur)"], rowsA("a", f.a));
    if (f.t === "b") {
      body += tbl("A. Formulir Isian (FI) Pemeliharaan Berkala", ["No", "Objek Pemeliharaan Berkala", "Status Pelaksanaan", "Keterangan / Hasil"], rowsA("a", f.a));
      body += tbl("B. Formulir Isian (FI) Identifikasi & Laporan Tingkat Kerusakan", ["Objek Kerusakan", "Identifikasi Kerusakan", "Tingkat (Ringan/Sedang/Berat)", "Usulan Perbaikan"], f.b.map(function (o, i) { var y = (I2.b || {})[i] || {}; return '<tr><td class="l">' + esc(o) + '</td><td class="l">' + esc(y.ada ? y.id || "" : "–") + "</td><td>" + esc(y.ada ? y.tk || "" : "") + '</td><td class="l">' + esc(y.ada ? y.us || "" : "") + "</td></tr>"; }).join(""), [25, 31, 16, 28]);
      var C = (I2.c || []); while (C.length < 3) C.push({});
      body += tbl("C. Formulir Isian (FI) Permintaan Barang / Material", ["No", esc(f.c), "Jumlah/Volume", "Keterangan / Urgensi"], C.map(function (y, i) { return "<tr><td>" + (i + 1) + '</td><td class="l">' + esc(y.n || "") + "</td><td>" + esc(y.j || "") + '</td><td class="l">' + esc(y.u || "") + "</td></tr>"; }).join(""));
    }
    if (f.t === "d") {
      body += tbl("A. Monitoring Persiapan & Koordinasi Darurat Air Baku", ["No", "Langkah Persiapan & Koordinasi", "Status / Pelaksanaan", "Keterangan / Catatan"], rowsA("a", f.a));
      body += tbl("B. Formulir Isian (FI) Identifikasi Penyebab & Dampak Gangguan Air Baku", ["No", "Aspek Identifikasi Gangguan", "Analisa Penyebab / Dampak Faktual", "Status"], f.b.map(function (t, i) { var y = (I2.b || {})[i] || {}; return "<tr><td>" + (i + 1) + '</td><td class="l">' + esc(t) + '</td><td class="l">' + esc(y.an || "") + "</td><td>" + (y.sel ? "☑" : "☐") + " Selesai</td></tr>"; }).join(""));
      body += tbl("C. Monitoring Tindakan Tanggap Darurat dan Perbaikan", ["No", "Langkah Tanggap Darurat & Perbaikan Fisik", "Status Pelaksanaan", "Keterangan / Instansi Terkait"], rowsA("c2", f.c));
    }
    if ((I2.foto || []).length) body += '<p class="fmsub">Dokumentasi foto</p><div class="fdok">' + I2.foto.map(function (z) { var w = new Date(z.w || 0);
      return '<figure><img data-fid="' + esc(z.id) + '" alt="' + esc(slotNama(z.s, f)) + '" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><figcaption><b>' + esc(slotNama(z.s, f) + (/^p\d+$/.test(z.s) ? " · " + (f.a[+z.s.slice(1)] || "").slice(0, 60) : "")) + "</b> · " + dua(w.getHours()) + "." + dua(w.getMinutes()) +
        (z.lat ? " · " + z.lat + ", " + z.lon : " · tanpa GPS") + (z.gal ? " · dari galeri" : "") + "</figcaption></figure>"; }).join("") + "</div>";
    if (I2.catatan) body += '<p class="fmsub">Catatan khusus / temuan</p><p style="font-size:11.5px;margin:2px 0 6px">' + esc(I2.catatan) + "</p>";
    var vv = VSOP[kunciSop(x)];
    body += '<div class="fmttd"><div><b>Mengetahui,</b><p>' + esc(f.tahu) + "</p>" + (vv ? "<p>" + esc(vv.nama) + ' <span class="' + (vv.status === "Disetujui" ? "ok" : "wr") + '">' + esc(vv.status) + "</span></p>" + (vv.catatan ? "<p><small>" + esc(vv.catatan) + "</small></p>" : "") : '<p class="kosong">(menunggu verifikasi koordinator)</p>') + '</div><div><b>Dibuat oleh,</b><p>' + esc(f.oleh) + "</p><p>" + esc(x.petugas) + ' <span class="ok">✓ via aplikasi ' + esc(x.waktu || "") + "</span></p></div></div>";
    var setuju = bolehVerif() && !vv ? '<div class="card noprint"><h3>' + I.check + ' Verifikasi koordinator</h3>' + (x.temuan ? '<div class="note wr" style="white-space:pre-line">' + esc(x.temuan) + "</div>" : "") +
      '<div class="sop-seg" id="vsSt"><button type="button" class="on" data-v="Disetujui">Disetujui</button><button type="button" data-v="Perlu perbaikan">Perlu perbaikan</button></div>' +
      '<label class="f" style="margin-top:10px">Catatan / instruksi tindak lanjut<textarea id="vsCat" placeholder="mis. jadwalkan penggantian aki minggu ini"></textarea></label><button class="btn" id="vsKirim" style="margin-top:10px">Simpan verifikasi</button></div>' : "";
    app.innerHTML = '<button class="back noprint" data-sop="' + f.k + '">‹ ' + f.k.replace("FM.08-", "") + '</button><div class="row noprint" style="margin:6px 0 10px"><button class="btn sec" data-act="fhCetak">Cetak / simpan PDF</button></div>' + setuju + '<div class="fm">' + body + "</div>";
    window.scrollTo(0, 0);
    app.querySelectorAll("img[data-fid]").forEach(function (im) { panggil({ aksi: "lihat_foto", idFoto: im.dataset.fid }).then(function (j) { if (j.ok) im.src = "data:" + (j.mime || "image/jpeg") + ";base64," + j.b64; else im.alt = j.err; }).catch(function () { im.alt = "Foto perlu internet"; }); });
    if (setuju) {
      $("#vsSt").querySelectorAll("button").forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); $("#vsSt").querySelectorAll("button").forEach(function (y) { y.classList.toggle("on", y === b); }); }; });
      $("#vsKirim").onclick = function () {
        var st = $("#vsSt .on").dataset.v, cat = $("#vsCat").value.trim();
        if (st === "Perlu perbaikan" && cat.length < 5) { toast("Tulis instruksi perbaikannya"); return; }
        this.disabled = true;
        kirim({ aksi: "verifikasi", data: { tanggal: x.tanggal, unit: kunciSop(x), status: st, catatan: cat } }, "Verifikasi " + f.k).then(function (j) {
          if (!j.ok) { toast("Ditolak: " + j.err, 5000); return; }
          VSOP[kunciSop(x)] = { nama: (ambil("ops_akun", null) || {}).nama, status: st, catatan: cat }; toast("Verifikasi tersimpan"); sopCetak(f, x);
        });
      };
    }
  }

  // ---------- promosi GeoSPAM ----------
  var GEOSPAM = "https://geospambakula.netlify.app/";
  // logo transparan: versi teks putih untuk tema gelap, warna asli untuk tema terang
  function lgTema(n, alt, cls) { cls = cls ? cls + " " : ""; return '<img src="' + n + '-gelap.png" alt="' + alt + '" class="' + cls + 'lt-g"><img src="' + n + '-terang.png" alt="" aria-hidden="true" class="' + cls + 'lt-t">'; }
  function duoLogo() { // logo OPS Bakula berdampingan dengan RPAM, GeoSPAM, dan Bakula Water
    return '<div class="duo"><span class="dl">' + lgTema("ops-bakula-logo", "OPS Bakula") + '</span><i></i><span class="dl">' + lgTema("rpam-logo", "RPAM BPAM Banjarbakula") + '</span><i></i><a href="' + GEOSPAM + '" target="_blank" rel="noopener"><img src="geospam-logo-kecil.png" alt="GeoSPAM Bakula"></a><i></i><a class="dl" href="/amdk/" title="QC Bakula Water"><img src="bakula-water-logo.png" alt="Bakula Water"></a></div>'; }
  function promoHtml() {
    return '<a class="promo" href="' + GEOSPAM + '" target="_blank" rel="noopener">' +
      '<img class="shot" src="geospam_promo.jpg" alt="Tampilan GeoSPAM Bakula" loading="lazy">' +
      '<span class="pt"><img src="/GeoSPAM_Bakula_logo.png" alt="GeoSPAM Bakula" class="lg">' +
      '<span><b>Pantau jaringan di GeoSPAM Bakula</b><small>Peta pipa, muka air bendung, debit live, dan peringatan dalam satu layar. Data logsheet Anda ikut dianalisa di sana.</small></span>' +
      '<span class="go">Buka peta ›</span></span></a>';
  }

  // ---------- analisa harian: korelasi logsheet dengan data server ----------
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
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>Analisa Logsheet</h2>' +
      '<div class="card"><div class="grid"><label class="f">Unit<select id="aUnit"><option value="intake"' + (A.unit === "intake" ? " selected" : "") + '>Intake</option><option value="bgt"' + (A.unit === "bgt" ? " selected" : "") + '>BGT 1</option></select></label>' +
      '<label class="f">Tanggal laporan<input type="date" id="aTgl" value="' + A.tanggal + '"></label></div>' +
      '<button class="btn" data-act="anlMuat" style="margin-top:10px">Tampilkan analisa</button>' +
      '<p class="muted" style="margin-top:8px">Logsheet operator dicocokkan dengan flowmeter DN900 & Pematang (logger Onpoint, cadangan bot Telegram) dan AWLR bendung untuk hari laporan yang dipilih, dibandingkan dengan 6 hari sebelumnya.</p></div>' +
      '<div id="anlOut"></div>' + promoHtml();
  }
  function muatAnalisa() {
    A.unit = $("#aUnit").value; A.tanggal = $("#aTgl").value; simpan("ops_anl", A);
    var out = $("#anlOut"); out.innerHTML = '<div class="card"><p class="muted">Memuat logsheet dan data server…</p></div>';
    if (!adaSinyal()) { out.innerHTML = '<div class="note er">Analisa perlu internet.</div>'; return; }
    var Uu = UNITS[A.unit], t0 = tglTambah(A.tanggal, -6), t1 = tglTambah(A.tanggal, 1);
    var pLog = panggil({ aksi: "data_harian", unit: A.unit, tanggal: A.tanggal, hari: 7 });
    var pOp = opGet("mode=range&from=" + t0 + "&to=" + t1).catch(function () { return null; })
      .then(function (j) { return teleRows().then(function (tr) {   // Onpoint utama; jam yang belum ada di Onpoint ditambal laporan Telegram
        if (!(j && j.rows && j.rows.length)) return { rows: tr, tele: 1 };
        var akhir = {}; j.rows.forEach(function (r) { akhir[r[1]] = Math.max(akhir[r[1]] || 0, r[0]); });
        var tambal = tr.filter(function (r) { return r[0] > (akhir[r[1]] || 0) + 20 * 6e4; });
        if (tambal.length) { j.rows = j.rows.concat(tambal); j.tele = 1; } return j; }); });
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
      var hzOn = r ? rata(r.pompa.filter(function (p) { return p.st === "ON" && p.hz !== ""; }).map(function (p) { return Number(p.hz); })) : null;
      var kw = r && r.v !== "" && r.a !== "" && r.cos !== "" ? Math.sqrt(3) * Number(r.v) * Number(r.a) * Number(r.cos) / 1000 : null;
      H.push({ jam: jam, t: t, r: r, Q: Q, dn: dn, pm: pm, on: on, arus: arus, kw: kw, hz: hzOn, aw: srv("awlr", t),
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
    var nPas = isi.filter(function (h) { return h.on != null && h.Q != null; }).length;
    return { tgl: tgl, H: H, nIsi: isi.length, nPas: nPas, nSrv: qq.length, pompa: pomp, Qrata: rata(qq.map(function (h) { return h.Q; })), perPompa: rata(per),
      onRata: rata(isi.map(function (h) { return h.on; })), kwRata: pw, kwh: pw != null ? pw * 24 : null, vol: vol, sek: pw != null && vol ? pw * 24 / vol : null,
      kwhMeter: st.length >= 2 ? (st[st.length - 1] - st[0]) * (Number(faktor) || 1) : null,
      rOn: pearson(isi.map(function (h) { return h.on; }), isi.map(function (h) { return h.Q; })),
      rArus: pearson(isi.map(function (h) { return h.arus; }), isi.map(function (h) { return h.Q; })),
      hzRata: rata(isi.map(function (h) { return h.hz; })), rHz: pearson(isi.map(function (h) { return h.hz; }), isi.map(function (h) { return h.Q; })),
      rAw: pearson(H.map(function (h) { return h.aw; }), H.map(function (h) { return h.on > 0 && h.Q != null ? h.Q / h.on : null; })),
      rLvl: pearson(H.map(function (h) { return h.lvl; }), H.map(function (h) { return h.Q; })),
      aw: rata(H.map(function (h) { return h.aw; })),
      lvl0: (isi.find(function (h) { return h.lvl != null; }) || {}).lvl, lvl1: (isi.slice().reverse().find(function (h) { return h.lvl != null; }) || {}).lvl,
      selisihMan: rata(isi.filter(function (h) { return h.man != null && h.Q != null; }).map(function (h) { return h.man - (Uu.kode === "intake" ? h.dn : h.pm); })) };
  }
  function grafik(D, Uu) {
    var W = 320, Hh = 120, maxQ = Math.max.apply(null, D.H.map(function (h) { return h.Q || 0; }).concat([1])) * 1.1, bw = W / 24;
    var bars = D.H.map(function (h, i) { if (h.on == null) return '<rect x="' + (i * bw + 1) + '" y="' + (Hh - 4) + '" width="' + (bw - 2) + '" height="4" class="gq1"/>';
      var bh = h.on / Uu.np * (Hh - 20); return '<rect x="' + (i * bw + 1) + '" y="' + (Hh - bh) + '" width="' + (bw - 2) + '" height="' + bh + '" class="gq2"/>'; }).join("");
    var pts = D.H.map(function (h, i) { return h.Q == null ? null : [(i + 0.5) * bw, Hh - h.Q / maxQ * (Hh - 10)]; });
    var d = "", nyala = false; pts.forEach(function (p) { if (!p) { nyala = false; return; } d += (nyala ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1); nyala = true; });
    var lab = [0, 6, 12, 18, 23].map(function (i) { return '<text x="' + ((i + 0.5) * bw) + '" y="' + (Hh + 12) + '" font-size="9" text-anchor="middle" class="gq3">' + dua(D.H[i].jam) + "</text>"; }).join("");
    return '<svg viewBox="0 0 ' + W + " " + (Hh + 16) + '" style="width:100%;height:auto;display:block">' + bars + '<path d="' + d + '" fill="none" class="gq4" stroke-width="2"/>' + lab + "</svg>" +
      '<div class="muted" style="font-size:11px"><span style="display:inline-block;width:10px;height:10px;background:var(--g2);margin-right:4px"></span>jumlah pompa ON (logsheet) · <span style="color:var(--g4);font-weight:700">—</span> ' +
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
    if (D.rOn != null) (Math.abs(D.rOn) >= 0.4 || D.onRata === Math.round(D.onRata) ? ok : warn)("Korelasi jumlah pompa ON dengan debit: r = " + f1(D.rOn, 2) + " (" + kataR(D.rOn) + ", " + D.nPas + " jam)" +
      (Math.abs(D.rOn) < 0.4 ? ". Perubahan pompa tidak terlihat di debit; cek jam pergantian pompa atau keandalan pencatatan." : "."));
    if (D.rHz != null) ok("Frekuensi pompa (VFD) rata-rata " + f1(D.hzRata, 1) + " Hz; hubungan frekuensi dengan debit r = " + f1(D.rHz, 2) + " (" + kataR(D.rHz) + ")" + (D.rHz >= 0.4 ? ". Perubahan Hz atas permintaan Produksi tampak pada debit." : ". Perubahan Hz belum terlihat jelas pada debit; pastikan Hz tiap pompa dicatat setiap jam."));
    var sRef = ref(function (h) { return h.sek; });
    if (D.sek != null) (sRef && D.sek > sRef * 1.1 ? warn : ok)("Energi spesifik ±" + f1(D.sek, 3) + " kWh/m³ (dari daya panel)" + (sRef ? ", biasanya " + f1(sRef, 3) + " kWh/m³" : "") + (sRef && D.sek > sRef * 1.1 ? ". Boros energi: periksa efisiensi pompa dan cos φ." : "."));
    if (Uu.kode === "intake" && D.aw != null) ok("Muka air bendung rata-rata " + f1(D.aw, 2) + " m; hubungan dengan debit per pompa r = " + f1(D.rAw, 2) + " (" + kataR(D.rAw) + ").");
    if (Uu.kode === "bgt" && D.lvl0 != null) ok("Level reservoir " + f1(D.lvl0) + " → " + f1(D.lvl1) + (D.rLvl != null ? "; hubungan level dengan debit Pematang r = " + f1(D.rLvl, 2) + " (" + kataR(D.rLvl) + ")" : "") + ".");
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
      '<div class="card"><h3>Tren 7 hari</h3>' + tren + '<p class="muted" style="margin-top:6px">Debit dari flowmeter (logger Onpoint; cadangan bot Telegram per jam)' + (Uu.kode === "intake" ? " ditambah estimasi prased ±" + PRASED + " L/dtk (belum ada flowmeter)" : "") +
      ". Energi dihitung dari tegangan × arus × cos φ panel utama; volume dari debit rata-rata. Angka ini estimasi untuk pemantauan, bukan angka resmi.</p></div>";
  }

  // ---------- bagikan laporan logsheet ke grup WhatsApp (format yang sudah biasa dipakai operator) ----------
  function lamaOn(Uu, data, i) { // jam ON berturut-turut pompa i sampai jam laporan, dari logsheet server
    return panggil({ aksi: "data_harian", unit: Uu.kode, tanggal: data.tanggal, hari: 2 }).then(function (j) {
      var R = ((j && j.baris) || []).slice(); var k0 = kunci(data.tanggal, Number(data.jam));
      R = R.filter(function (r) { return kunci(r.tanggal, Number(r.jam)) < k0; }).sort(function (a, b) { return kunci(b.tanggal, Number(b.jam)) - kunci(a.tanggal, Number(a.jam)); });
      var n = 1, kPrev = k0; for (var x = 0; x < R.length; x++) { var kr = kunci(R[x].tanggal, Number(R[x].jam)); if (kPrev - kr !== 1 || !R[x].pompa[i] || R[x].pompa[i].st !== "ON") break; n++; kPrev = kr; }
      return n; }).catch(function () { return null; });
  }
  function teksWA(Uu, d, lama) {
    var akun = ambil("ops_akun", null) || {}, on = [];
    d.pompa.forEach(function (p, i) { if (p.st === "ON") on.push(i); });
    var nmU = Uu.kode === "bgt" ? "BGT 1" : Uu.kode === "darurat" ? "INTAKE DARURAT" : "INTAKE MANDI KAPAU", L = [nmU, "", "Jam " + dua(Number(d.jam)) + ".00", "", "Op. " + panggilan(akun.nama), "", "Status pompa"];
    if (!on.length) L.push("Pompa yang jalan : tidak ada");
    on.forEach(function (i, k) { var p = d.pompa[i];
      if (on.length > 1) L.push("", "Pompa No. " + (i + 1)); else L.push("Pompa yang jalan : No. " + (i + 1));
      if (lama && lama[k] != null) L.push("Lama operasi Pompa : " + lama[k] + " Jam");
      L.push("Arus Pompa : " + (p.a !== "" ? p.a + "A" : "–"), "Tegangan Pompa : " + (p.v !== "" ? p.v + "V" : "–"), "Tekanan / Hz : " + (p.tek !== "" ? String(p.tek).replace(".", ".") + " bar" : "–") + " / " + (p.hz !== "" ? p.hz + " Hz" : "–")); });
    d.pompa.forEach(function (p, i) { if (p.st === "RUSAK" || p.st === "STANDBY") L.push("Pompa No. " + (i + 1) + " : " + p.st); });
    L.push("Cosphi : " + (d.cos !== "" ? d.cos : "–"), "");
    if (Uu.kode === "bgt") { if (d.level !== "") L.push("Level air baku : " + d.level + (/%$/.test(String(d.level)) ? "" : "%")); if (d.debit !== "" && d.debit != null) L.push("Debit Pematang : " + Math.round(d.debit) + " L/dtk"); }
    else { if (d.tekJar !== "") L.push("Tekanan jaringan : " + d.tekJar + " bar"); if (d.debit !== "" && d.debit != null) L.push("Debit keluar intake (est.) : " + Math.round(d.debit) + " L/dtk"); }
    L.push("Trouble : " + (d.catatan || ""), "", "Terima Kasih", "", "(dikirim dari aplikasi OPS Bakula)");
    return L.join("\n");
  }
  function bagikanTeks(t) {
    if (navigator.share) { navigator.share({ text: t }).catch(function () {}); return; }
    window.open("https://wa.me/?text=" + encodeURIComponent(t), "_blank", "noopener");
  }
  function tawarWA(Uu, d) {
    var on = []; d.pompa.forEach(function (p, i) { if (p.st === "ON") on.push(i); });
    Promise.all(on.map(function (i) { return navigator.onLine ? lamaOn(Uu, d, i) : Promise.resolve(null); })).then(function (lama) {
      var t = teksWA(Uu, d, lama);
      sheet('<h2>Bagikan ke grup WA?</h2><p class="muted">Laporan jam ' + dua(Number(d.jam)) + '.00 dalam format yang biasa dikirim ke grup ' + (Uu.kode === "bgt" ? "BGT 1" : "Intake") + '. Tidak perlu ketik ulang.</p><pre class="wapre">' + esc(t) + '</pre>' +
        '<div class="row" style="margin-top:10px"><button class="btn sec" id="waNanti">Nanti</button><button class="btn" id="waKirim">Bagikan ke WhatsApp</button></div>' +
        '<label class="chk" style="margin-top:10px;font-size:13px"><input type="checkbox" id="waStop"> Jangan tawarkan lagi (bisa diaktifkan di Akun saya)</label>');
      $("#waKirim").onclick = function () { if ($("#waStop").checked) simpan("ops_tanya_wa", false); tutupSheet(); bagikanTeks(t); };
      $("#waNanti").onclick = function () { if ($("#waStop").checked) simpan("ops_tanya_wa", false); tutupSheet(); };
    });
  }
  // ---------- akun saya: ganti PIN sendiri ----------
  function akunSaya() {
    var akun = ambil("ops_akun", null) || {};
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>Akun saya</h2>' +
      '<div class="card"><div class="pkv"><span>Nama</span><b>' + esc(akun.nama) + "</b><span>Peran</span><b>" + esc(akun.peran || "Operator") + "</b><span>Lokasi</span><b>" + esc(akun.lokasi || "–") + "</b></div></div>" +
      '<div class="card"><h3>' + I.kunci + ' Ganti PIN</h3><p class="muted" style="margin:-4px 0 10px">PIN 4–8 angka. Hindari angka sama atau berurutan (1111, 1234) dan tanggal lahir. Jangan beri tahu PIN ke orang lain.</p>' +
      '<div class="grid"><label class="f" style="grid-column:1/-1">PIN sekarang<input id="pLama" type="password" inputmode="numeric" autocomplete="current-password" maxlength="8"></label>' +
      '<label class="f">PIN baru<input id="pBaru" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8"></label><label class="f">Ulangi PIN baru<input id="pUlang" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8"></label></div>' +
      '<button class="btn" id="pSimpan" style="margin-top:12px">Simpan PIN baru</button></div>' +
      '<div class="card"><h3>' + I.info + ' Lainnya</h3><div class="rlist">' + rtile("petunjuk", I.info, "Petunjuk penggunaan", "Cara memakai aplikasi langkah demi langkah", "c2") +
      rtile("unduh", I.unduh, "Pasang aplikasi di HP", "Android & iPhone", "c1") + "</div>" +
      '<label class="chk" style="margin-top:12px"><input type="checkbox" id="waTanya"' + (ambil("ops_tanya_wa", true) ? " checked" : "") + "> Tawarkan bagikan laporan ke grup WA setiap selesai kirim logsheet</label></div>" +
      '<div class="foot"><button class="btn sec sm" data-act="keluar">Keluar dari akun</button></div>';
    window.scrollTo(0, 0);
    $("#waTanya").onchange = function () { simpan("ops_tanya_wa", this.checked); };
    $("#pSimpan").onclick = function () {
      var lama = $("#pLama").value.trim(), baru = $("#pBaru").value.trim(), ul = $("#pUlang").value.trim(), b = this;
      if (PRT) { toast("Mode pratinjau: tidak bisa mengganti PIN", 3500); return; }
      if (bacaSaja()) { toast("Akun baca saja: PIN diatur oleh pengawas", 3500); return; }
      if (lama !== String(akun.pin)) { toast("PIN sekarang salah", 3000); return; }
      if (!/^\d{4,8}$/.test(baru)) { toast("PIN baru harus 4–8 angka", 3000); return; }
      if (baru !== ul) { toast("Ulangan PIN baru tidak sama", 3000); return; }
      if (!adaSinyal()) { toast("Ganti PIN perlu internet", 3000); return; }
      b.disabled = true; b.textContent = "Menyimpan…";
      panggil({ aksi: "ganti_pin", pinBaru: baru }).then(function (j) {
        b.disabled = false; b.textContent = "Simpan PIN baru";
        if (!j.ok) { toast(/Aksi tidak dikenal/.test(j.err || "") ? "Fitur ganti PIN belum aktif di server. Hubungi koordinator." : "Gagal: " + j.err, 5000); return; }
        var a0 = ambil0("ops_akun", {}); a0.pin = baru; simpan("ops_akun", a0); gantiPinAntrean(lama, baru); ["pLama", "pBaru", "pUlang"].forEach(function (k) { $("#" + k).value = ""; });
        sheet('<h2>PIN berhasil diganti</h2><p class="muted">Gunakan PIN baru saat masuk berikutnya. Kalau lupa PIN, minta koordinator mengatur ulang.</p><button class="btn" onclick="document.getElementById(\'ov\').click()">Oke</button>');
      }).catch(function () { b.disabled = false; b.textContent = "Simpan PIN baru"; toast("Gagal menghubungi server", 4000); });
    };
  }
  // ---------- petunjuk penggunaan ----------
  var BANTU = [
    ["Masuk & akun", ["Masuk dengan PIN dari koordinator. Setelah itu aplikasi tetap masuk sampai Anda menekan Keluar.", "Ganti PIN sendiri lewat tombol profil (pojok kanan atas) › Akun saya › Ganti PIN.", "Lupa PIN? Minta koordinator mengatur ulang di sheet Akun_Operator."]],
    ["Beranda & agenda", ["Kartu paling atas menunjukkan apakah Anda sedang bertugas dan shift berikutnya.", "Kartu “Tugas Anda” berisi urutan pekerjaan per jam. Label biru “Giliran Anda” = Anda yang mengerjakan dan mengisi form; abu-abu “Giliran (nama)” = giliran rekan, Anda cadangan; kuning = bersama koordinator; oranye = Anda jaga pos.", "Kartu “Siapa bertugas” menampilkan petugas Intake, BGT 1, dan M&E pada shift sekarang dan dua shift berikutnya.", "Ketuk baris agenda untuk langsung membuka logsheet atau form-nya."]],
    ["Logsheet per jam", ["Isi tepat pada jam bulat sesuai form kertas (Intake mulai 07.00, BGT 1 dan IPA mulai 08.00).", "Pilih status tiap pompa (ON/OFF/STANDBY/RUSAK); kolom pompa ON wajib diisi.", "Debit Intake dan Pematang terisi otomatis dari flowmeter; jangan diketik.", "Kalau muncul peringatan kuning, periksa angkanya lagi. Bila memang benar, tulis alasannya di catatan.", "Jam yang sudah terisi berwarna; jam yang sudah dikirim tidak bisa dikirim ulang (minta koreksi ke koordinator)."]],
    ["Logsheet IPA (Produksi)", ["Satu isian per jam menggantikan dua lembar: Laporan Harian Operasional (PRO-01) dan Monitoring Harian (PRO-13).", "Isi stan flowmeter dan setelan pompa PAC untuk WTP 250 dan WTP 500. Debit terisi otomatis dari logger bila tersedia; ganti bila angka di alat berbeda.", "Pilih kondisi koagulasi, flokulasi, sedimentasi, dan filtrasi setelah melihat langsung di bak. Bila tidak normal, aplikasi menampilkan langkah dari SOP dan catatan wajib diisi.", "IPA yang berhenti cukup dipilih Berhenti; kolom lain tidak perlu diisi."]],
    ["Form SOP & foto bukti", ["Buka Form SOP: tab Harian, Mingguan, Bulanan, Insidental. Status: Kerjakan, Terjadwal, Terlewat, Sudah.", "Ikuti “Panduan kerja” di atas form (kapan, siapa, langkah).", "Untuk pembersihan, ambil foto SEBELUM dan SESUDAH langsung dari kamera di lokasi. Pekerjaan berkala cukup foto hasil. Kalau ada yang rusak, tambah foto temuan.", "Foto otomatis diberi cap nama, jam, dan GPS. Nyalakan lokasi (GPS) di HP.", "Pilih Ya/Baik atau Tidak/Rusak untuk setiap butir; kalau Tidak/Rusak, tulis keterangannya."]],
    ["Genset & kejadian", ["Isi logsheet Genset hanya saat genset jalan (PLN padam, uji beban, pemanasan).", "Lapor Kejadian untuk trip pompa, PLN padam, kebocoran, atau gangguan lain, segera setelah aman. Telepon koordinator dulu bila mendesak."]],
    ["Tanpa sinyal", ["Aplikasi tetap bisa diisi tanpa sinyal. Kiriman (termasuk foto) disimpan di HP dan terkirim otomatis saat sinyal kembali.", "Jumlah kiriman yang menunggu tampil di beranda. Jangan menghapus data browser/aplikasi sebelum antrean terkirim."]],
    ["Daftar SOP & navigasi", ["Menu Daftar SOP berisi naskah POS dan diagram alur semua bagian BPAM (transmisi, produksi, M&E, laboratorium, tata usaha, distribusi); ketuk POS atau Alur untuk membaca.", "Untuk kembali ke layar sebelumnya: ketuk tombol ‹ di kiri atas, usap dari tepi kiri layar ke kanan, atau tekan tombol kembali di Android."]],
    ["Tampilan & pemasangan", ["Tombol bulan/matahari di kanan atas mengganti tampilan gelap/terang.", "Pasang aplikasi di layar utama HP agar terbuka seperti aplikasi biasa: Akun saya › Pasang aplikasi di HP."]],
    ["Koordinator & pengawas", ["Verifikasi: cek jam kosong per petugas, setujui logsheet dan form SOP, lihat foto bukti.", "Lihat sebagai operator: uji tampilan agenda tiap nama (baca saja).", "Hasil Pemeliharaan: rekap kepatuhan & analisa di WebGIS (tanpa nama petugas)."]]
  ];
  function petunjuk() {
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>Petunjuk penggunaan</h2><p class="muted" style="margin:-4px 0 12px">Ketuk judul untuk membuka. Untuk pertanyaan lain, hubungi koordinator.</p>' +
      BANTU.map(function (b, i) { return '<details class="card bantu"' + (i === 0 ? " open" : "") + "><summary>" + (i + 1) + ". " + esc(b[0]) + '</summary><ol class="plg">' + b[1].map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ol></details>"; }).join("") +
      '<button class="btn sec" data-act="mulaiBuka" style="margin-top:6px">Tampilkan lagi kartu “Mulai cepat” di Beranda</button>' +
      '<button class="btn sec" data-act="unduh" style="margin-top:6px">Pasang aplikasi di HP ›</button>';
    window.scrollTo(0, 0);
  }
  // ---------- pasang aplikasi (PWA) ----------
  var PASANG = null;
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); PASANG = e; });
  function terpasang() { return (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true; }
  function unduh() {
    if (PASANG) { PASANG.prompt(); PASANG.userChoice.then(function (r) { if (r.outcome === "accepted") toast("Aplikasi dipasang di layar utama", 3500); PASANG = null; }); return; }
    window.open("unduh.html", "_blank", "noopener");
  }
  // ---------- tema terang / gelap ----------
  var IKON_TEMA = { terang: '<svg viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>', gelap: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>' };
  function pakaiTema(t) { document.documentElement.setAttribute("data-tema", t); var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute("content", t === "terang" ? "#ffffff" : "#07111f");
    var b = $("#tema"); if (b) { b.innerHTML = IKON_TEMA[t]; b.title = t === "terang" ? "Ganti ke tampilan gelap" : "Ganti ke tampilan terang"; } }
  pakaiTema(document.documentElement.getAttribute("data-tema") || "gelap");
  if ($("#profil")) $("#profil").onclick = function () { if (ambil("ops_akun", null)) akunSaya(); else toast("Masuk dulu dengan PIN", 2500); };
  if ($("#tema")) $("#tema").onclick = function () { var t = document.documentElement.getAttribute("data-tema") === "terang" ? "gelap" : "terang"; try { localStorage.setItem("ops_tema", t); } catch (e) {} pakaiTema(t); toast(t === "terang" ? "Tampilan terang" : "Tampilan gelap", 1500); };

  // ---------- v7.12: notifikasi langsung di HP (Web Push) + lonceng di aplikasi ----------
  var NOTIF = null;
  function pushDukung() { return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window; }
  function iphoneBrowser() { return /iPhone|iPad|iPod/.test(navigator.userAgent) && !terpasang(); }
  function b64u(s) { var p = "=".repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
  function pushAktif() { var x = ambil("ops_push", null); return !!(x && pushDukung() && Notification.permission === "granted" && samaNama(x.nama, namaSaya())); }
  function pushKartu() {
    if (!ambil("ops_akun", null) || pushAktif()) return "";
    var koor = bolehVerif(), isi = koor ? "temuan baru, angka logsheet di luar batas, dan perintah kerja yang selesai" : "perintah kerja yang ditugaskan kepada Anda";
    if (iphoneBrowser()) return '<div class="note bl pshk"><b>Notifikasi di iPhone</b><small>Pasang OPS Bakula ke Layar Utama (Bagikan › Tambah ke Layar Utama), buka dari sana, lalu aktifkan notifikasi.</small></div>';
    if (!pushDukung()) return "";
    if (Notification.permission === "denied") return '<div class="note wr pshk"><b>Notifikasi diblokir</b><small>Izinkan notifikasi untuk situs ini di pengaturan Chrome, lalu buka aplikasi lagi.</small></div>';
    return '<button class="note bl serahb pshk" data-act="pushOn">' + I.info + "<span><b>Aktifkan notifikasi di HP ini</b><small>Dapat pemberitahuan " + isi + ', walau aplikasi tertutup.</small></span><span class="sa">›</span></button>';
  }
  function aktifkanPush(diam) {
    if (!pushDukung()) { if (!diam) toast(iphoneBrowser() ? "Di iPhone: pasang OPS Bakula ke Layar Utama dulu, lalu buka dari sana." : "HP/browser ini tidak mendukung notifikasi. Pakai Chrome.", 6000); return; }
    if (!adaSinyal()) { if (!diam) toast("Perlu sinyal untuk mengaktifkan notifikasi"); return; }
    var izin = Notification.permission === "granted" ? Promise.resolve("granted") : diam ? Promise.resolve(Notification.permission) : Notification.requestPermission();
    izin.then(function (z) {
      if (z !== "granted") { if (!diam) toast("Izin notifikasi tidak diberikan. Bisa diizinkan nanti dari pengaturan situs di Chrome.", 6000); throw null; }
      return Promise.all([navigator.serviceWorker.ready, panggil({ aksi: "push_kunci" })]);
    }).then(function (z) {
      var reg = z[0], k = z[1]; if (!k || !k.ok) throw new Error((k && k.err) || "server belum siap");
      var kunci = b64u(k.kunci);
      return reg.pushManager.getSubscription().then(function (s) {
        if (s && ambil("ops_push_kunci", "") !== k.kunci) return s.unsubscribe().then(function () { return null; });
        return s;
      }).then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: kunci }); })
        .then(function (sub) { simpan("ops_push_kunci", k.kunci); return sub; });
    }).then(function (sub) {
      return panggil({ aksi: "push_daftar", sub: JSON.parse(JSON.stringify(sub)) }).then(function (j) {
        if (!j.ok) throw new Error(j.err);
        simpan("ops_push", { endpoint: sub.endpoint, nama: namaSaya(), t: Date.now() });
        if (!diam) toast("Notifikasi aktif di HP ini", 3500);
        var e = $("#pushBox"); if (e) e.innerHTML = pushKartu();
      });
    }).catch(function (e) { if (e && !diam) toast("Gagal mengaktifkan notifikasi: " + (e.message || e), 6000); });
  }
  // lonceng: notifikasi terakhir untuk akun ini
  function notifBaru() { var t = ambil("ops_notif_lihat", 0) || 0; return NOTIF ? NOTIF.d.filter(function (n) { return n.t > t; }).length : 0; }
  function gambarLonceng() { var b = $("#lncN"); if (!b) return; var n = notifBaru(); b.textContent = n > 9 ? "9+" : n || ""; b.style.display = n ? "" : "none"; }
  function muatNotif(cb) {
    if (!ambil("ops_akun", null) || !adaSinyal() || muatNotif.jalan || (NOTIF && Date.now() - NOTIF.t < 12e4 && !cb)) return cb && cb();
    muatNotif.jalan = 1;
    panggil({ aksi: "notif_daftar" }).then(function (j) { muatNotif.jalan = 0; if (j.ok) { NOTIF = { t: Date.now(), d: j.daftar || [] }; gambarLonceng(); } if (cb) cb(); })
      .catch(function () { muatNotif.jalan = 0; if (cb) cb(); });
  }
  function waktuLalu(t) { var m = Math.round((Date.now() - t) / 6e4); return m < 1 ? "baru saja" : m < 60 ? m + " menit lalu" : m < 1440 ? Math.round(m / 60) + " jam lalu" : Math.round(m / 1440) + " hari lalu"; }
  function notifLayar() {
    var lihat = ambil("ops_notif_lihat", 0) || 0;
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>Notifikasi</h2>' +
      '<div id="pushBox">' + pushKartu() + "</div>" +
      (!NOTIF ? '<div class="card"><p class="muted" style="margin:0">Memuat…</p></div>' : !NOTIF.d.length ? '<div class="card"><p class="muted" style="margin:0">Belum ada notifikasi.</p></div>' :
        NOTIF.d.map(function (n) { return '<button class="card nti' + (n.t > lihat ? " baru" : "") + '" data-act="temuan"><b>' + esc(n.judul) + '</b><span>' + esc(n.isi) + '</span><small class="muted">' + waktuLalu(n.t) + "</small></button>"; }).join("")) +
      (pushAktif() ? '<button class="btn sec sm" style="margin-top:10px" id="pushUji">Kirim notifikasi uji ke HP ini</button>' : "");
    if ($("#pushUji")) $("#pushUji").onclick = function () { var b = this; b.disabled = true;
      panggil({ aksi: "push_uji" }).then(function (j) { b.disabled = false; toast(j.ok ? "Notifikasi uji dikirim. Cek bilah notifikasi HP." : j.err, 6000); }).catch(function () { b.disabled = false; toast("Tidak ada sinyal"); }); };
    if (NOTIF) { simpan("ops_notif_lihat", Date.now()); gambarLonceng(); }
    if (!NOTIF) muatNotif(function () { if (/Memuat…/.test(app.textContent)) notifLayar(); });
  }
  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", function (e) { if (e.data && e.data.buka === "temuan" && ambil("ops_akun", null)) { TEMUAN = null; NOTIF = null; temuan(); } });
  if ($("#lonceng")) $("#lonceng").onclick = function () { if (ambil("ops_akun", null)) notifLayar(); else toast("Masuk dulu dengan PIN", 2500); };

  // ---------- v7.13: menu bawah (Tugas · Logsheet · Temuan · Serah terima) ----------
  var NAV_IK = { home: '<svg viewBox="0 0 24 24"><path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>', log: '<svg viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/></svg>',
    tmn: '<svg viewBox="0 0 24 24"><path d="M12 9v4M12 17h.01M12 3 2 21h20z"/></svg>', srh: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10"/></svg>', ver: '<svg viewBox="0 0 24 24"><path d="m5 12 4 4 10-10"/></svg>', bel: '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/></svg>' };
  function navGambar(aktif) {
    var n = $("#navb"); if (!n) return; var akun = ambil("ops_akun", null); if (!akun) { n.innerHTML = ""; document.body.classList.remove("pnav"); return; }
    var koor = bolehVerif(), t = timSaya(), lg = t === "bgt" ? "bgt" : t === "pro" ? "ipa" : t === "me" || t === "dst" ? "sop" : "intake";
    var tb = TEMUAN && TEMUAN.d ? TEMUAN.d.filter(function (x) { return koor ? x.status === "Baru" : untukSaya(x); }).length : 0;
    var it = koor ? [["beranda", "home", "Beranda"], ["verif", "ver", "Verifikasi"], ["temuan", "tmn", "Temuan", tb], ["notif", "bel", "Notifikasi", notifBaru()]]
      : [["beranda", "home", "Tugas"], [lg, "log", lg === "sop" ? "Form SOP" : "Logsheet"], ["temuan", "tmn", "Temuan", tb], ["serah", "srh", "Serah terima"]];
    n.innerHTML = it.map(function (x) { return '<button type="button" data-nav="' + x[0] + '"' + (x[0] === aktif ? ' class="on" aria-current="page"' : "") + ">" + NAV_IK[x[1]] + (x[3] ? "<i>" + (x[3] > 9 ? "9+" : x[3]) + "</i>" : "") + "<span>" + x[2] + "</span></button>"; }).join("");
    document.body.classList.add("pnav");
  }
  (function () {
    var n = document.createElement("nav"); n.id = "navb"; n.setAttribute("aria-label", "Menu utama"); document.body.appendChild(n);
    n.addEventListener("click", function (e) { var b = e.target.closest("[data-nav]"); if (!b) return; var a = b.dataset.nav; tutupSheet();
      if (a === "notif") notifLayar(); else if (a === "temuan") { TEMUAN = null; temuan(); } else { var x = document.createElement("button"); x.dataset.act = a; x.style.display = "none"; app.appendChild(x); x.click(); x.remove(); }
      navGambar(a); window.scrollTo(0, 0); });
    // sembunyikan saat layar form punya tombol kirim di bawah (.bar) agar tidak menumpuk
    new MutationObserver(function () { var form = !!app.querySelector(".bar"); n.classList.toggle("sembunyi", form);
      var h = app.querySelector("h2"), b = !h && app.querySelector(".hero") ? "beranda" : null; if (b && !n.querySelector('[data-nav="beranda"].on')) navGambar("beranda"); }).observe(app, { childList: true });
  })();
  // ---------- mulai ----------
  net();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(function () {});
  beranda();
  if (/[?&]buka=sop\b/.test(location.search) && ambil("ops_akun", null)) sopMenu();
  if (/[?&]buka=temuan\b/.test(location.search) && ambil("ops_akun", null)) temuan();
})();
