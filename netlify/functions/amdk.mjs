// QC BAKULA WATER: penghubung aplikasi /amdk (HP) ke Apps Script di Google Sheet "Logbook QC Mutu Air AMDK".
// PIN, validasi, dan penulisan ke sheet dikerjakan di Apps Script (tools/apps-script/amdk-qc.gs).
// URL Apps Script: env AMDK_SCRIPT_URL di Netlify (bila diisi), selain itu konstanta SCRIPT_URL di bawah.
const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbxZpGklV8_XEtY7NRmA9h6Z6rpol5t3Wyq-t_RaNypKauFmFYDmIYK3YUyr0IyxWye6/exec";
const AKSI = new Set(["masuk", "konfig", "kirim_fisik", "kirim_mikro", "riwayat", "verifikasi", "terima_daftar", "kirim_terima", "periksa_terima",
  "g_data", "g_lacak", "g_mutasi", "g_pesanan", "g_pesanan_status", "g_sj", "g_sj_terima", "g_tagihan", "g_bayar",
  "g_opname", "g_opname_setuju", "g_master", "g_nonjual", "g_nonjual_putus",
  "t_data", "t_detail", "t_kirim", "t_verif", "t_temuan", "ganti_pin", "pantau", "akun_daftar", "akun_tambah", "akun_pin", "akun_ubah"]);

const json = (status, obj) => new Response(JSON.stringify(obj), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }
});

export default async (req) => {
  if (req.method !== "POST") return json(405, { ok: false, err: "POST saja" });
  const url = process.env.AMDK_SCRIPT_URL || SCRIPT_URL;
  if (!url) return json(503, { ok: false, err: "Aplikasi belum tersambung ke Google Sheet (AMDK_SCRIPT_URL belum diisi)." });
  const body = await req.text();
  if (body.length > 60000) return json(413, { ok: false, err: "Data terlalu besar" });
  let p;
  try { p = JSON.parse(body); } catch (_) { return json(400, { ok: false, err: "Data tidak terbaca" }); }
  if (!AKSI.has(p.aksi)) return json(400, { ok: false, err: "Aksi tidak dikenal" });
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body, redirect: "follow" });
    const t = await r.text();
    try { return json(200, JSON.parse(t)); }
    catch (_) { return json(502, { ok: false, err: "Balasan Google Sheet tidak dikenali (cek izin Aplikasi web: Siapa saja)." }); }
  } catch (e) {
    return json(502, { ok: false, err: "Gagal menghubungi Google Sheet: " + e.message });
  }
};

export const config = { path: "/api/amdk" };
