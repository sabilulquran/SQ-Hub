import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { BingkaiHias, LEBAR_PITA, MedaliNomor, PitaSurah, SELA_DALAM, TEPI_TEKS } from "@/quran/Ornamen";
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
  /** The ayah being recited, marked like a chosen one. */
  ayatDibaca?: string | null;
  /** Full screen: the page may grow past the width of a book, because the reader asked for size. */
  penuh?: boolean;
}

type State =
  | { status: "memuat" }
  | { status: "siap"; halaman: Halaman; basmalah: string | null }
  | { status: "gagal"; pesan: string };

const BASMALAH = "بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ";

/**
 * The basmalah as the mushaf writes it: the first ayah of page 1, drawn with page 1's own font,
 * without its number. Every other surah opens with the same line, so the glyphs are the right
 * ones, and they are already on the server. Null when that page cannot be read — the line then
 * falls back to the device's Arabic face, never to an empty space.
 */
export function glyphBasmalah(halaman: Halaman): string | null {
  const kata = halaman.baris.flatMap((b) => b.kata).filter((k) => k.ayat === "1:1" && k.jenis === "kata");
  return kata.length === 4 ? kata.map((k) => k.glyph).join(" ") : null;
}

const angkaArab = (nomor: number) => nomor.toLocaleString("ar-EG", { useGrouping: false });

/** The surah a page opens in, for the line above the frame. */
export function surahHalaman(halaman: Halaman): number | null {
  for (const b of halaman.baris) {
    if (b.surah) return b.surah;
    if (b.kata[0]) return Number(b.kata[0].ayat.split(":")[0]);
  }
  return null;
}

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
/** On a page taller than its proportions — a phone — the lines share the rest, up to here. */
const TINGGI_BARIS_MAKS_CQI = 11.5;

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
const KEPALA_CQI = 5.2;
const KAKI_CQI = 7;
/** What the frame takes above and below the lines. */
const BINGKAI_CQI = 2 * (LEBAR_PITA + SELA_DALAM);
export const TINGGI_HALAMAN_CQI = KEPALA_CQI + BINGKAI_CQI + BARIS_PER_HALAMAN * TINGGI_BARIS_CQI + KAKI_CQI;

/**
 * The height of one line, for a page whose height is `tinggi` cqi. Fifteen equal lines always;
 * only the air between them follows the screen, and never below the page's own rhythm.
 */
export function tinggiBaris(tinggi: number): number {
  const sisa = (tinggi - KEPALA_CQI - KAKI_CQI - BINGKAI_CQI) / BARIS_PER_HALAMAN;
  if (!Number.isFinite(sisa)) return TINGGI_BARIS_CQI;
  return Math.min(TINGGI_BARIS_MAKS_CQI, Math.max(TINGGI_BARIS_CQI, sisa));
}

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

/**
 * A line's width at the starting size, from its width at whatever size it is really drawn in.
 *
 * The size is read back from the browser, never assumed to be the one last asked for. Chrome can
 * lay a line out at the previous size while the new one is already in the style (a `cqi` size,
 * inside a layout effect), and dividing by the size asked for then multiplied the error on every
 * pass: the type shrank to its floor on some pages and on others ran past the margin, cutting
 * words off. A measurement taken at any size now gives the same answer.
 */
export function lebarDasar(lebar: number, ukuranNyata: number, ukuranDasar: number): number {
  if (!ukuranNyata || !Number.isFinite(ukuranNyata)) return Number.NaN;
  return (lebar * ukuranDasar) / ukuranNyata;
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

export function MushafHalaman({ edisi, nomor, surah, onPilihAyat, ayatTerpilih, ayatDibaca = null, penuh = false }: MushafHalamanProps) {
  const [state, setState] = useState<State>({ status: "memuat" });

  useEffect(() => {
    let batal = false;
    setState({ status: "memuat" });
    void (async () => {
      try {
        // Page and font together: either both are ready or the page is not shown.
        const [halaman] = await Promise.all([muatHalaman(nomor), muatFont(edisi, nomor)]);
        const basmalah = halaman.baris.some((b) => b.jenis === "basmalah" || b.basmalah_sebaris)
          ? await Promise.all([muatHalaman(1), muatFont(edisi, 1)]).then(([awal]) => glyphBasmalah(awal), () => null)
          : null;
        if (!batal) setState({ status: "siap", halaman, basmalah });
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
  // What is on screen is already scaled, so each width is brought back to the starting size, by the
  // size it is really drawn in (`lebarDasar`). Measuring the scaled page against the same measure
  // would move it again, and again.
  const pas = useCallback(() => {
    const el = wadah.current;
    if (!el) return;
    const baris = Array.from(el.querySelectorAll<HTMLElement>("[data-baris-ayat]"));
    const halamanEl = el.closest("article");
    if (baris.length === 0 || !halamanEl) return;
    const dasar = (halamanEl.clientWidth * UKURAN_DASAR) / 100;

    const semula = baris.map((b) => b.style.textAlignLast);
    for (const b of baris) b.style.textAlignLast = "start";
    const diukur = baris.map((b) => {
      const rentang = document.createRange();
      rentang.selectNodeContents(b);
      return {
        nomor: Number(b.dataset.barisAyat),
        lebar: rentang.getBoundingClientRect().width,
      };
    });
    // Read after the widths: measuring them is what settles the layout, and the size has to be the
    // one those widths were drawn at.
    const nyata = Number.parseFloat(getComputedStyle(baris[0]!).fontSize);
    for (const d of diukur) d.lebar = lebarDasar(d.lebar, nyata, dasar);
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
  // wider. A measurement does not depend on the scale already applied, so feeding the result back
  // converges in a pass or two and then returns the same object, which is what ends this effect:
  // `fit` stops changing, so the effect stops running. `putaran` is the belt for the case where
  // it would not settle at all.
  useLayoutEffect(() => {
    if (state.status !== "siap") return;
    if (putaran.current > 4) return;
    putaran.current += 1;
    pas();
  }, [state, pas, fit]);

  // And once more after the browser has painted. Inside a layout effect the page can still be at
  // its previous width (a first load, a phone being turned); by the next frame it is not. A
  // measurement that agrees returns the same object, so a page that is already right stops here.
  const susulan = useRef(0);
  useEffect(() => {
    if (state.status !== "siap" || susulan.current > 4) return;
    const bingkai = requestAnimationFrame(() => {
      susulan.current += 1;
      pas();
    });
    return () => cancelAnimationFrame(bingkai);
  }, [state, pas, fit]);

  // A page whose box changes — the window resized, the spread went from two pages to one — has to
  // be fitted again. Without this the type kept the size it was given for a box that is gone.
  useLayoutEffect(() => {
    putaran.current = 0;
    susulan.current = 0;
  }, [nomor]);
  useEffect(() => {
    const el = wadah.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const pengamat = new ResizeObserver(() => {
      putaran.current = 0;
      susulan.current = 0;
      pas();
    });
    pengamat.observe(el);
    return () => pengamat.disconnect();
  }, [pas, state]);

  // The frame is the same whether the page is loading, failed or read: turning a page must not
  // make the layout jump, and on a slow link it was jumping on every turn.
  if (state.status !== "siap") {
    return (
      <Bingkai nomor={nomor} penuh={penuh}>
        {() => (
          <div className="flex h-full items-center justify-center px-6 text-center">
            <span className="text-sm text-muted-foreground">
              {state.status === "memuat" ? `Memuat halaman ${nomor}…` : state.pesan}
            </span>
          </div>
        )}
      </Bingkai>
    );
  }

  const { halaman, basmalah } = state;
  const font = namaFont(edisi, nomor);
  const pembuka = !rata;
  // The opening pages have eight lines of text and seven of nothing. The empty ones are the room
  // the illumination takes, so they are not drawn as lines and the text sits in the middle.
  const baris = pembuka ? halaman.baris.filter((b) => b.jenis !== "kosong") : halaman.baris;
  const nomorSurah = surahHalaman(halaman);

  return (
    <Bingkai
      nomor={nomor}
      penuh={penuh}
      juz={halaman.juz}
      hizb={halaman.hizb}
      surah={surah.find((s) => s.nomor === nomorSurah)?.nama_arab}
      barisPembuka={pembuka ? baris.length : null}
    >
      {(tinggi) => (
        <div
          dir="rtl"
          className="flex h-full flex-col justify-center"
          ref={ukur}
          style={{ fontSize: `${UKURAN_DASAR * skala}cqi` }}
        >
          {baris.map((b) => (
            <BarisMushaf
              key={b.nomor}
              baris={b}
              tinggi={tinggi}
              font={font}
              basmalah={basmalah}
              fontBasmalah={namaFont(edisi, 1)}
              rata={rata && barisPenuh(fit.lebar.get(b.nomor), fit.skala, fit.ukur)}
              surah={surah}
              onPilihAyat={onPilihAyat}
              ayatTerpilih={ayatTerpilih}
              ayatDibaca={ayatDibaca}
            />
          ))}
        </div>
      )}
    </Bingkai>
  );
}

/** The opening pages keep their text off the panel's curved edge. */
const TEPI_TEKS_PEMBUKA = 10.5;

function Bingkai({
  nomor,
  juz,
  hizb,
  surah,
  barisPembuka = null,
  penuh,
  children,
}: {
  nomor: number;
  penuh: boolean;
  juz?: number[];
  hizb?: number[];
  surah?: string;
  /** How many lines the opening page has, or null for the pages that fill their frame. */
  barisPembuka?: number | null;
  children: (tinggiBaris: number) => React.ReactNode;
}) {
  // The page's own height in cqi. On a wide screen it is the proportion below; on a phone the page
  // is given the whole height and is taller than that, and frame and lines follow it.
  const [tinggi, setTinggi] = useState(TINGGI_HALAMAN_CQI);
  const kotak = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = kotak.current;
    if (!el) return;
    const baca = () => {
      if (el.clientWidth > 0) setTinggi(Math.round((el.clientHeight / el.clientWidth) * 1000) / 10);
    };
    baca();
    if (typeof ResizeObserver === "undefined") return;
    const pengamat = new ResizeObserver(baca);
    pengamat.observe(el);
    return () => pengamat.disconnect();
  }, []);

  const baris = tinggiBaris(tinggi);
  const tinggiBingkai = BARIS_PER_HALAMAN * baris + BINGKAI_CQI;

  return (
    <article
      ref={kotak}
      className="mx-auto flex h-full flex-col justify-center overflow-hidden rounded-lg border border-border/70 bg-[var(--mushaf-kertas)] shadow-[var(--shadow-raised)]"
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
        maxWidth: penuh ? "100%" : LEBAR_HALAMAN,
        containerType: "inline-size",
      }}
      aria-label={`Halaman ${nomor}`}
    >
      {/* As in the printed mushaf: the surah on the right, the juz on the left, above the frame. */}
      <header
        dir="rtl"
        lang="ar"
        className="flex shrink-0 items-center justify-between font-arabic text-[3.5cqi] leading-none text-[var(--mushaf-hijau-tinta)]"
        style={{ height: `${KEPALA_CQI}cqi`, paddingInline: `${TEPI_TEKS}cqi` }}
      >
        <span>{surah ? `سورة ${surah}` : ""}</span>
        <span>{juz?.length ? `الجزء ${juz.map(angkaArab).join("، ")}` : ""}</span>
      </header>
      <div className="relative shrink-0" style={{ height: `${tinggiBingkai}cqi` }}>
        <BingkaiHias tinggi={tinggiBingkai} pembuka={barisPembuka == null ? null : barisPembuka * baris} />
        <div
          className="relative h-full"
          style={{
            paddingBlock: `${LEBAR_PITA + SELA_DALAM}cqi`,
            paddingInline: `${barisPembuka == null ? TEPI_TEKS : TEPI_TEKS_PEMBUKA}cqi`,
          }}
        >
          {children(baris)}
        </div>
      </div>
      <footer
        className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center text-[2.5cqi] text-muted-foreground"
        style={{ height: `${KAKI_CQI}cqi`, paddingInline: `${TEPI_TEKS}cqi` }}
      >
        <span>{juz?.length ? `Juz ${juz.join(", ")}` : ""}</span>
        <MedaliNomor>
          <span aria-hidden="true" className="font-arabic text-[3.4cqi] leading-none text-[var(--mushaf-hijau-tinta)]">
            {angkaArab(nomor)}
          </span>
        </MedaliNomor>
        <span className="text-right">
          {[hizb?.length ? `Hizb ${hizb.join(", ")}` : "", `Hal. ${nomor}`].filter(Boolean).join(" · ")}
        </span>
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
  tinggi: tinggiCqi,
  font,
  basmalah,
  fontBasmalah,
  rata,
  surah,
  onPilihAyat,
  ayatTerpilih,
  ayatDibaca,
}: {
  baris: Baris;
  /** Height of one line in cqi, the same for all fifteen. */
  tinggi: number;
  font: string;
  /** Page 1's glyphs for the basmalah, and the font that draws them; null falls back to text. */
  basmalah: string | null;
  fontBasmalah: string;
  rata: boolean;
  surah: Surah[];
  onPilihAyat: (ayat: string) => void;
  ayatTerpilih: string | null;
  ayatDibaca: string | null;
}) {
  // Every line is one line tall, whatever is in it. The surah band and the basmalah used to set
  // their own heights, so the fifteen lines of a page with a surah opening in it did not line up
  // with the fifteen of the page beside it.
  const tinggi = { height: `${tinggiCqi}cqi` };
  const lafalBasmalah = (ukuran: string) =>
    basmalah ? (
      <span role="img" aria-label={BASMALAH} className="leading-none text-foreground" style={{ fontFamily: `"${fontBasmalah}", serif`, fontSize: ukuran }}>
        {basmalah}
      </span>
    ) : (
      <span className="font-arabic text-[4.6cqi] leading-none text-foreground">{BASMALAH}</span>
    );

  if (baris.jenis === "kosong") return <div style={tinggi} aria-hidden="true" />;

  if (baris.jenis === "kepala_surah") {
    const nama = surah.find((s) => s.nomor === baris.surah);
    return (
      <div style={tinggi} className="flex items-center justify-center gap-[2cqi]">
        <span className="min-w-0 flex-1">
          <PitaSurah>
            {/* The printed band is engraved in a font Quran Foundation does not publish separately,
                so the name is set in the reader's own Arabic face. Honest, and legible. */}
            <span className="whitespace-nowrap font-arabic text-[4.2cqi] leading-none text-[var(--mushaf-hijau-tinta)]">
              {nama ? `سورة ${nama.nama_arab}` : `سورة ${baris.surah}`}
            </span>
          </PitaSurah>
        </span>
        {baris.basmalah_sebaris ? <span className="shrink-0">{lafalBasmalah("3.8cqi")}</span> : null}
      </div>
    );
  }

  if (baris.jenis === "basmalah") {
    return (
      <div style={tinggi} className="flex items-center justify-center">
        {lafalBasmalah("5.4cqi")}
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
        ...tinggi,
        // The line box is the whole line, so the glyphs sit centred in it without a flex wrapper.
        lineHeight: tinggi.height,
        fontFamily: `"${font}", serif`,
        textAlign: "justify",
        textAlignLast: rata ? "justify" : "center",
      }}
      // Never clipped. If a line were ever too long the reader must see that it is, not a line of
      // the Qur'an that ends quietly a word early.
      className="whitespace-nowrap"
    >
      {potongPerAyat(baris.kata).map((potong, i) => {
        const terpilih = ayatTerpilih === potong.ayat || ayatDibaca === potong.ayat;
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
