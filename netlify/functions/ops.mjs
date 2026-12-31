// OPS BAKULA: penghubung aplikasi operator (HP) ke Apps Script di Google Sheet logsheet.
// PIN, validasi, dan penulisan ke sheet dikerjakan di Apps Script (tools/apps-script/ops-logsheet.gs).
// URL Apps Script diisi di Netlify: Environment variables > OPS_SCRIPT_URL.
//
// v7.12 (Des 2026): notifikasi langsung ke HP (Web Push) tanpa Telegram.
// - Kunci VAPID dibuat otomatis sekali dan disimpan di Netlify Blobs (tidak ada rahasia di repo/env).
// - HP mendaftar (push_daftar) dengan PIN; identitas dicek ke Apps Script (aksi "masuk").
// - Setelah kiriman berhasil (kejadian baru, logsheet dengan angka di luar batas, penugasan/penutupan temuan),
//   fungsi ini mengirim notifikasi ke HP koordinator / petugas yang ditugaskan, dan mencatatnya untuk lonceng di aplikasi.
import { getStore } from "@netlify/blobs";
import webpush from "web-push";

const AKSI = new Set(["kirim_serah", "serah_terakhir", "daftar_temuan", "ubah_temuan", "kepatuhan", "masuk", "status_intake", "kirim_intake", "status_bgt", "kirim_bgt", "data_harian", "kirim_kejadian", "kirim_genset", "status_genset", "verifikasi", "status_verif", "jadwal", "kirim_form", "riwayat_form", "rekap_publik", "unggah_foto", "lihat_foto", "ganti_pin", "status_darurat", "kirim_darurat", "status_ipa", "kirim_ipa", "lihat_pos", "daftar_pos"]);
const AKSI_LOKAL = new Set(["push_kunci", "push_daftar", "push_hapus", "push_uji", "notif_daftar"]);
const KOOR = /koordinator|pengawas|kepala/i;
const UNIT_NAMA = { kirim_intake: "Intake", kirim_bgt: "BGT 1", kirim_darurat: "Intake Darurat", kirim_ipa: "IPA (Produksi)" };

const json = (status, obj) => new Response(JSON.stringify(obj), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }
});
const toko = () => getStore({ name: "ops-push", consistency: "strong" });

async function keGs(url, p) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(p), redirect: "follow" });
  return JSON.parse(await r.text());
}
async function vapid(st) {
  let k = await st.get("vapid", { type: "json" });
  if (!k || !k.publicKey) { k = webpush.generateVAPIDKeys(); await st.setJSON("vapid", k); }
  webpush.setVapidDetails("https://geospambakula.netlify.app/operator/", k.publicKey, k.privateKey);
  return k;
}
async function akunDari(url, pin) {
  if (!pin) return null;
  try { const j = await keGs(url, { aksi: "masuk", pin }); return j && j.ok ? { nama: j.nama, peran: j.peran || "" } : null; } catch (_) { return null; }
}
const sama = (a, b) => !!(a && b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase());

// kirim + catat. untuk: "koor" (semua koordinator/pengawas/kepala) atau nama petugas
async function kabar(st, untuk, judul, isi, tag) {
  const n = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), t: Date.now(), untuk, judul: String(judul).slice(0, 90), isi: String(isi).slice(0, 300), tag: tag || "temuan" };
  const log = (await st.get("notif", { type: "json" })) || [];
  log.unshift(n); await st.setJSON("notif", log.slice(0, 150));
  await vapid(st);
  const subs = (await st.get("subs", { type: "json" })) || [];
  const tuju = subs.filter(s => untuk === "koor" ? KOOR.test(s.peran) : sama(s.nama, untuk));
  const mati = new Set();
  await Promise.all(tuju.map(s => webpush.sendNotification(s.sub, JSON.stringify({ judul: n.judul, isi: n.isi, tag: n.tag, url: "./?buka=temuan" }), { TTL: 6 * 3600, urgency: "high" })
    .catch(e => { if (e && (e.statusCode === 404 || e.statusCode === 410)) mati.add(s.sub.endpoint); })));
  if (mati.size) await st.setJSON("subs", subs.filter(s => !mati.has(s.sub.endpoint)));
  return tuju.length;
}

// pemicu notifikasi dari kiriman yang berhasil
async function pemicu(url, p, hasil) {
  if (!hasil || !hasil.ok || hasil.ulang || hasil.antre) return;
  const d = p.data || {};
  const perlu = p.aksi === "kirim_kejadian" || (UNIT_NAMA[p.aksi] && Array.isArray(d.peringatan) && d.peringatan.length) || p.aksi === "ubah_temuan";
  if (!perlu) return;
  const st = toko(), a = await akunDari(url, p.pin), oleh = a ? a.nama : "petugas";
  if (p.aksi === "kirim_kejadian")
    return kabar(st, "koor", "Temuan baru: " + (d.jenis || "kejadian") + (d.aset ? " · " + d.aset : ""), (d.lokasi || "") + " · " + String(d.uraian || "").slice(0, 160) + " — " + oleh, "temuan");
  if (UNIT_NAMA[p.aksi])
    return kabar(st, "koor", "Angka di luar batas · " + UNIT_NAMA[p.aksi] + " jam " + String(d.jam).padStart(2, "0") + ".00", d.peringatan.slice(0, 3).join("; ").slice(0, 220) + " — " + oleh, "batas");
  if (p.aksi === "ubah_temuan") {
    if (d.ditugaskan) return kabar(st, d.ditugaskan, "Perintah kerja untuk Anda" + (d.prioritas ? " (" + d.prioritas + ")" : ""), (d.catatan ? d.catatan + " · " : "") + (d.tenggat ? "tenggat " + d.tenggat + " · " : "") + "dari " + oleh, "tugas");
    if (d.status === "Selesai") return kabar(st, "koor", "Perintah kerja selesai", String(d.catatan || "").slice(0, 200) + " — " + oleh, "selesai");
  }
}

async function lokal(url, p) {
  const st = toko();
  if (p.aksi === "push_kunci") return json(200, { ok: true, kunci: (await vapid(st)).publicKey });
  const a = await akunDari(url, p.pin);
  if (!a) return json(200, { ok: false, err: "PIN salah atau akun tidak aktif" });
  if (p.aksi === "push_daftar") {
    const s = p.sub;
    if (!s || !/^https:\/\//.test(String(s.endpoint || "")) || !s.keys || !s.keys.p256dh || !s.keys.auth) return json(200, { ok: false, err: "Langganan notifikasi tidak valid" });
    const subs = ((await st.get("subs", { type: "json" })) || []).filter(x => x.sub.endpoint !== s.endpoint);
    subs.push({ nama: a.nama, peran: a.peran, sub: { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }, t: Date.now() });
    await st.setJSON("subs", subs.slice(-300));
    return json(200, { ok: true });
  }
  if (p.aksi === "push_hapus") {
    const subs = ((await st.get("subs", { type: "json" })) || []).filter(x => x.sub.endpoint !== String(p.endpoint || ""));
    await st.setJSON("subs", subs); return json(200, { ok: true });
  }
  if (p.aksi === "push_uji") {
    const n = await kabar(st, a.nama, "Notifikasi OPS Bakula aktif", "Bila pesan ini muncul, HP Anda akan menerima pemberitahuan temuan dan perintah kerja.", "uji");
    return json(200, n ? { ok: true, hp: n } : { ok: false, err: "HP ini belum terdaftar. Tekan Aktifkan notifikasi dulu." });
  }
  if (p.aksi === "notif_daftar") {
    const koor = KOOR.test(a.peran), log = (await st.get("notif", { type: "json" })) || [];
    return json(200, { ok: true, daftar: log.filter(n => (koor && n.untuk === "koor") || sama(n.untuk, a.nama)).slice(0, 40) });
  }
}

export default async (req, context) => {
  if (req.method !== "POST") return json(405, { ok: false, err: "POST saja" });
  const url = process.env.OPS_SCRIPT_URL;
  if (!url) return json(503, { ok: false, err: "Aplikasi belum tersambung ke Google Sheet (OPS_SCRIPT_URL belum diisi)." });
  const body = await req.text();
  if (body.length > 3600000) return json(413, { ok: false, err: "Data terlalu besar" });
  let p;
  try { p = JSON.parse(body); } catch (_) { return json(400, { ok: false, err: "Data tidak terbaca" }); }
  if (p.aksi !== "unggah_foto" && body.length > 60000) return json(413, { ok: false, err: "Data terlalu besar" });
  if (AKSI_LOKAL.has(p.aksi)) {
    try { return await lokal(url, p); } catch (e) { return json(500, { ok: false, err: "Notifikasi gagal: " + e.message }); }
  }
  if (!AKSI.has(p.aksi)) return json(400, { ok: false, err: "Aksi tidak dikenal" });
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body, redirect: "follow" });
    const t = await r.text();
    let j;
    try { j = JSON.parse(t); } catch (_) { return json(502, { ok: false, err: "Balasan Google Sheet tidak dikenali (cek izin Aplikasi web: Siapa saja)." }); }
    const kerja = pemicu(url, p, j).catch(() => {});
    if (context && typeof context.waitUntil === "function") context.waitUntil(kerja); else await kerja;
    return json(200, j);
  } catch (e) {
    return json(502, { ok: false, err: "Gagal menghubungi Google Sheet: " + e.message });
  }
};

export const config = { path: "/api/ops" };
