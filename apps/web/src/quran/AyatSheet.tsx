import { useEffect, useState } from "react";

import { Check, Copy, X } from "lucide-react";

import { QuranRequestError, muatTerjemah, type Surah, type Terjemah } from "@/quran/api";

/**
 * §8.4: tapping an ayah opens a sheet about that ayah — its reference, its translation, and a way
 * to copy the reference. "Tandai terakhir baca" arrives with Q5, bookmarks with Q7, audio is R2.
 * Each is listed as not here yet rather than shown as a dead button.
 *
 * The Arabic text of the ayah is not in this sheet: a page carries glyph codes for its own font,
 * not letters, so copying "the text" from here would copy a row of private-use codepoints that
 * paste as tofu anywhere else. Copying the reference is a promise this screen can keep.
 */
type Isi =
  | { status: "memuat" }
  | { status: "ada"; terjemah: Terjemah; teks: string; catatan: string }
  | { status: "belum" }
  | { status: "gagal" };

export function AyatSheet({ ayat, surah, onTutup }: { ayat: string; surah: Surah[]; onTutup: () => void }) {
  const [disalin, setDisalin] = useState(false);
  const [isi, setIsi] = useState<Isi>({ status: "memuat" });
  const [nomorSurah, nomorAyat] = ayat.split(":");

  useEffect(() => {
    let batal = false;
    setIsi({ status: "memuat" });
    void muatTerjemah(Number(nomorSurah))
      .then((terjemah) => {
        if (batal) return;
        const baris = terjemah.items.find((item) => item.ayat === ayat);
        // Present but missing this ayah is not the same as not installed, and the gate C-11 exists
        // so that it never happens. If it ever does, say so rather than show an empty space.
        setIsi(baris ? { status: "ada", terjemah, teks: baris.teks, catatan: baris.catatan } : { status: "gagal" });
      })
      .catch((kegagalan: unknown) => {
        if (batal) return;
        const belum = kegagalan instanceof QuranRequestError && kegagalan.status === 404;
        setIsi({ status: belum ? "belum" : "gagal" });
      });
    return () => {
      batal = true;
    };
  }, [ayat, nomorSurah]);
  const s = surah.find((item) => item.nomor === Number(nomorSurah));
  const rujukan = s ? `QS. ${s.nama_latin} (${s.nomor}):${nomorAyat}` : `QS. ${ayat}`;

  const salin = async () => {
    try {
      await navigator.clipboard.writeText(rujukan);
      setDisalin(true);
      window.setTimeout(() => setDisalin(false), 2000);
    } catch {
      setDisalin(false);
    }
  };

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border/70 bg-surface-raised shadow-[var(--shadow-overlay)]" role="dialog" aria-label={`Ayat ${ayat}`}>
      <div className="mx-auto flex max-w-3xl flex-col gap-3 px-5 py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-display text-lg font-semibold text-brand-heading">{rujukan}</p>
            {s ? (
              <p className="mt-0.5 text-xs text-muted-foreground">
                {s.nama_arab} · {s.arti} · {s.tempat_turun === "makkiyah" ? "Makkiyah" : "Madaniyah"}
              </p>
            ) : null}
          </div>
          <button type="button" onClick={onTutup} className="rounded-lg p-2 text-muted-foreground hover:bg-surface-sunken" aria-label="Tutup">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void salin()}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-4 py-2.5 text-sm font-bold text-brand-primary-deep transition hover:bg-brand-primary-pale focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {disalin ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {disalin ? "Rujukan disalin" : "Salin rujukan"}
          </button>
        </div>

        <Terjemahan isi={isi} />

        <p className="text-xs leading-5 text-muted-foreground">Menandai bacaan terakhir dan bookmark belum ada di tahap ini.</p>
      </div>
    </div>
  );
}

/**
 * The translation, with the three things QuranEnc's conditions ask for wherever it is shown:
 * publisher, source and version number (§2.4, conditions 2 and 3). They are not a footnote to be
 * tucked into an About page — this is the only screen where the text itself appears.
 */
function Terjemahan({ isi }: { isi: Isi }) {
  if (isi.status === "memuat") return <p className="text-sm text-muted-foreground">Memuat terjemah…</p>;
  if (isi.status === "belum") return <p className="text-sm text-muted-foreground">Terjemah belum dipasang pada edisi ini.</p>;
  if (isi.status === "gagal") return <p className="text-sm text-muted-foreground">Terjemah ayat ini belum dapat dimuat.</p>;

  return (
    <div className="flex flex-col gap-2 border-t border-border/60 pt-3">
      <p className="text-[0.95rem] leading-7 text-foreground">{isi.teks}</p>
      {isi.catatan ? <p className="text-xs leading-6 text-muted-foreground">{isi.catatan}</p> : null}
      <p className="text-[11px] leading-5 text-muted-foreground">
        Terjemah: {isi.terjemah.penerbit} · {isi.terjemah.sumber} · versi {isi.terjemah.versi}
      </p>
    </div>
  );
}
