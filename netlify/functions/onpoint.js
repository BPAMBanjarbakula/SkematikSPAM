// Konektor data logger flowmeter Onpoint (Odoo 13) untuk GeoSPAM Bakula.
// Kredensial TIDAK disimpan di kode: isi di Netlify > Project configuration > Environment variables:
//   ONPOINT_USER, ONPOINT_PASS  (disarankan akun read-only)
// GET ?mode=flow   -> format sama dengan flow.json (Telegram): {updated, stations:{dn900,pematang}, harian, src}
// GET ?mode=latest -> daftar kanal + nilai terakhir
const BASE = "https://bpambanjarbakula.onpoint.co.id", DB = "bpambanjarbakula";
// id kanal Onpoint per stasiun (logger 2 = DN900, logger 1 = Pematang)
const ST = {
  dn900:    { flow: 10, cons: 16, sub: 11, temp: 12, batt: 13, rssi: 15 },
  pematang: { flow: 1,  cons: 9,  sub: 2,  temp: 3,  batt: 4,  rssi: 7 },
};

async function rpc(path, params, cookie) {
  const r = await fetch(BASE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", method: "call", params }),
  });
  const j = await r.json();
  if (j.error) throw new Error((j.error.data && j.error.data.message) || j.error.message);
  return { result: j.result, setCookie: r.headers.get("set-cookie") };
}
// Sesi Onpoint dipakai ulang selama fungsi masih "hangat" (maks. 20 menit) agar tidak login di setiap permintaan
let SESI = null;
async function login(ulang) {
  if (!ulang && SESI && Date.now() - SESI.t < 20 * 6e4) return SESI.c;
  const { ONPOINT_USER: u, ONPOINT_PASS: p } = process.env;
  if (!u || !p) throw new Error("Kredensial Onpoint belum diisi di Netlify (ONPOINT_USER / ONPOINT_PASS).");
  const { result, setCookie } = await rpc("/web/session/authenticate", { db: DB, login: u, password: p });
  if (!result || !result.uid) throw new Error("Login Onpoint gagal.");
  SESI = { c: (setCookie || "").split(";")[0], t: Date.now() };
  return SESI.c;
}
const kw = (cookie, model, method, args = [], kwargs = {}) =>
  rpc("/web/dataset/call_kw", { model, method, args, kwargs }, cookie).then((x) => x.result)
    .catch(async (e) => { if (!/session|expired|login|odoo\.http\.SessionExpired/i.test(String(e.message))) throw e;   // sesi kedaluwarsa: login sekali lagi
      const c = await login(true); return rpc("/web/dataset/call_kw", { model, method, args, kwargs }, c).then((x) => x.result); });

const json = (code, body, maxAge = 0) => ({
  statusCode: code,
  // Netlify-Vary: query → cache CDN dipisah per mode/from/to (sebelumnya satu respons dipakai untuk semua query)
  headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${maxAge}`, "Netlify-Vary": "query",
    "Netlify-CDN-Cache-Control": maxAge ? `public, max-age=${maxAge}, stale-while-revalidate=60` : "no-store", "Access-Control-Allow-Origin": "*" },
  body: JSON.stringify(body),
});
const utc = (s) => Date.parse(s.replace(" ", "T") + "Z");          // Odoo menyimpan waktu UTC
const odoo = (ms) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const dayKey = (ms) => new Date(ms + 8 * 36e5).toISOString().slice(0, 10); // tanggal WITA

exports.handler = async (event) => {
  const q = event.queryStringParameters || {};
  const mode = q.mode || "flow";
  try {
    const cookie = await login();
    if (mode === "latest") {
      const rows = await kw(cookie, "onpoint.logger.channel", "search_read", [[["is_enabled", "=", true]]],
        { fields: ["id", "logger_id", "name", "value_unit_name", "interval_minutes", "last_date", "last_value", "last_totalizer"], order: "logger_id, id" });
      return json(200, { t: Date.now(), channels: rows }, 300);   // data logger per 15 menit: cukup diperbarui tiap 5 menit
    }
    if (mode === "range") {
      // arsip: semua kanal kedua stasiun untuk rentang tanggal (WITA), maks. 32 hari per panggilan
      const re = /^\d{4}-\d{2}-\d{2}$/;
      if (!re.test(q.from || "") || !re.test(q.to || "")) return json(400, { error: "from/to wajib (YYYY-MM-DD)" });
      const a = Date.parse(q.from + "T00:00:00+08:00"), b = Date.parse(q.to + "T00:00:00+08:00") + 864e5;
      if (!(b > a) || b - a > 32 * 864e5) return json(400, { error: "rentang maks. 32 hari" });
      const ids = Object.values(ST).flatMap((s) => Object.values(s));
      const rows = await kw(cookie, "onpoint.logger.value", "search_read",
        [[["channel_id", "in", ids], ["dates", ">=", odoo(a)], ["dates", "<", odoo(b)]]],
        { fields: ["channel_id", "dates", "channel_value"], order: "dates asc" });
      const name = {}; for (const [st, s] of Object.entries(ST)) for (const [k, id] of Object.entries(s)) name[id] = st + "_" + k;
      const lampau = b <= Date.now() - 864e5;   // rentang yang sudah lewat tidak berubah lagi: simpan lama di CDN
      return json(200, { from: q.from, to: q.to, n: rows.length, rows: rows.map((r) => [utc(r.dates), name[r.channel_id[0]], r.channel_value]) }, lampau ? 86400 : 600);
    }
    if (mode === "first") {
      const r = await kw(cookie, "onpoint.logger.value", "search_read", [[["channel_id", "in", [ST.dn900.flow, ST.pematang.flow]]]], { fields: ["channel_id", "dates"], order: "dates asc", limit: 1 });
      return json(200, { first: r[0] ? utc(r[0].dates) : null }, 3600);
    }
    if (mode !== "flow") return json(400, { error: "mode tidak dikenal" });

    const days = Math.min(Math.max(parseInt(q.days || "7", 10) || 7, 1), 31);
    const hDays = 31, now = Date.now();
    const chIds = Object.values(ST).flatMap((s) => [s.flow, s.cons]);
    const allIds = Object.values(ST).flatMap((s) => Object.values(s));
    const [chs, vals] = await Promise.all([
      kw(cookie, "onpoint.logger.channel", "read", [allIds], { fields: ["id", "last_date", "last_value"] }),
      kw(cookie, "onpoint.logger.value", "search_read",
        [[["channel_id", "in", chIds], ["dates", ">=", odoo(now - hDays * 864e5)]]],
        { fields: ["channel_id", "dates", "channel_value"], order: "dates asc" }),
    ]);
    const last = Object.fromEntries(chs.map((c) => [c.id, c]));
    const by = {};
    for (const v of vals) (by[v.channel_id[0]] = by[v.channel_id[0]] || []).push({ t: utc(v.dates), v: v.channel_value });

    const stations = {}, harian = {};
    for (const [id, s] of Object.entries(ST)) {
      const fl = by[s.flow] || [], cm = new Map((by[s.cons] || []).map((p) => [p.t, p.v]));
      const series = fl.filter((p) => p.t >= now - days * 864e5).map((p) => ({ t: p.t, flow: p.v, cons: cm.has(p.t) ? cm.get(p.t) : null }));
      const L = last[s.flow], num = (c) => (last[c] && last[c].last_value != null ? parseFloat(last[c].last_value) : null);
      stations[id] = {
        last: L && L.last_date ? { t: utc(L.last_date), flow: num(s.flow), cons: num(s.cons), sub: num(s.sub) ? "Sub" : "Unsub", temp: num(s.temp), batt: num(s.batt), rssi: num(s.rssi) } : null,
        series,
      };
      // rata-rata harian (WITA) dari data 15 menit; h = jumlah jam berdata
      const agg = {};
      for (const p of fl) { const k = dayKey(p.t); (agg[k] = agg[k] || []).push(p.v); }
      for (const [k, a] of Object.entries(agg)) {
        (harian[k] = harian[k] || {})[id] = { q: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(3), h: +(a.length / 4).toFixed(2) };
      }
    }
    return json(200, { updated: now, src: "onpoint", stations, harian }, 300);
  } catch (e) {
    const k = e.cause && (e.cause.code || e.cause.message);   // mis. CERT_HAS_EXPIRED = sertifikat server Onpoint kedaluwarsa (vendor harus memperpanjang)
    return json(502, { error: String(e.message || e) + (k ? " (" + k + ")" : "") });
  }
};
