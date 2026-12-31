// QC Bakula Water – aplikasi pencatatan & verifikasi mutu air AMDK BPAM Banjarbakula (bagian dari GeoSPAM Bakula)
// Data dikirim ke /api/amdk (Netlify) → Apps Script → Google Sheet "Logbook QC Mutu Air AMDK Bakula Water".
// Operator mencatat uji fisik-kimia & mikrobiologi; koordinator memverifikasi dan memutuskan rilis batch.
// Bila sinyal hilang, kiriman disimpan di antrean HP dan dikirim otomatis saat sinyal kembali.
(function () {
  "use strict";
  var API = "/api/amdk";
  var P = "qc_";   // awalan penyimpanan lokal
  var FISIK = [ // kunci, label, jenis
    ["ph", "pH", "n"], ["tds", "TDS", "n"], ["ntu", "Kekeruhan", "n"], ["ozon", "Sisa ozon", "n"],
    ["warna", "Warna", "n"], ["suhu", "Suhu", "n"], ["ec", "Konduktivitas", "n"], ["bau", "Bau", "p"], ["rasa", "Rasa", "p"]];
  var MIKRO = [["alt", "ALT awal 35 °C", "n"], ["coli", "Coliform", "p"], ["ecoli", "E. coli", "p"], ["psa", "P. aeruginosa", "p"]];
  var PIL = { bau: ["Normal", "Tidak normal"], rasa: ["Normal", "Tidak normal"],
    coli: ["Negatif", "Positif"], ecoli: ["Negatif", "Positif", "Tidak diuji"], psa: ["Negatif", "Positif", "Tidak diuji"] };
  var SATUAN_DEF = { ph: "", tds: "mg/L", ntu: "NTU", ozon: "mg/L", warna: "Pt-Co", suhu: "°C", ec: "µS/cm", alt: "koloni/mL" };
  var KOLOM = { ph: "pH", tds: "TDS (mg/L)", ntu: "Kekeruhan (NTU)", suhu: "Suhu (°C)", ozon: "Sisa Ozon (mg/L)", warna: "Warna (Pt-Co)",
    ec: "Konduktivitas (µS/cm)", bau: "Bau", rasa: "Rasa", alt: "ALT (koloni/mL)", coli: "Coliform", ecoli: "E. coli", psa: "P. aeruginosa" };

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var app = $("#app");
  var simpan = function (k, v) { try { localStorage.setItem(P + k, JSON.stringify(v)); } catch (e) {} };
  var ambil = function (k, d) { try { var v = JSON.parse(localStorage.getItem(P + k)); return v == null ? d : v; } catch (e) { return d; } };
  var hapus = function (k) { try { localStorage.removeItem(P + k); } catch (e) {} };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var dua = function (n) { return ("0" + n).slice(-2); };
  var num = function (s) { if (s == null || String(s).trim() === "") return null; var n = Number(String(s).replace(",", ".")); return isFinite(n) ? n : NaN; };
  var fmt = function (n) { return n == null || n === "" ? "–" : String(n).replace(".", ","); };
  var uid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); };
  var isoTgl = function (d) { return d.getFullYear() + "-" + dua(d.getMonth() + 1) + "-" + dua(d.getDate()); };
  var BLN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  var tglIndo = function (s) { if (!s) return "–"; var p = String(s).slice(0, 10).split("-"); return Number(p[2]) + " " + BLN[Number(p[1]) - 1] + " " + p[0]; };

  // sesi: setiap kali aplikasi dibuka (tab/aplikasi baru) wajib masukkan PIN dulu; data akun tetap tersimpan agar bisa masuk saat offline
  function sesiAktif() { try { return sessionStorage.getItem("qc_sesi") === "1"; } catch (e) { return false; } }
  function sesiSet(on) { try { on ? sessionStorage.setItem("qc_sesi", "1") : sessionStorage.removeItem("qc_sesi"); } catch (e) {} }
  function akunTersimpan() { return ambil("akun", null); }
  function akun() { return sesiAktif() ? akunTersimpan() : null; }
  function kf() { return ambil("konfig", { baku: {}, titik: [], kemasan: [], produk: "" }); }
  function koord() { var a = akun(); return a && a.peran === "Koordinator"; }
  function bolehPantau() { var a = akun(); return !!(a && /koord|kepala|pengawas|admin operasional|admin produksi/i.test(a.jabatan || a.peran || "")); }
  function pengawas() { var a = akun(); return !!(a && /pengawas/i.test(a.jabatan || "")); }

  // ---------- umum ----------
  function toast(t, ms) { var e = $("#toast"); e.textContent = t; e.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(function () { e.classList.remove("on"); }, ms || 2800); }
  function sheet(html) { $("#sheet").innerHTML = '<div class="in">' + html + "</div>"; $("#sheet").classList.add("on"); $("#ov").classList.add("on"); }
  function tutupSheet() { $("#sheet").classList.remove("on"); $("#ov").classList.remove("on"); }
  $("#ov").onclick = tutupSheet;
  function net() { var on = navigator.onLine, e = $("#net"), d = new Date(), j = ("0" + d.getHours()).slice(-2) + "." + ("0" + d.getMinutes()).slice(-2);
    e.innerHTML = on ? '<i></i>LIVE <span class="jam">' + j + "</span>" : "<i></i>OFFLINE"; e.classList.toggle("off", !on); }
  setInterval(net, 20000);
  (function () { var b = $("#tema"); if (!b) return; var ic = function () { var g = document.documentElement.getAttribute("data-tema") === "gelap";
      b.innerHTML = g ? '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>'; };
    ic(); b.onclick = function () { var t = document.documentElement.getAttribute("data-tema") === "gelap" ? "terang" : "gelap"; document.documentElement.setAttribute("data-tema", t); try { localStorage.setItem("qc_tema", t); } catch (e) {} ic(); }; })();
  window.addEventListener("online", function () { net(); kirimAntrean(); });
  window.addEventListener("offline", net);

  // gangguan sementara di server (bukan penolakan): kiriman tetap di antrean dan dicoba lagi
  function sementara(err) { return /^Server sibuk|Terlalu banyak PIN salah|Balasan Google Sheet|Gagal menghubungi Google|timed out|Service (invoked|Spreadsheets|error|unavailable)|server error|try again|kesalahan server|(Layanan|Service).*(waktu|habis|time)/i.test(String(err || "")); }
  function batas(p, ms) { var t; return Promise.race([p, new Promise(function (ok, no) { t = setTimeout(function () { no(new Error("waktu habis")); }, ms); })]).then(function (v) { clearTimeout(t); return v; }, function (e) { clearTimeout(t); throw e; }); }
  function panggil(data) {
    var a = akun();
    data.pin = data.pin || (a && a.pin);
    // permintaan baca dicoba ulang sekali bila server sibuk (mis. banyak pengguna masuk bersamaan)
    var baca = /^(masuk|konfig|riwayat|pantau|terima_daftar|g_data|g_lacak|t_data|t_detail|akun_daftar)$/.test(data.aksi);
    var sekali = function () {
      var ac = window.AbortController ? new AbortController() : null, tm = ac ? setTimeout(function () { ac.abort(); }, 25000) : 0;
      return batas(fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), signal: ac ? ac.signal : undefined })
        .then(function (r) { clearTimeout(tm); if (r.status >= 500) throw new Error("server " + r.status); return r.json(); }, function (e) { clearTimeout(tm); throw e; }), 30000);
    };
    return sekali().catch(function (e) {
      if (!baca || !navigator.onLine) throw e;
      return new Promise(function (ok) { setTimeout(ok, 1500); }).then(sekali);
    }).then(function (j) { var k = akun(); if (!j.ok && j.kode === "PIN" && data.aksi !== "masuk" && k && String(k.pin) === String(data.pin)) keluar(true); return j; });
  }

  // ---------- antrean offline ----------
  function antrean() { return ambil("antrean", []); }
  // tiap kiriman menyimpan PIN & nama pengisinya, supaya tidak tercatat atas nama orang lain bila HP dipakai bergantian
  function masukAntrean(req, ket) {
    var a = akun(); if (!req.pin && a) req.pin = a.pin;
    var q = antrean(); q.push({ req: req, ket: ket, nama: a ? a.nama : "" }); simpan("antrean", q);
    if (!antrean().some(function (x) { return x.req.id === req.id; })) return { ok: false, err: "Penyimpanan HP penuh, isian belum tersimpan. Jangan tutup layar ini; kosongkan ruang HP atau cari sinyal lalu tekan Kirim lagi." };
    return { ok: true, antre: true };
  }
  function gantiPinAntrean(lama, baru) { simpan("antrean", antrean().map(function (x) { if (x.req.pin === lama) x.req.pin = baru; return x; })); }
  function kirimAntrean() {
    if (kirimAntrean.jalan || !navigator.onLine || !akun()) return;
    var a = akun(), punyaSaya = function (x) { return !!(a && x.nama && x.nama === a.nama); };
    // PIN pengisi tidak berlaku lagi (tahan): tunggu sampai orang yang sama masuk dengan PIN barunya
    var item = antrean().filter(function (x) { return x.tahan ? punyaSaya(x) && a.pin !== x.req.pin : x.req.pin || a; })[0]; if (!item) return;
    if (punyaSaya(item)) item.req.pin = a.pin;
    kirimAntrean.jalan = true;
    panggil(item.req).then(function (j) {
      kirimAntrean.jalan = false;
      if (!j.ok && sementara(j.err)) return;   // server sibuk: tetap di antrean, dicoba lagi otomatis
      if (!j.ok && j.kode === "PIN" && item.nama) {
        simpan("antrean", antrean().map(function (x) { if (x.req.id === item.req.id) x.tahan = 1; return x; })); infoAntrean(); return kirimAntrean();
      }
      simpan("antrean", antrean().filter(function (x) { return x.req.id !== item.req.id; }));
      if (!j.ok) { var g = ambil("gagal", []); g.push({ ket: item.ket, err: j.err, req: item.req, nama: item.nama }); simpan("gagal", g); toast("Kiriman " + item.ket + " ditolak: " + j.err, 6000); }
      else { toast("Terkirim dari antrean: " + item.ket + (j.hasil ? " · " + j.hasil : "")); hapus("riwayat_t"); }
      infoAntrean(); kirimAntrean();
    }).catch(function () { kirimAntrean.jalan = false; });
  }
  setInterval(kirimAntrean, 60000);
  function infoAntreanHtml() {
    var th = antrean().filter(function (x) { return x.tahan; }), q = antrean().length - th.length, g = ambil("gagal", []).length, s = "";
    if (q) s += '<div class="note wr">⏳ ' + q + " kiriman menunggu sinyal. Akan terkirim otomatis.</div>";
    if (th.length) s += '<div class="note wr">🔑 ' + th.length + " kiriman menunggu " + esc(th.map(function (x) { return x.nama; }).filter(function (n, i, a) { return a.indexOf(n) === i; }).join(", ")) + " masuk lagi dengan PIN barunya. Data aman di HP ini.</div>";
    if (g) s += '<div class="note er">⚠ ' + g + ' kiriman ditolak server. <button class="btn sm sec" data-act="lihatGagal">Lihat</button></div>';
    return s;
  }
  function infoAntrean() { var e = $("#infoAntrean"); if (e) e.innerHTML = infoAntreanHtml(); }
  function kirim(req, ket) {
    req.id = req.id || uid();
    if (!navigator.onLine) return Promise.resolve(masukAntrean(req, ket));
    return panggil(req).then(function (j) { return !j.ok && sementara(j.err) ? masukAntrean(req, ket) : j; }, function () { return masukAntrean(req, ket); });
  }
  function lihatGagal() {
    var g = ambil("gagal", []);
    sheet("<h2>Kiriman ditolak</h2>" + g.map(function (x) { return '<div class="note er"><b>' + esc(x.ket) + "</b><br>" + esc(x.err) + "</div>"; }).join("") +
      '<p class="muted">Data tetap tersimpan di sini. Bila penyebabnya hanya gangguan server, tekan Kirim ulang (tidak akan tercatat ganda).</p>' +
      '<div class="row" style="margin-top:12px"><button class="btn sec" data-act="tutup">Tutup</button><button class="btn sec" data-act="hapusGagal">Hapus daftar</button></div><button class="btn" style="margin-top:10px" data-act="ulangGagal">Kirim ulang</button>');
  }

  // ---------- masuk ----------
  function layarMasuk() {
    $("#sub").textContent = "Mutu air AMDK · BPAM Banjarbakula";
    var pin = "";
    app.innerHTML = '<div class="brand"><img class="bemb2" src="ikon-bulat.png" alt="QC Bakula Water"><div class="eyebrow">BPAM BANJARBAKULA // AIR MINUM DALAM KEMASAN</div><div class="bw">Bakula Water</div><div class="bw2">QC · GUDANG · DISTRIBUSI</div></div>' +
      '<div class="card masuk" style="text-align:center"><h2>Masuk</h2><p class="muted">Masukkan PIN QC Anda</p>' +
      '<div class="pin" id="dots"></div><div class="pad" id="pad"></div><p class="muted" id="pesan" style="margin-top:14px"></p></div>' +
      '<p class="muted" style="text-align:center">PIN diberikan oleh koordinator QC AMDK.</p>' + produkBpam(1);
    $("#pad").innerHTML = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "OK"].map(function (t) { return "<button>" + t + "</button>"; }).join("");
    var gambar = function () { var s = ""; for (var i = 0; i < 6; i++) s += '<span class="' + (i < pin.length ? "f" : "") + '"></span>'; $("#dots").innerHTML = s; };
    gambar();
    $("#pad").onclick = function (e) {
      if (e.target.tagName !== "BUTTON") return;
      var t = e.target.textContent;
      if (t === "⌫") pin = pin.slice(0, -1); else if (t === "OK") return coba(); else if (pin.length < 8) pin += t;
      gambar(); if (pin.length === 6) coba();
    };
    function coba() {
      if (pin.length < 4) return;
      var lama = akunTersimpan();
      // PIN sama dengan akun yang tersimpan di HP ini: langsung masuk (tetap bisa saat offline)
      if (lama && lama.pin === pin && lama.jabatan) { sesiSet(true); toast("Selamat bertugas, " + lama.nama); beranda(); return segarkanAkun(); }
      $("#pesan").textContent = "Memeriksa…";
      panggil({ aksi: "masuk", pin: pin }).then(function (j) {
        if (!j.ok) { $("#pesan").textContent = j.err || "Gagal masuk"; pin = ""; gambar(); return; }
        if (lama && lama.nama !== j.nama) { hapus("riwayat"); hapus("riwayat_t"); RW = { fisik: [], mikro: [] }; }
        simpan("akun", { pin: pin, nama: j.nama, peran: j.peran, jabatan: j.jabatan || j.peran, wajib: j.wajibGanti ? 1 : 0 }); simpan("konfig", j.konfig); sesiSet(true);
        toast("Selamat bertugas, " + j.nama); beranda();
      }).catch(function () { $("#pesan").textContent = lama ? "PIN salah, atau tidak ada sinyal untuk memeriksa PIN akun lain." : "Tidak ada sinyal. Masuk pertama kali perlu internet."; pin = ""; gambar(); });
    }
  }
  // perbarui nama/jabatan dari server tanpa menunggu (data akun di HP bisa kedaluwarsa)
  function segarkanAkun() {
    var a = akun(); if (!a || !navigator.onLine) return;
    panggil({ aksi: "masuk", pin: a.pin }).then(function (j) {
      if (!j || j.ok === undefined) return;
      if (!j.ok) { if (/pin|akun/i.test(j.err || "")) keluar(true); return; }
      var b = { pin: a.pin, nama: j.nama, peran: j.peran, jabatan: j.jabatan || j.peran, wajib: j.wajibGanti ? 1 : 0 }; simpan("konfig", j.konfig);
      if (b.nama !== a.nama || b.jabatan !== a.jabatan || b.peran !== a.peran || b.wajib !== (a.wajib || 0)) {
        simpan("akun", b); var n = $("#navb"); if (n) n.innerHTML = "";
        beranda(); if (b.wajib === (a.wajib || 0)) toast("Data akun diperbarui: " + b.nama + " · " + b.jabatan, 3500);
      }
    }).catch(function () {});
  }
  function keluar(paksa) {
    hapus("akun"); hapus("riwayat"); hapus("riwayat_t"); sesiSet(false); tutupSheet();
    if (paksa) toast("PIN tidak berlaku lagi. Silakan masuk ulang.", 5000);
    layarMasuk();
  }

  // ---------- data riwayat (dipakai rekap & verifikasi) ----------
  var RW = ambil("riwayat", { fisik: [], mikro: [] });
  function muatRiwayat(paksa) {
    var t = ambil("riwayat_t", 0);
    if (!navigator.onLine || (!paksa && Date.now() - t < 60000)) return Promise.resolve(RW);
    return panggil({ aksi: "riwayat" }).then(function (j) {
      if (j.ok) { RW = { fisik: j.fisik || [], mikro: j.mikro || [] }; simpan("riwayat", RW); simpan("riwayat_t", Date.now()); }
      return RW;
    }).catch(function () { return RW; });
  }
  function menunggu() {
    return RW.fisik.filter(function (r) { return r["Status Verifikasi"] === "Menunggu"; }).length +
      RW.mikro.filter(function (r) { return r["Status Verifikasi"] === "Menunggu"; }).length;
  }

  // ---------- beranda ----------
  // ---------- ikon menu (garis putih di atas lencana bergradasi, warna per bidang) ----------
  var WARNA = { qc: ["#15aabf", "#1c7ed6"], tugas: ["#40c057", "#0ca678"], pantau: ["#5c7cfa", "#15aabf"], gudang: ["#845ef7", "#4c6ef5"],
    dist: ["#22b8cf", "#7048e8"], uang: ["#fab005", "#f76707"], lapor: ["#748ffc", "#5f3dc4"], temuan: ["#fa5252", "#f76707"] };
  var IKON = {
    pantau: ["pantau", '<circle cx="12" cy="12" r="2.2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19 5a10 10 0 0 1 0 14M5 19A10 10 0 0 1 5 5"/>'],
    verif: ["qc", '<path d="M12 3l7 3v6c0 5-3.5 8-7 9-3.5-1-7-4-7-9V6z"/><path d="M9 12l2 2 4-4"/>'],
    tugas: ["tugas", '<rect x="5" y="4" width="14" height="17" rx="2.5"/><path d="M9 4.5V3h6v1.5"/><path d="M8.5 11l1.6 1.6L13 9.7M8.5 16.5h7"/>'],
    fisik: ["qc", '<path d="M9.5 3h5M10 3v6.2L5.3 17.4A2.4 2.4 0 0 0 7.4 21h9.2a2.4 2.4 0 0 0 2.1-3.6L14 9.2V3"/><path d="M7.6 15h8.8"/><circle cx="10.5" cy="17.8" r=".6"/><circle cx="13.6" cy="17" r=".6"/>'],
    mikro: ["qc", '<circle cx="12" cy="12" r="8.5"/><circle cx="9" cy="10" r="1.6"/><circle cx="14.5" cy="9" r="1"/><circle cx="14" cy="14.5" r="2"/><circle cx="8.8" cy="15" r=".8"/>'],
    rekap: ["qc", '<path d="M4 20h16"/><path d="M5 16l4.5-5 3.5 3 6-7"/><path d="M15.5 7H19v3.5"/>'],
    gudang: ["gudang", '<path d="M3 10l9-6 9 6v10H3z"/><path d="M7 20v-6h10v6M7 17h10"/>'],
    terima: ["gudang", '<path d="M20.5 8.2L12 3.5 3.5 8.2v7.6L12 20.5l8.5-4.7z"/><path d="M3.8 8.4L12 13l8.2-4.6M12 13v7.3"/><path d="M12 6.5v4M10.3 9l1.7 1.7L13.7 9"/>'],
    baku: ["qc", '<path d="M8 4h8l-1 3H9z"/><rect x="5" y="5.5" width="14" height="15.5" rx="2.5"/><path d="M8.5 11h7M8.5 14.5h7M8.5 18h4"/>'],
    temuan: ["temuan", '<path d="M10.3 3.9L2.2 18a2 2 0 0 0 1.7 3h16.2a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4.5M12 17.2v.1"/>'],
    pesanan: ["dist", '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 11.5h6M9 15h3.5"/>'],
    sj: ["dist", '<path d="M2.5 6.5h11v9h-11zM13.5 9.5h4l3 3.2v2.8h-7"/><circle cx="6.5" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>'],
    tagihan: ["uang", '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M3 10h18M7 14.5h4"/>'],
    produksi: ["gudang", '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M4.6 4.6l1.7 1.7M17.7 17.7l1.7 1.7M2.8 12h2.4M18.8 12h2.4M4.6 19.4l1.7-1.7M17.7 6.3l1.7-1.7"/>'],
    mutasi: ["gudang", '<path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5"/>'],
    stok: ["gudang", '<rect x="4" y="12" width="7" height="7" rx="1.2"/><rect x="13" y="12" width="7" height="7" rx="1.2"/><rect x="8.5" y="4.5" width="7" height="7" rx="1.2"/>'],
    opname: ["gudang", '<rect x="5" y="4" width="14" height="17" rx="2.5"/><path d="M8.5 9h1M8.5 13h1M8.5 17h1M12 9h3.5M12 13h3.5M12 17h3.5"/>'],
    nonjual: ["dist", '<rect x="3.5" y="9" width="17" height="4" rx="1"/><path d="M5 13v7.5h14V13M12 9v11.5"/><path d="M12 9C10.5 5 7 5.5 7.5 7.5S12 9 12 9zM12 9c1.5-4 5-3.5 4.5-1.5S12 9 12 9z"/>'],
    laporan: ["lapor", '<path d="M7 8V3.5h10V8"/><rect x="3.5" y="8" width="17" height="8.5" rx="2"/><path d="M7 13.5h10v7H7z"/>'],
    lacak: ["lapor", '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5M8 10.5h5M10.5 8v5"/>'],
    register: ["lapor", '<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z"/><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19M9 7.5h6M9 11h4"/>'],
    akun: ["pantau", '<circle cx="9" cy="8" r="3.4"/><path d="M2.8 20c.4-3.8 2.9-6 6.2-6s5.8 2.2 6.2 6"/><path d="M18.5 8v6M15.5 11h6"/>'],
    master: ["lapor", '<ellipse cx="12" cy="6" rx="7.5" ry="2.8"/><path d="M4.5 6v12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>']
  };
  IKON.lapStok = IKON.stok; IKON.lapMutasi = IKON.mutasi; IKON.lapJual = IKON.tagihan; IKON.lapNJ = IKON.nonjual;
  function ikon(k, kelas) { var x = IKON[k]; if (!x) return ""; var w = WARNA[x[0]];
    return '<span class="' + (kelas || "ic") + ' ikn" style="--g1:' + w[0] + ";--g2:" + w[1] + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + x[1] + "</svg></span>"; }
  // judul layar: ganti emoji di depan judul dengan ikon yang sama
  var EMO = { "🏭": "gudang", "📡": "pantau", "📈": "rekap", "🧪": "fisik", "🦠": "mikro", "✅": "tugas", "📋": "baku", "🧾": "pesanan", "🚚": "sj", "💳": "tagihan", "🎁": "nonjual",
    "🖨️": "laporan", "🔍": "lacak", "📒": "register", "🗂️": "master", "⚙️": "produksi", "🔁": "mutasi", "⚠️": "temuan", "🛡️": "verif", "📦": "stok", "👥": "akun" };
  function hiasJudul() {
    [].forEach.call(app.querySelectorAll("h2:not([data-ik])"), function (h) {
      h.setAttribute("data-ik", "1"); var n = h.firstChild; if (!n || n.nodeType !== 3) return;
      var m = n.textContent.match(/^\s*(\S+)\s+/); if (!m || !EMO[m[1]]) return;
      var k = EMO[m[1]]; if (k === "stok" && /Penerimaan/.test(h.textContent)) k = "terima"; if (k === "baku" && /Opname/.test(h.textContent)) k = "opname";
      n.textContent = n.textContent.slice(m[0].length); h.insertAdjacentHTML("afterbegin", ikon(k, "hik")); h.classList.add("hjd");
    });
  }
  new MutationObserver(hiasJudul).observe(app, { childList: true, subtree: true });
  // ---------- produk teknis BPAM (logo) ----------
  function produkBpam(ringkas) {
    var L = [
      { lt: "pl-geospam.png", dk: "pl-geospam.png", n: "WebGIS GeoSPAM", d: "Peta jaringan & telemetri", u: "https://geospambakula.netlify.app/" },
      { lt: "pl-rpam-terang.png", dk: "pl-rpam-gelap.png", n: "RPAM", d: "Rencana Pengamanan Air Minum" },
      { lt: "pl-ops-bakula-terang.png", dk: "pl-ops-bakula-gelap.png", n: "OPS Bakula", d: "Operasi & pemeliharaan SPAM" },
      { qc: 1, n: "QC Bakula Water", d: "Mutu, gudang & distribusi AMDK" }];
    var logo = function (x) { return x.qc ? '<span class="qcwm"><img src="ikon-bulat.png" alt=""><b>QC <i>Bakula Water</i></b></span>'
      : '<img class="lt" src="' + x.lt + '" alt="' + x.n + '"><img class="dk" src="' + x.dk + '" alt="' + x.n + '">'; };
    if (ringkas) return '<div class="pbr">' + L.map(function (x) { return '<span class="pbl">' + logo(x) + "</span>"; }).join("") + "</div>";
    return '<section class="pbpam"><div class="eyebrow">PRODUK TEKNIS · BPAM BANJARBAKULA</div><h3>Ekosistem digital <span>SPAM Regional Banjarbakula</span></h3><div class="pbg">' +
      L.map(function (x) { var isi = '<div class="pbk-logo">' + logo(x) + '</div><small>' + esc(x.d) + "</small>" + (x.qc ? '<span class="sini">● Anda di sini</span>' : x.u ? '<span class="buka">Buka ›</span>' : "");
        return x.u ? '<a class="pbk" href="' + x.u + '" target="_blank" rel="noopener">' + isi + "</a>" : '<div class="pbk' + (x.qc ? " aktif" : "") + '">' + isi + "</div>"; }).join("") + "</div></section>";
  }
  // ---------- menu kerja sesuai posisi staf ----------
  var MENU = {
    pantau: ["pantau", "📡", "Pantau Petugas", "Aktivitas admin, analis lab/QC & operator hari ini"],
    verif: ["verif", "🛡️", "Verifikasi & Rilis Batch", "Setujui hasil uji, putuskan lulus rilis / karantina"],
    tugas: ["tugas", "✅", "Tugas Harian", "Checklist CPPOB sesuai peran Anda"],
    fisik: ["fisik", "🧪", "Uji Fisik-Kimia", "pH, TDS, kekeruhan, sisa ozon, warna, bau, rasa"],
    mikro: ["mikro", "🦠", "Uji Mikrobiologi", "ALT, coliform, E. coli, P. aeruginosa"],
    rekap: ["rekap", "📈", "Riwayat & Grafik", "Tren parameter & daftar tidak memenuhi"],
    gudang: ["gudang", "🏭", "Gudang & Distribusi", "Semua menu stok, order, surat jalan, tagihan, laporan"],
    terima: ["terima", "📦", "Penerimaan Bahan Kemasan", "Preform, tutup, label, shrink wrap dari vendor"],
    baku: ["baku", "📋", "Baku Mutu", "Batas mutu yang dipakai aplikasi"],
    temuan: ["temuanTugas", "⚠️", "Temuan", "Ketidaksesuaian & tindak lanjut"],
    pesanan: ["gd:pesanan", "🧾", "Permintaan / Order", "Catat order pelanggan & persetujuan"],
    sj: ["gd:sj", "🚚", "Surat Jalan", "Kirim ke pelanggan · konfirmasi diterima"],
    tagihan: ["gd:tagihan", "💳", "Tagihan & Kwitansi", "Kwitansi PDF otomatis, pembayaran, piutang"],
    produksi: ["gd:produksi", "⚙️", "Hasil Produksi", "Catat batch, jumlah & kedaluwarsa"],
    mutasi: ["gd:mutasi", "🔁", "Bahan Baku Masuk / Keluar", "Pakai bahan produksi, rusak, retur"],
    stok: ["gd:stok", "📦", "Stok & Kartu Stok", "Posisi stok per batch & status rilis QC"],
    opname: ["gd:opname", "📋", "Stok Opname", "Hitung fisik, selisih, berita acara"],
    nonjual: ["gd:nonjual", "🎁", "Pengeluaran Non-Penjualan", "Promosi, rapat, bantuan, sampel"],
    akun: ["kelolaAkun", "👥", "Kelola Akun", "Tambah petugas, atur ulang PIN, aktif/nonaktif"],
    laporan: ["gd:laporan", "🖨️", "Laporan", "Stok, mutasi, penjualan & piutang"]
  };
  function menuPeran(k) {
    var a = akun() || {}, j = String(a.jabatan || a.peran || "").toLowerCase(), u;
    if (pengawas()) u = ["pantau", "rekap", "tugas", "laporan", "gudang", "temuan", "akun", "baku"];
    else if (koord()) u = ["verif", "pantau", "tugas", "rekap", "gudang", "terima", "temuan", "fisik", "mikro", "baku"];
    else if (/admin operasional/.test(j)) u = ["pesanan", "sj", "tagihan", "terima", "pantau", "tugas", "gudang", "laporan"];
    else if (/admin produksi/.test(j)) u = ["produksi", "mutasi", "stok", "pantau", "tugas", "fisik", "opname", "gudang"];
    else if (/penjualan|pemasaran/.test(j)) u = ["pesanan", "tagihan", "nonjual", "stok", "tugas", "laporan", "gudang"];
    else if (/bendahara|keuangan/.test(j)) u = ["tagihan", "laporan", "gudang"];
    else if (/lab|analis|qc/.test(j)) u = ["tugas", "fisik", "mikro", "rekap", "temuan", "baku"];
    else if (/distribusi|gudang/.test(j)) u = ["sj", "stok", "tugas", "opname", "gudang", "temuan"];
    else if (/material|bahan/.test(j)) u = ["terima", "mutasi", "stok", "tugas", "opname", "temuan"];
    else if (/produksi|^operator$/.test(j)) u = ["tugas", "fisik", "produksi", "mutasi", "rekap", "temuan", "baku"];
    else u = ["tugas", "fisik", "mikro", "rekap", "gudang", "terima", "baku"];
    if (pengawas()) u = u.filter(function (x) { return ["fisik", "mikro"].indexOf(x) < 0; });
    if (!bolehPantau()) u = u.filter(function (x) { return x !== "pantau"; });
    var semua = ["pantau", "verif", "tugas", "fisik", "mikro", "rekap", "gudang", "terima", "temuan", "baku"].filter(function (x) {
      if (u.indexOf(x) >= 0) return false; if (x === "verif") return koord(); if (x === "pantau") return bolehPantau(); if (pengawas() && (x === "fisik" || x === "mikro")) return false; return true; });
    var tile = function (x, kecil) { var m = MENU[x], gd = m[0].indexOf("gd:") === 0, ds = x === "baku" ? (k.produk || m[3]) : m[3];
      return '<button class="tile" ' + (gd ? 'data-act="gd" data-gk="' + m[0].slice(3) + '"' : 'data-act="' + m[0] + '"') + ">" + (ikon(x) || '<span class="ic">' + m[1] + "</span>") + "<span><b>" + m[2] + "</b>" + (kecil ? "" : "<small>" + esc(ds) + "</small>") + "</span>" + (x === "verif" ? '<span class="badge" id="bdg">…</span>' : "") + "</button>"; };
    return { utama: u.map(function (x) { return tile(x); }).join(""), lain: semua.map(function (x) { return tile(x, 1); }).join("") };
  }
  function beranda() {
    var a = akun(); if (!a) return layarMasuk();
    if (wajibGanti()) return layarPinAwal();
    $("#sub").textContent = a.nama + " · " + (a.jabatan || a.peran);
    var k = kf();
    var jm = new Date().getHours(), sapa = jm < 11 ? "Selamat pagi" : jm < 15 ? "Selamat siang" : jm < 18 ? "Selamat sore" : "Selamat malam";
    app.innerHTML = '<section class="hero"><div class="eyebrow">QC BAKULA WATER // MUTU AIR AMDK · BPAM BANJARBAKULA</div>' +
      '<h2>' + sapa + ", " + esc(String(a.nama).split(",")[0]) + '</h2><p class="hsub">' + tglIndo(isoTgl(new Date())) + " · " + esc(a.jabatan || a.peran || "") + "</p>" +
      '<div id="ringkas"></div><svg class="ombak" viewBox="0 0 1200 60" preserveAspectRatio="none" aria-hidden="true"><path class="o1" d="M0 30Q75 10 150 30T300 30T450 30T600 30T750 30T900 30T1050 30T1200 30T1350 30T1500 30V60H0Z"/><path class="o2" d="M0 36Q75 18 150 36T300 36T450 36T600 36T750 36T900 36T1050 36T1200 36T1350 36T1500 36V60H0Z"/></svg></section><div id="infoAntrean">' + infoAntreanHtml() + "</div>" +
      '<div id="ringkasTugas"></div><div class="sek">Menu kerja</div>' +
      '<div class="tiles">' + (pengawas() ? '<div class="note bl">Akun Pengawas: hanya melihat data dan laporan.</div>' : "") + menuPeran(k).utama + "</div>" +
      (menuPeran(k).lain ? '<details class="lain"><summary>Menu lainnya</summary><div class="tiles kecil">' + menuPeran(k).lain + "</div></details>" : "") +
      produkBpam() +
      '<div style="margin-top:22px" class="row"><button class="btn sec sm" data-act="keluar">Keluar</button><button class="btn sec sm" data-act="gantiPin">Ganti PIN</button><span class="muted">QC Bakula Water · versi 1.13.1</span></div>';
    kirimAntrean();
    if (window.Tugas) window.Tugas.ringkas($("#ringkasTugas"));
    if (window.Gudang && app.querySelector('[data-act="gd"]') && navigator.onLine) window.Gudang.muat();   // siapkan data agar menu gudang langsung terbuka
    muatRiwayat().then(function () { ringkas(); });
    if (navigator.onLine) panggil({ aksi: "konfig" }).then(function (j) { if (j.ok) simpan("konfig", j.konfig); }).catch(function () {});
  }
  function ringkas() {
    var e = $("#ringkas"); if (!e) return;
    var hari = isoTgl(new Date());
    var hr = RW.fisik.filter(function (r) { return r["Tanggal"] === hari; });
    var tms = hr.filter(function (r) { return r["Hasil"] === "Tidak Memenuhi"; }).length;
    var tunggu = menunggu();
    e.innerHTML = '<div class="stat"><div><b>' + hr.length + '</b><small>uji hari ini</small></div>' +
      '<div><b style="color:' + (tms ? "var(--er)" : "var(--ok)") + '">' + tms + '</b><small>tidak memenuhi</small></div>' +
      '<div><b>' + tunggu + "</b><small>perlu verifikasi</small></div></div>";
    var b = $("#bdg"); if (b) { b.textContent = tunggu ? tunggu + " baru" : "0"; b.classList.toggle("on", !!tunggu); }
  }

  // ---------- penilaian (pratinjau; penilaian resmi di Apps Script) ----------
  function titikDinilai(nama) { var t = kf().titik.filter(function (x) { return x.nama === nama; })[0]; return !!(t && t.nilai); }
  function cekPar(k, v) {   // -> null (kosong/tanpa batas) | {ok:bool, teks}
    var bm = kf().baku[k];
    if (v == null || v === "" || !bm) return null;
    if (bm.syarat) { if (v === "Tidak diuji") return null; return { ok: v === bm.syarat, teks: "syarat: " + bm.syarat }; }
    var n = num(v); if (n == null || isNaN(n)) return { ok: false, teks: "angka tidak valid" };
    if (bm.min == null && bm.maks == null) return null;
    var ok = !((bm.min != null && n < bm.min) || (bm.maks != null && n > bm.maks));
    return { ok: ok, teks: batasTeks(bm) };
  }
  function batasTeks(bm) {
    if (!bm) return "";
    if (bm.syarat) return bm.syarat;
    if (bm.min != null && bm.maks != null) return fmt(bm.min) + " – " + fmt(bm.maks);
    if (bm.maks != null) return "maks " + fmt(bm.maks);
    if (bm.min != null) return "min " + fmt(bm.min);
    return "dicatat";
  }
  function satuan(k) { var bm = kf().baku[k]; return (bm && bm.satuan && bm.satuan !== "-") ? bm.satuan : (SATUAN_DEF[k] || ""); }

  // ---------- formulir uji ----------
  var F = null, JENIS = "fisik";
  function formBaru(j) {
    var d = new Date(), k = kf(), t = ambil("terakhir_" + j, {});
    var f = { titik: t.titik || (k.titik[k.titik.length > 4 ? 4 : 0] || {}).nama || "", kemasan: t.kemasan || "", batch: t.batch || "", catatan: "", tindakan: "" };
    if (j === "fisik") { f.tanggal = isoTgl(d); f.jam = dua(d.getHours()) + ":" + dua(d.getMinutes()); f.bau = ""; f.rasa = ""; }
    else { var s = new Date(d); s.setDate(s.getDate() - 2); f.tglSampling = isoTgl(s); f.tglBaca = isoTgl(d); f.coli = ""; f.ecoli = ""; f.psa = ""; }
    return f;
  }
  function bukaForm(j) { JENIS = j; F = ambil("draf_" + j, null) || formBaru(j); gambarForm(); }
  function inp(id, label, val, opt) {
    opt = opt || {};
    return '<label class="f" id="w_' + id + '">' + label + '<input id="' + id + '" ' + (opt.type ? 'type="' + opt.type + '"' : 'inputmode="decimal"') +
      ' autocomplete="off" value="' + esc(val) + '"' + (opt.ph ? ' placeholder="' + esc(opt.ph) + '"' : "") +
      '><span class="hint" id="h_' + id + '">' + (opt.hint || "") + "</span></label>";
  }
  function opsi(id, label, pilihan, val) {
    var bm = kf().baku[id];
    return '<label class="f">' + label + '<div class="opsi" data-op="' + id + '">' + pilihan.map(function (p) {
      var buruk = bm && bm.syarat && p !== bm.syarat && p !== "Tidak diuji";
      return '<button type="button" data-v="' + esc(p) + '" class="' + (val === p ? "on" : "") + (buruk ? " bad" : "") + '">' + esc(p) + "</button>";
    }).join("") + '</div><span class="hint" id="h_' + id + '"></span></label>';
  }
  function gambarForm() {
    var k = kf(), fis = JENIS === "fisik", daftar = fis ? FISIK : MIKRO;
    var opsTitik = k.titik.map(function (t) { return '<option' + (t.nama === F.titik ? " selected" : "") + ">" + esc(t.nama) + "</option>"; }).join("");
    var opsKem = '<option value="">– tidak spesifik –</option>' + k.kemasan.map(function (x) { return "<option" + (x === F.kemasan ? " selected" : "") + ">" + esc(x) + "</option>"; }).join("");
    var h = '<button class="back" data-act="beranda">‹ Beranda</button><h2>' + (fis ? "🧪 Uji Fisik-Kimia" : "🦠 Uji Mikrobiologi") + "</h2>";
    if (!k.titik.length) h += '<div class="note er">Daftar titik sampel belum terbaca. Pastikan ada sinyal lalu buka ulang aplikasi.</div>';
    h += '<div class="card"><h3>Sampel</h3><div class="grid">' +
      (fis ? inp("tanggal", "Tanggal", F.tanggal, { type: "date" }) + inp("jam", "Jam ambil sampel", F.jam, { type: "time" })
        : inp("tglSampling", "Tanggal sampling / tanam", F.tglSampling, { type: "date" }) + inp("tglBaca", "Tanggal baca hasil", F.tglBaca, { type: "date" })) +
      "</div>" +
      '<label class="f" style="margin-top:10px">Titik sampel<select id="titik">' + opsTitik + '</select><span class="hint" id="h_titik"></span></label>' +
      '<div class="grid" style="margin-top:10px"><label class="f">Kemasan / varian<select id="kemasan">' + opsKem + "</select></label>" +
      inp("batch", "Kode batch / produksi", F.batch, { type: "text", ph: "mis. BW-" + isoTgl(new Date()).slice(2).replace(/-/g, "") + "-01" }) + "</div></div>";
    h += '<div class="card"><h3>Hasil uji <span class="tag">kosongkan yang tidak diuji</span></h3><div class="grid">';
    daftar.forEach(function (p) {
      if (p[2] !== "n") return;
      var bm = k.baku[p[0]], s = satuan(p[0]);
      h += inp(p[0], p[1] + (s ? " (" + s + ")" : ""), F[p[0]] || "", { hint: bm ? "Baku: " + batasTeks(bm) : "" });
    });
    h += "</div>";
    daftar.forEach(function (p) { if (p[2] === "p") h += '<div style="margin-top:10px">' + opsi(p[0], p[1], PIL[p[0]], F[p[0]] || "") + "</div>"; });
    h += "</div>";
    h += '<div id="hasilBox"></div>' +
      '<div class="card"><label class="f">Catatan<textarea id="catatan" placeholder="mis. kondisi alat, kalibrasi, pengulangan uji">' + esc(F.catatan) + "</textarea></label>" +
      '<label class="f" id="w_tindakan" style="margin-top:10px">Tindakan koreksi <span id="wajibT"></span><textarea id="tindakan" placeholder="Wajib bila ada parameter tidak memenuhi: mis. uji ulang, cek dosis ozon, ganti cartridge, tahan batch">' + esc(F.tindakan) + "</textarea></label></div>" +
      '<div class="bar"><div class="in"><button class="btn sec" data-act="bersihkan">Kosongkan</button><button class="btn" data-act="kirimUji" id="btnKirim">Kirim</button></div></div>';
    app.innerHTML = h;
    // pasang pendengar
    app.querySelectorAll("input,select,textarea").forEach(function (el) {
      el.addEventListener("input", function () { F[el.id] = el.value; simpan("draf_" + JENIS, F); cekLangsung(); });
      el.addEventListener("change", function () { F[el.id] = el.value; simpan("draf_" + JENIS, F); cekLangsung(); });
    });
    app.querySelectorAll(".opsi").forEach(function (g) {
      g.onclick = function (e) {
        var b = e.target.closest("button"); if (!b) return;
        var id = g.getAttribute("data-op"), v = b.getAttribute("data-v");
        F[id] = F[id] === v ? "" : v; simpan("draf_" + JENIS, F);
        g.querySelectorAll("button").forEach(function (x) { x.classList.toggle("on", x.getAttribute("data-v") === F[id]); });
        cekLangsung();
      };
    });
    cekLangsung();
  }
  function cekLangsung() {
    var daftar = JENIS === "fisik" ? FISIK : MIKRO, dinilai = titikDinilai(F.titik), tms = [], isi = 0;
    var ht = $("#h_titik"); if (ht) ht.textContent = dinilai ? "Dinilai terhadap baku mutu produk" : "Titik proses: hanya dicatat, tidak dinilai";
    daftar.forEach(function (p) {
      var v = F[p[0]], c = cekPar(p[0], v), w = $("#w_" + p[0]), h = $("#h_" + p[0]);
      if (v != null && v !== "") isi++;
      if (p[2] === "n" && w) {
        w.classList.remove("ok", "err", "warn");
        var bm = kf().baku[p[0]];
        if (c && dinilai) { w.classList.add(c.ok ? "ok" : "err"); h.textContent = (c.ok ? "✓ Memenuhi · " : "✗ Di luar baku · ") + c.teks; }
        else if (c && !c.ok && c.teks === "angka tidak valid") { w.classList.add("err"); h.textContent = "Angka tidak valid"; }
        else h.textContent = bm ? "Baku: " + batasTeks(bm) : "";
      }
      if (p[2] === "p" && h) h.textContent = c && dinilai && !c.ok ? "✗ Tidak memenuhi (" + c.teks + ")" : "";
      if (c && !c.ok && (dinilai || c.teks === "angka tidak valid")) tms.push(p[1]);
    });
    var box = $("#hasilBox"), wajib = dinilai && tms.length;
    if (box) box.innerHTML = !isi ? "" : !dinilai ? '<div class="hasil nt">ℹ️ Dicatat (titik proses)</div>'
      : tms.length ? '<div class="hasil er">✗ Tidak memenuhi: ' + esc(tms.join(", ")) + "</div>" : '<div class="hasil ok">✓ Semua parameter yang diisi memenuhi baku mutu</div>';
    var wt = $("#wajibT"); if (wt) wt.innerHTML = wajib ? '<b style="color:var(--er)">(wajib)</b>' : "";
    var wT = $("#w_tindakan"); if (wT) wT.classList.toggle("err", !!(wajib && !String(F.tindakan || "").trim()));
    return { tms: tms, isi: isi, dinilai: dinilai };
  }
  function kirimUji() {
    var c = cekLangsung(), fis = JENIS === "fisik";
    if (!F.titik) return toast("Pilih titik sampel");
    if (fis && (!F.tanggal || !F.jam)) return toast("Tanggal dan jam wajib diisi");
    if (!fis && !F.tglSampling) return toast("Tanggal sampling wajib diisi");
    if (!c.isi) return toast("Isi minimal satu parameter");
    if (/produk jadi/i.test(F.titik) && !String(F.batch || "").trim()) { $("#batch").focus(); return toast("Kode produksi wajib diisi untuk produk jadi (sama persis dengan di kemasan)", 4500); }
    if (!fis && !F.tglBaca) return toast("Tanggal baca hasil wajib diisi");
    if (!fis && F.tglBaca < F.tglSampling) return toast("Tanggal baca tidak boleh sebelum tanggal tanam");
    if (!fis && F.coli === "Positif" && ["Negatif", "Positif"].indexOf(F.ecoli) < 0) return toast("Coliform positif: uji dan isi juga hasil E. coli", 4500);
    var salah = (fis ? FISIK : MIKRO).filter(function (p) { return p[2] === "n" && F[p[0]] !== "" && F[p[0]] != null && isNaN(num(F[p[0]])); });
    if (salah.length) return toast("Angka tidak valid: " + salah.map(function (p) { return p[1]; }).join(", "));
    if (c.dinilai && c.tms.length && !String(F.tindakan || "").trim()) { $("#tindakan").focus(); return toast("Ada parameter tidak memenuhi: isi tindakan koreksi", 4000); }
    var data = {}; Object.keys(F).forEach(function (k) { data[k] = F[k]; });
    (fis ? FISIK : MIKRO).forEach(function (p) { if (p[2] === "n" && data[p[0]] != null && data[p[0]] !== "") data[p[0]] = String(num(data[p[0]])); });
    var ket = (fis ? "Fisik-kimia " : "Mikro ") + F.titik + " " + tglIndo(fis ? F.tanggal : F.tglSampling) + (fis ? " " + F.jam : "");
    var b = $("#btnKirim"); b.disabled = true; b.textContent = "Mengirim…";
    kirim({ aksi: fis ? "kirim_fisik" : "kirim_mikro", data: data }, ket).then(function (j) {
      b.disabled = false; b.textContent = "Kirim";
      if (!j.ok) return toast(j.err || "Gagal mengirim", 5000);
      simpan("terakhir_" + JENIS, { titik: F.titik, kemasan: F.kemasan, batch: F.batch });
      hapus("draf_" + JENIS); hapus("riwayat_t");
      sheet("<h2>" + (j.antre ? "⏳ Disimpan di HP" : "✓ Terkirim") + "</h2><p>" + esc(ket) + "</p>" +
        (j.antre ? '<div class="note wr">Belum ada sinyal. Data akan dikirim otomatis saat sinyal kembali.</div>'
          : j.hasil === "Tidak Memenuhi" ? '<div class="note er">Hasil: <b>Tidak Memenuhi</b> (' + esc((j.tms || []).join(", ")) + "). Koordinator akan menerima untuk verifikasi.</div>"
            : '<div class="note ' + (j.hasil === "Memenuhi" ? "ok" : "bl") + '">Hasil: <b>' + esc(j.hasil || "") + "</b>. Menunggu verifikasi koordinator.</div>") +
        '<div class="row"><button class="btn sec" data-act="beranda">Beranda</button><button class="btn" data-act="lagi">Uji berikutnya</button></div>');
    });
  }

  // ---------- riwayat & grafik ----------
  var RK = { jenis: "fisik", par: "ph", titik: "", hari: 30 };
  function rekap() {
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>📈 Riwayat & Grafik</h2><div id="rk"><p class="muted">Memuat…</p></div>';
    gambarRekap();
    muatRiwayat(true).then(gambarRekap);
  }
  function saring(rows, jenis) {
    var batas = new Date(); batas.setDate(batas.getDate() - RK.hari); var b = isoTgl(batas);
    var kt = jenis === "fisik" ? "Tanggal" : "Tanggal Sampling";
    return rows.filter(function (r) { return String(r[kt]) >= b && (!RK.titik || r["Titik Sampel"] === RK.titik); });
  }
  function gambarRekap() {
    var e = $("#rk"); if (!e) return;
    var k = kf(), fis = RK.jenis === "fisik", daftar = fis ? FISIK : MIKRO;
    if (!daftar.some(function (p) { return p[0] === RK.par; })) RK.par = daftar[0][0];
    var rows = saring(RW[RK.jenis] || [], RK.jenis);
    var nilai = rows.filter(function (r) { return r["Hasil"] === "Memenuhi" || r["Hasil"] === "Tidak Memenuhi"; });
    var tms = nilai.filter(function (r) { return r["Hasil"] === "Tidak Memenuhi"; });
    var pct = nilai.length ? Math.round((nilai.length - tms.length) / nilai.length * 1000) / 10 : null;
    var h = '<div class="tabs"><button data-rk="jenis:fisik" class="' + (fis ? "on" : "") + '">Fisik-kimia</button><button data-rk="jenis:mikro" class="' + (!fis ? "on" : "") + '">Mikrobiologi</button></div>' +
      '<div class="grid" style="margin-bottom:12px"><select class="flt" id="fTitik"><option value="">Semua titik</option>' +
      k.titik.map(function (t) { return "<option" + (t.nama === RK.titik ? " selected" : "") + ">" + esc(t.nama) + "</option>"; }).join("") + "</select>" +
      '<select class="flt" id="fHari">' + [7, 30, 90, 365].map(function (d) { return '<option value="' + d + '"' + (d === RK.hari ? " selected" : "") + ">" + d + " hari terakhir</option>"; }).join("") + "</select></div>" +
      '<div class="stat"><div><b>' + rows.length + "</b><small>sampel</small></div>" +
      '<div><b style="color:' + (pct == null ? "inherit" : pct >= 100 ? "var(--ok)" : "var(--er)") + '">' + (pct == null ? "–" : fmt(pct) + "%") + "</b><small>memenuhi baku</small></div>" +
      '<div><b style="color:' + (tms.length ? "var(--er)" : "inherit") + '">' + tms.length + "</b><small>tidak memenuhi</small></div></div>";
    var numPar = daftar.filter(function (p) { return p[2] === "n"; });
    h += '<div class="card"><div class="tabs">' + numPar.map(function (p) { return '<button data-rk="par:' + p[0] + '" class="' + (RK.par === p[0] ? "on" : "") + '">' + p[1] + "</button>"; }).join("") + "</div>" +
      grafik(rows, RK.par, fis) + "</div>";
    h += "<h3 style='margin:6px 0 8px;font-size:15px'>Data terbaru</h3>" + (rows.length ? rows.slice().reverse().slice(0, 60).map(function (r) { return itemHtml(r, RK.jenis); }).join("")
      : '<p class="muted">Belum ada data pada rentang ini.</p>');
    e.innerHTML = h;
    $("#fTitik").onchange = function () { RK.titik = this.value; gambarRekap(); };
    $("#fHari").onchange = function () { RK.hari = Number(this.value); gambarRekap(); };
  }
  function grafik(rows, par, fis) {
    var kol = KOLOM[par], bm = kf().baku[par], kt = fis ? "Tanggal" : "Tanggal Sampling";
    var pts = rows.map(function (r) { var v = num(r[kol]); return v == null || isNaN(v) ? null : { t: String(r[kt]) + " " + (r["Jam"] || ""), v: v, ms: (function () { var c = cekPar(par, v); return !c || c.ok; })(), nilai: r["Hasil"] !== "Dicatat" }; })
      .filter(Boolean).sort(function (a, b) { return a.t < b.t ? -1 : 1; });
    if (!pts.length) return '<p class="muted">Belum ada nilai ' + esc(kol) + " pada rentang ini.</p>";
    var W = 600, H = 220, L = 44, R = 10, T = 12, B = 26;
    var vs = pts.map(function (p) { return p.v; });
    if (bm && bm.min != null) vs.push(bm.min); if (bm && bm.maks != null) vs.push(bm.maks);
    var lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs); if (lo === hi) { lo -= 1; hi += 1; }
    var pad = (hi - lo) * 0.08; lo -= pad; hi += pad; if (lo < 0 && Math.min.apply(null, pts.map(function (p) { return p.v; })) >= 0) lo = 0;
    var x = function (i) { return L + (pts.length === 1 ? (W - L - R) / 2 : i * (W - L - R) / (pts.length - 1)); };
    var y = function (v) { return T + (hi - v) * (H - T - B) / (hi - lo); };
    var s = '<svg class="chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Grafik ' + esc(kol) + '">';
    for (var g = 0; g <= 4; g++) { var gv = lo + (hi - lo) * g / 4; s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(gv) + '" y2="' + y(gv) + '" stroke="#e2e8f0"/><text x="' + (L - 6) + '" y="' + (y(gv) + 4) + '" font-size="11" text-anchor="end" fill="#5b6f86">' + fmt(Math.round(gv * 100) / 100) + "</text>"; }
    [["min", bm && bm.min], ["maks", bm && bm.maks]].forEach(function (b) { if (b[1] == null) return; s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(b[1]) + '" y2="' + y(b[1]) + '" stroke="#b91c1c" stroke-dasharray="5 4"/><text x="' + (W - R - 2) + '" y="' + (y(b[1]) - 4) + '" font-size="11" text-anchor="end" fill="#b91c1c">' + b[0] + " " + fmt(b[1]) + "</text>"; });
    s += '<polyline fill="none" stroke="#0891b2" stroke-width="2" points="' + pts.map(function (p, i) { return x(i) + "," + y(p.v); }).join(" ") + '"/>';
    pts.forEach(function (p, i) { s += '<circle cx="' + x(i) + '" cy="' + y(p.v) + '" r="4" fill="' + (!p.nilai ? "#94a3b8" : p.ms ? "#15803d" : "#b91c1c") + '"><title>' + esc(tglIndo(p.t) + " " + p.t.slice(11) + ": " + fmt(p.v)) + "</title></circle>"; });
    s += '<text x="' + L + '" y="' + (H - 6) + '" font-size="11" fill="#5b6f86">' + esc(tglIndo(pts[0].t)) + '</text><text x="' + (W - R) + '" y="' + (H - 6) + '" font-size="11" text-anchor="end" fill="#5b6f86">' + esc(tglIndo(pts[pts.length - 1].t)) + "</text></svg>";
    return s + '<p class="muted">● hijau memenuhi · ● merah tidak memenuhi · ● abu titik proses · garis putus = baku mutu ' + esc(batasTeks(bm)) + " " + esc(satuan(par)) + "</p>";
  }
  function pillStatus(r) {
    var h = r["Hasil"], v = r["Status Verifikasi"], rl = r["Keputusan Rilis"];
    return '<span class="pill ' + (h === "Memenuhi" ? "ok" : h === "Tidak Memenuhi" ? "er" : "") + '">' + esc(h || "–") + "</span>" +
      '<span class="pill ' + (v === "Disetujui" ? "ok" : v === "Ditolak" ? "er" : "wr") + '">' + esc(v || "Menunggu") + "</span>" +
      (rl ? '<span class="pill ' + (/Lulus/.test(rl) ? "bl" : "er") + '">' + esc(rl) + "</span>" : "");
  }
  function itemHtml(r, jenis) {
    var fis = jenis === "fisik", daftar = fis ? FISIK : MIKRO;
    var ring = daftar.filter(function (p) { return r[KOLOM[p[0]]] !== "" && r[KOLOM[p[0]]] != null; }).slice(0, 5)
      .map(function (p) { return p[1] + " " + fmt(r[KOLOM[p[0]]]); }).join(" · ");
    return '<button class="item ' + (r["Hasil"] === "Tidak Memenuhi" ? "tms" : r["Hasil"] === "Memenuhi" ? "ms" : "") + '" data-act="detail" data-j="' + jenis + '" data-id="' + esc(r["ID"]) + '">' +
      '<div class="r1"><b>' + esc(r["Titik Sampel"]) + (r["Kemasan"] ? " · " + esc(r["Kemasan"]) : "") + "</b>" + pillStatus(r) + "</div>" +
      '<div class="r2">' + esc(tglIndo(fis ? r["Tanggal"] : r["Tanggal Sampling"])) + (fis && r["Jam"] ? " " + esc(r["Jam"]) : "") + (r["Kode Batch"] ? " · Batch " + esc(r["Kode Batch"]) : "") + " · " + esc(r["Operator"]) + "</div>" +
      '<div class="r2">' + esc(ring) + "</div></button>";
  }
  function cariRow(j, id) { return (RW[j] || []).filter(function (r) { return r["ID"] === id; })[0]; }
  function detail(j, id) {
    var r = cariRow(j, id); if (!r) return;
    var fis = j === "fisik", daftar = fis ? FISIK : MIKRO, tmsList = String(r["Parameter Tidak Memenuhi"] || "").split(/,\s*/);
    var kv = '<div class="kv">' +
      "<span>Tanggal</span><span>" + esc(tglIndo(fis ? r["Tanggal"] : r["Tanggal Sampling"])) + (fis ? " " + esc(r["Jam"]) : "") + "</span>" +
      (!fis ? "<span>Tanggal baca</span><span>" + esc(tglIndo(r["Tanggal Baca"])) + "</span>" : "") +
      "<span>Titik</span><span>" + esc(r["Titik Sampel"]) + "</span><span>Kemasan</span><span>" + esc(r["Kemasan"] || "–") + "</span>" +
      "<span>Batch</span><span>" + esc(r["Kode Batch"] || "–") + "</span><span>Operator</span><span>" + esc(r["Operator"]) + "</span>";
    daftar.forEach(function (p) {
      var v = r[KOLOM[p[0]]]; if (v === "" || v == null) return;
      var x = tmsList.indexOf((kf().baku[p[0]] || {}).nama) >= 0;
      kv += "<span>" + p[1] + "</span><span" + (x ? ' class="x"' : "") + ">" + esc(fmt(v)) + " " + esc(satuan(p[0])) + (x ? " ✗" : "") + "</span>";
    });
    if (r["Catatan"]) kv += "<span>Catatan</span><span>" + esc(r["Catatan"]) + "</span>";
    if (r["Tindakan Koreksi"]) kv += "<span>Tindakan</span><span>" + esc(r["Tindakan Koreksi"]) + "</span>";
    if (r["Diverifikasi Oleh"]) kv += "<span>Verifikator</span><span>" + esc(r["Diverifikasi Oleh"]) + " · " + esc(r["Waktu Verifikasi"]) + "</span>";
    if (r["Catatan Koordinator"]) kv += "<span>Catatan koord.</span><span>" + esc(r["Catatan Koordinator"]) + "</span>";
    kv += "</div>";
    var aksi = koord() && r["Status Verifikasi"] === "Menunggu" ? '<button class="btn" data-act="verifForm" data-j="' + j + '" data-id="' + esc(id) + '">Verifikasi</button>' : '<button class="btn sec" data-act="tutup">Tutup</button>';
    sheet("<h2>" + (fis ? "Uji fisik-kimia" : "Uji mikrobiologi") + "</h2><div class='r1'>" + pillStatus(r) + "</div>" + kv + aksi);
  }

  // ---------- verifikasi (koordinator) ----------
  var VF = { jenis: "fisik", semua: false };
  function verif() {
    if (!koord()) return beranda();
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>✅ Verifikasi & Rilis Batch</h2><div id="vf"><p class="muted">Memuat…</p></div>';
    gambarVerif(); muatRiwayat(true).then(gambarVerif);
  }
  function gambarVerif() {
    var e = $("#vf"); if (!e) return;
    var nF = RW.fisik.filter(function (r) { return r["Status Verifikasi"] === "Menunggu"; }).length, nM = RW.mikro.filter(function (r) { return r["Status Verifikasi"] === "Menunggu"; }).length;
    var rows = (RW[VF.jenis] || []).filter(function (r) { return VF.semua || r["Status Verifikasi"] === "Menunggu"; }).slice().reverse();
    // tidak memenuhi tampil paling atas
    rows.sort(function (a, b) { return (b["Hasil"] === "Tidak Memenuhi") - (a["Hasil"] === "Tidak Memenuhi"); });
    e.innerHTML = '<div class="tabs"><button data-vf="jenis:fisik" class="' + (VF.jenis === "fisik" ? "on" : "") + '">Fisik-kimia (' + nF + ')</button><button data-vf="jenis:mikro" class="' + (VF.jenis === "mikro" ? "on" : "") + '">Mikrobiologi (' + nM + ")</button></div>" +
      '<label class="row muted" style="margin-bottom:10px"><input type="checkbox" id="vfSemua"' + (VF.semua ? " checked" : "") + "> tampilkan juga yang sudah diverifikasi</label>" +
      (rows.length ? rows.slice(0, 80).map(function (r) { return itemHtml(r, VF.jenis); }).join("") : '<div class="note ok">Tidak ada data yang menunggu verifikasi. 👍</div>');
    $("#vfSemua").onchange = function () { VF.semua = this.checked; gambarVerif(); };
  }
  function verifForm(j, id) {
    var r = cariRow(j, id); if (!r) return;
    var tms = r["Hasil"] === "Tidak Memenuhi", produk = /produk/i.test(r["Titik Sampel"] || "");
    var V = { status: "Disetujui", rilis: produk ? (tms ? "Ditahan (Karantina)" : "Lulus Rilis") : "" };
    sheet("<h2>Verifikasi hasil uji</h2><p class='muted'>" + esc(r["Titik Sampel"]) + " · " + esc(tglIndo(j === "fisik" ? r["Tanggal"] : r["Tanggal Sampling"])) + (r["Kode Batch"] ? " · Batch " + esc(r["Kode Batch"]) : "") + "</p>" +
      (tms ? '<div class="note er">Tidak memenuhi: ' + esc(r["Parameter Tidak Memenuhi"]) + "<br>Tindakan operator: " + esc(r["Tindakan Koreksi"] || "–") + "</div>" : "") +
      '<label class="f">Status<div class="opsi" id="vSt"><button data-v="Disetujui" class="on">Disetujui</button><button data-v="Ditolak" class="bad">Ditolak (uji ulang)</button></div></label>' +
      '<label class="f" style="margin-top:10px">Keputusan rilis batch<div class="opsi" id="vRl">' + ["Lulus Rilis", "Ditahan (Karantina)", ""].map(function (x) { return '<button data-v="' + x + '" class="' + (V.rilis === x ? "on" : "") + (x === "Ditahan (Karantina)" ? " bad" : "") + '">' + (x || "Tidak terkait rilis") + "</button>"; }).join("") + "</div>" +
      (tms ? '<span class="hint" style="color:var(--er);font-weight:700">Hasil tidak memenuhi: batch sebaiknya ditahan sampai uji ulang memenuhi.</span>' : "") + "</label>" +
      '<label class="f" style="margin-top:10px">Catatan koordinator <span id="vWajib"></span><textarea id="vCat" placeholder="mis. hasil uji ulang, alasan penolakan"></textarea></label>' +
      '<div class="row" style="margin-top:14px"><button class="btn sec" data-act="tutup">Batal</button><button class="btn" id="vKirim">Simpan</button></div>');
    var pilih = function (g, key) { $(g).onclick = function (e) { var b = e.target.closest("button"); if (!b) return; V[key] = b.getAttribute("data-v"); $(g).querySelectorAll("button").forEach(function (x) { x.classList.toggle("on", x === b); }); $("#vWajib").innerHTML = V.status === "Ditolak" ? '<b style="color:var(--er)">(wajib)</b>' : ""; }; };
    pilih("#vSt", "status"); pilih("#vRl", "rilis");
    $("#vKirim").onclick = function () {
      var cat = $("#vCat").value.trim();
      if (V.status === "Ditolak" && !cat) return toast("Isi alasan penolakan");
      if (V.status === "Disetujui" && tms && V.rilis === "Lulus Rilis" && !confirmBox()) return;
      if (!navigator.onLine) return toast("Verifikasi perlu sinyal internet");
      var b = this; b.disabled = true; b.textContent = "Menyimpan…";
      panggil({ aksi: "verifikasi", jenis: j, id: id, status: V.status, rilis: V.rilis, catatan: cat }).then(function (res) {
        b.disabled = false; b.textContent = "Simpan";
        if (!res.ok) return toast(res.err || "Gagal menyimpan", 5000);
        r["Status Verifikasi"] = V.status; r["Keputusan Rilis"] = V.rilis; r["Diverifikasi Oleh"] = akun().nama; r["Catatan Koordinator"] = cat;
        simpan("riwayat", RW); tutupSheet(); toast("Tersimpan: " + V.status + (V.rilis ? " · " + V.rilis : "")); gambarVerif();
      }).catch(function () { b.disabled = false; b.textContent = "Simpan"; toast("Gagal menghubungi server"); });
    };
    function confirmBox() { var el = $("#vCat"); if (el.value.trim()) return true; toast("Batch tidak memenuhi tetapi akan dirilis: tulis dasar keputusannya di catatan", 5000); el.focus(); return false; }
  }

  // ---------- penerimaan bahan kemasan (surat jalan vendor) ----------
  var TR = ambil("terima", []);
  var KEP = ["Diterima", "Diterima bersyarat", "Karantina", "Ditolak"];
  function pillTerima(r) {
    var k = r["Keputusan"] || "Menunggu pemeriksaan", c = k === "Diterima" ? "ok" : k === "Ditolak" ? "er" : k === "Menunggu pemeriksaan" ? "wr" : "bl";
    return '<span class="pill ' + c + '">' + esc(k) + "</span>" + (r["Status Verifikasi"] === "Diverifikasi" ? ' <span class="pill ok">✓ diverifikasi</span>' : "");
  }
  function angkaID(n) { var x = Number(n); return isFinite(x) && String(n) !== "" ? x.toLocaleString("id-ID") : esc(n); }
  function muatTerima() {
    if (!navigator.onLine) return Promise.resolve(TR);
    return panggil({ aksi: "terima_daftar" }).then(function (j) { if (j.ok) { var srv = j.terima || [], ada = {}; srv.forEach(function (r) { ada[r["ID"]] = 1; }); var antre = {}; antrean().forEach(function (q) { if (q.req.aksi === "kirim_terima") antre[q.req.id] = 1; }); TR = srv.concat(TR.filter(function (r) { return !ada[r["ID"]] && antre[r["ID"]]; })); simpan("terima", TR); } return TR; }).catch(function () { return TR; });
  }
  function terima(tanpaMuat) {
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>📦 Penerimaan Bahan Kemasan</h2>' +
      '<div class="note bl">Catat setiap kiriman dari surat jalan vendor, lalu periksa fisik barang (jumlah, kebersihan, kemasan rusak, cetakan label) sebelum dipakai produksi.</div>' +
      (pengawas() ? "" : '<button class="btn" data-act="terimaBaru" style="width:100%;margin-bottom:12px">+ Catat penerimaan</button>') + '<div id="trl"><p class="muted">Memuat…</p></div>';
    gambarTerima(); if (!tanpaMuat) muatTerima().then(gambarTerima);
  }
  function gambarTerima() {
    var e = $("#trl"); if (!e) return;
    var tunggu = TR.filter(function (r) { return (r["Keputusan"] || "Menunggu pemeriksaan") === "Menunggu pemeriksaan"; }).length;
    var rows = TR.slice().reverse();
    e.innerHTML = (tunggu ? '<div class="note wr"><b>' + tunggu + " barang menunggu pemeriksaan.</b> Ketuk untuk mencatat hasil periksa.</div>" : "") +
      (rows.length ? rows.map(function (r) {
        return '<button class="item ' + (r["Keputusan"] === "Ditolak" ? "tms" : r["Keputusan"] === "Diterima" ? "ms" : "") + '" data-act="terimaDetail" data-id="' + esc(r["ID"]) + '">' +
          '<div class="r1"><b>' + esc(r["Nama Barang"]) + "</b>" + pillTerima(r) + "</div>" +
          '<div class="r2">' + angkaID(r["Jumlah"]) + " " + esc(r["Satuan"]) + (r["Koli / Kemasan"] ? " · " + esc(r["Koli / Kemasan"]) : "") + "</div>" +
          '<div class="r2">' + esc(r["Pemasok"]) + " · " + esc(r["Jenis Dokumen"]) + " " + esc(r["No. Dokumen"]) + " · " + esc(tglIndo(r["Tanggal Dokumen"])) + "</div></button>";
      }).join("") : '<div class="note">Belum ada catatan penerimaan.</div>');
  }
  function terimaDetail(id) {
    var r = TR.filter(function (x) { return x["ID"] === id; })[0]; if (!r) return;
    var kv = '<div class="card"><div class="kv">';
    ["Pemasok", "Jenis Dokumen", "No. Dokumen", "Tanggal Dokumen", "No. PO / Order", "Pengangkut / Nopol", "Kode Barang", "Spesifikasi", "Jumlah", "Koli / Kemasan", "Tanggal Terima", "Kondisi Fisik", "Catatan", "Dicatat Oleh", "Diverifikasi Oleh"].forEach(function (c) {
      var v = r[c]; if (v === "" || v == null) return;
      if (c === "Jumlah") v = Number(v).toLocaleString("id-ID") + " " + (r["Satuan"] || "");
      if (/^Tanggal/.test(c)) v = tglIndo(v);
      kv += "<span>" + esc(c) + "</span><span>" + esc(v) + "</span>";
    });
    kv += "</div></div>";
    var P = { keputusan: r["Keputusan"] && r["Keputusan"] !== "Menunggu pemeriksaan" ? r["Keputusan"] : "" };
    sheet("<h2>" + esc(r["Nama Barang"]) + "</h2><div class='r1'>" + pillTerima(r) + "</div>" + kv +
      "<h3 style='font-size:15px;margin:10px 0 6px'>Hasil pemeriksaan</h3>" +
      '<label class="f">Tanggal diterima di gudang<input type="date" id="tTgl" value="' + esc(r["Tanggal Terima"] || isoTgl(new Date())) + '"></label>' +
      '<label class="f" style="margin-top:8px">Kondisi fisik<div class="opsi" id="tKon">' + ["Baik", "Kemasan rusak sebagian", "Kotor / basah", "Jumlah kurang"].map(function (x) { return '<button data-v="' + x + '" class="' + (r["Kondisi Fisik"] === x ? "on" : "") + '">' + x + "</button>"; }).join("") + "</div></label>" +
      '<label class="f" style="margin-top:8px">Jumlah hasil hitung (' + esc(r["Satuan"] || "") + ')<input type="number" id="tJml" min="0" step="any" inputmode="decimal" value="' + esc(r["Jumlah"] || "") + '"></label>' +
      '<p class="muted" style="font-size:12px;margin:4px 0 0">Stok gudang mengikuti angka ini bila keputusan Diterima / Diterima bersyarat; bila keputusan diubah, stok dikoreksi otomatis.</p>' +
      '<label class="f" style="margin-top:8px">Keputusan<div class="opsi" id="tKep">' + KEP.map(function (x) { return '<button data-v="' + x + '" class="' + (P.keputusan === x ? "on" : "") + (x === "Ditolak" ? " bad" : "") + '">' + x + "</button>"; }).join("") + "</div></label>" +
      '<label class="f" style="margin-top:8px">Catatan<textarea id="tCat" placeholder="mis. jumlah dihitung ulang, label tercetak jelas, 1 roll penyok"></textarea></label>' +
      (koord() && r["Status Verifikasi"] !== "Diverifikasi" ? '<label class="row muted" style="margin-top:8px"><input type="checkbox" id="tVer"> verifikasi sebagai koordinator</label>' : "") +
      '<div class="row" style="margin-top:14px"><button class="btn sec" data-act="tutup">Tutup</button><button class="btn" id="tSimpan">Simpan pemeriksaan</button></div>');
    var pilih = function (g, key) { $(g).onclick = function (e) { var b = e.target.closest("button"); if (!b) return; P[key] = b.getAttribute("data-v"); $(g).querySelectorAll("button").forEach(function (x) { x.classList.toggle("on", x === b); }); }; };
    pilih("#tKon", "kondisi"); pilih("#tKep", "keputusan");
    $("#tSimpan").onclick = function () {
      if (!P.keputusan) return toast("Pilih keputusan");
      if (P.keputusan === "Ditolak" && !$("#tCat").value.trim()) return toast("Tulis alasan penolakan");
      var jml = Number(String($("#tJml").value || "").replace(",", ".")), terima = P.keputusan === "Diterima" || P.keputusan === "Diterima bersyarat";
      if (terima && !(P.kondisi || r["Kondisi Fisik"])) return toast("Pilih kondisi fisik dulu");
      if (terima && !(jml > 0)) return toast("Isi jumlah hasil hitung");
      var req = { aksi: "periksa_terima", id: id, tglTerima: $("#tTgl").value, kondisi: P.kondisi || "", jumlah: jml > 0 ? jml : "", keputusan: P.keputusan, catatan: $("#tCat").value.trim(), verif: !!($("#tVer") && $("#tVer").checked) };
      r["Tanggal Terima"] = req.tglTerima; if (req.kondisi) r["Kondisi Fisik"] = req.kondisi; if (jml > 0) r["Jumlah"] = jml; r["Keputusan"] = req.keputusan;
      if (req.verif) { r["Status Verifikasi"] = "Diverifikasi"; r["Diverifikasi Oleh"] = akun().nama; }
      simpan("terima", TR); kirim(req, "Pemeriksaan " + r["Nama Barang"]); tutupSheet(); toast("Tersimpan"); gambarTerima();
    };
  }
  function terimaBaru() {
    var d = ambil("draf_terima", { tglDok: isoTgl(new Date()), tglTerima: isoTgl(new Date()), satuan: "PCS", jenisDok: "Surat Jalan" });
    var f = function (id, lab, tipe, ph) { return '<label class="f">' + lab + '<input id="n_' + id + '" type="' + (tipe || "text") + '" value="' + esc(d[id] || "") + '"' + (ph ? ' placeholder="' + esc(ph) + '"' : "") + (id === "nama" ? ' list="dlBarang"' : id === "pemasok" ? ' list="dlPemasok"' : "") + "></label>"; };
    app.innerHTML = '<button class="back" data-act="terima">‹ Penerimaan</button><h2>Catat penerimaan</h2>' +
      '<datalist id="dlBarang"><option>Preform 10,1 gr Blue 1</option><option>Tutup botol blank blue 19 SN</option><option>Label AMDK Bakula 330 mL</option><option>Shrink wrap polos Bakula 330 mL (roll)</option></datalist>' +
      '<datalist id="dlPemasok"><option>PT Niaga Sejahtera Plastik Industri (Ngoro, Mojokerto)</option><option>PT Voda Indonesia (Kediri)</option></datalist>' +
      '<div class="card">' + f("pemasok", "Pemasok / vendor") + '<div class="grid">' + f("jenisDok", "Jenis dokumen") + f("noDok", "No. surat jalan") + "</div>" +
      '<div class="grid">' + f("tglDok", "Tanggal dokumen", "date") + f("tglTerima", "Tanggal diterima", "date") + "</div>" + f("noPo", "No. PO / order", "", "mis. PO/KO 040/OC/NGR/XI/26") + f("angkut", "Pengangkut / nopol") + "</div>" +
      '<div class="card">' + f("nama", "Nama barang") + f("spek", "Spesifikasi", "", "ukuran, bahan, warna") + '<div class="grid">' + f("jumlah", "Jumlah", "number") + f("satuan", "Satuan") + "</div>" + f("koli", "Koli / kemasan", "", "mis. 61 koli") + f("kode", "Kode barang vendor") + "</div>" +
      '<label class="f">Catatan<textarea id="n_catatan">' + esc(d.catatan || "") + "</textarea></label>" +
      '<div class="bar"><div class="in"><button class="btn" id="nKirim" style="width:100%">Simpan penerimaan</button></div></div>';
    app.oninput = function () { var o = {}; app.querySelectorAll("[id^=n_]").forEach(function (x) { o[x.id.slice(2)] = x.value; }); d = o; simpan("draf_terima", o); };
    $("#nKirim").onclick = function () {
      app.oninput();
      if (!String(d.nama || "").trim() || !String(d.pemasok || "").trim()) return toast("Isi pemasok dan nama barang");
      if (!(Number(d.jumlah) > 0)) return toast("Isi jumlah barang");
      var id = "TRM-" + uid(), row = { "ID": id, "Tanggal Dokumen": d.tglDok, "Tanggal Terima": d.tglTerima, "Pemasok": d.pemasok, "Jenis Dokumen": d.jenisDok, "No. Dokumen": d.noDok, "No. PO / Order": d.noPo,
        "Pengangkut / Nopol": d.angkut, "Kode Barang": d.kode, "Nama Barang": d.nama, "Spesifikasi": d.spek, "Jumlah": Number(d.jumlah), "Satuan": d.satuan, "Koli / Kemasan": d.koli, "Keputusan": "Menunggu pemeriksaan", "Catatan": d.catatan, "Dicatat Oleh": akun().nama };
      TR.push(row); simpan("terima", TR); hapus("draf_terima"); app.oninput = null;
      kirim({ aksi: "kirim_terima", id: id, data: d }, "Penerimaan " + d.nama); toast("Penerimaan dicatat"); terima(true);
    };
  }

  // ---------- baku mutu ----------
  function bakuMutu() {
    var k = kf(), h = '<button class="back" data-act="beranda">‹ Beranda</button><h2>📋 Baku Mutu</h2>' +
      '<div class="note bl">' + esc(k.produk || "Jenis produk belum diisi") + '. Batas diatur koordinator di tab <b>Baku_Mutu</b> Google Sheet.</div><div class="card"><div class="kv">';
    FISIK.concat(MIKRO).forEach(function (p) { var bm = k.baku[p[0]]; h += "<span>" + p[1] + "</span><span><b>" + esc(batasTeks(bm)) + "</b> " + esc(satuan(p[0])) + "</span>"; });
    h += "</div></div><h3 style='font-size:15px;margin:6px 0 8px'>Titik sampel</h3><div class='card'><div class='kv'>" +
      k.titik.map(function (t) { return "<span>" + esc(t.nama) + "</span><span>" + (t.nilai ? '<span class="pill ok">dinilai</span>' : '<span class="pill">dicatat</span>') + "</span>"; }).join("") + "</div></div>";
    var dasar = Object.keys(k.baku).map(function (x) { return k.baku[x].dasar; }).filter(Boolean)[0];
    if (dasar) h += '<p class="muted">Dasar: ' + esc(dasar) + "</p>";
    app.innerHTML = h;
  }

  // ---------- navigasi ----------
  document.addEventListener("click", function (e) {
    var t = e.target.closest("[data-act],[data-rk],[data-vf]"); if (!t) return;
    var rk = t.getAttribute("data-rk"), vf = t.getAttribute("data-vf");
    if (rk) { var a = rk.split(":"); RK[a[0]] = a[1]; return gambarRekap(); }
    if (vf) { var b = vf.split(":"); VF[b[0]] = b[1]; return gambarVerif(); }
    var act = t.getAttribute("data-act");
    if (wajibGanti() && !/^(keluar|tutup|beranda)$/.test(act)) return beranda();   // PIN awal harus diganti dulu
    if (act === "gd") { app.oninput = null; tutupSheet(); if (window.Gudang) window.Gudang.ke(t.getAttribute("data-gk")); return; }
    switch (act) {
      case "beranda": app.oninput = null; tutupSheet(); beranda(); window.scrollTo(0, 0); break;
      case "fisik": bukaForm("fisik"); window.scrollTo(0, 0); break;
      case "mikro": bukaForm("mikro"); window.scrollTo(0, 0); break;
      case "rekap": rekap(); break;
      case "verif": verif(); break;
      case "baku": bakuMutu(); break;
      case "terima": app.oninput = null; terima(); window.scrollTo(0, 0); break;
      case "terimaBaru": terimaBaru(); window.scrollTo(0, 0); break;
      case "terimaDetail": terimaDetail(t.getAttribute("data-id")); break;
      case "kirimUji": kirimUji(); break;
      case "bersihkan": hapus("draf_" + JENIS); F = formBaru(JENIS); gambarForm(); break;
      case "lagi": tutupSheet(); bukaForm(JENIS); window.scrollTo(0, 0); break;
      case "detail": detail(t.getAttribute("data-j"), t.getAttribute("data-id")); break;
      case "verifForm": verifForm(t.getAttribute("data-j"), t.getAttribute("data-id")); break;
      case "tutup": tutupSheet(); break;
      case "keluar": keluar(); break;
      case "lihatGagal": lihatGagal(); break;
      case "pantau": tutupSheet(); if (window.Tugas) window.Tugas.pantau(); window.scrollTo(0, 0); break;
      case "temuanTugas": tutupSheet(); if (window.Tugas) window.Tugas.temuan(); window.scrollTo(0, 0); break;
      case "tugas": app.oninput = null; tutupSheet(); if (window.Tugas) window.Tugas.buka(); window.scrollTo(0, 0); break;
      case "gantiPin": gantiPin(); break;
      case "kelolaAkun": app.oninput = null; tutupSheet(); kelolaAkun(); window.scrollTo(0, 0); break;
      case "gudang": app.oninput = null; tutupSheet(); if (window.Gudang) window.Gudang.buka(); window.scrollTo(0, 0); break;
      case "ulangGagal": (function () { var id = {}; antrean().forEach(function (x) { id[x.req.id] = 1; });
        simpan("antrean", antrean().concat(ambil("gagal", []).filter(function (x) { return x.req && !id[x.req.id]; }).map(function (x) { return { req: x.req, ket: x.ket, nama: x.nama || "" }; })));
        hapus("gagal"); tutupSheet(); infoAntrean(); toast("Dikirim ulang…"); kirimAntrean(); })(); break;
      case "hapusGagal": hapus("gagal"); tutupSheet(); infoAntrean(); break;
    }
  });

  // ---------- ganti PIN ----------
  function pinLemah(p) { return /^(\d)\1+$/.test(p) || "0123456789012345".indexOf(p) >= 0 || "9876543210987654".indexOf(p) >= 0 || /^(\d\d)\1\1$/.test(p) || /^(\d\d\d)\1$/.test(p); }
  // pesan tampil di dalam jendela (toast di bawah layar tertutup keyboard HP)
  function pesanForm(t, ok) { var m = $("#pM"); if (!m) return; m.className = "note " + (ok ? "ok" : "er"); m.style.display = "block"; m.textContent = t; m.scrollIntoView({ block: "nearest" }); }
  function isianPin(id, label, lama) { return '<label class="f">' + label + '<input id="' + id + '" type="password" inputmode="numeric" maxlength="' + (lama ? 8 : 6) + '" autocomplete="' + (lama ? "current-password" : "new-password") + '"></label>'; }
  function gantiPin() {
    sheet('<h2>Ganti PIN</h2><p class="muted">PIN baru 6 angka, tidak berulang/berurutan (mis. bukan 111111 atau 123456), dan tidak sama dengan PIN orang lain. Jangan beri tahu PIN Anda ke siapa pun.</p>' +
      isianPin("pL", "PIN lama", 1) + isianPin("pB", "PIN baru (6 angka)") + isianPin("pU", "Ulangi PIN baru") +
      '<div id="pM" class="note er" style="display:none;margin-top:10px"></div>' +
      '<div class="row" style="margin-top:12px"><button class="btn sec" data-act="tutup">Batal</button><button class="btn" id="pS">Simpan PIN</button></div>');
    $("#pS").onclick = function () { simpanPin($("#pL").value.replace(/\D/g, ""), function () { setTimeout(tutupSheet, 1800); }); };
  }
  function simpanPin(l, selesai) {
    var msg = pesanForm, a = akun(), b = $("#pB").value.replace(/\D/g, ""), u = $("#pU").value.replace(/\D/g, "");
    if (!a || l !== String(a.pin)) return msg("PIN lama salah. Isi PIN yang Anda pakai untuk masuk sekarang.");
    if (!/^\d{6}$/.test(b)) return msg("PIN baru harus tepat 6 angka (sekarang " + b.length + " angka).");
    if (pinLemah(b)) return msg("PIN baru terlalu mudah ditebak (angka sama/berurutan/berulang seperti 888888, 123456, 121212). Pilih kombinasi lain, mis. tanggal yang Anda ingat.");
    if (b !== u) return msg("Ulangan PIN baru tidak sama. Ketik ulang dengan teliti.");
    if (b === l) return msg("PIN baru sama dengan PIN lama.");
    if (!navigator.onLine) return msg("Perlu sinyal internet untuk ganti PIN.");
    $("#pS").disabled = true; msg("Menyimpan…", true);
    panggil({ aksi: "ganti_pin", pinBaru: b }).then(function (j) {
      if ($("#pS")) $("#pS").disabled = false;
      if (!j.ok) return msg(j.err || "Gagal menyimpan PIN.");
      gantiPinAntrean(a.pin, b); a.pin = b; a.wajib = 0; simpan("akun", a); msg("PIN berhasil diganti. Gunakan PIN baru setiap masuk.", true); toast("PIN berhasil diganti", 3500); selesai();
    }).catch(function () { if ($("#pS")) $("#pS").disabled = false; msg("Gagal terhubung ke server. Coba lagi saat sinyal bagus."); });
  }
  // masuk pertama dengan PIN awal dari pengawas: wajib diganti (kecuali sedang tanpa sinyal, agar tetap bisa bekerja)
  function wajibGanti() { var a = akun(); return !!(a && a.wajib && navigator.onLine); }
  function layarPinAwal() {
    var a = akun(); $("#sub").textContent = a.nama + " · " + (a.jabatan || a.peran);
    if ($("#pinAwal")) return;
    app.innerHTML = '<div class="card" id="pinAwal"><h2>Buat PIN Anda sendiri</h2><p class="muted">Halo ' + esc(String(a.nama).split(",")[0]) + ', Anda masuk dengan PIN awal. Ganti sekarang dengan 6 angka yang hanya Anda yang tahu. Jangan berulang/berurutan (mis. 111111, 121212, 123456).</p>' +
      isianPin("pB", "PIN baru (6 angka)") + isianPin("pU", "Ulangi PIN baru") + '<div id="pM" class="note er" style="display:none;margin-top:10px"></div>' +
      '<button class="btn" id="pS" style="margin-top:12px">Simpan & lanjut</button><button class="btn sec" style="margin-top:10px" data-act="keluar">Keluar</button></div>';
    $("#pS").onclick = function () { simpanPin(String(a.pin), function () { beranda(); window.scrollTo(0, 0); }); };
  }

  // ---------- kelola akun (khusus Pengawas; hak diperiksa lagi di Apps Script) ----------
  var KA = null;
  function kelolaAkun() {
    if (!pengawas()) return toast("Kelola Akun hanya untuk Pengawas");
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>👥 Kelola Akun</h2><p class="muted">Petugas yang boleh masuk aplikasi. PIN tidak pernah ditampilkan.</p><div id="kaIsi"><p class="muted">Memuat…</p></div>';
    var e = $("#kaIsi"), a = akun();
    if (!/^\d{6}$/.test(a.pin) || pinLemah(a.pin)) return kaLemah(e);
    if (!navigator.onLine) { e.innerHTML = '<div class="note wr">Perlu sinyal internet untuk mengelola akun.</div>'; return; }
    panggil({ aksi: "akun_daftar" }).then(function (j) {
      if (!document.body.contains(e)) return;
      if (j.kode === "PINLEMAH") return kaLemah(e);
      if (!j.ok) { e.innerHTML = '<div class="note er">' + esc(j.err || "Gagal memuat") + '</div><button class="btn sec" data-act="kelolaAkun">Coba lagi</button>'; return; }
      KA = j; gambarAkun(e);
    }).catch(function () { if (document.body.contains(e)) e.innerHTML = '<div class="note er">Server belum menjawab. Coba lagi sebentar.</div><button class="btn sec" data-act="kelolaAkun">Coba lagi</button>'; });
  }
  function kaLemah(e) {
    e.innerHTML = '<div class="note wr"><b>Ganti PIN Anda dulu.</b><br>Akun ini bisa membuat akun dan mengatur ulang PIN petugas lain, jadi PIN-nya harus 6 angka dan tidak mudah ditebak.</div><button class="btn" data-act="gantiPin">Ganti PIN saya</button><button class="btn sec" style="margin-top:10px" data-act="kelolaAkun">Sudah diganti, lanjut</button>';
  }
  function gambarAkun(e) {
    e.innerHTML = '<button class="btn" id="kaBaru">+ Tambah petugas</button><div class="kal">' + KA.akun.map(function (x, i) {
      var saya = /pengawas/i.test(x.jabatan), st = !x.aktif ? ["", "Nonaktif"] : !x.adaPin ? ["wr", "PIN belum diisi"] : x.wajib ? ["wr", "Belum ganti PIN awal"] : ["ok", "Aktif"];
      return '<button class="kai' + (x.aktif ? "" : " mati") + '" data-ka="' + i + '"' + (saya ? " disabled" : "") + '><span class="kan"><b>' + esc(x.nama) + "</b><small>" + esc(x.jabatan) + '</small></span><span class="chip ' + st[0] + '">' + st[1] + "</span></button>"; }).join("") + "</div>";
    $("#kaBaru").onclick = function () { formAkun(null); };
    [].forEach.call(e.querySelectorAll("[data-ka]"), function (b) { b.onclick = function () { formAkun(KA.akun[Number(b.getAttribute("data-ka"))]); }; });
  }
  function formAkun(x) {
    var pil = '<label class="f">Jabatan<select id="kJ">' + (x ? "" : '<option value="">– pilih jabatan –</option>') + KA.jabatan.map(function (j) { return "<option" + (x && x.jabatan === j ? " selected" : "") + ">" + esc(j) + "</option>"; }).join("") + "</select></label>";
    var pinAwal = '<label class="f">' + (x ? "PIN awal baru" : "PIN awal") + ' (6 angka)<input id="kP" type="text" inputmode="numeric" maxlength="6" autocomplete="off"></label><p class="muted">Sampaikan langsung ke orangnya. Dia wajib menggantinya saat pertama masuk.</p>';
    var pesan = '<div id="pM" class="note er" style="display:none;margin-top:10px"></div>';
    if (!x) sheet('<h2>Tambah petugas</h2><label class="f">Nama lengkap<input id="kN" type="text" maxlength="60" autocomplete="off" autocapitalize="words"></label>' + pil + pinAwal + pesan +
      '<div class="row" style="margin-top:12px"><button class="btn sec" data-act="tutup">Batal</button><button class="btn" id="kS">Simpan</button></div>');
    else sheet("<h2>" + esc(x.nama) + "</h2>" + pil + '<label class="kak"><input type="checkbox" id="kA"' + (x.aktif ? " checked" : "") + '> Akun aktif (boleh masuk)</label><button class="btn" id="kS">Simpan jabatan & status</button><hr class="kag">' +
      '<h3>' + (x.adaPin ? "Lupa PIN?" : "PIN belum diisi") + "</h3>" + pinAwal + '<button class="btn sec" id="kR">' + (x.adaPin ? "Atur ulang PIN" : "Simpan PIN awal") + "</button>" + pesan + '<button class="btn sec" style="margin-top:10px" data-act="tutup">Tutup</button>');
    var kirimA = function (aksi, data, sukses) {
      if (!navigator.onLine) return pesanForm("Perlu sinyal internet.");
      var tb = [$("#kS"), $("#kR")]; tb.forEach(function (b) { if (b) b.disabled = true; }); pesanForm("Menyimpan…", true);
      panggil({ aksi: aksi, data: data }).then(function (j) {
        tb.forEach(function (b) { if (b) b.disabled = false; });
        if (!j.ok) return pesanForm(j.err || "Gagal menyimpan.");
        tutupSheet(); toast(sukses, 4500); kelolaAkun();
      }).catch(function () { tb.forEach(function (b) { if (b) b.disabled = false; }); pesanForm("Server belum menjawab. Tutup, lalu lihat daftar: bila belum berubah, coba lagi."); });
    };
    var pin = function () { var p = $("#kP").value.trim(); if (/^\d{6}$/.test(p)) return p; pesanForm("PIN awal harus tepat 6 angka."); return ""; };
    $("#kS").onclick = function () {
      if (x) return kirimA("akun_ubah", { baris: x.baris, nama: x.nama, jabatan: $("#kJ").value, aktif: $("#kA").checked }, "Akun " + x.nama + " diperbarui");
      var n = $("#kN").value.replace(/\s+/g, " ").trim(), p; if (n.length < 3) return pesanForm("Isi nama lengkap petugas.");
      if (!$("#kJ").value) return pesanForm("Pilih jabatannya."); if (!(p = pin())) return;
      kirimA("akun_tambah", { nama: n, jabatan: $("#kJ").value, pinAwal: p }, "Akun " + n + " siap dipakai");
    };
    if ($("#kR")) $("#kR").onclick = function () { var p = pin(); if (p) kirimA("akun_pin", { baris: x.baris, nama: x.nama, pinAwal: p }, "PIN awal " + x.nama + " tersimpan"); };
  }
  // ---------- menu bawah (pola OPS Bakula) ----------
  var NAVI = { akun: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.5-4 3-6 6.5-6s6 2 6.5 6M18.5 8v6M15.5 11h6"/>', home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>', pantau: '<circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19 5a10 10 0 0 1 0 14M5 19A10 10 0 0 1 5 5"/>',
    ver: '<path d="M9 12l2 2 4-4"/><path d="M12 3l7 3v6c0 5-3.5 8-7 9-3.5-1-7-4-7-9V6z"/>', tmn: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9L2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
    tugas: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>', gudang: '<path d="M3 9l9-6 9 6v11H3z"/><path d="M8 20v-6h8v6"/>',
    fisik: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3"/><path d="M7.5 15h9"/>', mikro: '<circle cx="12" cy="12" r="4"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.5 2.5M16.5 16.5L19 19M5 19l2.5-2.5M16.5 7.5L19 5"/>',
    rekap: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>', terima: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
    baku: '<path d="M9 4h6v3H9z"/><path d="M15 5h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h3"/><path d="M9 12h6M9 16h4"/>',
    pin: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>', keluar: '<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4M6 12h10"/>' };
  function navGambar(aktif) {
    var n = $("#navb"), a = akun(); if (!n) return; if (!a) { n.innerHTML = ""; document.body.classList.remove("pnav"); return; }
    var pantau = bolehPantau();
    // x[3] = tampil juga di menu bawah HP (4 butir); sisanya hanya di menu samping layar lebar
    var k = koord(), it = [["beranda", "home", "Beranda", 1]];
    if (pantau) it.push(["pantau", "pantau", "Pantau Petugas", 1]);
    it.push(["tugas", "tugas", "Tugas Harian", !pantau]);
    if (!pengawas()) it.push(["fisik", "fisik", "Uji Fisik-Kimia"], ["mikro", "mikro", "Uji Mikrobiologi"]);
    it.push(["rekap", "rekap", "Riwayat & Grafik"]);
    if (k) it.push(["verif", "ver", "Verifikasi & Rilis", pantau]);
    it.push(["gudang", "gudang", "Gudang & Distribusi", !pantau || !k], ["terima", "terima", "Penerimaan Bahan"], ["temuanTugas", "tmn", "Temuan", 1], ["baku", "baku", "Baku Mutu"],
      ["kelolaAkun", "akun", "Kelola Akun"], ["gantiPin", "pin", "Ganti PIN", 0, "sep"], ["keluar", "keluar", "Keluar"]);
    var pendek = { "Pantau Petugas": "Pantau", "Tugas Harian": "Tugas", "Verifikasi & Rilis": "Verifikasi", "Gudang & Distribusi": "Gudang" };
    if (!pengawas()) it = it.filter(function (x) { return x[0] !== "kelolaAkun"; });
    n.innerHTML = '<div class="nvh">' + esc(a.nama) + "<small>" + esc(a.jabatan || a.peran || "") + "</small></div>" + it.map(function (x) {
      var c = [x[3] ? "" : "dk", x[4] || "", x[0] === aktif ? "on" : ""].join(" ").trim();
      return '<button type="button" data-act="' + x[0] + '"' + (c ? ' class="' + c + '"' : "") + ' title="' + x[2] + '"><svg viewBox="0 0 24 24">' + NAVI[x[1]] + '</svg><span class="lp">' + x[2] + '</span><span class="lm">' + (pendek[x[2]] || x[2]) + "</span></button>"; }).join("");
    document.body.classList.add("pnav");
  }
  (function () {
    var n = document.createElement("nav"); n.id = "navb"; n.setAttribute("aria-label", "Menu utama"); document.body.appendChild(n);
    document.addEventListener("click", function (e) { var b = e.target.closest("[data-act]"); if (!b || n.contains(b)) return;
      var x = b.getAttribute("data-act"); if (n.querySelector('[data-act="' + x + '"]') && !/^(gantiPin|keluar)$/.test(x)) navGambar(x); });
    n.addEventListener("click", function (e) { var b = e.target.closest("[data-act]"); if (b && !/^(gantiPin|keluar)$/.test(b.getAttribute("data-act"))) navGambar(b.getAttribute("data-act")); });
    new MutationObserver(function () { n.classList.toggle("sembunyi", !!app.querySelector(".bar") || !akun() || !!app.querySelector("#pinAwal")); n.classList.toggle("anon", !akun()); if (!akun() && n.innerHTML) { n.innerHTML = ""; document.body.classList.remove("pnav"); } if (!n.innerHTML && akun()) navGambar("beranda"); }).observe(app, { childList: true });
  })();

  // dipakai modul gudang.js
  window.QC = { ikon: ikon, app: app, $: $, simpan: simpan, ambil: ambil, hapus: hapus, esc: esc, uid: uid, isoTgl: isoTgl, tglIndo: tglIndo, toast: toast, sheet: sheet,
    tutupSheet: tutupSheet, panggil: panggil, kirim: kirim, akun: akun, beranda: beranda, antrean: antrean,
    riwayat: function () { return RW; }, navAktif: function (x) { navGambar(x); }, muatRiwayat: function (p) { return muatRiwayat(p); }, konfig: kf };
  net();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(function () {});
  // ---------- tombol/gestur kembali HP: kembali ke layar sebelumnya, bukan keluar aplikasi ----------
  // Catatan: riwayat TIDAK ditambah (pushState) selama gestur kembali masih berjalan, karena di
  // Safari iPhone & sebagian Android hal itu membuat layar macet/tidak bisa disentuh.
  (function () {
    var sibuk = 0, tP = 0, siapKeluar = 0, CAD = 3;   // CAD = cadangan langkah kembali
    function pasang() { if (sibuk) return; try { var n = history.state && history.state.qc ? history.state.n || 1 : 0; while (n < CAD) { n++; history.pushState({ qc: 1, n: n }, ""); } } catch (e) {} }
    function pasangNanti(ms) { clearTimeout(tP); tP = setTimeout(function () { sibuk = 0; pasang(); }, ms || 400); }
    function bersih() {   // lepas lapisan yang bisa tertinggal & menutupi layar
      var sh = $("#sheet"), ov = $("#ov"), c = $("#cetak"), it = document.getElementById("intro");
      if (!sh.classList.contains("on")) ov.classList.remove("on");
      if (!c || !c.classList.contains("on")) document.body.classList.remove("mode-cetak");
      document.body.classList.remove("in-run", "in-buka"); if (it) it.remove();
      document.body.style.overflow = ""; document.documentElement.style.overflow = "";
    }
    window.addEventListener("popstate", function () {
      sibuk = 1;
      setTimeout(function () {
        var c = $("#cetak"), b, kembali = true;
        try {
          if ($("#sheet").classList.contains("on")) tutupSheet();
          else if (c && c.classList.contains("on")) { var t = $("#cT"); t ? t.click() : c.classList.remove("on"); }
          else if ((b = app.querySelector(".back"))) { b.click(); window.scrollTo(0, 0); }
          else if (akun() && !app.querySelector(".hero")) beranda();
          else if (Date.now() - siapKeluar < 2500) { kembali = false; var n = history.state && history.state.qc ? history.state.n || 0 : 0; sibuk = 0; history.go(-(n + 1)); return; }
          else { siapKeluar = Date.now(); toast("Geser/tekan kembali sekali lagi untuk keluar"); }   // beranda/PIN: kembali lagi = keluar
        } catch (e) { kembali = true; try { beranda(); } catch (x) {} }
        bersih();
        if (kembali) pasangNanti(450); else sibuk = 0;
      }, 30);
    });
    new MutationObserver(function () { if (!sibuk) pasangNanti(250); }).observe(app, { childList: true });
    new MutationObserver(function () { if ($("#sheet").classList.contains("on") && !sibuk) pasangNanti(200); }).observe($("#sheet"), { attributes: true, attributeFilter: ["class"] });
    window.addEventListener("pageshow", function (e) { if (e.persisted) { bersih(); sibuk = 0; pasangNanti(300); } });
    document.addEventListener("touchstart", function () { if (!$("#sheet").classList.contains("on") && $("#ov").classList.contains("on")) $("#ov").classList.remove("on"); }, { passive: true });
    pasang();
  })();
  if (akun()) { beranda(); segarkanAkun(); } else layarMasuk();
})();
