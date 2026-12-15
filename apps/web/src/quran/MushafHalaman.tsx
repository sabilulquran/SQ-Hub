import { useEffect, useState } from "react";

import { muatFont, muatHalaman, namaFont, type Baris, type Halaman, type Surah } from "@/quran/api";

/**
 * One mushaf page, QURAN-IMPL-001 §8.4.
 *
 * This is the one screen that deliberately does **not** follow the design system grid: it follows
 * the printed page. Fifteen lines, each stretched to the full width, the surah band and basmalah
 * where the mushaf puts them. Everything around it — header, navigation, sheets — is design
 * system as usual.
 *
 * Every glyph comes from that page's own font. A word is a PUA codepoint that only `p{n}.woff2`
 * can draw, so the page shows nothing until its font has loaded; a spinner is better than a row
 * of tofu.
 */
export interface MushafHalamanProps {
  edisi: string;
  nomor: number;
  surah: Surah[];
  onPilihAyat: (ayat: string) => void;
  ayatTerpilih: string | null;
}

type State =
  | { status: "memuat" }
  | { status: "siap"; halaman: Halaman }
  | { status: "gagal"; pesan: string };

const BASMALAH = "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ";

export function MushafHalaman({ edisi, nomor, surah, onPilihAyat, ayatTerpilih }: MushafHalamanProps) {
  const [state, setState] = useState<State>({ status: "memuat" });

  useEffect(() => {
    let batal = false;
    setState({ status: "memuat" });
    void (async () => {
      try {
        // Page and font together: either both are ready or the page is not shown.
        const [halaman] = await Promise.all([muatHalaman(nomor), muatFont(edisi, nomor)]);
        if (!batal) setState({ status: "siap", halaman });
      } catch {
        if (!batal) setState({ status: "gagal", pesan: `Halaman ${nomor} belum dapat dimuat.` });
      }
    })();
    return () => {
      batal = true;
    };
  }, [edisi, nomor]);

  if (state.status === "memuat") {
    return (
      <div className="flex aspect-[2/3] w-full items-center justify-center rounded-2xl border border-border/70 bg-surface-raised">
        <span className="text-sm text-muted-foreground">Memuat halaman {nomor}…</span>
      </div>
    );
  }
  if (state.status === "gagal") {
    return (
      <div className="flex aspect-[2/3] w-full items-center justify-center rounded-2xl border border-border/70 bg-surface-raised px-6 text-center">
        <span className="text-sm text-muted-foreground">{state.pesan}</span>
      </div>
    );
  }

  const halaman = state.halaman;
  const font = namaFont(edisi, nomor);

  return (
    <article
      className="rounded-2xl border border-border/70 bg-surface-raised px-3 py-5 shadow-[var(--shadow-raised)] sm:px-6"
      aria-label={`Halaman ${nomor}`}
      dir="rtl"
    >
      <div className="flex flex-col gap-[0.35em]">
        {halaman.baris.map((baris) => (
          <BarisMushaf
            key={baris.nomor}
            baris={baris}
            font={font}
            surah={surah}
            onPilihAyat={onPilihAyat}
            ayatTerpilih={ayatTerpilih}
          />
        ))}
      </div>
      <footer dir="ltr" className="mt-5 flex items-center justify-between border-t border-border/60 pt-3 text-xs text-muted-foreground">
        <span>Juz {halaman.juz.join(", ")}</span>
        <span className="font-semibold text-brand-heading">{nomor}</span>
        <span>Hizb {halaman.hizb.join(", ")}</span>
      </footer>
    </article>
  );
}

function BarisMushaf({
  baris,
  font,
  surah,
  onPilihAyat,
  ayatTerpilih,
}: {
  baris: Baris;
  font: string;
  surah: Surah[];
  onPilihAyat: (ayat: string) => void;
  ayatTerpilih: string | null;
}) {
  if (baris.jenis === "kosong") return <div className="h-[1.9em]" aria-hidden="true" />;

  if (baris.jenis === "kepala_surah") {
    const nama = surah.find((s) => s.nomor === baris.surah);
    return (
      <div className="flex flex-col items-center">
        <div className="flex w-full items-center justify-center rounded-lg border-2 border-brand-primary-deep/35 bg-brand-primary-pale/60 px-4 py-1">
          {/* The printed band is engraved in a font Quran Foundation does not publish separately,
              so the name is set in the reader's own Arabic face. Honest, and legible. */}
          <span className="font-arabic text-lg leading-tight text-brand-primary-deep">
            {nama ? `سورة ${nama.nama_arab}` : `سورة ${baris.surah}`}
          </span>
        </div>
        {baris.basmalah_sebaris ? <span className="font-arabic text-base leading-tight text-brand-heading">{BASMALAH}</span> : null}
      </div>
    );
  }

  if (baris.jenis === "basmalah") {
    return (
      <div className="flex items-center justify-center">
        <span className="font-arabic text-lg leading-tight text-brand-heading">{BASMALAH}</span>
      </div>
    );
  }

  // §8.4: a mushaf line is stretched to the full measure, so the words are spread, not centred.
  return (
    <div className="flex items-baseline justify-between gap-[0.15em]" style={{ fontFamily: `"${font}", serif` }}>
      {baris.kata.map((kata) => {
        const terpilih = ayatTerpilih === kata.ayat;
        return (
          <button
            key={`${kata.ayat}-${kata.posisi}`}
            type="button"
            onClick={() => onPilihAyat(kata.ayat)}
            // Tapping a word selects its ayah (§8.4). The whole ayah highlights, not the word:
            // the sheet that opens is about the ayah, and a one-word highlight would mislead.
            className={`rounded px-[0.05em] text-[clamp(1.45rem,5.6vw,2.1rem)] leading-[1.9] transition-colors ${
              terpilih ? "bg-brand-primary-pale text-brand-primary-deep" : "hover:bg-brand-primary-pale/50"
            }`}
            aria-label={`Ayat ${kata.ayat}`}
          >
            {kata.glyph}
          </button>
        );
      })}
    </div>
  );
}
