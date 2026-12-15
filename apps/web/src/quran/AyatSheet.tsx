import { useState } from "react";

import { Check, Copy, X } from "lucide-react";

import type { Surah } from "@/quran/api";

/**
 * §8.4: tapping an ayah opens a sheet about that ayah. In Q4 it can name the ayah and copy its
 * reference; "Tandai terakhir baca" arrives with Q5, bookmarks with Q7, the translation with
 * Q2c, and audio is R2. Each is listed as not here yet rather than shown as a dead button.
 *
 * The Arabic text of the ayah is not in this sheet: a page carries glyph codes for its own font,
 * not letters, so copying "the text" from here would copy a row of private-use codepoints that
 * paste as tofu anywhere else. Copying the reference is a promise this screen can keep.
 */
export function AyatSheet({ ayat, surah, onTutup }: { ayat: string; surah: Surah[]; onTutup: () => void }) {
  const [disalin, setDisalin] = useState(false);
  const [nomorSurah, nomorAyat] = ayat.split(":");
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

        <p className="text-xs leading-5 text-muted-foreground">
          Menandai bacaan terakhir, bookmark, dan terjemah ayat belum ada di tahap ini.
        </p>
      </div>
    </div>
  );
}
