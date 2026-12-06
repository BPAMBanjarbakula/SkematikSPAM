---
name: rilis-geospam
description: Gunakan saat menyelesaikan perubahan GeoSPAM, OPS Bakula, QC Bakula Water, atau Register PBJ dan menyiapkannya untuk commit/deploy ke Netlify.
---

# Rilis perubahan GeoSPAM Bakula

## Gotchas (baca dulu)
- Push ke `main` = langsung tayang ke ponsel operator. Perubahan aplikasi lewat cabang `uji/…` + PR dulu; merge ke `main` hanya setelah Ade mencoba pratinjau dan bilang oke.
- Pratinjau Netlify memakai Sheet yang sama bila env var-nya diisi: jangan kirim data percobaan dari pratinjau.
- Lupa menaikkan versi cache PWA = operator tetap memakai aplikasi lama.
- Repo publik: tidak boleh ada password, PIN, token, atau data internal.
- Cabang `telemetri` diisi bot tiap jam; jangan di-merge ke `main`.

## Langkah
1. Tentukan aplikasi yang berubah (`operator/`, `amdk/`, `register/`, WebGIS `index.html`).
2. Untuk `operator/` atau `amdk/`: naikkan angka versi di `sw.js` (konstanta `C`) dan semua `?v=` di `sw.js` + `index.html` ke angka yang sama.
3. Untuk OPS Bakula: naikkan juga nomor versi yang tampil di layar (teks "OPS Bakula vX.Y.Z" di `operator/app.js`) mengikuti pola semver (patch untuk perbaikan, minor untuk fitur).
4. Jalankan `bash tools/cek.sh` — harus "✓ Semua cek lulus".
5. Uji cepat di browser lokal bila mengubah tampilan (`python3 -m http.server`), termasuk mode offline untuk OPS.
6. Commit dengan pola: `OPS v7.9.3: <apa yang berubah, bahasa Indonesia>` (atau `Register: …`, `Profil: …`, `Laporan: …`).
7. Buat cabang `uji/<ringkas>`, commit, `git push origin uji/<ringkas>`, lalu buka PR ke `main` lewat `gh api repos/BPAMBanjarbakula/SkematikSPAM/pulls -f title='…' -f head='uji/<ringkas>' -f base=main -f body='…'`.
8. Tunggu status `netlify/skematik/deploy-preview` sukses (`gh api repos/BPAMBanjarbakula/SkematikSPAM/commits/<sha>/statuses`), buka link `https://deploy-preview-<no>--skematik.netlify.app/operator/` dan cek tampil normal.
9. Kirim ke Ade: link pratinjau + ringkasan perubahan + daftar risiko. Tunggu "oke"/"ya".
10. Merge PR (squash) ke `main`, hapus cabang, lalu cek geospambakula.netlify.app (dan /operator) terbuka normal dengan versi baru.
- Perubahan dokumen saja (CLAUDE.md, skill, tools/) boleh langsung commit ke `main` setelah Ade setuju.
