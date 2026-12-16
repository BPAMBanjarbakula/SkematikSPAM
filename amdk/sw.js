// Service worker QC Bakula Water: aplikasi tetap terbuka walau sinyal hilang.
// File aplikasi: jaringan dulu (agar pembaruan langsung masuk), cadangan dari cache.
// Panggilan /api/ tidak pernah disimpan; kiriman saat offline disimpan di antrean aplikasi.
const C = "qc-bakula-v20";
const INTI = ["./", "index.html", "app.css?v=20", "app.js?v=20", "gudang.js?v=20", "tugas.js?v=20", "kop.png", "icon-512.png", "ikon-bulat.png", "lib/html2canvas.min.js", "lib/jspdf.umd.min.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "logo-bpam-light.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(C).then(c => c.addAll(INTI)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("qc-bakula-") && k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== "GET" || u.origin !== location.origin || !u.pathname.startsWith("/amdk/")) return;
  e.respondWith(fetch(req).then(r => {
    if (r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(req, k)); }
    return r;
  }).catch(() => caches.match(req).then(hit => hit || caches.match("./"))));
});
