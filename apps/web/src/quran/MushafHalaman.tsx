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
const BARIS_PER_HALAMAN = 15;
const TINGGI_BARIS_CQI = 9.2;
const TINGGI_BARIS = `${TINGGI_BARIS_CQI}cqi`;

/**
 * The page's proportions, in the same unit as everything inside it.
 *
 * A mushaf page is about half again as tall as it is wide, and that used to mean the page simply
 * ran off the bottom of the screen: the reader had to scroll to finish a page and scroll back to
 * turn it. Now the page is given the height that is actually free and takes its width from that,
 * so a spread and its navigation sit on one screen whatever the screen is.
 *
 * Every piece of that height is written in `cqi` — a share of the page's own width — so this
 * ratio is exact rather than a guess that drifts as the page resizes.
 */
const PADDING_ATAS_CQI = 2.5;
const PADDING_BAWAH_CQI = 1.5;
const KAKI_CQI = 7;
export const TINGGI_HALAMAN_CQI =
  PADDING_ATAS_CQI + BARIS_PER_HALAMAN * TINGGI_BARIS_CQI + KAKI_CQI + PADDING_BAWAH_CQI;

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

type Fit = { skala: number; lebar: Map<number, number>; ukur: number };

const FIT_AWAL: Fit = { skala: 1, lebar: new Map(), ukur: 0 };

/**
 * Whether a fresh measurement says anything new. Returning the old object instead of an equal new
 * one is what stops the measure-and-apply loop above: React sees the same state and does not
 * render again.
 */
export function fitSama(a: Fit, b: Fit): boolean {
  if (a.ukur !== b.ukur) return false;
  if (Math.abs(a.skala - b.skala) > 0.002) return false;
  if (a.lebar.size !== b.lebar.size) return false;
  for (const [nomor, lebar] of b.lebar) {
    const lama = a.lebar.get(nomor);
    if (lama === undefined || Math.abs(lama - lebar) > 0.5) return false;
  }
  return true;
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
  const [fit, setFit] = useState<Fit>(FIT_AWAL);
  const skala = fit.skala;
  const wadah = useRef<HTMLDivElement | null>(null);
  const fitKini = useRef(fit);
  fitKini.current = fit;
  const putaran = useRef(0);
  const rata = barisDirata(nomor);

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
  const pas = useCallback(() => {
    const el = wadah.current;
    if (!el) return;
    const dipakai = fitKini.current.skala || 1;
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

    // The measure is the line's own width, not the container's.
    //
    // `clientWidth` counts padding, so asking the container how wide it is returns the content
    // box plus whatever padding sits around it — and the fit then hands the page a measure it
    // does not have. In the harness that put every line past the margin by exactly twice the
    // padding. A line has no padding of its own, so its width is the honest number, and it stays
    // honest whatever the page is padded with later.
    const ukur = baris[0]!.clientWidth || el.clientWidth;
    const berikut: Fit = {
      skala: skalaBaris(diukur.map((d) => d.lebar), ukur, rata),
      lebar: new Map(diukur.map((d) => [d.nomor, d.lebar])),
      ukur,
    };
    setFit((lama) => (fitSama(lama, berikut) ? lama : berikut));
  }, [rata]);

  const ukur = useCallback(
    (el: HTMLDivElement | null) => {
      wadah.current = el;
      if (el) pas();
    },
    [pas],
  );

  // Measure, apply, measure again — until it stops moving.
  //
  // One pass was not enough, and the page the reader saw was cut off at the margin. A first
  // measurement can land before the page font is the one actually being laid out, and a scale
  // chosen from fallback metrics is wrong in whichever direction the fallback is narrower or
  // wider. Because the measurement divides out the scale already applied, feeding the result back
  // converges in a pass or two and then returns the same object, which is what ends this effect:
  // `fit` stops changing, so the effect stops running. `putaran` is the belt for the case where
  // it would not settle at all.
  useLayoutEffect(() => {
    if (state.status !== "siap") return;
    if (putaran.current > 4) return;
    putaran.current += 1;
    pas();
  }, [state, pas, fit]);

  // A page whose box changes — the window resized, the spread went from two pages to one — has to
  // be fitted again. Without this the type kept the size it was given for a box that is gone.
  useLayoutEffect(() => {
    putaran.current = 0;
  }, [nomor]);
  useEffect(() => {
    const el = wadah.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const pengamat = new ResizeObserver(() => {
      putaran.current = 0;
      pas();
    });
    pengamat.observe(el);
    return () => pengamat.disconnect();
  }, [pas, state]);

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
      className="mx-auto flex h-full flex-col justify-center overflow-hidden rounded-2xl border border-border/70 bg-surface-raised shadow-[var(--shadow-raised)]"
      // `inline-size` makes every cqi below a share of this page, not of the window. Without it
      // the type was sized from the viewport and a wide screen gave a narrow block of text adrift
      // in a wide column.
      //
      // The aspect ratio is what keeps the page on one screen: height comes from the space that
      // is free, width follows from it, and `max-width` stops a tall window from making the page
      // wider than a book. No horizontal padding here on purpose — a container query's `cqi` is a
      // share of the content box, so padding would put the ratio and the units slightly out of
      // step. The margins live inside instead.
      style={{
        aspectRatio: `100 / ${TINGGI_HALAMAN_CQI}`,
        maxWidth: LEBAR_HALAMAN,
        containerType: "inline-size",
      }}
      aria-label={`Halaman ${nomor}`}
    >
      <div
        style={{
          height: `${BARIS_PER_HALAMAN * TINGGI_BARIS_CQI}cqi`,
          marginTop: `${PADDING_ATAS_CQI}cqi`,
          paddingInline: "2.5cqi",
        }}
      >
        {children}
      </div>
      <footer
        className="flex items-center justify-between border-t border-border/60 text-[2.4cqi] text-muted-foreground"
        style={{ height: `${KAKI_CQI}cqi`, marginBottom: `${PADDING_BAWAH_CQI}cqi`, paddingInline: "2.5cqi" }}
      >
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
