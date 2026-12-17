import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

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
 * Pages 1 and 2 are not set like the rest of the mushaf.
 *
 * Al-Fatihah and the opening of Al-Baqarah are printed inside a medallion frame, their lines short
 * and centred. From page 3 every line runs the full measure, flush at both margins, all fifteen of
 * them — that is the Madinah mushaf's defining look, and centring those lines was wrong.
 */
export function barisDirata(nomor: number): boolean {
  return nomor > 2;
}

/** Bounds on the fit below, so one odd page can never blow the type up or crush it. */
const SKALA_MIN = 0.4;
const SKALA_MAKS = 1.35;

/**
 * How short a line may be and still be justified, as a share of the measure.
 *
 * On a real page of the Madinah mushaf this never fires: QCF cuts every line of a page to one
 * width, so after the fit above they all sit at nearly the full measure. It is there for the line
 * that is not like the others — a page whose data we read wrong, a surah ending somewhere the
 * printed page does not. Stretching such a line across the measure opens chasms between its
 * words; centring it looks like what a typesetter would have done, and keeps the damage to one
 * line instead of making the page look deliberate.
 */
const AMBANG_RATA = 0.7;

export function barisPenuh(lebarAlami: number | undefined, skala: number, lebarUkur: number): boolean {
  if (!lebarUkur || !lebarAlami || !Number.isFinite(lebarAlami)) return false;
  return (lebarAlami * skala) / lebarUkur >= AMBANG_RATA;
}

/**
 * One size for the whole page, chosen so the widest line meets the measure.
 *
 * QCF cuts each page's glyphs to one measure, but that measure is the printed page's, not ours,
 * and it differs from page to page. Guessing one size for all 604 pages puts some lines past both
 * edges. So the page is measured once, after its font has loaded, and every line takes the same
 * size: all fifteen move together or none does, because a mushaf page is set in one size.
 *
 * On a justified page the fit may also grow the type. That is the point: QCF gives every line of
 * a page the same cut width, so bringing the widest line **to** the measure brings all of them,
 * and justification is then left with slivers to close rather than holes to fill. Pages 1 and 2
 * are centred and only ever shrink — growing a page the calligrapher set narrow would leave the
 * reader with two facing pages in two different sizes.
 */
export function skalaBaris(lebarAlami: number[], lebarUkur: number, isiPenuh = false): number {
  if (!lebarUkur || lebarAlami.length === 0) return 1;
  const terlebar = Math.max(...lebarAlami);
  if (!Number.isFinite(terlebar) || terlebar <= 0) return 1;
  const pas = lebarUkur / terlebar;
  if (!Number.isFinite(pas)) return 1;
  return Math.min(isiPenuh ? SKALA_MAKS : 1, Math.max(SKALA_MIN, pas));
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

  // The fit, plus what it was measured from: the per-line widths decide line by line whether a
  // line is full enough to justify, and the measure they were compared against.
  const [fit, setFit] = useState<{ skala: number; lebar: Map<number, number>; ukur: number }>({
    skala: 1,
    lebar: new Map(),
    ukur: 0,
  });
  const skala = fit.skala;
  const wadah = useRef<HTMLDivElement | null>(null);

  // Measured on the real glyphs, once the page is on screen.
  //
  // Justification is switched off for the measurement and back on straight after, inside one
  // layout pass. A justified line always reports the full measure — that is what justifying it
  // did — so measuring it would say every page already fits and the fit would never move.
  //
  // The width comes from a Range over the line's contents, not from `scrollWidth`: a block's
  // scrollWidth is never smaller than the block, so a line that falls short of the measure reads
  // as exactly full. That silently hid every page that needed growing.
  //
  // What is on screen is already scaled, so each width is divided back out before it is compared.
  // Measuring the scaled page against the same measure would move it again, and again.
  const skalaKini = useRef(1);
  skalaKini.current = skala;
  const pas = useCallback((rata: boolean) => {
    const el = wadah.current;
    if (!el) return;
    const dipakai = skalaKini.current || 1;
    const baris = Array.from(el.querySelectorAll<HTMLElement>("[data-baris-ayat]"));
    if (baris.length === 0) return;

    const semula = baris.map((b) => b.style.textAlignLast);
    for (const b of baris) b.style.textAlignLast = "start";
    const diukur = baris.map((b) => {
      const rentang = document.createRange();
      rentang.selectNodeContents(b);
      return {
        nomor: Number(b.dataset.barisAyat),
        lebar: rentang.getBoundingClientRect().width / dipakai,
      };
    });
    baris.forEach((b, i) => {
      b.style.textAlignLast = semula[i] ?? "";
    });

    const ukur = el.clientWidth;
    setFit({
      skala: skalaBaris(diukur.map((d) => d.lebar), ukur, rata),
      lebar: new Map(diukur.map((d) => [d.nomor, d.lebar])),
      ukur,
    });
  }, []);

  const rata = barisDirata(nomor);
  const ukur = useCallback(
    (el: HTMLDivElement | null) => {
      wadah.current = el;
      if (el) pas(rata);
    },
    [pas, rata],
  );

  // A new page is a new set of glyph widths, so the fit is taken again. Width alone does not need
  // one: the type is sized in `cqi`, so line and page grow together and the ratio holds.
  useLayoutEffect(() => {
    setFit({ skala: 1, lebar: new Map(), ukur: 0 });
  }, [nomor]);
  useEffect(() => {
    if (state.status === "siap") pas(rata);
  }, [state, pas, rata]);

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
            rata={rata && barisPenuh(fit.lebar.get(baris.nomor), fit.skala, fit.ukur)}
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
  rata,
  surah,
  onPilihAyat,
  ayatTerpilih,
}: {
  baris: Baris;
  font: string;
  rata: boolean;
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

  // §8.4. The Madinah mushaf's defining look: from page 3 every line runs the full measure and
  // starts and ends exactly where the line above it did. The spacing is in the letters — QCF cuts
  // each page's glyphs so a line fills its measure at its own size — so the fit above does nearly
  // all the work, and justification only closes what is left.
  //
  // It is a block with `text-align-last`, not a flex row. Flex would put the slack in the gaps
  // between ayah groups: a line of two ayahs would open one chasm in the middle while every other
  // word stayed put. Justification spreads it across every space in the line, the ones inside an
  // ayah included, which is what a typesetter does.
  return (
    <div
      data-baris-ayat={baris.nomor}
      style={{
        height: TINGGI_BARIS,
        // The line box is the whole line, so the glyphs sit centred in it without a flex wrapper.
        lineHeight: TINGGI_BARIS,
        fontFamily: `"${font}", serif`,
        textAlign: "justify",
        textAlignLast: rata ? "justify" : "center",
      }}
      className="overflow-hidden whitespace-nowrap"
    >
      {potongPerAyat(baris.kata).map((potong, i) => {
        const terpilih = ayatTerpilih === potong.ayat;
        return (
          <Fragment key={`${potong.ayat}-${i}`}>
            {/* A real space between ayahs, not a gap property: justification can only stretch
                what is an actual space in the text. */}
            {i > 0 ? " " : null}
            <span
              // A span, not a button. A button's text sits in its own formatting context, so the
              // spaces inside it never stretch: the whole slack of the line piled into the one
              // gap between ayahs and the line came out looking broken in a new way. An inline
              // span shares the line's context, so every space in it takes its share.
              role="button"
              tabIndex={0}
              onClick={() => onPilihAyat(potong.ayat)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onPilihAyat(potong.ayat);
                }
              }}
              // Tapping a word selects its ayah (§8.4). The whole ayah highlights, not the word:
              // the sheet that opens is about the ayah, and a one-word highlight would mislead.
              className={`cursor-pointer rounded transition-colors ${
                terpilih ? "bg-brand-primary-pale text-brand-primary-deep" : "hover:bg-brand-primary-pale/50"
              }`}
              aria-label={`Ayat ${potong.ayat}`}
            >
              {potong.glyph}
            </span>
          </Fragment>
        );
      })}
    </div>
  );
}
