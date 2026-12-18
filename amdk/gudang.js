// QC Bakula Water – modul Gudang & Distribusi: stok bahan & produk per batch, hasil produksi, permintaan, surat jalan,
// tagihan (PPN 12% x DPP nilai lain 11/12), pembayaran, pengeluaran non-penjualan, stok opname, laporan & penelusuran batch.
// Data di tab Gd_* Google Sheet lewat /api/amdk (aksi g_*). Nomor dokumen dibuat server; menulis butuh sinyal,
// kecuali mutasi stok & opname yang bisa masuk antrean offline.
(function () {
  "use strict";
  var Q = window.QC; if (!Q) return;
  var $ = Q.$, esc = Q.esc, app = Q.app;
  var D = Q.ambil("gd", null), MUAT = 0, GALAT = "";
  var rp = function (n) { return "Rp" + Math.round(Number(n) || 0).toLocaleString("id-ID"); };
  var angka = function (n) { return (Number(n) || 0).toLocaleString("id-ID"); };
  var hari = function () { return Q.isoTgl(new Date()); };
  var BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
  var tglPanjang = function (s) { if (!s) return "…"; var p = String(s).slice(0, 10).split("-"); return Number(p[2]) + " " + BULAN[Number(p[1]) - 1] + " " + p[0]; };

  // ---------- hak per peran (cermin aturan server; server tetap yang menentukan) ----------
  function jab() { var a = Q.akun() || {}; return String(a.jabatan || a.peran || "").toLowerCase(); }
  function boleh(g) {
    var j = jab(); if (/pengawas/.test(j)) return false;
    if (g === "kepala") return /koord|kepala/.test(j);
    if (/koord|kepala|admin operasional|admin produksi/.test(j)) return true;
    var m = { material: /material|bahan|gudang|^operator$/, produksi: /produksi|^operator$/, distribusi: /distribusi|gudang/, pesanan: /penjualan|pemasaran/,
      tagihan: /penjualan|pemasaran|bendahara|keuangan/, bayar: /bendahara|keuangan/, master: /penjualan|pemasaran/, opname: /operator|admin|gudang|material|distribusi/,
      nonjual: /penjualan|pemasaran|distribusi|gudang/, setuju: /^$/ }[g];
    return !!(m && m.test(j));
  }

  function muat(paksa) {
    if (!navigator.onLine || (!paksa && D && Date.now() - MUAT < 30000)) return Promise.resolve(D);
    return Q.panggil({ aksi: "g_data" }).then(function (j) { if (j.ok) { D = j; MUAT = Date.now(); Q.simpan("gd", j); GALAT = ""; } else { GALAT = /tidak dikenal/i.test(j.err || "") ? "Server gudang belum diaktifkan (Apps Script belum diperbarui). Hubungi admin." : (j.err || "Gagal memuat data gudang"); Q.toast(GALAT, 5000); } return D; })
      .catch(function () { return D; });
  }
  function kirimLangsung(req, sukses) {
    if (!navigator.onLine) return Q.toast("Perlu sinyal: nomor dokumen dibuat oleh server", 4000);
    req.id = req.id || Q.uid();
    var b = document.activeElement; if (b && b.tagName === "BUTTON") b.disabled = true;
    return Q.panggil(req).then(function (j) {
      if (b) b.disabled = false;
      if (!j.ok) return Q.toast(j.err || "Ditolak server", 6000);
      MUAT = 0; muat(true).then(function () { sukses && sukses(j); });
    }).catch(function () { if (b) b.disabled = false; Q.toast("Gagal terhubung. Coba lagi.", 4000); });
  }
  function brg(kode) { return ((D && D.barang) || []).filter(function (b) { return b["Kode"] === kode; })[0] || {}; }
  function produk() { return ((D && D.barang) || []).filter(function (b) { return b["Jenis"] === "Produk" && b["Aktif"] !== false; }); }
  function bahan() { return ((D && D.barang) || []).filter(function (b) { return b["Jenis"] === "Bahan" && b["Aktif"] !== false; }); }
  function pel() { return ((D && D.pelanggan) || []).filter(function (p) { return p["Aktif"] !== false; }); }
  function saldo(kode, hanyaRilis) { return ((D && D.stok) || []).filter(function (s) { return s.kode === kode && (!hanyaRilis || s.rilis === "Lulus"); }).reduce(function (t, s) { return t + s.saldo; }, 0); }
  function json(s, d) { try { return JSON.parse(s); } catch (e) { return d; } }
  function lencana(st) {
    var w = /Lunas|Diterima|Disetujui|Dikeluarkan|Lulus/.test(st) ? "ok" : /Batal|Ditolak|Karantina/.test(st) ? "er" : /Baru|Diajukan|Menunggu|Belum|Dikirim/.test(st) ? "wr" : "";
    return '<span class="pill ' + w + '">' + esc(st) + "</span>";
  }
  function kepala(judul, kembali) { return '<button class="back" data-g="' + (kembali || "home") + '">‹ ' + (kembali ? "Kembali" : "Gudang & Distribusi") + "</button><h2>" + judul + "</h2>"; }

  // ---------- beranda modul ----------
  function home() {
    app.oninput = null;
    app.innerHTML = '<button class="back" data-act="beranda">‹ Beranda</button><h2>🏭 Gudang & Distribusi</h2><div id="gRing"><p class="muted">Memuat…</p></div>' +
      '<div class="tiles">' +
      tile("stok", "📦", "Stok & Kartu Stok", "Posisi stok per batch, status rilis QC, stok minimum") +
      (boleh("produksi") ? tile("produksi", "⚙️", "Hasil Produksi", "Catat batch/kode produksi & kedaluwarsa") : "") +
      (boleh("material") || boleh("produksi") ? tile("mutasi", "🔁", "Bahan Baku Masuk / Keluar", "Pakai bahan produksi, rusak, retur ke pemasok") : "") +
      tile("pesanan", "🧾", "Permintaan AMDK", "Permintaan pelanggan & persetujuan") +
      tile("sj", "🚚", "Surat Jalan", "Keluar ke pelanggan (FEFO) · masuk dari vendor") +
      tile("tagihan", "💳", "Tagihan / Kwitansi & Pembayaran", "Kwitansi PDF otomatis, piutang, pembayaran") +
      tile("nonjual", "🎁", "Pengeluaran Non-Penjualan", "Promosi, rapat dinas, bantuan, sampel uji") +
      tile("opname", "📋", "Stok Opname", "Hitung fisik, selisih, berita acara") +
      tile("laporan", "🖨️", "Laporan", "Posisi stok, mutasi, penjualan & piutang") +
      tile("lacak", "🔍", "Lacak Batch (Penarikan)", "Batch dikirim ke mana saja") +
      tile("register", "📒", "Register Dokumen", "Nomor tagihan, surat jalan, order, BAST, opname (SOP di Sheet)") +
      tile("master", "🗂️", "Barang, Harga & Pelanggan", "Daftar produk/bahan, tarif, pelanggan") +
      "</div>";
    muat().then(ringkas);
  }
  function tile(g, ic, b, s) { return '<button class="tile" data-g="' + g + '">' + ((Q.ikon && Q.ikon(g)) || '<span class="ic">' + ic + "</span>") + "<span><b>" + b + "</b><small>" + s + "</small></span></button>"; }
  function ringkas() {
    var e = $("#gRing"); if (!e) return;
    if (!D) { e.innerHTML = '<div class="note wr">' + esc(GALAT || "Belum ada data. Butuh sinyal untuk memuat pertama kali.") + "</div>"; return; }
    var siap = produk().map(function (p) { var n = saldo(p["Kode"], D.konfig.wajibRilis); return '<div class="sk' + (n > 0 ? " ada" : "") + '"><b>' + angka(n) + "</b><span>" + esc(p["Nama"].replace(/^Bakula Water /, "").replace(/^AMDK isi /, "")) + " <i>" + esc(p["Satuan"] || "") + "</i></span></div>"; }).join("");
    var baru = D.pesanan.filter(function (x) { return x["Status"] === "Baru"; }).length, jalan = D.sj.filter(function (x) { return x["Status"] === "Dikirim"; }).length;
    var piut = D.tagihan.filter(function (t) { return /Belum|Sebagian/.test(t["Status"]); }), sisa = piut.reduce(function (s, t) { return s + Number(t["Total"]) - Number(t["Dibayar"] || 0); }, 0);
    var lewat = piut.filter(function (t) { return t["Jatuh Tempo"] && t["Jatuh Tempo"] < hari(); }).length;
    var minim = D.barang.filter(function (b) { return Number(b["Stok Minimum"]) > 0 && saldo(b["Kode"]) < Number(b["Stok Minimum"]); });
    var nj = (D.nonjual || []).filter(function (x) { return x["Status"] === "Diajukan"; }).length, op = D.opname.filter(function (x) { return x["Status"] === "Menunggu Persetujuan"; });
    var opNo = {}; op.forEach(function (x) { opNo[x["No"]] = 1; });
    e.innerHTML = '<div class="card"><h3>Siap kirim' + (D.konfig.wajibRilis ? " (lulus rilis QC)" : "") + '</h3><div class="siap">' + (siap || "–") + "</div></div>" +
      '<div class="kpi"><div><b>' + baru + "</b><small>permintaan baru</small></div><div><b>" + jalan + "</b><small>SJ dalam perjalanan</small></div><div><b>" + piut.length + "</b><small>tagihan belum lunas</small></div></div>" +
      (sisa ? '<div class="note ' + (lewat ? "er" : "bl") + '">Piutang ' + rp(sisa) + (lewat ? " · <b>" + lewat + " lewat jatuh tempo</b>" : "") + "</div>" : "") +
      (minim.length ? '<div class="note wr">Di bawah stok minimum: ' + minim.map(function (b) { return esc(b["Nama"]); }).join(", ") + "</div>" : "") +
      ((nj || Object.keys(opNo).length) && boleh("kepala") ? '<div class="note wr">Menunggu persetujuan: ' + (nj ? nj + " pengeluaran non-penjualan " : "") + (Object.keys(opNo).length ? Object.keys(opNo).length + " stok opname" : "") + "</div>" : "");
  }

  // ---------- stok & kartu stok ----------
  var FS = { j: "Produk" };
  function stok() {
    app.innerHTML = kepala("📦 Stok & Kartu Stok") + '<div class="opsi" id="fsj">' + ["Produk", "Bahan"].map(function (j) { return '<button data-fs="' + j + '"' + (FS.j === j ? ' class="on"' : "") + ">" + j + "</button>"; }).join("") + '</div><div id="stl" style="margin-top:10px"></div>';
    muat().then(gambarStok);
  }
  function gambarStok() {
    var e = $("#stl"); if (!e || !D) return;
    var bs = D.barang.filter(function (b) { return b["Jenis"] === FS.j; });
    e.innerHTML = bs.map(function (b) {
      var rows = D.stok.filter(function (s) { return s.kode === b["Kode"] && Math.abs(s.saldo) > 0.0005; }).sort(function (x, y) { return String(x.exp || "9") < String(y.exp || "9") ? -1 : 1; });
      var tot = rows.reduce(function (t, s) { return t + s.saldo; }, 0), min = Number(b["Stok Minimum"] || 0);
      return '<button class="item' + (min && tot < min ? " tms" : "") + '" data-g="kartu" data-k="' + esc(b["Kode"]) + '"><div class="row" style="justify-content:space-between"><b>' + esc(b["Nama"]) + "</b><b>" + angka(tot) + " " + esc(b["Satuan"]) + "</b></div>" +
        (rows.length ? '<small class="muted">' + rows.map(function (s) { return esc(s.batch) + ": " + angka(s.saldo) + (s.exp ? " (ED " + Q.tglIndo(s.exp) + ")" : "") + (s.rilis ? " · " + s.rilis : ""); }).join("<br>") + "</small>" : '<small class="muted">Stok kosong</small>') + "</button>";
    }).join("") || '<p class="muted">Belum ada barang.</p>';
  }
  function kartu(kode) {
    var b = brg(kode), m = D.mutasi.filter(function (r) { return r["Kode Barang"] === kode; });
    var s = 0, rows = m.map(function (r) { s += Number(r["Masuk"] || 0) - Number(r["Keluar"] || 0); return { r: r, s: s }; });
    app.innerHTML = kepala("Kartu stok: " + esc(b["Nama"] || kode), "stok") +
      '<p class="muted">400 mutasi terakhir. Saldo berjalan dihitung dari mutasi yang tampil; saldo resmi: <b>' + angka(saldo(kode)) + " " + esc(b["Satuan"] || "") + "</b>.</p>" +
      '<button class="btn sec sm" data-g="cetakKartu" data-k="' + esc(kode) + '">🖨️ Cetak kartu stok</button>' +
      '<div style="margin-top:10px">' + rows.slice().reverse().map(function (x) {
        var r = x.r; return '<div class="item"><div class="row" style="justify-content:space-between"><b>' + esc(r["Jenis"]) + "</b><span>" + (r["Masuk"] ? "+" + angka(r["Masuk"]) : "−" + angka(r["Keluar"])) + "</span></div>" +
          '<small class="muted">' + Q.tglIndo(r["Tanggal"]) + " · batch " + esc(r["Batch / Lot"]) + (r["No. Dokumen"] ? " · " + esc(r["No. Dokumen"]) : "") + (r["Pihak"] ? " · " + esc(r["Pihak"]) : "") + " · " + esc(r["Oleh"]) + "</small></div>";
      }).join("") + "</div>";
  }

  // ---------- form baris barang ----------
  function opsiBarang(list, pilih) { return '<option value="">— pilih —</option>' + list.map(function (b) { return '<option value="' + esc(b["Kode"]) + '"' + (b["Kode"] === pilih ? " selected" : "") + ">" + esc(b["Nama"]) + " (" + esc(b["Satuan"]) + ")</option>"; }).join(""); }
  function barisItem(list, i, x, extra) {
    x = x || {};
    return '<div class="card it" data-i="' + i + '"><label class="f">Barang<select class="ik">' + opsiBarang(list, x.kode) + "</select></label>" +
      '<div class="grid"><label class="f">Jumlah<input class="iq" type="number" inputmode="decimal" min="0" value="' + esc(x.qty || "") + '"></label>' +
      (extra === "batch" || extra === "prod" ? '<label class="f">' + (extra === "prod" ? "Kode produksi / batch" : "Batch/lot (opsional)") + '<input class="ib" value="' + esc(x.batch || "") + '"></label>' : "<div></div>") + "</div>" +
      (extra === "prod" ? '<label class="f">Kedaluwarsa<input class="ie" type="date" value="' + esc(x.exp || "") + '"></label>' : "") + "</div>";
  }
  function bacaItem() { return [].slice.call(app.querySelectorAll(".it")).map(function (c) { return { kode: $(".ik", c).value, qty: $(".iq", c).value, batch: $(".ib", c) ? $(".ib", c).value.trim() : "", exp: $(".ie", c) ? $(".ie", c).value : "" }; }).filter(function (x) { return x.kode && Number(x.qty) > 0; }); }

  // ---------- hasil produksi & mutasi bahan ----------
  function produksi() {
    var t = new Date(), ed = new Date(t.getFullYear() + 2, t.getMonth(), t.getDate());
    app.innerHTML = kepala("⚙️ Hasil Produksi") + '<div class="note bl">Kode produksi harus sama dengan yang dicetak di kemasan, dan sama dengan "Kode Batch" pada uji QC. Batch baru bisa dikirim setelah koordinator memutuskan <b>Lulus Rilis</b>.</div>' +
      '<label class="f">Tanggal produksi<input id="gTgl" type="date" value="' + hari() + '"></label><div id="its">' + barisItem(produk(), 0, { exp: Q.isoTgl(ed) }, "prod") + "</div>" +
      '<button class="btn sec sm" id="tambahIt">+ Produk lain</button><label class="f" style="margin-top:10px">Catatan<textarea id="gCat" placeholder="mis. lini 1, shift pagi"></textarea></label>' +
      '<div class="bar"><div class="in"><button class="btn" id="gSimpan">Simpan hasil produksi</button></div></div>';
    $("#tambahIt").onclick = function () { $("#its").insertAdjacentHTML("beforeend", barisItem(produk(), app.querySelectorAll(".it").length, { exp: Q.isoTgl(ed) }, "prod")); };
    $("#gSimpan").onclick = function () {
      var it = bacaItem(); if (!it.length) return Q.toast("Isi produk dan jumlah");
      if (it.some(function (x) { return !x.batch || !x.exp; })) return Q.toast("Kode produksi dan kedaluwarsa wajib diisi");
      simpanMutasi("Hasil Produksi", it, { tanggal: $("#gTgl").value, catatan: $("#gCat").value });
    };
  }
  var JM = ["Pakai Bahan (Produksi)", "Masuk Bahan", "Rusak / Afkir", "Retur ke Pemasok", "Retur dari Pelanggan"];
  function mutasi() {
    app.innerHTML = kepala("🔁 Bahan Baku Masuk / Keluar") +
      '<div class="note bl">Bahan dari vendor yang diterima lewat menu <b>Penerimaan Bahan Kemasan</b> otomatis masuk stok sebesar jumlah hasil hitung saat diputuskan Diterima / Diterima bersyarat, dan dikoreksi otomatis bila keputusannya diubah. Pakai menu ini untuk pemakaian produksi, bahan rusak/afkir, retur, atau koreksi masuk lain.</div>' +
      '<label class="f">Jenis<select id="gJ">' + JM.map(function (j) { return "<option>" + j + "</option>"; }).join("") + "</select></label>" +
      '<label class="f">Tanggal<input id="gTgl" type="date" value="' + hari() + '"></label><div id="its"></div><button class="btn sec sm" id="tambahIt">+ Barang lain</button>' +
      '<div class="grid" style="margin-top:10px"><label class="f">No. dokumen<input id="gDok" placeholder="mis. BPB/nota"></label><label class="f">Pihak<input id="gPihak" placeholder="pemasok/pelanggan/lini"></label></div>' +
      '<label class="f">Catatan<textarea id="gCat"></textarea></label><div class="bar"><div class="in"><button class="btn" id="gSimpan">Simpan</button></div></div>';
    var isi = function () { var j = $("#gJ").value, list = j === "Retur dari Pelanggan" ? produk() : j === "Rusak / Afkir" ? D.barang : bahan(); $("#its").innerHTML = barisItem(list, 0, {}, "batch"); $("#tambahIt").onclick = function () { $("#its").insertAdjacentHTML("beforeend", barisItem(list, app.querySelectorAll(".it").length, {}, "batch")); }; };
    $("#gJ").onchange = isi; isi();
    $("#gSimpan").onclick = function () {
      var it = bacaItem(); if (!it.length) return Q.toast("Isi barang dan jumlah");
      simpanMutasi($("#gJ").value, it, { tanggal: $("#gTgl").value, dok: $("#gDok").value, pihak: $("#gPihak").value, catatan: $("#gCat").value });
    };
  }
  function simpanMutasi(jenis, items, extra) {
    var data = { jenis: jenis, items: items }; Object.keys(extra).forEach(function (k) { data[k] = extra[k]; });
    var req = { aksi: "g_mutasi", id: Q.uid(), data: data };
    Q.kirim(req, jenis).then(function (j) {
      if (j.antre) { Q.toast("Tersimpan di HP, dikirim otomatis saat ada sinyal"); return home(); }
      if (!j.ok) return Q.toast(j.err || "Ditolak server", 6000);
      Q.toast(jenis + " tersimpan"); MUAT = 0; muat(true).then(home);
    });
  }

  // ---------- permintaan ----------
  function pesanan() {
    app.innerHTML = kepala("🧾 Permintaan AMDK") + (boleh("pesanan") ? '<button class="btn" data-g="pesananBaru" style="margin-bottom:12px">+ Catat permintaan</button>' : "") + '<div id="psl"><p class="muted">Memuat…</p></div>';
    muat().then(function () {
      var e = $("#psl"); if (!e) return;
      e.innerHTML = D.pesanan.slice().reverse().map(function (p) {
        return '<button class="item" data-g="pesananDetail" data-no="' + esc(p["No"]) + '"><div class="row" style="justify-content:space-between"><b>' + esc(p["Pelanggan"].split(" · ").pop()) + "</b>" + lencana(p["Status"]) + "</div>" +
          '<small class="muted">' + esc(p["No"]) + " · " + Q.tglIndo(p["Tanggal"]) + "<br>" + esc(p["Ringkas"]) + "</small></button>";
      }).join("") || '<p class="muted">Belum ada permintaan.</p>';
    });
  }
  function pesananBaru() {
    app.innerHTML = kepala("Catat permintaan", "pesanan") +
      '<label class="f">Pelanggan<select id="gPel"><option value="">— pilih —</option><option value="__baru">+ Pelanggan baru (umum/toko/instansi)</option>' + pel().map(function (p) { return '<option value="' + esc(p["Kode"]) + '">' + esc(p["Nama"]) + "</option>"; }).join("") + "</select></label>" +
      '<div id="gBaru" style="display:none" class="card"><label class="f">Nama pelanggan<input id="bN" placeholder="nama orang/toko/instansi"></label><div class="grid"><label class="f">No. HP<input id="bK" inputmode="tel"></label>' +
      '<label class="f">Jenis<select id="bJ"><option>Umum</option><option>Toko / Agen</option><option>Instansi</option><option>Lainnya</option></select></label></div><label class="f">Alamat<input id="bA"></label><label class="f">NPWP (bila minta faktur pajak)<input id="bP" inputmode="numeric"></label></div>' +
      '<label class="f">Alamat kirim<input id="gAl" placeholder="kosongkan = alamat pelanggan"></label><div class="grid"><label class="f">Tanggal<input id="gTgl" type="date" value="' + hari() + '"></label><label class="f">Diminta tiba<input id="gTk" type="date"></label></div>' +
      '<div id="its">' + barisItem(produk(), 0) + '</div><button class="btn sec sm" id="tambahIt">+ Produk lain</button><p class="muted" id="gTaks" style="margin-top:8px"></p>' +
      '<label class="f">Catatan<textarea id="gCat" placeholder="no. surat permintaan/PO pelanggan, kontak"></textarea></label><div class="bar"><div class="in"><button class="btn" id="gSimpan">Simpan permintaan</button></div></div>';
    $("#tambahIt").onclick = function () { $("#its").insertAdjacentHTML("beforeend", barisItem(produk(), app.querySelectorAll(".it").length)); };
    $("#gPel").onchange = function () { $("#gBaru").style.display = this.value === "__baru" ? "block" : "none"; };
    app.oninput = function () { var hj = bacaItem().reduce(function (t, x) { return t + Number(brg(x.kode)["Harga Satuan (Rp, belum PPN)"] || 0) * Number(x.qty); }, 0); $("#gTaks").textContent = hj ? "Perkiraan harga jual " + rp(hj) + " + PPN " + rp(ppnDari(hj)) : ""; };
    $("#gSimpan").onclick = function () {
      var it = bacaItem(), pv = $("#gPel").value; if (!pv) return Q.toast("Pilih pelanggan"); if (!it.length) return Q.toast("Isi produk dan jumlah");
      var baru = pv === "__baru" ? { nama: $("#bN").value.trim(), kontak: $("#bK").value.trim(), jenis: $("#bJ").value, alamat: $("#bA").value.trim(), npwp: $("#bP").value.trim() } : null;
      if (baru && baru.nama.length < 3) return Q.toast("Isi nama pelanggan baru");
      kirimLangsung({ aksi: "g_pesanan", data: { pelanggan: baru ? "" : pv, baru: baru, alamat: $("#gAl").value, tanggal: $("#gTgl").value, tglKirim: $("#gTk").value, items: it, catatan: $("#gCat").value } },
        function (j) { app.oninput = null; Q.toast("Permintaan " + j.no + " dicatat"); pesanan(); });
    };
  }
  function pesananDetail(no) {
    var p = D.pesanan.filter(function (x) { return x["No"] === no; })[0]; if (!p) return;
    var it = json(p["Rincian"], []);
    var aksi = "";
    if (p["Status"] === "Baru" && boleh("setuju")) aksi += '<button class="btn" data-g="pesSetuju" data-no="' + esc(no) + '">Setujui</button>';
    if (p["Status"] === "Disetujui" && boleh("distribusi")) aksi += '<button class="btn" data-g="sjBaru" data-no="' + esc(no) + '">Buat surat jalan</button>';
    if (/Baru|Disetujui/.test(p["Status"]) && (boleh("pesanan") || boleh("setuju"))) aksi += '<button class="btn sec" data-g="pesBatal" data-no="' + esc(no) + '">Batalkan</button>';
    Q.sheet("<h2>" + esc(no) + "</h2>" + lencana(p["Status"]) + '<table class="kv">' + kv("Pelanggan", p["Pelanggan"]) + kv("Alamat", p["Alamat Kirim"]) + kv("Tanggal", Q.tglIndo(p["Tanggal"])) +
      kv("Diminta tiba", p["Tgl Kirim Diminta"] ? Q.tglIndo(p["Tgl Kirim Diminta"]) : "–") + kv("Dicatat", p["Dicatat Oleh"]) + kv("Persetujuan", p["Disetujui Oleh"] || "–") + kv("Catatan", p["Catatan"] || "–") + "</table>" +
      "<h3>Rincian</h3>" + it.map(function (x) { var siap = saldo(x.kode, D.konfig.wajibRilis); return "<div>" + esc(x.nama) + ": <b>" + angka(x.qty) + " " + esc(x.satuan) + '</b> <small class="muted">(siap kirim ' + angka(siap) + ")</small></div>"; }).join("") +
      '<div class="row" style="margin-top:14px;flex-wrap:wrap">' + aksi + '<button class="btn sec" data-act="tutup">Tutup</button></div>');
  }
  function kv(k, v) { return "<tr><td>" + esc(k) + "</td><td>" + esc(v == null ? "" : v) + "</td></tr>"; }

  // ---------- surat jalan ----------
  var FSJ = "Keluar";
  function sj() {
    app.innerHTML = kepala("🚚 Surat Jalan") + '<div class="opsi">' + ["Keluar", "Masuk"].map(function (j) { return '<button data-fsj="' + j + '"' + (FSJ === j ? ' class="on"' : "") + ">" + j + "</button>"; }).join("") + '</div><div id="sjl" style="margin-top:10px"><p class="muted">Memuat…</p></div>';
    muat().then(gambarSJ);
  }
  function gambarSJ() {
    var e = $("#sjl"); if (!e) return;
    if (FSJ === "Masuk") { e.innerHTML = '<div class="note bl">Surat jalan masuk dari vendor dicatat dan diperiksa di menu <b>Penerimaan Bahan Kemasan</b>.</div><button class="btn" data-act="terima">Buka Penerimaan Bahan Kemasan</button>'; return; }
    var siap = D.pesanan.filter(function (p) { return p["Status"] === "Disetujui"; });
    e.innerHTML = (siap.length && boleh("distribusi") ? '<div class="note wr"><b>' + siap.length + " permintaan disetujui</b> menunggu surat jalan: " + siap.map(function (p) { return '<button class="btn sm" data-g="sjBaru" data-no="' + esc(p["No"]) + '" style="margin:4px 4px 0 0">' + esc(p["Pelanggan"].split(" · ").pop()) + "</button>"; }).join("") + "</div>" : "") +
      (D.sj.slice().reverse().map(function (s) {
        return '<button class="item" data-g="sjDetail" data-no="' + esc(s["No"]) + '"><div class="row" style="justify-content:space-between"><b>' + esc(s["Pelanggan"].split(" · ").pop()) + "</b>" + lencana(s["Status"]) + "</div>" +
          '<small class="muted">' + esc(s["No"]) + " · " + Q.tglIndo(s["Tanggal"]) + "<br>" + esc(s["Ringkas"]) + "</small></button>";
      }).join("") || '<p class="muted">Belum ada surat jalan.</p>');
  }
  function sjBaru(no) {
    Q.tutupSheet();
    var p = D.pesanan.filter(function (x) { return x["No"] === no; })[0]; if (!p) return;
    var it = json(p["Rincian"], []);
    app.innerHTML = kepala("Buat surat jalan", "sj") + '<div class="note bl">Untuk ' + esc(p["Pelanggan"]) + " · permintaan " + esc(no) + ". Batch diambil otomatis: kedaluwarsa terdekat lebih dulu (FEFO)" + (D.konfig.wajibRilis ? ", hanya batch <b>Lulus Rilis QC</b>" : "") + ".</div>" +
      it.map(function (x) { var siap = saldo(x.kode, D.konfig.wajibRilis); return '<label class="f">' + esc(x.nama) + " — diminta " + angka(x.qty) + " " + esc(x.satuan) + ' <small class="muted">(siap ' + angka(siap) + ')</small><input type="number" inputmode="numeric" class="sq" data-k="' + esc(x.kode) + '" value="' + Math.min(x.qty, siap) + '" min="0" max="' + x.qty + '"></label>'; }).join("") +
      '<div class="grid"><label class="f">Tanggal<input id="gTgl" type="date" value="' + hari() + '"></label><label class="f">Kendaraan / nopol<input id="gKd"></label></div>' +
      '<label class="f">Pengemudi<input id="gSp"></label><label class="f">Catatan<textarea id="gCat"></textarea></label><div class="bar"><div class="in"><button class="btn" id="gSimpan">Buat surat jalan</button></div></div>';
    $("#gSimpan").onclick = function () {
      var q = {}; [].forEach.call(app.querySelectorAll(".sq"), function (i) { q[i.getAttribute("data-k")] = Number(i.value) || 0; });
      if (!Object.keys(q).some(function (k) { return q[k] > 0; })) return Q.toast("Isi jumlah yang dikirim");
      kirimLangsung({ aksi: "g_sj", data: { pesanan: no, qty: q, tanggal: $("#gTgl").value, kendaraan: $("#gKd").value, pengemudi: $("#gSp").value, catatan: $("#gCat").value } },
        function (j) { Q.toast("Surat jalan " + j.no + " dibuat"); FSJ = "Keluar"; sj(); setTimeout(function () { sjDetail(j.no); }, 300); });
    };
  }
  function sjDetail(no) {
    var s = D.sj.filter(function (x) { return x["No"] === no; })[0]; if (!s) return;
    var it = json(s["Rincian"], []);
    Q.sheet("<h2>" + esc(no) + "</h2>" + lencana(s["Status"]) + '<table class="kv">' + kv("Pelanggan", s["Pelanggan"]) + kv("Alamat", s["Alamat"]) + kv("Tanggal", Q.tglIndo(s["Tanggal"])) + kv("Permintaan", s["No. Pesanan"]) +
      kv("Kendaraan", s["Kendaraan / Nopol"] || "–") + kv("Pengemudi", s["Pengemudi"] || "–") + (s["Diterima Oleh"] ? kv("Diterima", s["Diterima Oleh"] + ", " + Q.tglIndo(s["Tgl Diterima"])) : "") + "</table>" +
      it.map(function (x) { return "<div>" + esc(x.nama) + " · batch <b>" + esc(x.batch) + "</b> (ED " + Q.tglIndo(x.exp) + "): " + angka(x.qty) + " " + esc(x.satuan) + "</div>"; }).join("") +
      (s["Status"] === "Dikirim" && boleh("distribusi") ? '<h3 style="margin-top:12px">Konfirmasi diterima</h3><label class="f">Nama penerima<input id="sPen"></label><label class="f">Tanggal diterima<input id="sTgl" type="date" value="' + hari() + '"></label><label class="f">Catatan<input id="sCat" placeholder="mis. 2 karton penyok"></label>' : "") +
      '<div class="row" style="margin-top:14px;flex-wrap:wrap"><button class="btn sec" data-g="cetakSJ" data-no="' + esc(no) + '">🖨️ Cetak</button>' +
      (s["Status"] === "Dikirim" && boleh("distribusi") ? '<button class="btn" id="sTer">Simpan diterima</button>' : "") + '<button class="btn sec" data-act="tutup">Tutup</button></div>');
    if ($("#sTer")) $("#sTer").onclick = function () { kirimLangsung({ aksi: "g_sj_terima", no: no, penerima: $("#sPen").value, tgl: $("#sTgl").value, catatan: $("#sCat").value }, function () { Q.tutupSheet(); Q.toast("Penerimaan dicatat"); sj(); }); };
  }

  // ---------- tagihan ----------
  function ppnDari(hj) { var k = (D && D.konfig) || {}, f = String(k.dppNL || "11/12").split("/"); var dpp = k.ppn ? Math.round(hj * Number(f[0]) / Number(f[1])) : 0; return Math.round(dpp * (k.ppn || 0) / 100); }
  function tagihan() {
    app.innerHTML = kepala("💳 Tagihan & Pembayaran") + (boleh("tagihan") ? '<button class="btn" data-g="tagihanBaru" style="margin-bottom:12px">+ Buat tagihan dari surat jalan</button>' : "") + '<div id="tgl"><p class="muted">Memuat…</p></div>';
    muat().then(function () {
      var e = $("#tgl"); if (!e) return;
      e.innerHTML = D.tagihan.slice().reverse().map(function (t) {
        var lewat = /Belum|Sebagian/.test(t["Status"]) && t["Jatuh Tempo"] < hari();
        return '<button class="item' + (lewat ? " tms" : "") + '" data-g="tagihanDetail" data-no="' + esc(t["No"]) + '"><div class="row" style="justify-content:space-between"><b>' + esc(t["Pelanggan"].split(" · ").pop()) + "</b>" + lencana(t["Status"]) + "</div>" +
          '<small class="muted">' + esc(t["No"]) + " · " + rp(t["Total"]) + (Number(t["Dibayar"]) ? " · dibayar " + rp(t["Dibayar"]) : "") + "<br>Jatuh tempo " + Q.tglIndo(t["Jatuh Tempo"]) + (lewat ? " · <b>lewat</b>" : "") + "</small></button>";
      }).join("") || '<p class="muted">Belum ada tagihan.</p>';
    });
  }
  function sjBelumTagih() {
    var sudah = {}; D.tagihan.forEach(function (t) { if (t["Status"] !== "Batal") String(t["No. Surat Jalan"]).split(", ").forEach(function (n) { sudah[n] = 1; }); });
    return D.sj.filter(function (s) { return !sudah[s["No"]]; });
  }
  function tagihanBaru() {
    var list = sjBelumTagih();
    app.innerHTML = kepala("Buat tagihan", "tagihan") + '<div class="note bl">Pilih surat jalan untuk satu pelanggan. Harga diambil dari daftar tarif (' + esc(D.konfig.dasarTarif || "Gd_Barang") + "). PPN " + D.konfig.ppn + "% × DPP nilai lain " + esc(D.konfig.dppNL) + ".</div>" +
      (list.length ? list.map(function (s) { return '<label class="item" style="display:flex;gap:10px;align-items:flex-start"><input type="checkbox" class="cs" value="' + esc(s["No"]) + '" data-p="' + esc(s["Pelanggan"]) + '" style="margin-top:4px"><span><b>' + esc(s["Pelanggan"].split(" · ").pop()) + "</b><br><small class='muted'>" + esc(s["No"]) + " · " + Q.tglIndo(s["Tanggal"]) + " · " + esc(s["Status"]) + "<br>" + esc(s["Ringkas"]) + "</small></span></label>"; }).join("") : '<p class="muted">Semua surat jalan sudah ditagih.</p>') +
      '<label class="f">Tanggal tagihan<input id="gTgl" type="date" value="' + hari() + '"></label><div id="tPrev"></div><label class="f">Catatan<textarea id="gCat"></textarea></label><div class="bar"><div class="in"><button class="btn" id="gSimpan">Buat tagihan</button></div></div>';
    app.oninput = function () {
      var pil = [].filter.call(app.querySelectorAll(".cs"), function (c) { return c.checked; }), agr = {};
      pil.forEach(function (c) { var s = D.sj.filter(function (x) { return x["No"] === c.value; })[0]; json(s["Rincian"], []).forEach(function (x) { agr[x.kode] = (agr[x.kode] || 0) + Number(x.qty); }); });
      var hj = Object.keys(agr).reduce(function (t, k) { return t + agr[k] * Number(brg(k)["Harga Satuan (Rp, belum PPN)"] || 0); }, 0);
      $("#tPrev").innerHTML = pil.length ? '<div class="card">Harga jual ' + rp(hj) + "<br>PPN " + rp(ppnDari(hj)) + "<br><b>Total " + rp(hj + ppnDari(hj)) + "</b></div>" : "";
    };
    $("#gSimpan").onclick = function () {
      var pil = [].filter.call(app.querySelectorAll(".cs"), function (c) { return c.checked; });
      if (!pil.length) return Q.toast("Pilih surat jalan");
      if (pil.some(function (c) { return c.getAttribute("data-p") !== pil[0].getAttribute("data-p"); })) return Q.toast("Satu tagihan hanya untuk satu pelanggan");
      kirimLangsung({ aksi: "g_tagihan", data: { sj: pil.map(function (c) { return c.value; }), tanggal: $("#gTgl").value, catatan: $("#gCat").value } },
        function (j) { app.oninput = null; Q.toast("Kwitansi " + j.no + " · " + rp(j.total)); tagihan(); setTimeout(function () { cetakTag(j.no, true); }, 300); });
    };
  }
  function tagihanDetail(no) {
    var t = D.tagihan.filter(function (x) { return x["No"] === no; })[0]; if (!t) return;
    var r = json(t["Rincian"], { baris: [] }), sisa = Number(t["Total"]) - Number(t["Dibayar"] || 0);
    Q.sheet("<h2>" + esc(no) + "</h2>" + lencana(t["Status"]) + '<table class="kv">' + kv("Pelanggan", t["Pelanggan"]) + kv("Tanggal", Q.tglIndo(t["Tanggal"])) + kv("Jatuh tempo", Q.tglIndo(t["Jatuh Tempo"])) + kv("Surat jalan", t["No. Surat Jalan"]) +
      kv("Harga jual", rp(t["Harga Jual"])) + kv("DPP nilai lain", rp(t["DPP Nilai Lain"])) + kv("PPN " + (r.tarif ? r.tarif + "% × DPP" : ""), rp(t["PPN"])) + kv("Total", rp(t["Total"])) + kv("Dibayar", rp(t["Dibayar"])) + kv("Sisa", rp(sisa)) + kv("Catatan", t["Catatan"] || "–") + "</table>" +
      (sisa > 0 && boleh("bayar") ? '<h3 style="margin-top:12px">Catat pembayaran</h3><div class="grid"><label class="f">Jumlah (Rp)<input id="bJ" type="number" inputmode="numeric" value="' + sisa + '"></label><label class="f">Tanggal<input id="bT" type="date" value="' + hari() + '"></label></div><label class="f">Cara / bukti<input id="bC" placeholder="mis. transfer Bank Kalsel, no. bukti setor"></label>' : "") +
      '<div class="row" style="margin-top:14px;flex-wrap:wrap"><button class="btn sec" data-g="cetakTag" data-no="' + esc(no) + '">📄 Kwitansi / PDF</button>' + (sisa > 0 && boleh("bayar") ? '<button class="btn" id="bSim">Simpan pembayaran</button>' : "") + '<button class="btn sec" data-act="tutup">Tutup</button></div>');
    if ($("#bSim")) $("#bSim").onclick = function () { kirimLangsung({ aksi: "g_bayar", no: no, jumlah: $("#bJ").value, tgl: $("#bT").value, cara: $("#bC").value }, function () { Q.tutupSheet(); Q.toast("Pembayaran dicatat"); tagihan(); }); };
  }

  // ---------- pengeluaran non-penjualan ----------
  function nonjual() {
    app.innerHTML = kepala("🎁 Pengeluaran Non-Penjualan") + '<div class="note bl">AMDK yang keluar tanpa dijual (promosi, rapat dinas, bantuan, sampel uji) diajukan dulu, disetujui Kepala Balai/Koordinator, lalu stok dikeluarkan (FEFO) dengan Berita Acara Serah Terima.</div>' +
      (boleh("nonjual") ? '<button class="btn" data-g="nonjualBaru" style="margin-bottom:12px">+ Ajukan pengeluaran</button>' : "") + '<div id="njl"><p class="muted">Memuat…</p></div>';
    muat().then(function () {
      var e = $("#njl"); if (!e) return;
      e.innerHTML = (D.nonjual || []).slice().reverse().map(function (n) {
        return '<button class="item" data-g="nonjualDetail" data-no="' + esc(n["No"]) + '"><div class="row" style="justify-content:space-between"><b>' + esc(n["Penerima"]) + "</b>" + lencana(n["Status"]) + "</div>" +
          '<small class="muted">' + esc(n["No"]) + " · " + esc(n["Keperluan"]) + "<br>" + esc(n["Ringkas"]) + "</small></button>";
      }).join("") || '<p class="muted">Belum ada pengeluaran non-penjualan.</p>';
    });
  }
  function nonjualBaru() {
    app.innerHTML = kepala("Ajukan pengeluaran", "nonjual") + '<label class="f">Keperluan<select id="nK">' + D.konfig.keperluan.map(function (k) { return "<option>" + esc(k) + "</option>"; }).join("") + "</select></label>" +
      '<label class="f">Nama penerima<input id="nP"></label><label class="f">Instansi / lokasi<input id="nI" placeholder="mis. BPBD Kab. Banjar, Aula Dinas PUPR"></label><label class="f">Tanggal<input id="gTgl" type="date" value="' + hari() + '"></label>' +
      '<div id="its">' + barisItem(produk(), 0) + '</div><button class="btn sec sm" id="tambahIt">+ Produk lain</button><label class="f" style="margin-top:10px">Dasar pengeluaran (wajib)<textarea id="gCat" placeholder="mis. Nota Dinas No. … tgl …, undangan rapat No. …"></textarea></label>' +
      '<div class="bar"><div class="in"><button class="btn" id="gSimpan">Ajukan</button></div></div>';
    $("#tambahIt").onclick = function () { $("#its").insertAdjacentHTML("beforeend", barisItem(produk(), app.querySelectorAll(".it").length)); };
    $("#gSimpan").onclick = function () {
      var it = bacaItem(); if (!it.length) return Q.toast("Isi produk dan jumlah"); if (!$("#nP").value.trim()) return Q.toast("Isi nama penerima");
      if ($("#gCat").value.trim().length < 5) return Q.toast("Isi dasar pengeluaran (nomor nota dinas/undangan/surat)");
      kirimLangsung({ aksi: "g_nonjual", data: { keperluan: $("#nK").value, penerima: $("#nP").value, instansi: $("#nI").value, tanggal: $("#gTgl").value, items: it, catatan: $("#gCat").value } },
        function (j) { Q.toast("Pengajuan " + j.no + " dikirim"); nonjual(); });
    };
  }
  function nonjualDetail(no) {
    var n = (D.nonjual || []).filter(function (x) { return x["No"] === no; })[0]; if (!n) return;
    var it = json(n["Rincian"], []);
    Q.sheet("<h2>" + esc(no) + "</h2>" + lencana(n["Status"]) + '<table class="kv">' + kv("Keperluan", n["Keperluan"]) + kv("Penerima", n["Penerima"]) + kv("Instansi/lokasi", n["Instansi / Lokasi"] || "–") + kv("Diajukan", n["Diajukan Oleh"]) + kv("Persetujuan", n["Disetujui Oleh"] || "–") + kv("Catatan", n["Catatan"] || "–") + "</table>" +
      it.map(function (x) { return "<div>" + esc(x.nama) + (x.batch ? " · batch <b>" + esc(x.batch) + "</b>" : "") + ": " + angka(x.qty) + " " + esc(x.satuan) + "</div>"; }).join("") +
      (n["Status"] === "Diajukan" && boleh("kepala") ? '<label class="f" style="margin-top:10px">Catatan (wajib bila ditolak)<input id="nC"></label>' : "") +
      '<div class="row" style="margin-top:14px;flex-wrap:wrap">' + (n["Status"] === "Dikeluarkan" ? '<button class="btn sec" data-g="cetakNJ" data-no="' + esc(no) + '">🖨️ Cetak BAST</button>' : "") +
      (n["Status"] === "Diajukan" && boleh("kepala") ? '<button class="btn" id="nS">Setujui & keluarkan</button><button class="btn sec" id="nT">Tolak</button>' : "") + '<button class="btn sec" data-act="tutup">Tutup</button></div>');
    var putus = function (st) { if (st === "Ditolak" && !$("#nC").value.trim()) return Q.toast("Isi alasan penolakan"); kirimLangsung({ aksi: "g_nonjual_putus", no: no, status: st, catatan: $("#nC").value }, function () { Q.tutupSheet(); Q.toast(st === "Ditolak" ? "Pengajuan ditolak" : "Barang dikeluarkan"); nonjual(); }); };
    if ($("#nS")) { $("#nS").onclick = function () { putus("Disetujui"); }; $("#nT").onclick = function () { putus("Ditolak"); }; }
  }

  // ---------- stok opname ----------
  function opname() {
    app.innerHTML = kepala("📋 Stok Opname") + (boleh("opname") ? '<button class="btn" data-g="opnameBaru" style="margin-bottom:12px">+ Mulai hitung fisik</button>' : "") + '<div id="opl"><p class="muted">Memuat…</p></div>';
    muat().then(function () {
      var e = $("#opl"); if (!e) return; var g = {};
      D.opname.forEach(function (r) { (g[r["No"]] = g[r["No"]] || []).push(r); });
      e.innerHTML = Object.keys(g).reverse().map(function (no) {
        var rs = g[no], sel = rs.filter(function (r) { return Number(r["Selisih"]); }).length;
        return '<button class="item" data-g="opnameDetail" data-no="' + esc(no) + '"><div class="row" style="justify-content:space-between"><b>' + esc(no) + "</b>" + lencana(rs[0]["Status"]) + "</div>" +
          '<small class="muted">' + Q.tglIndo(rs[0]["Tanggal"]) + " · " + rs.length + " baris · " + sel + " selisih · " + esc(rs[0]["Dicatat Oleh"]) + "</small></button>";
      }).join("") || '<p class="muted">Belum ada stok opname.</p>';
    });
  }
  function opnameBaru() {
    muat(true).then(function () {
      var rows = D.stok.filter(function (s) { return Math.abs(s.saldo) > 0.0005; }).sort(function (a, b) { return (a.jenis + a.nama + a.batch) < (b.jenis + b.nama + b.batch) ? -1 : 1; });
      app.innerHTML = kepala("Hitung fisik", "opname") + '<div class="note bl">Isi jumlah fisik hasil hitung per batch. Kosongkan baris yang tidak dihitung. Selisih baru menyesuaikan stok setelah disetujui Kepala Balai/Koordinator/Admin.</div>' +
        '<label class="f">Tanggal opname<input id="gTgl" type="date" value="' + hari() + '"></label>' +
        rows.map(function (s, i) { return '<div class="card op" data-k="' + esc(s.kode) + '" data-b="' + esc(s.batch) + '"><b>' + esc(s.nama) + '</b><br><small class="muted">batch ' + esc(s.batch) + " · sistem " + angka(s.saldo) + " " + esc(s.satuan) + '</small><div class="grid"><label class="f">Fisik<input class="of" type="number" inputmode="decimal" min="0"></label><label class="f">Keterangan<input class="ok2"></label></div></div>'; }).join("") +
        '<div class="bar"><div class="in"><button class="btn" id="gSimpan">Simpan hasil hitung</button></div></div>';
      $("#gSimpan").onclick = function () {
        var it = [].map.call(app.querySelectorAll(".op"), function (c) { return { kode: c.getAttribute("data-k"), batch: c.getAttribute("data-b"), fisik: $(".of", c).value, ket: $(".ok2", c).value }; }).filter(function (x) { return x.fisik !== ""; });
        if (!it.length) return Q.toast("Isi minimal satu hasil hitung");
        Q.kirim({ aksi: "g_opname", id: Q.uid(), data: { tanggal: $("#gTgl").value, items: it } }, "Stok opname").then(function (j) {
          if (j.antre) { Q.toast("Tersimpan di HP, dikirim saat ada sinyal"); return home(); }
          if (!j.ok) return Q.toast(j.err || "Ditolak", 6000); Q.toast("Stok opname " + j.no + " dicatat"); MUAT = 0; muat(true).then(opname);
        });
      };
    });
  }
  function opnameDetail(no) {
    var rs = D.opname.filter(function (r) { return r["No"] === no; });
    Q.sheet("<h2>" + esc(no) + "</h2>" + lencana(rs[0]["Status"]) + rs.map(function (r) { var s = Number(r["Selisih"]); return '<div class="item' + (s ? " tms" : "") + '"><b>' + esc(r["Nama Barang"]) + '</b> <small class="muted">batch ' + esc(r["Batch / Lot"]) + "</small><br>sistem " + angka(r["Stok Sistem"]) + " · fisik " + angka(r["Stok Fisik"]) + " · selisih <b>" + (s > 0 ? "+" : "") + angka(s) + "</b>" + (r["Keterangan"] ? '<br><small class="muted">' + esc(r["Keterangan"]) + "</small>" : "") + "</div>"; }).join("") +
      '<div class="row" style="margin-top:14px;flex-wrap:wrap"><button class="btn sec" data-g="cetakOp" data-no="' + esc(no) + '">🖨️ Cetak berita acara</button>' + (rs[0]["Status"] === "Menunggu Persetujuan" && boleh("setuju") ? '<button class="btn" id="oS">Setujui penyesuaian</button>' : "") + '<button class="btn sec" data-act="tutup">Tutup</button></div>');
    if ($("#oS")) $("#oS").onclick = function () { kirimLangsung({ aksi: "g_opname_setuju", no: no }, function () { Q.tutupSheet(); Q.toast("Penyesuaian stok disetujui"); opname(); }); };
  }

  // ---------- lacak batch ----------
  function lacak() {
    app.innerHTML = kepala("🔍 Lacak Batch (Penarikan)") + '<div class="note bl">Untuk penarikan produk: ketik kode produksi untuk melihat status QC, jumlah diproduksi, dan ke pelanggan mana saja batch itu dikirim.</div>' +
      '<label class="f">Kode produksi / batch<input id="lB" list="dlB"></label><datalist id="dlB">' + (D ? D.stok.filter(function (s) { return s.jenis === "Produk"; }).map(function (s) { return "<option>" + esc(s.batch) + "</option>"; }).join("") : "") + '</datalist><button class="btn" id="lCari">Lacak</button><div id="lHasil" style="margin-top:12px"></div>';
    $("#lCari").onclick = function () {
      var b = $("#lB").value.trim(); if (!b) return; $("#lHasil").innerHTML = '<p class="muted">Mencari…</p>';
      Q.panggil({ aksi: "g_lacak", batch: b }).then(function (j) {
        if (!j.ok) return ($("#lHasil").innerHTML = '<div class="note er">' + esc(j.err) + "</div>");
        var masuk = j.mutasi.filter(function (r) { return Number(r["Masuk"]); }), keluar = j.mutasi.filter(function (r) { return Number(r["Keluar"]); });
        var sum = function (a, k) { return a.reduce(function (t, r) { return t + Number(r[k] || 0); }, 0); };
        LACAK = { batch: b, j: j };
        $("#lHasil").innerHTML = '<div class="card"><b>Batch ' + esc(b) + "</b> · status QC: " + lencana(j.rilis) + "<br>Masuk " + angka(sum(masuk, "Masuk")) + " · keluar " + angka(sum(keluar, "Keluar")) + " · sisa di gudang " + angka(sum(masuk, "Masuk") - sum(keluar, "Keluar")) + "</div>" +
          "<h3>Dikirim / dikeluarkan ke</h3>" + (keluar.map(function (r) { return '<div class="item"><b>' + esc(r["Pihak"] || "–") + "</b> · " + angka(r["Keluar"]) + " " + esc(r["Satuan"]) + '<br><small class="muted">' + esc(r["Jenis"]) + " · " + esc(r["No. Dokumen"]) + " · " + Q.tglIndo(r["Tanggal"]) + "</small></div>"; }).join("") || '<p class="muted">Belum pernah keluar.</p>') +
          '<button class="btn sec" data-g="cetakLacak" style="margin-top:10px">🖨️ Cetak laporan penelusuran</button>';
      }).catch(function () { $("#lHasil").innerHTML = '<div class="note er">Perlu sinyal.</div>'; });
    };
  }
  var LACAK = null;

  // ---------- register dokumen ----------
  var FR = "";
  function register() {
    var rs = (D.register || []).slice().reverse(), jenis = {}; rs.forEach(function (r) { jenis[r["Jenis Dokumen"]] = 1; });
    var t = new Date(), awal = t.getFullYear() + "-" + ("0" + (t.getMonth() + 1)).slice(-2) + "-01";
    app.innerHTML = kepala("📒 Register Dokumen") + '<div class="note bl">Nomor dibuat otomatis sesuai SOP penomoran di tab <b>Register_SOP</b> (Google Sheet) dan dicatat di tab <b>Register_Dokumen</b>. Format nomor diubah di Sheet, tidak perlu mengubah aplikasi.</div>' +
      '<div class="opsi" style="flex-wrap:wrap"><button data-fr=""' + (FR ? "" : ' class="on"') + ">Semua</button>" + Object.keys(jenis).map(function (j) { return '<button data-fr="' + esc(j) + '"' + (FR === j ? ' class="on"' : "") + ">" + esc(j) + "</button>"; }).join("") + "</div>" +
      '<div class="grid" style="margin-top:8px"><label class="f">Dari<input id="lD" type="date" value="' + awal + '"></label><label class="f">Sampai<input id="lS" type="date" value="' + hari() + '"></label></div><button class="btn sec sm" data-g="cetakReg">🖨️ Cetak register periode ini</button>' +
      '<div style="margin-top:10px">' + (rs.filter(function (r) { return !FR || r["Jenis Dokumen"] === FR; }).map(function (r) {
        return '<div class="item"><div class="row" style="justify-content:space-between"><b style="font-size:14px">' + esc(r["Nomor"]) + '</b><span class="pill">' + esc(r["Jenis Dokumen"]) + '</span></div><small class="muted">' + Q.tglIndo(r["Tanggal"]) + (r["Pihak"] ? " · " + esc(r["Pihak"]) : "") + (r["Nilai (Rp)"] ? " · " + rp(r["Nilai (Rp)"]) : "") + (r["Rujukan"] ? " · " + esc(r["Rujukan"]) : "") + " · " + esc(r["Dibuat Oleh"]) + "</small></div>";
      }).join("") || '<p class="muted">Belum ada nomor yang terbit.</p>') + "</div>";
  }
  function cetakReg() {
    var p = periode(), rs = (D.register || []).filter(function (r) { return dalam(r["Tanggal"], p) && (!FR || r["Jenis Dokumen"] === FR); });
    cetak("Register dokumen AMDK " + p.d + " sd " + p.s, kop() + "<h1>REGISTER DOKUMEN AMDK BAKULA WATER</h1><p class='ctr'>" + (FR ? esc(FR) + " · " : "") + "Periode " + tglPanjang(p.d) + " s.d. " + tglPanjang(p.s) + "</p>" +
      '<table class="t"><thead><tr><th>No</th><th>Nomor Dokumen</th><th>Jenis</th><th>Tanggal</th><th>Pihak</th><th>Nilai (Rp)</th><th>Rujukan</th><th>Dibuat</th></tr></thead><tbody>' +
      rs.map(function (r, i) { return "<tr><td class='c'>" + (i + 1) + "</td><td>" + esc(r["Nomor"]) + "</td><td>" + esc(r["Jenis Dokumen"]) + "</td><td class='c'>" + Q.tglIndo(r["Tanggal"]) + "</td><td>" + esc(r["Pihak"]) + "</td><td class='r'>" + (r["Nilai (Rp)"] ? angka(r["Nilai (Rp)"]) : "") + "</td><td>" + esc(r["Rujukan"]) + "</td><td>" + esc(r["Dibuat Oleh"]) + "</td></tr>"; }).join("") +
      "</tbody></table>" + '<div class="ttd1">' + ttd(esc(D.konfig.jabSJ), D.konfig.namaSJ, D.konfig.nipSJ, (D.konfig.kota || "Banjarbaru") + ", " + tglPanjang(hari())) + "</div>");
  }

  // ---------- daftar barang & pelanggan ----------
  function master() {
    var ed = boleh("master");
    app.innerHTML = kepala("🗂️ Barang, Harga & Pelanggan") + '<div class="note bl">Harga mengikuti ' + esc((D && D.konfig.dasarTarif) || "tarif yang berlaku") + ". Hanya Kepala Balai/Koordinator yang dapat mengubah harga. Pengaturan lain (PPN, penanda tangan, rekening) di tab <b>Gd_Konfig</b>.</div>" +
      "<h3>Barang</h3>" + D.barang.map(function (b) { return '<button class="item" data-g="ubahBarang" data-k="' + esc(b["Kode"]) + '"' + (ed ? "" : " disabled") + '><div class="row" style="justify-content:space-between"><b>' + esc(b["Nama"]) + "</b><span>" + (b["Jenis"] === "Produk" ? rp(b["Harga Satuan (Rp, belum PPN)"]) + "/" + esc(b["Satuan"]) : esc(b["Satuan"])) + '</span></div><small class="muted">' + esc(b["Kode"]) + " · " + esc(b["Jenis"]) + (b["Isi per Karton"] ? " · isi " + esc(b["Isi per Karton"]) + "/karton" : "") + (Number(b["Stok Minimum"]) ? " · min " + angka(b["Stok Minimum"]) : "") + "</small></button>"; }).join("") +
      (ed ? '<button class="btn sec sm" data-g="ubahBarang" data-k="">+ Barang baru</button>' : "") +
      '<h3 style="margin-top:16px">Pelanggan</h3>' + D.pelanggan.map(function (p) { return '<button class="item" data-g="ubahPel" data-k="' + esc(p["Kode"]) + '"' + (ed ? "" : " disabled") + "><b>" + esc(p["Nama"]) + '</b><br><small class="muted">' + esc(p["Kode"]) + " · " + esc(p["Jenis"]) + " · termin " + esc(p["Termin (hari)"] || 0) + " hari" + (p["Alamat"] ? " · " + esc(p["Alamat"]) : "") + "</small></button>"; }).join("") +
      (ed ? '<button class="btn sec sm" data-g="ubahPel" data-k="">+ Pelanggan baru</button>' : "");
  }
  function formMaster(jenis, kode) {
    var H = jenis === "barang" ? ["Kode", "Nama", "Jenis", "Satuan", "Isi per Karton", "Harga Satuan (Rp, belum PPN)", "Stok Minimum"] : ["Kode", "Nama", "Jenis", "Alamat", "Kontak", "NPWP", "Termin (hari)"];
    var o = (jenis === "barang" ? D.barang : D.pelanggan).filter(function (x) { return x["Kode"] === kode; })[0] || {};
    Q.sheet("<h2>" + (kode ? "Ubah " : "Tambah ") + (jenis === "barang" ? "barang" : "pelanggan") + "</h2>" + H.map(function (h) {
      if (h === "Jenis" && jenis === "barang") return '<label class="f">Jenis<select data-h="Jenis"><option' + (o[h] === "Produk" ? " selected" : "") + ">Produk</option><option" + (o[h] === "Bahan" ? " selected" : "") + ">Bahan</option></select></label>";
      var num = /Isi|Harga|Stok|Termin/.test(h), ro = h === "Kode" && kode, kunci = /Harga/.test(h) && !boleh("kepala");
      return '<label class="f">' + esc(h) + (kunci ? ' <small class="muted">(hanya Kepala/Koordinator)</small>' : "") + '<input data-h="' + esc(h) + '" value="' + esc(o[h] == null ? "" : o[h]) + '"' + (num ? ' type="number" inputmode="decimal"' : "") + (ro || kunci ? " readonly" : "") + "></label>";
    }).join("") + '<label class="f" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="mAk"' + (o["Aktif"] === false ? "" : " checked") + ' style="width:auto"> Aktif</label>' +
      '<div class="row" style="margin-top:12px"><button class="btn sec" data-act="tutup">Batal</button><button class="btn" id="mSim">Simpan</button></div>');
    $("#mSim").onclick = function () {
      var d = {}; [].forEach.call($("#sheet").querySelectorAll("[data-h]"), function (i) { d[i.getAttribute("data-h")] = i.value; }); d["Aktif"] = $("#mAk").checked;
      kirimLangsung({ aksi: "g_master", jenis: jenis === "barang" ? "barang" : "pelanggan", data: d }, function () { Q.tutupSheet(); Q.toast("Tersimpan"); master(); });
    };
  }

  // ---------- laporan ----------
  function laporan() {
    var t = new Date(), awal = t.getFullYear() + "-" + ("0" + (t.getMonth() + 1)).slice(-2) + "-01";
    app.innerHTML = kepala("🖨️ Laporan") + '<div class="grid"><label class="f">Dari<input id="lD" type="date" value="' + awal + '"></label><label class="f">Sampai<input id="lS" type="date" value="' + hari() + '"></label></div>' +
      '<div class="tiles">' + tile("lapStok", "📦", "Posisi Stok", "Saldo per barang & batch, status rilis QC") + tile("lapMutasi", "🔁", "Mutasi Stok", "Masuk/keluar pada periode") +
      tile("lapJual", "💳", "Penjualan & Piutang", "Tagihan, PPN, pembayaran, sisa piutang") + tile("lapNJ", "🎁", "Pengeluaran Non-Penjualan", "Per keperluan pada periode") + "</div>" +
      '<p class="muted" style="margin-top:10px">Laporan dibuka sebagai halaman siap cetak (kertas Folio). Pilih "Simpan sebagai PDF" di jendela cetak untuk menyimpan.</p>';
  }
  function periode() { return { d: $("#lD").value, s: $("#lS").value }; }
  function dalam(t, p) { return t >= p.d && t <= p.s; }

  // ---------- cetak (halaman Folio) ----------
  function cetak(judulBerkas, isi, opsi) {
    var o = $("#cetak"); if (!o) { o = document.createElement("div"); o.id = "cetak"; document.body.appendChild(o); }
    o.innerHTML = '<div class="cbar"><button class="btn sm" id="cPdf">📄 Unduh PDF</button>' + (navigator.canShare ? '<button class="btn sm" id="cBagi">📤 Kirim PDF</button>' : "") +
      '<button class="btn sec sm" id="cP">🖨️ Cetak</button><button class="btn sec sm" id="cT">Tutup</button></div><div class="kertas">' + isi + "</div>";
    o.classList.add("on"); document.body.classList.add("mode-cetak"); window.scrollTo(0, 0);
    var kr = $(".kertas", o), skala = Math.min(1, (window.innerWidth - 24) / kr.offsetWidth);
    kr.style.transform = skala < 1 ? "scale(" + skala + ")" : ""; kr.style.marginBottom = skala < 1 ? (-(1 - skala) * kr.offsetHeight) + "px" : "";
    var nama = judulBerkas.replace(/[\/\\:*?"<>|]/g, "-"), lama = document.title; document.title = nama;
    $("#cP").onclick = function () { window.print(); };
    $("#cT").onclick = function () { o.classList.remove("on"); document.body.classList.remove("mode-cetak"); document.title = lama; };
    $("#cPdf").onclick = function () { buatPdf(kr, nama).then(function (f) { if (f) unduh(f); }); };
    if ($("#cBagi")) $("#cBagi").onclick = function () { buatPdf(kr, nama).then(function (f) { if (!f) return; if (navigator.canShare({ files: [f] })) navigator.share({ files: [f], title: nama }).catch(function () {}); else unduh(f); }); };
    if (opsi && opsi.pdf) setTimeout(function () { buatPdf(kr, nama).then(function (f) { if (f) { unduh(f); Q.toast("PDF " + nama + " tersimpan di unduhan HP", 4500); } }); }, 400);
  }
  // ---------- PDF Folio (215,9 × 330,2 mm) dari halaman cetak ----------
  var LIB = null;
  function muatLib() {
    if (LIB) return LIB;
    var ambil = function (src) { return new Promise(function (ok, gagal) { var s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = gagal; document.head.appendChild(s); }); };
    LIB = Promise.all([ambil("lib/html2canvas.min.js"), ambil("lib/jspdf.umd.min.js")]).catch(function (e) { LIB = null; throw e; });
    return LIB;
  }
  function buatPdf(kr, nama) {
    Q.toast("Membuat PDF…", 2500);
    var tr = kr.style.transform, mb = kr.style.marginBottom; kr.style.transform = ""; kr.style.marginBottom = "";
    var balik = function () { kr.style.transform = tr; kr.style.marginBottom = mb; };
    return muatLib().then(function () {
      return Promise.all([].map.call(kr.querySelectorAll("img"), function (im) { return im.complete ? 0 : new Promise(function (r) { im.onload = im.onerror = r; }); }))
        .then(function () { return window.html2canvas(kr, { scale: 2, backgroundColor: "#ffffff", useCORS: true, windowWidth: kr.scrollWidth }); });
    }).then(function (cv) {
      balik();
      var W = 215.9, H = 330.2, pdf = new window.jspdf.jsPDF({ unit: "mm", format: [W, H], orientation: "portrait", compress: true });
      var pxPerMm = cv.width / W, halPx = Math.floor(H * pxPerMm), y = 0, hal = 0;
      while (y < cv.height) {
        var h = Math.min(halPx, cv.height - y), c = document.createElement("canvas"); c.width = cv.width; c.height = h;
        var g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, h); g.drawImage(cv, 0, y, cv.width, h, 0, 0, cv.width, h);
        if (hal) pdf.addPage([W, H], "portrait");
        pdf.addImage(c.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, W, h / pxPerMm); y += h; hal++;
      }
      return new File([pdf.output("blob")], nama + ".pdf", { type: "application/pdf" });
    }).catch(function () { balik(); Q.toast("Gagal membuat PDF. Coba lagi saat ada sinyal (pustaka PDF belum tersimpan).", 5000); return null; });
  }
  function unduh(f) { var a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000); }
  function kop() { return '<img class="kop" src="kop.png" alt="Kop UPTD BPAM Banjarbakula">'; }
  function ttd(jab, nama, nip, tempatTgl) {
    return '<div class="ttd">' + (tempatTgl ? "<div>" + esc(tempatTgl) + "</div>" : "") + "<div class='jb'>" + jab + ",</div><div class='ruang'></div><div class='nm'>" + (nama ? esc(nama) : "(………………………………)") + "</div><div class='nip'>" + (nip ? "NIP. " + esc(nip) : nama ? "&nbsp;" : "NIP. ………………………") + "</div></div>";
  }
  function ttd3(tempatTgl, a, b, c) { return (tempatTgl ? '<p class="tgl3">' + esc(tempatTgl) + "</p>" : "") + '<div class="ttd3">' + a + b + c + "</div>"; }
  function terbilang(n) {
    n = Math.floor(Math.abs(Number(n) || 0));
    var s = ["", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"];
    function t(x) {
      if (x < 12) return s[x]; if (x < 20) return t(x - 10) + " belas"; if (x < 100) return t(Math.floor(x / 10)) + " puluh " + t(x % 10);
      if (x < 200) return "seratus " + t(x - 100); if (x < 1000) return t(Math.floor(x / 100)) + " ratus " + t(x % 100);
      if (x < 2000) return "seribu " + t(x - 1000); if (x < 1e6) return t(Math.floor(x / 1000)) + " ribu " + t(x % 1000);
      if (x < 1e9) return t(Math.floor(x / 1e6)) + " juta " + t(x % 1e6); if (x < 1e12) return t(Math.floor(x / 1e9)) + " miliar " + t(x % 1e9);
      return t(Math.floor(x / 1e12)) + " triliun " + t(x % 1e12);
    }
    var r = t(n).replace(/\s+/g, " ").trim(); return r ? r.charAt(0).toUpperCase() + r.slice(1) + " rupiah" : "Nol rupiah";
  }
  function karton(kode, q) { var i = Number(brg(kode)["Isi per Karton"] || 0); if (!(i > 1)) return ""; var k = Math.floor(q / i), s = q - k * i; return k + " karton" + (s ? " + " + s : ""); }
  function cetakSJ(no) {
    var s = D.sj.filter(function (x) { return x["No"] === no; })[0]; if (!s) return; var it = json(s["Rincian"], []), k = D.konfig;
    cetak(no, kop() + '<h1>SURAT JALAN</h1><p class="ctr">Nomor: ' + esc(no) + "</p>" +
      '<table class="info"><tr><td>Kepada</td><td>: ' + esc(s["Pelanggan"].split(" · ").pop()) + "</td><td>Tanggal</td><td>: " + tglPanjang(s["Tanggal"]) + "</td></tr><tr><td>Alamat</td><td>: " + esc(s["Alamat"] || "") + "</td><td>No. Permintaan</td><td>: " + esc(s["No. Pesanan"]) + "</td></tr>" +
      "<tr><td>Kendaraan</td><td>: " + esc(s["Kendaraan / Nopol"] || "") + "</td><td>Pengemudi</td><td>: " + esc(s["Pengemudi"] || "") + "</td></tr></table>" +
      "<p>Bersama ini kami kirimkan barang sebagai berikut:</p>" +
      '<table class="t"><thead><tr><th>No</th><th>Nama Barang</th><th>Kode Produksi</th><th>Kedaluwarsa</th><th>Jumlah</th><th>Satuan</th><th>Setara</th></tr></thead><tbody>' +
      it.map(function (x, i) { return "<tr><td class='c'>" + (i + 1) + "</td><td>" + esc(x.nama) + "</td><td class='c'>" + esc(x.batch) + "</td><td class='c'>" + Q.tglIndo(x.exp) + "</td><td class='r'>" + angka(x.qty) + "</td><td class='c'>" + esc(x.satuan) + "</td><td class='c'>" + karton(x.kode, x.qty) + "</td></tr>"; }).join("") +
      "</tbody></table>" + (s["Catatan"] ? "<p>Catatan: " + esc(s["Catatan"]) + "</p>" : "") +
      '<p class="kecil">Barang telah diterima dalam keadaan baik dan jumlah sesuai, kecuali dicatat lain di atas. Lembar 1: penerima · 2: gudang · 3: keuangan.</p>' +
      ttd3((k.kota || "Banjarbaru") + ", " + tglPanjang(s["Tanggal"]), ttd("Penerima", s["Diterima Oleh"] || "", "", ""), ttd("Pengemudi", s["Pengemudi"] || "", "", ""), ttd(esc(k.jabSJ), k.namaSJ, k.nipSJ, "")));
  }
  function cetakTag(no, otomatis) {
    var t = D.tagihan.filter(function (x) { return x["No"] === no; })[0]; if (!t) return; var r = json(t["Rincian"], { baris: [] }), k = D.konfig;
    var plg = D.pelanggan.filter(function (p) { return p["Kode"] === String(t["Pelanggan"]).split(" · ")[0]; })[0] || {};
    var qty = {}; r.baris.forEach(function (x) { qty[x.kode] = x; });
    var semua = produk().map(function (b) { return { kode: b["Kode"], nama: b["Nama"] + (/duz|karton|dus/i.test(b["Satuan"]) ? " (" + String(b["Satuan"]).toLowerCase() + ")" : ""), harga: Number(b["Harga Satuan (Rp, belum PPN)"] || 0) }; });
    r.baris.forEach(function (x) { if (!semua.some(function (b) { return b.kode === x.kode; })) semua.push({ kode: x.kode, nama: x.nama, harga: x.harga }); });
    var bl = String(t["Tanggal"]).slice(0, 7).split("-"), periode = BULAN[Number(bl[1]) - 1] + " " + bl[0];
    var rpCel = function (v) { return "<td class='rp'><span>Rp</span><span>" + (v ? angka(v) : "-") + "</span></td>"; };
    var termasuk = /termasuk/i.test(r.cara || ""), ada = Number(t["PPN"]) > 0;
    cetak(no, '<table class="frm"><tr><td colspan="3" class="fj"><b>FORMULIR</b><br><b>BLU BALAI PENGELOLAAN AIR MINUM BANJARBAKULA PROVINSI KALIMANTAN SELATAN</b></td></tr>' +
      '<tr><td class="fl"><img src="icon-512.png" alt="Bakula Water"></td><td class="fk"><b>KWITANSI</b></td><td class="fi"><table>' +
      "<tr><td>No.Dok.</td><td>: " + esc(k.formNo || "FM.08.GDG-05") + "</td></tr>" + (k.formEdisi ? String(k.formEdisi).split(";").map(function (x) { var p = x.split(":"); return "<tr><td>" + esc(p[0].trim()) + "</td><td>: " + esc(p.slice(1).join(":").trim()) + "</td></tr>"; }).join("") : "") +
      "<tr><td>Halaman</td><td>: 1 dari 1</td></tr></table></td></tr></table>" + kop() +
      '<h1 style="text-decoration:none">KWITANSI PEMBAYARAN</h1>' +
      '<table class="info"><tr><td>Nomor Dokumen</td><td>: <b>' + esc(no) + "</b></td><td>" + esc(k.kota || "Banjarbaru") + ",</td><td>" + tglPanjang(t["Tanggal"]) + "</td></tr>" +
      "<tr><td>Periode Pesanan</td><td>: " + periode + "</td><td>Kepada Yth.</td><td><b>" + esc(String(t["Pelanggan"]).split(" · ").pop()) + "</b>" + (plg["Alamat"] ? "<br>" + esc(plg["Alamat"]) : "") + (plg["NPWP"] ? "<br>NPWP " + esc(plg["NPWP"]) : "") + "</td></tr>" +
      "<tr><td>Surat Jalan</td><td>: " + esc(t["No. Surat Jalan"]) + "</td><td>Jatuh tempo</td><td>" + tglPanjang(t["Jatuh Tempo"]) + "</td></tr></table>" +
      '<table class="t kw"><thead><tr><th>Jenis Layanan BLUD</th><th>Harga</th><th>Jumlah Pengiriman (Qty)</th><th>Total</th></tr><tr class="nk"><td>1</td><td>2</td><td>3</td><td>4 = (2 × 3)</td></tr></thead><tbody>' +
      semua.map(function (b) { var x = qty[b.kode]; return "<tr><td>" + esc(b.nama) + "</td>" + rpCel(x ? x.harga : b.harga) + "<td class='c'>" + (x ? angka(x.qty) : "") + "</td>" + rpCel(x ? x.jumlah : 0) + "</tr>"; }).join("") +
      (ada && !termasuk ? "<tr><td colspan='3' class='r'>Jumlah harga jual</td>" + rpCel(t["Harga Jual"]) + "</tr><tr><td colspan='3' class='r'>PPN " + esc(r.tarif) + "% × DPP nilai lain " + esc(r.dppNL) + " (DPP " + angka(t["DPP Nilai Lain"]) + ")</td>" + rpCel(t["PPN"]) + "</tr>" : "") +
      "<tr class='tb'><td colspan='3' class='r'>JUMLAH</td>" + rpCel(t["Total"]) + "</tr></tbody></table>" +
      (ada && termasuk ? '<p class="kecil">Harga sudah termasuk PPN ' + esc(r.tarif) + "% × DPP nilai lain " + esc(r.dppNL) + ": harga jual " + rp(t["Harga Jual"]) + ", DPP " + rp(t["DPP Nilai Lain"]) + ", PPN " + rp(t["PPN"]) + ".</p>" : "") +
      "<p><b>Terbilang:</b> <i>" + terbilang(t["Total"]) + "</i></p>" +
      '<p style="margin-bottom:2px"><b><u>Catatan:</u></b></p><ol class="cat"><li>Pembayaran dilaksanakan sesuai dengan ' + esc(k.dasarTarif || "") + ".</li>" +
      "<li>Pembayaran di transfer ke rekening :" + (k.rekening ? "<table class='rek'>" + String(k.rekening).split(";").map(function (x) { var p = x.split(":"); return "<tr><td>" + esc(p[0].trim()) + "</td><td>: <b>" + esc((p[1] || "").trim()) + "</b></td></tr>"; }).join("") + "</table>" : " ………………") + "</li>" +
      (ada ? "<li>Faktur pajak diterbitkan terpisah melalui sistem DJP.</li>" : "") + "</ol>" +
      '<div class="ttd1">' + ttd("Hormat Kami,<br>" + esc(k.jabTag), k.namaTag, k.nipTag, "") + "</div>", otomatis ? { pdf: no } : null);
  }
  function cetakNJ(no) {
    var n = (D.nonjual || []).filter(function (x) { return x["No"] === no; })[0]; if (!n) return; var it = json(n["Rincian"], []), k = D.konfig;
    cetak(no, kop() + '<h1>BERITA ACARA SERAH TERIMA BARANG</h1><p class="ctr">Nomor: ' + esc(no) + "</p>" +
      "<p>Pada hari ini, tanggal " + tglPanjang(n["Tanggal"]) + ", telah diserahkan Air Minum Dalam Kemasan (AMDK) Bakula Water dari UPTD Balai Pengelolaan Air Minum Banjarbakula kepada " + esc(n["Penerima"]) + (n["Instansi / Lokasi"] ? " (" + esc(n["Instansi / Lokasi"]) + ")" : "") + " untuk keperluan <b>" + esc(n["Keperluan"]) + "</b>, dengan rincian:</p>" +
      '<table class="t"><thead><tr><th>No</th><th>Nama Barang</th><th>Kode Produksi</th><th>Kedaluwarsa</th><th>Jumlah</th><th>Satuan</th></tr></thead><tbody>' +
      it.map(function (x, i) { return "<tr><td class='c'>" + (i + 1) + "</td><td>" + esc(x.nama) + "</td><td class='c'>" + esc(x.batch || "") + "</td><td class='c'>" + (x.exp ? Q.tglIndo(x.exp) : "") + "</td><td class='r'>" + angka(x.qty) + "</td><td class='c'>" + esc(x.satuan) + "</td></tr>"; }).join("") + "</tbody></table>" +
      (n["Catatan"] ? "<p>Dasar/catatan: " + esc(n["Catatan"]) + "</p>" : "") + "<p>Barang diserahkan tanpa pembayaran dan diterima dalam keadaan baik. Disetujui oleh: " + esc(n["Disetujui Oleh"] || "") + ".</p>" +
      ttd3((k.kota || "Banjarbaru") + ", " + tglPanjang(n["Tanggal"]), ttd("Yang menerima", n["Penerima"], "", ""), ttd("Yang menyerahkan<br>" + esc(k.jabSJ), k.namaSJ, k.nipSJ, ""), ttd("Mengetahui<br>Kepala Balai", "", "", "")));
  }
  function cetakOp(no) {
    var rs = D.opname.filter(function (r) { return r["No"] === no; }); if (!rs.length) return; var k = D.konfig;
    cetak(no, kop() + '<h1>BERITA ACARA STOK OPNAME</h1><p class="ctr">Nomor: ' + esc(no) + "</p><p>Pada tanggal " + tglPanjang(rs[0]["Tanggal"]) + " telah dilakukan penghitungan fisik persediaan bahan dan produk AMDK Bakula Water di gudang UPTD BPAM Banjarbakula dengan hasil sebagai berikut:</p>" +
      '<table class="t"><thead><tr><th>No</th><th>Barang</th><th>Batch/Lot</th><th>Stok Sistem</th><th>Stok Fisik</th><th>Selisih</th><th>Keterangan</th></tr></thead><tbody>' +
      rs.map(function (r, i) { return "<tr><td class='c'>" + (i + 1) + "</td><td>" + esc(r["Nama Barang"]) + "</td><td class='c'>" + esc(r["Batch / Lot"]) + "</td><td class='r'>" + angka(r["Stok Sistem"]) + "</td><td class='r'>" + angka(r["Stok Fisik"]) + "</td><td class='r'>" + angka(r["Selisih"]) + "</td><td>" + esc(r["Keterangan"] || "") + "</td></tr>"; }).join("") + "</tbody></table>" +
      "<p>Status: " + esc(rs[0]["Status"]) + (rs[0]["Disetujui Oleh"] ? " oleh " + esc(rs[0]["Disetujui Oleh"]) : "") + ". Selisih disesuaikan ke kartu stok setelah disetujui.</p>" +
      ttd3((k.kota || "Banjarbaru") + ", " + tglPanjang(rs[0]["Tanggal"]), ttd("Petugas penghitung", rs[0]["Dicatat Oleh"], "", ""), ttd(esc(k.jabSJ), k.namaSJ, k.nipSJ, ""), ttd("Mengetahui<br>Kepala Balai", "", "", "")));
  }
  function cetakKartu(kode) {
    var b = brg(kode), s = 0, m = D.mutasi.filter(function (r) { return r["Kode Barang"] === kode; });
    cetak("Kartu stok " + kode, kop() + "<h1>KARTU STOK</h1><p class='ctr'>" + esc(b["Nama"]) + " (" + esc(kode) + ") · satuan " + esc(b["Satuan"]) + "</p>" +
      '<table class="t"><thead><tr><th>Tanggal</th><th>Jenis</th><th>Dokumen</th><th>Batch</th><th>Pihak</th><th>Masuk</th><th>Keluar</th><th>Saldo</th></tr></thead><tbody>' +
      m.map(function (r) { s += Number(r["Masuk"] || 0) - Number(r["Keluar"] || 0); return "<tr><td class='c'>" + Q.tglIndo(r["Tanggal"]) + "</td><td>" + esc(r["Jenis"]) + "</td><td>" + esc(r["No. Dokumen"]) + "</td><td class='c'>" + esc(r["Batch / Lot"]) + "</td><td>" + esc(r["Pihak"]) + "</td><td class='r'>" + (r["Masuk"] ? angka(r["Masuk"]) : "") + "</td><td class='r'>" + (r["Keluar"] ? angka(r["Keluar"]) : "") + "</td><td class='r'>" + angka(s) + "</td></tr>"; }).join("") +
      "</tbody></table><p class='kecil'>Memuat 400 mutasi terakhir seluruh barang. Saldo akhir resmi: " + angka(saldo(kode)) + " " + esc(b["Satuan"]) + ".</p>");
  }
  function cetakLacak() {
    if (!LACAK) return; var j = LACAK.j;
    cetak("Penelusuran " + LACAK.batch, kop() + "<h1>LAPORAN PENELUSURAN BATCH</h1><p class='ctr'>Kode produksi: " + esc(LACAK.batch) + " · status QC: " + esc(j.rilis) + " · dicetak " + tglPanjang(hari()) + "</p>" +
      '<table class="t"><thead><tr><th>Tanggal</th><th>Jenis</th><th>Dokumen</th><th>Pihak</th><th>Masuk</th><th>Keluar</th></tr></thead><tbody>' +
      j.mutasi.map(function (r) { return "<tr><td class='c'>" + Q.tglIndo(r["Tanggal"]) + "</td><td>" + esc(r["Jenis"]) + "</td><td>" + esc(r["No. Dokumen"]) + "</td><td>" + esc(r["Pihak"]) + "</td><td class='r'>" + (r["Masuk"] ? angka(r["Masuk"]) : "") + "</td><td class='r'>" + (r["Keluar"] ? angka(r["Keluar"]) : "") + "</td></tr>"; }).join("") + "</tbody></table>");
  }
  function lapStok() {
    cetak("Laporan posisi stok " + hari(), kop() + "<h1>LAPORAN POSISI STOK</h1><p class='ctr'>Per " + tglPanjang(hari()) + "</p>" +
      '<table class="t"><thead><tr><th>Barang</th><th>Batch/Lot</th><th>Kedaluwarsa</th><th>Status QC</th><th>Saldo</th><th>Satuan</th></tr></thead><tbody>' +
      D.barang.map(function (b) {
        var rs = D.stok.filter(function (s) { return s.kode === b["Kode"] && Math.abs(s.saldo) > 0.0005; }), tot = rs.reduce(function (t, s) { return t + s.saldo; }, 0);
        return rs.map(function (s) { return "<tr><td>" + esc(b["Nama"]) + "</td><td class='c'>" + esc(s.batch) + "</td><td class='c'>" + (s.exp ? Q.tglIndo(s.exp) : "") + "</td><td class='c'>" + esc(s.rilis || "") + "</td><td class='r'>" + angka(s.saldo) + "</td><td class='c'>" + esc(b["Satuan"]) + "</td></tr>"; }).join("") +
          "<tr class='tb'><td colspan='4'>Jumlah " + esc(b["Nama"]) + (Number(b["Stok Minimum"]) && tot < Number(b["Stok Minimum"]) ? " (di bawah minimum " + angka(b["Stok Minimum"]) + ")" : "") + "</td><td class='r'>" + angka(tot) + "</td><td class='c'>" + esc(b["Satuan"]) + "</td></tr>";
      }).join("") + "</tbody></table>" + '<div class="ttd1">' + ttd(esc(D.konfig.jabSJ), D.konfig.namaSJ, D.konfig.nipSJ, (D.konfig.kota || "Banjarbaru") + ", " + tglPanjang(hari())) + "</div>");
  }
  function lapMutasi() {
    var p = periode(), m = D.mutasi.filter(function (r) { return dalam(r["Tanggal"], p); });
    cetak("Laporan mutasi " + p.d + " sd " + p.s, kop() + "<h1>LAPORAN MUTASI STOK</h1><p class='ctr'>Periode " + tglPanjang(p.d) + " s.d. " + tglPanjang(p.s) + "</p>" +
      '<table class="t"><thead><tr><th>Tanggal</th><th>Jenis</th><th>Barang</th><th>Batch</th><th>Dokumen</th><th>Masuk</th><th>Keluar</th></tr></thead><tbody>' +
      m.map(function (r) { return "<tr><td class='c'>" + Q.tglIndo(r["Tanggal"]) + "</td><td>" + esc(r["Jenis"]) + "</td><td>" + esc(r["Nama Barang"]) + "</td><td class='c'>" + esc(r["Batch / Lot"]) + "</td><td>" + esc(r["No. Dokumen"]) + "</td><td class='r'>" + (r["Masuk"] ? angka(r["Masuk"]) : "") + "</td><td class='r'>" + (r["Keluar"] ? angka(r["Keluar"]) : "") + "</td></tr>"; }).join("") +
      "</tbody></table><p class='kecil'>Data dari 400 mutasi terakhir; untuk periode lebih lama buka tab Gd_Mutasi di Google Sheet.</p>");
  }
  function lapJual() {
    var p = periode(), ts = D.tagihan.filter(function (t) { return dalam(t["Tanggal"], p) && t["Status"] !== "Batal"; }), sum = function (k) { return ts.reduce(function (s, t) { return s + Number(t[k] || 0); }, 0); };
    cetak("Laporan penjualan " + p.d + " sd " + p.s, kop() + "<h1>LAPORAN PENJUALAN DAN PIUTANG AMDK</h1><p class='ctr'>Periode " + tglPanjang(p.d) + " s.d. " + tglPanjang(p.s) + "</p>" +
      '<table class="t"><thead><tr><th>No. Tagihan</th><th>Tanggal</th><th>Pelanggan</th><th>Harga Jual</th><th>PPN</th><th>Total</th><th>Dibayar</th><th>Sisa</th><th>Status</th></tr></thead><tbody>' +
      ts.map(function (t) { return "<tr><td>" + esc(t["No"]) + "</td><td class='c'>" + Q.tglIndo(t["Tanggal"]) + "</td><td>" + esc(String(t["Pelanggan"]).split(" · ").pop()) + "</td><td class='r'>" + angka(t["Harga Jual"]) + "</td><td class='r'>" + angka(t["PPN"]) + "</td><td class='r'>" + angka(t["Total"]) + "</td><td class='r'>" + angka(t["Dibayar"]) + "</td><td class='r'>" + angka(Number(t["Total"]) - Number(t["Dibayar"] || 0)) + "</td><td class='c'>" + esc(t["Status"]) + "</td></tr>"; }).join("") +
      "<tr class='tb'><td colspan='3'>JUMLAH</td><td class='r'>" + angka(sum("Harga Jual")) + "</td><td class='r'>" + angka(sum("PPN")) + "</td><td class='r'>" + angka(sum("Total")) + "</td><td class='r'>" + angka(sum("Dibayar")) + "</td><td class='r'>" + angka(sum("Total") - sum("Dibayar")) + "</td><td></td></tr></tbody></table>" +
      '<div class="ttd1">' + ttd(esc(D.konfig.jabTag), D.konfig.namaTag, D.konfig.nipTag, (D.konfig.kota || "Banjarbaru") + ", " + tglPanjang(hari())) + "</div>");
  }
  function lapNJ() {
    var p = periode(), ns = (D.nonjual || []).filter(function (n) { return dalam(n["Tanggal"], p) && n["Status"] === "Dikeluarkan"; });
    cetak("Laporan non-penjualan " + p.d + " sd " + p.s, kop() + "<h1>LAPORAN PENGELUARAN AMDK NON-PENJUALAN</h1><p class='ctr'>Periode " + tglPanjang(p.d) + " s.d. " + tglPanjang(p.s) + "</p>" +
      '<table class="t"><thead><tr><th>No. BAST</th><th>Tanggal</th><th>Keperluan</th><th>Penerima</th><th>Rincian</th><th>Disetujui</th></tr></thead><tbody>' +
      ns.map(function (n) { return "<tr><td>" + esc(n["No"]) + "</td><td class='c'>" + Q.tglIndo(n["Tanggal"]) + "</td><td>" + esc(n["Keperluan"]) + "</td><td>" + esc(n["Penerima"]) + (n["Instansi / Lokasi"] ? " · " + esc(n["Instansi / Lokasi"]) : "") + "</td><td>" + esc(n["Ringkas"]) + "</td><td>" + esc(n["Disetujui Oleh"]) + "</td></tr>"; }).join("") + "</tbody></table>");
  }

  // ---------- navigasi ----------
  document.addEventListener("click", function (e) {
    var fs = e.target.closest("[data-fs]"); if (fs) { FS.j = fs.getAttribute("data-fs"); return stok(); }
    var fj = e.target.closest("[data-fsj]"); if (fj) { FSJ = fj.getAttribute("data-fsj"); return sj(); }
    var fr = e.target.closest("[data-fr]"); if (fr) { FR = fr.getAttribute("data-fr"); return register(); }
    var t = e.target.closest("[data-g]"); if (!t) return;
    var g = t.getAttribute("data-g"), no = t.getAttribute("data-no"), k = t.getAttribute("data-k");
    if (!D && g !== "home") return Q.toast(GALAT || (navigator.onLine ? "Data gudang sedang dimuat, coba lagi sebentar." : "Data gudang belum termuat. Butuh sinyal."), 5000);
    var layar = { home: home, stok: stok, produksi: produksi, mutasi: mutasi, pesanan: pesanan, pesananBaru: pesananBaru, sj: sj, tagihan: tagihan, tagihanBaru: tagihanBaru,
      nonjual: nonjual, nonjualBaru: nonjualBaru, opname: opname, opnameBaru: opnameBaru, laporan: laporan, lacak: lacak, master: master, register: register };
    if (layar[g]) { app.oninput = null; Q.tutupSheet(); layar[g](); window.scrollTo(0, 0); return; }
    switch (g) {
      case "kartu": kartu(k); window.scrollTo(0, 0); break;
      case "pesananDetail": pesananDetail(no); break;
      case "pesSetuju": kirimLangsung({ aksi: "g_pesanan_status", no: no, status: "Disetujui" }, function () { Q.tutupSheet(); Q.toast("Permintaan disetujui"); pesanan(); }); break;
      case "pesBatal": if (confirm("Batalkan permintaan " + no + "?")) kirimLangsung({ aksi: "g_pesanan_status", no: no, status: "Batal" }, function () { Q.tutupSheet(); Q.toast("Permintaan dibatalkan"); pesanan(); }); break;
      case "sjBaru": sjBaru(no); window.scrollTo(0, 0); break;
      case "sjDetail": sjDetail(no); break;
      case "tagihanDetail": tagihanDetail(no); break;
      case "nonjualDetail": nonjualDetail(no); break;
      case "opnameDetail": opnameDetail(no); break;
      case "ubahBarang": formMaster("barang", k); break;
      case "ubahPel": formMaster("pelanggan", k); break;
      case "cetakSJ": Q.tutupSheet(); cetakSJ(no); break;
      case "cetakTag": Q.tutupSheet(); cetakTag(no); break;
      case "cetakNJ": Q.tutupSheet(); cetakNJ(no); break;
      case "cetakOp": Q.tutupSheet(); cetakOp(no); break;
      case "cetakKartu": cetakKartu(k); break;
      case "cetakLacak": cetakLacak(); break;
      case "lapStok": lapStok(); break;
      case "lapMutasi": lapMutasi(); break;
      case "lapJual": lapJual(); break;
      case "lapNJ": lapNJ(); break;
      case "cetakReg": cetakReg(); break;
    }
  });
  // buka langsung satu layar gudang dari beranda (menu per posisi staf)
  function ke(g) {
    var go = function () { var b = document.createElement("button"); b.setAttribute("data-g", g); b.style.display = "none"; document.body.appendChild(b); b.click(); b.remove(); window.scrollTo(0, 0); };
    if (D) { go(); muat(true); } else { home(); muat(true).then(function () { if (D) go(); }); }
  }
  window.Gudang = { data: function () { return D; }, muat: function (p) { return muat(p); }, ke: ke, buka: function () { home(); muat(true).then(function () { if ($("#gRing")) ringkas(); }); } };
})();
