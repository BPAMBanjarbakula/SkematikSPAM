# GeoSPAM Bakula — panduan untuk Claude

WebGIS dan aplikasi pendukung SPAM Regional Banjarbakula (UPTD BPAM Banjarbakula).
Pemilik/pengembang: Ade Nafis Prawira. Bahasa antarmuka, komentar, dan pesan commit: **Bahasa Indonesia**.

## Tujuan (mengapa repo ini ada)
Alat kerja harian BPAM: peta jaringan pipa & data hidrologi untuk perencanaan, OPS Bakula untuk operator Intake/BGT/M&E yang mengisi logsheet dari HP di lapangan (sinyal sering lemah), QC Bakula Water untuk mutu AMDK, dan Register PBJ untuk nomor dokumen pengadaan. Penggunanya pegawai lapangan, bukan orang IT — tampilan harus sederhana dan tetap jalan offline.
**Yang tidak boleh rusak:** pengisian logsheet operator (data operasional harian), data di Google Sheet, dan arsip KTI. Bila ragu, utamakan perubahan kecil yang bisa dibatalkan.

## Struktur
| Bagian | Lokasi | Catatan |
|---|---|---|
| WebGIS utama | `index.html` (±1,1 MB, Leaflet + data tertanam), `geo3d.js`, `statistik.html` | Data sumber per layer di `data/*.geojson` (WGS84) |
| OPS Bakula (aplikasi operator) | `operator/` | PWA + APK/iOS; data ke Google Sheet lewat `netlify/functions/ops.mjs` → Apps Script `tools/apps-script/ops-logsheet.gs` |
| QC Bakula Water (AMDK) | `amdk/` | `netlify/functions/amdk.mjs` → `tools/apps-script/amdk-qc.gs` |
| Register PBJ | `register/` | pola nomor di `register/cfg.js`; `register.mjs` / `register-add.mjs` |
| Fungsi Netlify | `netlify/functions/` | proxy AWLR/ARR BWS & BMKG ada di `netlify.toml` |
| Telemetri flowmeter | `.github/workflows/telemetri-flowmeter.yml`, `tools/onpoint_arsip.py`, `tools/telegram_flow.py` | tiap jam; hasil ke cabang `telemetri` (jangan di-merge ke main) |
| Arsip versi 2024 | `arsip-2024/` | dikutip di KTI — **jangan diubah** |

Deploy: push ke `main` → Netlify otomatis membangun 3 situs (geospambakula = utama, geospambanjarbakula, skematik). Tidak ada tahap build; berkas disajikan apa adanya.

## Aturan wajib
1. **Repo ini publik.** Jangan commit password, PIN, token, ID chat Telegram, data internal (mis. data BWS 2025), atau data pribadi operator. Rahasia hanya lewat env var Netlify (`INTERNAL_PASSWORD`, `ONPOINT_USER/PASS`, `OPS_SCRIPT_URL`, `GH_TOKEN`, dst.) atau GitHub Secrets.
2. **Setiap mengubah aplikasi PWA, naikkan versi cache bersamaan:**
   - `operator/`: konstanta `C = "ops-bakula-vNN"` di `operator/sw.js`, `app.css?v=NN` & `app.js?v=NN` di `sw.js` dan `operator/index.html` — ketiganya harus angka yang sama.
   - `amdk/`: sama, pola `qc-bakula-vNN`.
   - Kalau lupa, ponsel operator tetap memakai versi lama dari cache.
3. Jalankan `bash tools/cek.sh` sebelum commit; harus lulus semua.
4. Pesan commit mengikuti pola yang ada: `OPS v7.9.3: <ringkas apa yang berubah>`, `Register: …`, `Profil: …`, `Laporan: …`.
5. OPS Bakula dipakai di lapangan dengan sinyal lemah: pertahankan mode offline/antrean, batas waktu panggilan, dan jangan membuat form ganda (SOP vs kebersihan).
6. Data flowmeter diambil dari server Onpoint; Telegram hanya cadangan.
7. **Jangan push ke `main` tanpa persetujuan Ade** — push ke `main` langsung tayang ke operator. Perubahan aplikasi (`operator/`, `amdk/`, `register/`, `netlify/functions/`) lewat **cabang uji**: buat cabang `uji/<ringkas>`, push cabang itu, buka PR ke `main` (`gh api repos/BPAMBanjarbakula/SkematikSPAM/pulls -f title=… -f head=uji/… -f base=main`). Netlify otomatis membuat link pratinjau `https://deploy-preview-<no PR>--skematik.netlify.app` — berikan link itu ke Ade untuk dicoba di HP. Merge ke `main` hanya setelah Ade bilang oke. Perubahan dokumen saja (CLAUDE.md, skill, `tools/`) boleh langsung ke `main` setelah disetujui.
   - Di pratinjau, `/api/*` memakai env var situs `skematik`; bila terhubung ke Sheet asli, **jangan kirim logsheet/temuan percobaan** — cukup cek tampilan dan alur, atau pakai akun uji.
8. Satu pekerjaan, satu sesi. Sesi yang sudah panjang cenderung lambat dan ceroboh: rangkum dengan `/compact` atau mulai sesi baru di antara pekerjaan.
9. **Hemat kuota.** Model utama Sonnet dengan penasihat Opus (`.claude/settings.json`). Telusur luas (banyak berkas, `index.html`, data geojson) serahkan ke subagen `penelusur` (Haiku); baca berkas besar per potongan dengan `grep -n`, jangan utuh; olah data besar dengan skrip, bukan dibaca ke percakapan. Opus penuh (`/model opus`) hanya untuk perubahan besar yang berisiko.

## Cek cepat
- `bash tools/cek.sh` — cek sintaks JS/Python, keselarasan versi cache, pola rahasia, dan **kontrak aksi** (`tools/kontrak.py`: setiap aksi yang dikirim aplikasi HP harus diizinkan fungsi Netlify dan ditangani Apps Script). Saat menambah aksi baru, tambahkan di ketiga tempat sekaligus.
- Uji tampilan: buka berkas HTML di browser lokal (`python3 -m http.server`), fungsi `/api/*` hanya jalan di Netlify.
