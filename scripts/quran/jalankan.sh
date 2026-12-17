#!/bin/sh
# One pipeline run (QURAN-IMPL-001 §5.2 langkah 1-7), reading the Quran Foundation credentials
# from the Hub environment file. Nothing here writes inside a git tree.
#
# Langkah 7 (--tukar) hanya dijalankan oleh verify.mjs setelah gate keluar 0, jadi symlink
# `current` tidak pernah menunjuk edisi yang belum lolos pemeriksaan.
set -eu

# Dijalankan sebagai root, berkasnya jadi milik root dan Hub (yang berjalan sebagai sqhub)
# tidak bisa membacanya — 1.826 berkas pernah begitu pada 15 Desember 2026. Jadi pindah ke
# sqhub sendiri daripada mengandalkan pemanggilnya ingat.
if [ "$(id -u)" = "0" ]; then
  echo "pindah ke pengguna sqhub"
  exec su -s /bin/sh sqhub -c "$0"
fi
if [ "$(id -un)" != "sqhub" ]; then
  echo "harus dijalankan sebagai sqhub (sekarang: $(id -un))" >&2
  exit 1
fi

cd /srv/sq-hub/quran-tools
set -a
. /srv/sq-hub/shared/final.env
set +a
export QURAN_CONTENT_ROOT=/srv/sq-hub/quran-content
echo "=== 1-2: ambil dari Quran Foundation ==="
node scripts/quran/fetch-qf.mjs --root "$QURAN_CONTENT_ROOT"
echo "=== 3: terjemah QuranEnc (syarat 6: ikut disegarkan, bukan sekali unduh) ==="
node scripts/quran/fetch-enc.mjs --root "$QURAN_CONTENT_ROOT"
echo "=== 4-5: bangun edisi ==="
node scripts/quran/build.mjs --root "$QURAN_CONTENT_ROOT"
echo "=== 6-7: gate konten, lalu tukar current bila lolos ==="
node scripts/quran/verify.mjs --root "$QURAN_CONTENT_ROOT" --tukar
