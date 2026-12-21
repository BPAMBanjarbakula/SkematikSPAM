// Service worker Register PBJ: aplikasi tetap terbuka walau sinyal hilang (data terakhir ada di HP).
// Berkas aplikasi: jaringan dulu supaya pembaruan langsung masuk; bila > 3,5 detik atau putus, pakai salinan di HP.
// Panggilan /api/ dan APK tidak pernah disimpan.
const C = "register-v1";
self.addEventListener("install", e => e.waitUntil(caches.open(C).then(c => c.addAll(["./", "app.css", "cfg.js", "app.js", "manifest.webmanifest", "icon-192.png", "logo-bpam.png", "logo-bpam-light.png"])).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("register-") && k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== "GET" || u.origin !== location.origin || !u.pathname.startsWith("/register/") || u.pathname.endsWith(".apk")) return;
  const cadangan = () => caches.match(req).then(h => h || caches.match(req, { ignoreSearch: true })).then(h => h || (req.mode === "navigate" ? caches.match("./") : undefined));
  const jar = fetch(req).then(r => { if (r && r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(req, k)); } return r; });
  e.waitUntil(jar.catch(() => {}));
  e.respondWith(Promise.race([jar, new Promise(ok => setTimeout(ok, 3500)).then(cadangan).then(h => h || jar)]).catch(() => cadangan().then(h => h || Response.error())));
});
