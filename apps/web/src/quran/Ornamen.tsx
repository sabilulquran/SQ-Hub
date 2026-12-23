import { useId } from "react";

/**
 * The ornament around a mushaf page, QURAN-IMPL-001 §8.4 "Ornamen".
 *
 * Drawn here, in vectors, in the manner of the Madinah mushaf: ivory paper, a banded frame, an
 * ogee panel for the surah name, a lattice around the two opening pages. It is our own drawing.
 * The engraving of the printed edition belongs to the King Fahd Complex and is not traced.
 *
 * One unit is one `cqi` — a hundredth of the page's width — the same unit as every size on the
 * page, so ornament and text keep their proportion at any size. All of it is decoration: hidden
 * from screen readers, and never in the way of a tap.
 */

/** Geometry shared with the page: what the frame takes from each edge, in cqi. */
export const TEPI_BINGKAI = 0.9;
export const LEBAR_PITA = 2.7;
export const SELA_DALAM = 1.5;
/** From the page's edge to the text. */
export const TEPI_TEKS = TEPI_BINGKAI + LEBAR_PITA + SELA_DALAM;

const EMAS = "var(--mushaf-emas)";
const HIJAU = "var(--mushaf-hijau)";
const HIJAU_TUA = "var(--mushaf-hijau-tua)";
const MAWAR = "var(--mushaf-mawar)";
const KERTAS = "var(--mushaf-kertas)";

const n = (nilai: number) => Math.round(nilai * 1000) / 1000;

/** An eight-pointed star (khatam), the figure in the foundation's own mark. */
export function bintang(cx: number, cy: number, luar: number, dalam = luar * 0.765): string {
  const titik = Array.from({ length: 16 }, (_, i) => {
    const r = i % 2 === 0 ? luar : dalam;
    const sudut = (Math.PI / 8) * i;
    return `${n(cx + r * Math.sin(sudut))} ${n(cy - r * Math.cos(sudut))}`;
  });
  return `M${titik.join("L")}Z`;
}

/** A flower of `kelopak` petals, each a pointed leaf from the centre outward. */
function bunga(cx: number, cy: number, r: number, kelopak: number, gemuk = 0.42, putar = 0): string {
  return Array.from({ length: kelopak }, (_, i) => {
    const a = putar + (2 * Math.PI * i) / kelopak;
    const [sx, sy] = [Math.sin(a), -Math.cos(a)];
    const [px, py] = [-sy, sx];
    const m = r * 0.55;
    const g = r * gemuk;
    return (
      `M${n(cx)} ${n(cy)}Q${n(cx + sx * m + px * g)} ${n(cy + sy * m + py * g)} ${n(cx + sx * r)} ${n(cy + sy * r)}` +
      `Q${n(cx + sx * m - px * g)} ${n(cy + sy * m - py * g)} ${n(cx)} ${n(cy)}Z`
    );
  }).join("");
}

/**
 * How many whole motifs fit a side, and how long each then is. A band that ends in half a flower
 * looks like wallpaper; the tile gives way instead, by a little.
 */
export function ubin(panjang: number, ideal: number): { jumlah: number; lebar: number } {
  const jumlah = Math.max(1, Math.round(panjang / ideal));
  return { jumlah, lebar: panjang / jumlah };
}

/** One straight run of the band: flowers on the tile's middle, a pair of leaves across each joint. */
function Pita({ id, panjang }: { id: string; panjang: number }) {
  const { lebar } = ubin(panjang, 4.2);
  const t = LEBAR_PITA / 2;
  return (
    <>
      <defs>
        <pattern id={id} width={lebar} height={LEBAR_PITA} patternUnits="userSpaceOnUse">
          <path
            d={`M0 ${t}Q${n(lebar / 4)} ${n(t - 1.15)} ${n(lebar / 2)} ${t}T${n(lebar)} ${t}M0 ${t}Q${n(lebar / 4)} ${n(t + 1.15)} ${n(lebar / 2)} ${t}T${n(lebar)} ${t}`}
            fill="none"
            stroke={EMAS}
            strokeWidth="0.16"
          />
          {[0, lebar].map((x) => (
            <g key={x}>
              <path d={bunga(x, t, 0.86, 4, 0.36, Math.PI / 4)} fill={KERTAS} />
              <circle cx={x} cy={t} r="0.24" fill={MAWAR} />
            </g>
          ))}
          <path d={bunga(lebar / 2, t, 1.04, 8, 0.24)} fill={EMAS} />
          <circle cx={lebar / 2} cy={t} r="0.4" fill={KERTAS} />
          <circle cx={lebar / 2} cy={t} r="0.2" fill={MAWAR} />
        </pattern>
      </defs>
      <rect width={panjang} height={LEBAR_PITA} fill={HIJAU} />
      <rect width={panjang} height={LEBAR_PITA} fill={`url(#${id})`} />
    </>
  );
}

function Sudut({ x, y }: { x: number; y: number }) {
  const t = LEBAR_PITA / 2;
  return (
    <g transform={`translate(${n(x)} ${n(y)})`}>
      <rect width={LEBAR_PITA} height={LEBAR_PITA} fill={HIJAU_TUA} />
      <path d={bintang(t, t, 1.24)} fill={EMAS} />
      <path d={bintang(t, t, 0.9)} fill={HIJAU_TUA} />
      <path d={bunga(t, t, 0.78, 8, 0.26)} fill={KERTAS} />
      <circle cx={t} cy={t} r="0.2" fill={MAWAR} />
    </g>
  );
}

/** Points along a gentle multifoil edge, for the panel of the opening pages. */
function busurCuping(x0: number, x1: number, y: number, tinggi: number, arah: 1 | -1): string {
  const tengah = (x0 + x1) / 2;
  const w = x1 - x0;
  const at = (bagian: number, naik: number) => `${n(x0 + w * bagian)} ${n(y - arah * tinggi * naik)}`;
  return (
    `Q${at(0.03, 0.3)} ${at(0.12, 0.3)}Q${at(0.17, 0.62)} ${at(0.28, 0.6)}Q${at(0.38, 0.62)} ${n(tengah)} ${n(y - arah * tinggi)}` +
    `Q${at(0.62, 0.62)} ${at(0.72, 0.6)}Q${at(0.83, 0.62)} ${at(0.88, 0.3)}Q${at(0.97, 0.3)} ${n(x1)} ${n(y)}`
  );
}

/** The panel's height above and below the text of an opening page. */
const CUPING = 9;

/**
 * The frame. `tinggi` is the height of the framed area in cqi; it follows the space the page is
 * given, so on a tall phone the frame grows with the page instead of floating in it.
 *
 * `pembuka` is the height of the text block on pages 1 and 2, or null everywhere else.
 */
export function BingkaiHias({ tinggi, pembuka }: { tinggi: number; pembuka: number | null }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const kiri = TEPI_BINGKAI;
  const kanan = 100 - TEPI_BINGKAI;
  const lebarDatar = kanan - kiri - 2 * LEBAR_PITA;
  const tinggiTegak = Math.max(1, tinggi - 2 * LEBAR_PITA);
  const dalam = { x: kiri + LEBAR_PITA, y: LEBAR_PITA, w: lebarDatar, h: tinggiTegak };

  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
      viewBox={`0 0 100 ${n(tinggi)}`}
      preserveAspectRatio="none"
    >
      {pembuka != null ? <LatarPembuka id={`${id}k`} {...dalam} teks={pembuka} /> : null}
      <g transform={`translate(${n(kiri + LEBAR_PITA)} 0)`}>
        <Pita id={`${id}a`} panjang={lebarDatar} />
      </g>
      <g transform={`translate(${n(kiri + LEBAR_PITA)} ${n(tinggi - LEBAR_PITA)})`}>
        <Pita id={`${id}b`} panjang={lebarDatar} />
      </g>
      <g transform={`translate(${n(kiri + LEBAR_PITA)} ${LEBAR_PITA}) rotate(90)`}>
        <Pita id={`${id}c`} panjang={tinggiTegak} />
      </g>
      <g transform={`translate(${n(kanan)} ${LEBAR_PITA}) rotate(90)`}>
        <Pita id={`${id}d`} panjang={tinggiTegak} />
      </g>
      <Sudut x={kiri} y={0} />
      <Sudut x={kanan - LEBAR_PITA} y={0} />
      <Sudut x={kiri} y={tinggi - LEBAR_PITA} />
      <Sudut x={kanan - LEBAR_PITA} y={tinggi - LEBAR_PITA} />
      {/* Gold rules on both edges of the band, then a hairline that sets the text apart from it. */}
      <g fill="none" stroke={EMAS}>
        <rect x={kiri + 0.14} y={0.14} width={n(kanan - kiri - 0.28)} height={n(tinggi - 0.28)} strokeWidth="0.28" />
        <rect x={dalam.x} y={dalam.y} width={n(dalam.w)} height={n(dalam.h)} strokeWidth="0.28" />
        <rect
          x={n(dalam.x + 0.55)}
          y={n(dalam.y + 0.55)}
          width={n(dalam.w - 1.1)}
          height={n(dalam.h - 1.1)}
          strokeWidth="0.12"
        />
      </g>
    </svg>
  );
}

/**
 * Pages 1 and 2 are set in a panel in the middle of the page, with ornament where the printed
 * mushaf has its illumination. The lattice is stars and crosses, the oldest pattern of the kind.
 */
function LatarPembuka({
  id,
  x,
  y,
  w,
  h,
  teks,
}: {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  teks: number;
}) {
  const { lebar: u } = ubin(w, 9);
  const tengah = y + h / 2;
  const atas = tengah - teks / 2 - 1.5;
  const bawah = tengah + teks / 2 + 1.5;
  const [x0, x1] = [x + 3.2, x + w - 3.2];
  const panel = `M${n(x0)} ${n(atas)}${busurCuping(x0, x1, atas, CUPING, 1)}L${n(x1)} ${n(bawah)}${busurCuping(x1, x0, bawah, CUPING, -1)}Z`;
  const ruang = Math.min(atas - CUPING - y, 40);
  return (
    <>
      <defs>
        <pattern id={id} x={x} y={n(tengah)} width={u} height={u} patternUnits="userSpaceOnUse">
          <path d={bintang(u / 2, u / 2, u * 0.5)} fill={HIJAU_TUA} stroke={EMAS} strokeWidth="0.16" />
          <path d={bunga(u / 2, u / 2, u * 0.3, 8, 0.24)} fill={EMAS} />
          <circle cx={u / 2} cy={u / 2} r={u * 0.09} fill={KERTAS} />
          <circle cx={u / 2} cy={u / 2} r={u * 0.045} fill={MAWAR} />
          {[
            [0, 0],
            [u, 0],
            [0, u],
            [u, u],
          ].map(([cx, cy]) => (
            <path key={`${cx}-${cy}`} d={bunga(cx!, cy!, u * 0.26, 4, 0.3)} fill={KERTAS} opacity="0.85" />
          ))}
        </pattern>
      </defs>
      <rect x={x} y={y} width={n(w)} height={n(h)} fill={HIJAU} />
      <rect x={x} y={y} width={n(w)} height={n(h)} fill={`url(#${id})`} />
      {ruang > 9
        ? [atas - CUPING - ruang / 2, bawah + CUPING + ruang / 2].map((cy) => (
            <Medali key={cy} cx={x + w / 2} cy={cy} r={Math.min(ruang * 0.42, 11)} />
          ))
        : null}
      <path d={panel} fill={KERTAS} stroke={EMAS} strokeWidth="1.5" strokeLinejoin="round" />
      <path d={panel} fill="none" stroke={HIJAU_TUA} strokeWidth="0.7" strokeLinejoin="round" />
    </>
  );
}

function Medali({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  return (
    <>
      <path d={bintang(cx, cy, r, r * 0.86)} fill={KERTAS} stroke={EMAS} strokeWidth="0.4" />
      <path d={bintang(cx, cy, r * 0.84, r * 0.7)} fill={HIJAU_TUA} stroke={EMAS} strokeWidth="0.2" />
      <path d={bunga(cx, cy, r * 0.66, 16, 0.14)} fill={EMAS} />
      <path d={bunga(cx, cy, r * 0.46, 8, 0.26)} fill={KERTAS} />
      <path d={bunga(cx, cy, r * 0.28, 8, 0.26, Math.PI / 8)} fill={MAWAR} />
      <circle cx={cx} cy={cy} r={r * 0.07} fill={EMAS} />
    </>
  );
}

/** The band a surah opens with: name in an ogee panel, a rosette and leaves on either side. */
export function PitaSurah({ children }: { children: React.ReactNode }) {
  const W = 90;
  const H = 8.2;
  const c = H / 2;
  const sisi = (
    <g>
      <path d={bintang(6, c, 3.05, 2.5)} fill={HIJAU_TUA} stroke={EMAS} strokeWidth="0.2" />
      <path d={bunga(6, c, 2.2, 8, 0.26)} fill={EMAS} />
      <circle cx="6" cy={c} r="0.75" fill={KERTAS} />
      <circle cx="6" cy={c} r="0.38" fill={MAWAR} />
      {/* Two stems that leave the rosette, cross, and close on the panel's point. */}
      <path
        d={`M9.2 ${c}C11 ${n(c - 3)} 13.4 ${n(c - 3)} 15.2 ${c}S19 ${n(c + 2.4)} 20.6 ${c}M9.2 ${c}C11 ${n(c + 3)} 13.4 ${n(c + 3)} 15.2 ${c}S19 ${n(c - 2.4)} 20.6 ${c}`}
        fill="none"
        stroke={EMAS}
        strokeWidth="0.26"
      />
      <path d={bunga(12.2, c, 1.5, 4, 0.3, Math.PI / 4)} fill={KERTAS} />
      <circle cx="12.2" cy={c} r="0.4" fill={MAWAR} />
      <path d={bunga(17.9, c, 1.1, 4, 0.32)} fill={KERTAS} />
      <circle cx="17.9" cy={c} r="0.28" fill={MAWAR} />
      {[1.35, H - 1.35].map((y) => (
        <path key={y} d={bunga(15.2, y, 0.85, 6, 0.28)} fill={EMAS} />
      ))}
    </g>
  );
  const panel = `M20.6 ${c}Q23 ${n(c - 0.5)} 24 ${n(c - 1.9)}Q25 ${n(c - 3)} 27.4 ${n(c - 3)}L${W - 27.4} ${n(c - 3)}Q${W - 25} ${n(c - 3)} ${W - 24} ${n(c - 1.9)}Q${W - 23} ${n(c - 0.5)} ${W - 20.6} ${c}Q${W - 23} ${n(c + 0.5)} ${W - 24} ${n(c + 1.9)}Q${W - 25} ${n(c + 3)} ${W - 27.4} ${n(c + 3)}L27.4 ${n(c + 3)}Q25 ${n(c + 3)} 24 ${n(c + 1.9)}Q23 ${n(c + 0.5)} 20.6 ${c}Z`;
  return (
    <span className="relative flex w-full items-center justify-center" style={{ aspectRatio: `${W} / ${H}` }}>
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${W} ${H}`}>
        <rect width={W} height={H} rx="0.5" fill={HIJAU} />
        {sisi}
        <g transform={`translate(${W} 0) scale(-1 1)`}>{sisi}</g>
        <path d={panel} fill={KERTAS} stroke={EMAS} strokeWidth="0.34" />
        <rect x="0.15" y="0.15" width={W - 0.3} height={H - 0.3} rx="0.45" fill="none" stroke={EMAS} strokeWidth="0.3" />
        <rect x="0.7" y="0.7" width={W - 1.4} height={H - 1.4} rx="0.2" fill="none" stroke={EMAS} strokeWidth="0.12" />
      </svg>
      <span className="relative">{children}</span>
    </span>
  );
}

/** The page number's own small medallion, at the foot of the page. */
export function MedaliNomor({ children }: { children: React.ReactNode }) {
  const W = 15;
  const H = 5.4;
  const c = H / 2;
  return (
    <span className="relative flex items-center justify-center" style={{ width: `${W}cqi`, height: `${H}cqi` }}>
      <svg aria-hidden="true" className="absolute inset-0 h-full w-full" viewBox={`0 0 ${W} ${H}`}>
        <path
          d={`M0.4 ${c}Q2.4 ${n(c - 0.4)} 3 ${n(c - 1.5)}Q3.5 ${n(c - 2.3)} 4.8 ${n(c - 2.3)}L${W - 4.8} ${n(c - 2.3)}Q${W - 3.5} ${n(c - 2.3)} ${W - 3} ${n(c - 1.5)}Q${W - 2.4} ${n(c - 0.4)} ${W - 0.4} ${c}Q${W - 2.4} ${n(c + 0.4)} ${W - 3} ${n(c + 1.5)}Q${W - 3.5} ${n(c + 2.3)} ${W - 4.8} ${n(c + 2.3)}L4.8 ${n(c + 2.3)}Q3.5 ${n(c + 2.3)} 3 ${n(c + 1.5)}Q2.4 ${n(c + 0.4)} 0.4 ${c}Z`}
          fill={KERTAS}
          stroke={EMAS}
          strokeWidth="0.26"
        />
        <circle cx="3.1" cy={c} r="0.34" fill={MAWAR} />
        <circle cx={W - 3.1} cy={c} r="0.34" fill={MAWAR} />
      </svg>
      <span className="relative">{children}</span>
    </span>
  );
}
