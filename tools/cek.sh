#!/usr/bin/env bash
# Cek cepat sebelum commit GeoSPAM Bakula. Keluar dengan kode 1 bila ada yang gagal.
# Pemakaian: bash tools/cek.sh            (cek semua)
#            bash tools/cek.sh path/berkas (cek satu berkas, dipakai hook Claude)
cd "$(dirname "$0")/.." || exit 1
gagal=0
lapor() { echo "✗ $*"; gagal=1; }

# Cari node & python yang benar-benar jalan (di Windows, python3 bisa berupa alias Microsoft Store).
NODE=""
command -v node >/dev/null 2>&1 && node --version >/dev/null 2>&1 && NODE=node
PY=""
for c in python3 python py; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c "import ast" >/dev/null 2>&1; then PY=$c; break; fi
done
[ -z "$NODE" ] && echo "⚠ node tidak ditemukan: cek sintaks JS dilewati"
[ -z "$PY" ] && echo "⚠ python tidak ditemukan: cek sintaks Python dilewati"

cek_sintaks() {
  case "$1" in
    *.js|*.mjs) [ -n "$NODE" ] || return 0
      "$NODE" --check "$1" >/dev/null 2>&1 || lapor "Sintaks JS salah: $1 ($("$NODE" --check "$1" 2>&1 | grep -m1 -E 'Error'))" ;;
    *.py) [ -n "$PY" ] || return 0
      "$PY" -c 'import ast,sys; ast.parse(open(sys.argv[1], encoding="utf-8").read())' "$1" 2>/dev/null || lapor "Sintaks Python salah: $1" ;;
  esac
}

cek_versi() { # $1 folder aplikasi, $2 awalan nama cache
  local d=$1 pre=$2 vsw vidx
  [ -f "$d/sw.js" ] || return 0
  vsw=$(grep -oE "\"$pre-v[0-9]+\"" "$d/sw.js" | grep -oE '[0-9]+' | tail -1)
  for v in $(grep -oE 'app\.(js|css)\?v=[0-9]+' "$d/sw.js" "$d/index.html" | grep -oE '[0-9]+$' | sort -u); do
    [ "$v" = "$vsw" ] || lapor "Versi cache $d tidak selaras: sw.js=$pre-v$vsw, ada ?v=$v (naikkan bersamaan)"
  done
}

cek_rahasia() { # pola yang tidak boleh masuk repo publik
  local hasil
  hasil=$(grep -nE '(ghp_[A-Za-z0-9]{20,}|github_pat_|xox[bp]-|AIza[0-9A-Za-z_-]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY|[0-9]{8,10}:AA[0-9A-Za-z_-]{30,})' "$@" 2>/dev/null)
  [ -n "$hasil" ] && { echo "$hasil" | cut -c1-160 | sed 's/^/✗ Kemungkinan rahasia: /'; gagal=1; }
}

if [ -n "$1" ]; then
  [ -f "$1" ] || exit 0
  cek_sintaks "$1"; cek_rahasia "$1"
  case "$1" in operator/*) cek_versi operator ops-bakula ;; amdk/*) cek_versi amdk qc-bakula ;; esac
else
  while IFS= read -r f; do cek_sintaks "$f"; done < <(git ls-files '*.js' '*.mjs' '*.py' | grep -v '^arsip-2024/')
  cek_versi operator ops-bakula
  cek_versi amdk qc-bakula
  mapfile -t semua < <(git ls-files '*.js' '*.mjs' '*.py' '*.gs' '*.html' '*.toml' '*.yml' '*.json' | grep -v '^arsip-2024/')
  cek_rahasia "${semua[@]}"
  # kontrak aksi: aplikasi HP ↔ Netlify ↔ Apps Script harus saling cocok
  if [ -n "$PY" ]; then "$PY" tools/kontrak.py || gagal=1; fi
fi

[ $gagal = 0 ] && echo "✓ Semua cek lulus" || { echo "Perbaiki dulu sebelum commit."; exit 1; }
