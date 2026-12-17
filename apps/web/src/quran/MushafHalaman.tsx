import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { muatFont, muatHalaman, namaFont, type Baris, type Halaman, type Kata, type Surah } from "@/quran/api";

/**
 * One mushaf page, QURAN-IMPL-001 §8.4.
 *
 * This is the one screen that deliberately does **not** follow the design system grid: it follows
 * the printed page. Fifteen lines of equal height, the surah band and basmalah where the mushaf
 * puts them. Everything around it — header, navigation, sheets — is design system as usual.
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

const BASMALAH = "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ";

/**
 * A mushaf page is a page, not a banner. Left to fill a desktop column it becomes a metre of
 * Arabic with the words flung to either edge, which is what "tidak rapi" looked like. The measure
 * is capped here and every size below is written in `cqi` — a share of this column — so the page
 * keeps the same proportions on a phone and on a monitor.
 */
const LEBAR_HALAMAN = "min(34rem, 100%)";

/** Line height as a share of the column, so fifteen lines keep an even rhythm at any width. */
const TINGGI_BARIS = "9.2cqi";

/** Starting size for a line of ayah text, before it is fitted to the measure below. */
const UKURAN_DASAR = 5.6;

/**
 * How much the ayah lines must shrink to sit inside the page.
 *
 * QCF cuts each page's glyphs to one measure, but that measure is the printed page's, not ours,
 * and it differs from page to page. Guessing one size for all 604 pages puts some lines past both
 * edges — which is most of what "tidak rapi" was. So the page is measured once, after its font has
 * loaded, and every line takes the same size: all fifteen shrink together or none does, because a
 * mushaf page is set in one size.
 *
 * Only shrinks. Growing a short page to fill the measure would stretch a page the calligrapher set
 * narrow, and the reader would see two facing pages in two different sizes.
 */
export function skalaBaris(lebarAlami: number[], lebarUkur: number): number {
  if (!lebarUkur || lebarAlami.length === 0) return 1;
  const terlebar = Math.max(...lebarAlami);
  if (!Number.isFinite(terlebar) || terlebar <= lebarUkur) return 1;
  return lebarUkur / terlebar;
}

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

  const [skala, setSkala] = useState(1);
  const wadah = useRef<HTMLDivElement | null>(null);

  // Measured on the real glyphs, once the page is on screen.
  //
  // The width is read off the run of words itself, not off the line that holds it. A centred line
  // spills past both edges, and `scrollWidth` only counts the far one: measuring the line made the
  // page look fitted while half the overflow was still there. The run never shrinks, so its own
  // width is the honest number.
  // What is on screen is already scaled, so each width is divided back out before it is compared.
  // Measuring the scaled page against the same measure would shrink it again, and again.
  const skalaKini = useRef(1);
  skalaKini.current = skala;
  const pas = useCallback(() => {
    const el = wadah.current;
    if (!el) return;
    const dipakai = skalaKini.current || 1;
    const isi = Array.from(el.querySelectorAll<HTMLElement>("[data-baris-isi]"));
    setSkala(skalaBaris(isi.map((b) => b.offsetWidth / dipakai), el.clientWidth));
  }, []);

  const ukur = useCallback(
    (el: HTMLDivElement | null) => {
      wadah.current = el;
      if (el) pas();
    },
    [pas],
  );

  // A new page is a new set of glyph widths, so the fit is taken again. Width alone does not need
  // one: the type is sized in `cqi`, so line and page grow together and the ratio holds.
  useLayoutEffect(() => {
    setSkala(1);
  }, [nomor]);
  useEffect(() => {
    if (state.status === "siap") pas();
  }, [state, pas]);

  // The frame is the same whether the page is loading, failed or read: turning a page must not
  // make the layout jump, and on a slow link it was jumping on every turn.
  if (state.status !== "siap") {
    return (
      <Bingkai nomor={nomor}>
        <div className="flex h-full items-center justify-center px-6 text-center">
          <span className="text-sm text-muted-foreground">
            {state.status === "memuat" ? `Memuat halaman ${nomor}…` : state.pesan}
          </span>
        </div>
      </Bingkai>
    );
  }

  const halaman = state.halaman;
  const font = namaFont(edisi, nomor);

  return (
    <Bingkai nomor={nomor} juz={halaman.juz} hizb={halaman.hizb}>
      <div dir="rtl" className="flex flex-col" ref={ukur} style={{ fontSize: `${UKURAN_DASAR * skala}cqi` }}>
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
    </Bingkai>
  );
}

function Bingkai({
  nomor,
  juz,
  hizb,
  children,
}: {
  nomor: number;
  juz?: number[];
  hizb?: number[];
  children: React.ReactNode;
}) {
  return (
    <article
      className="mx-auto w-full rounded-2xl border border-border/70 bg-surface-raised px-3 py-5 shadow-[var(--shadow-raised)] sm:px-5"
      // `inline-size` makes every cqi below a share of this page, not of the window. Without it
      // the type was sized from the viewport and a wide screen gave a narrow block of text adrift
      // in a wide column.
      style={{ maxWidth: LEBAR_HALAMAN, containerType: "inline-size" }}
      aria-label={`Halaman ${nomor}`}
    >
      <div style={{ minHeight: `calc(15 * ${TINGGI_BARIS})` }}>{children}</div>
      <footer className="mt-5 flex items-center justify-between border-t border-border/60 pt-3 text-xs text-muted-foreground">
        <span>{juz ? `Juz ${juz.join(", ")}` : ""}</span>
        <span className="font-semibold text-brand-heading">{nomor}</span>
        <span>{hizb ? `Hizb ${hizb.join(", ")}` : ""}</span>
      </footer>
    </article>
  );
}

/**
 * The words of one ayah, in one element.
 *
 * Each word used to be its own button with its own padding and rounded corners, so a line was a
 * row of little boxes with gaps inside the ayah — Arabic does not read like that. Grouping also
 * cuts a page from some six hundred focusable elements to a few dozen, which is the difference
 * between a usable and an unusable page on a screen reader.
 */
export function potongPerAyat(kata: Kata[]): { ayat: string; glyph: string }[] {
  const potongan: { ayat: string; glyph: string }[] = [];
  for (const k of kata) {
    const akhir = potongan[potongan.length - 1];
    if (akhir && akhir.ayat === k.ayat) akhir.glyph += ` ${k.glyph}`;
    else potongan.push({ ayat: k.ayat, glyph: k.glyph });
  }
  return potongan;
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
  // Every line is one line tall, whatever is in it. The surah band and the basmalah used to set
  // their own heights, so the fifteen lines of a page with a surah opening in it did not line up
  // with the fifteen of the page beside it.
  const tinggi = { height: TINGGI_BARIS };

  if (baris.jenis === "kosong") return <div style={tinggi} aria-hidden="true" />;

  if (baris.jenis === "kepala_surah") {
    const nama = surah.find((s) => s.nomor === baris.surah);
    return (
      <div style={tinggi} className="flex items-center justify-center gap-[2cqi] px-[2cqi]">
        <span className="flex min-w-0 flex-1 items-center justify-center rounded-lg border-2 border-brand-primary-deep/35 bg-brand-primary-pale/60 px-[2cqi] py-[0.8cqi]">
          {/* The printed band is engraved in a font Quran Foundation does not publish separately,
              so the name is set in the reader's own Arabic face. Honest, and legible. */}
          <span className="truncate font-arabic text-[4.2cqi] leading-none text-brand-primary-deep">
            {nama ? `سورة ${nama.nama_arab}` : `سورة ${baris.surah}`}
          </span>
        </span>
        {baris.basmalah_sebaris ? (
          <span className="shrink-0 font-arabic text-[3.8cqi] leading-none text-brand-heading">{BASMALAH}</span>
        ) : null}
      </div>
    );
  }

  if (baris.jenis === "basmalah") {
    return (
      <div style={tinggi} className="flex items-center justify-center">
        <span className="font-arabic text-[4.6cqi] leading-none text-brand-heading">{BASMALAH}</span>
      </div>
    );
  }

  // §8.4. QCF cuts each page's glyphs so that a full line fills the measure at its own size: the
  // spacing is already in the letters. So the line is centred and never stretched — stretching is
  // what threw three-word lines to opposite edges of the page.
  return (
    <div
      style={{ ...tinggi, fontFamily: `"${font}", serif` }}
      className="flex items-center justify-center overflow-hidden whitespace-nowrap leading-none"
    >
      {/* `shrink-0` is what makes the measurement above true: the run keeps its natural width
          instead of being squeezed to fit, so what is measured is what would have overflowed. */}
      <span data-baris-isi="" className="flex shrink-0 items-center">
      {potongPerAyat(baris.kata).map((potong) => {
        const terpilih = ayatTerpilih === potong.ayat;
        return (
          <button
            key={`${potong.ayat}-${potong.glyph.length}`}
            type="button"
            onClick={() => onPilihAyat(potong.ayat)}
            // Tapping a word selects its ayah (§8.4). The whole ayah highlights, not the word:
            // the sheet that opens is about the ayah, and a one-word highlight would mislead.
            className={`rounded transition-colors ${
              terpilih ? "bg-brand-primary-pale text-brand-primary-deep" : "hover:bg-brand-primary-pale/50"
            }`}
            aria-label={`Ayat ${potong.ayat}`}
          >
            {potong.glyph}
          </button>
        );
      })}
      </span>
    </div>
  );
}
