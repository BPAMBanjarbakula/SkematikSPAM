// Service worker OPS Bakula: aplikasi tetap terbuka walau sinyal hilang.
// File aplikasi: jaringan dulu (agar pembaruan langsung masuk), cadangan dari cache.
// Panggilan /api/ tidak pernah disimpan; kiriman saat offline disimpan di antrean aplikasi.
const C = "ops-bakula-v80";
const INTI = ["./", "index.html", "unduh.html", "qr-unduh.png", "app.css?v=80", "app.js?v=80", "manifest.webmanifest", "icon-192.png", "icon-512.png", "logo-bpam-light.png", "geospam_promo.jpg", "ops-bakula-logo.png", "geospam-logo-kecil.png", "bakula-water-logo.png", "rpam-logo-kecil.png", "rpam-logo-gelap.png", "rpam-logo-terang.png", "ops-bakula-logo-gelap.png", "ops-bakula-logo-terang.png", "apple-touch-icon.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(C).then(c => c.addAll(INTI)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("ops-bakula-") && k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== "GET" || u.origin !== location.origin || !u.pathname.startsWith("/operator/")) return;
  const simpan = r => { if (r && r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(req, k)); } return r; };
  // berkas berversi (?v=) dan gambar: langsung dari cache (cepat walau sinyal Intake lemah)
  if (u.search.includes("v=") || /\.(png|jpg|jpeg|webp|svg|webmanifest)$/.test(u.pathname)) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(simpan)));
    return;
  }
  // halaman: jaringan dulu supaya pembaruan masuk, tapi bila >3,5 detik tanpa jawaban pakai salinan di HP
  const jar = fetch(req).then(simpan);
  e.respondWith(new Promise(resolve => {
    let selesai = false;
    const pakaiCache = () => caches.match(req).then(hit => hit || caches.match("./")).then(hit => { if (hit && !selesai) { selesai = true; resolve(hit); } });
    const t = setTimeout(pakaiCache, 3500);
    jar.then(r => { clearTimeout(t); if (!selesai) { selesai = true; resolve(r); } })
       .catch(() => { clearTimeout(t); caches.match(req).then(hit => hit || caches.match("./")).then(hit => { if (!selesai) { selesai = true; resolve(hit || Response.error()); } }); });
  }));
  e.waitUntil(jar.catch(() => {}));
});

// v7.12: notifikasi langsung (Web Push) dari server OPS Bakula
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { judul: "OPS Bakula", isi: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.judul || "OPS Bakula", {
    body: d.isi || "", icon: "icon-192.png", badge: "icon-192.png", tag: d.tag || "ops", renotify: true, vibrate: [200, 100, 200],
    data: { url: d.url || "./" }
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "./", self.registration.scope).href;
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(ws => {
    for (const w of ws) if (w.url.startsWith(self.registration.scope)) { w.postMessage({ buka: "temuan" }); return w.focus(); }
    return clients.openWindow(url);
  }));
});
