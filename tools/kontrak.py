#!/usr/bin/env python3
"""Kontrak antar-bagian aplikasi (ide requires/ensures ala Rattle, versi praktis untuk repo ini).
Membuktikan secara otomatis bahwa setiap "aksi" yang dikirim aplikasi HP:
  1. diizinkan oleh fungsi Netlify (bila tidak: pengguna melihat "Aksi tidak dikenal"), dan
  2. benar-benar ditangani Apps Script (bila tidak: data tidak pernah masuk ke Sheet).
Dijalankan oleh tools/cek.sh. Keluar 1 bila ada kontrak yang dilanggar."""
import re, sys, pathlib
R = pathlib.Path(__file__).resolve().parent.parent
APLIKASI = [  # nama, berkas depan, fungsi Netlify, Apps Script
    ("OPS Bakula", ["operator/app.js"], "netlify/functions/ops.mjs", "tools/apps-script/ops-logsheet.gs"),
    ("QC Bakula Water", ["amdk/app.js", "amdk/gudang.js", "amdk/tugas.js"], "netlify/functions/amdk.mjs", "tools/apps-script/amdk-qc.gs"),
]
def baca(p): return (R / p).read_text(encoding="utf-8")
def himpunan(teks, nama):
    m = re.search(nama + r"\s*=\s*new Set\(\[(.*?)\]\)", teks, re.S)
    return set(re.findall(r'"([a-z_]+)"', m.group(1))) if m else set()
gagal = 0
for nama, depan, fn, gs in APLIKASI:
    if not all((R / p).exists() for p in depan + [fn, gs]): continue
    kirim = set()
    awalan = set()
    for p in depan:
        t = baca(p)
        kirim |= set(re.findall(r'aksi\s*:\s*["\']([a-z_]*[a-z])["\'](?!\s*\+)', t))
        awalan |= set(re.findall(r'aksi\s*:\s*["\']([a-z_]+_)["\']\s*\+', t))  # mis. "kirim_" + U.kode
    f = baca(fn); izin = himpunan(f, "AKSI"); lokal = himpunan(f, "AKSI_LOKAL")
    g = baca(gs)
    tangani = set(re.findall(r"case\s*['\"]([a-z_]+)['\"]", g)) | set(re.findall(r"\b(?:aksi|a)\s*===?\s*['\"]([a-z_]+)['\"]", g))
    langgar1 = sorted(kirim - izin - lokal)
    langgar1 += [a + "*" for a in sorted(awalan) if not any(x.startswith(a) for x in izin)]
    langgar2 = sorted(izin - tangani)
    print(f"• {nama}: {len(kirim)} aksi dikirim, {len(izin)} diizinkan Netlify, {len(tangani)} ditangani Apps Script")
    for a in langgar1: print(f"  ✗ aksi '{a}' dikirim aplikasi tetapi DITOLAK Netlify ({fn})"); gagal = 1
    for a in langgar2: print(f"  ✗ aksi '{a}' diizinkan Netlify tetapi TIDAK ditangani Apps Script ({gs})"); gagal = 1
    sisa = sorted(tangani - izin - lokal - {"rekap_publik"})
    if sisa: print("  ℹ ditangani Apps Script tapi tidak lewat Netlify (boleh, cek bila perlu): " + ", ".join(sisa))
print("✓ Kontrak aksi terpenuhi" if not gagal else "✗ Ada kontrak aksi yang dilanggar")
sys.exit(gagal)
