import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";

import { errorMessage, kerjaFetch, type KartuRingkas, type Papan } from "@/kerja/api";
import { CardDialog, openCard, useOpenCard } from "@/kerja/CardDialog";
import { BULAN, formatHari, JENIS_SELESAI, WARNA } from "@/kerja/format";
import {
  gantiBulan, geserKeHari, hariDalamPekan, hariIniWib, HARI_PENDEK, kartuPadaHari, pekanDari, periode,
  susunBatang, tambahHari, type Hari, type Mode,
} from "@/kerja/kalender";
import { KepalaPapan } from "@/kerja/PapanPage";
import { AvatarStack, ErrorNote, StateCard, useLoad } from "@/kerja/ui";

interface DragState {
  kartuId: string;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  judul: string;
  hari: Hari | null;
}

interface KartuHandlers {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: () => void;
  onClick: () => void;
  onKeyDown: (event: ReactKeyboardEvent) => void;
}

/**
 * KERJA-IMPL-002 §22 Kalender: the same board read by deadline. It adds no API of its own — it
 * loads `GET /papan/:id` like the board does and moves a card with `PATCH /kartu/:id` — so its
 * permissions are the board's permissions, and a peninjau or an archived room cannot drag at all.
 */
export function KalenderPage({ papanId, preview, hariIni, jangkarAwal, modeAwal }: {
  papanId: string;
  preview?: Papan;
  hariIni?: Hari;
  jangkarAwal?: Hari;
  modeAwal?: Mode;
}) {
  const { state, reload, setData } = useLoad<Papan>(() => (preview ? Promise.resolve(preview) : kerjaFetch<Papan>(`/papan/${papanId}`)), papanId, preview);
  const today = hariIni ?? hariIniWib();
  const [jangkar, setJangkar] = useState<Hari>(jangkarAwal ?? today);
  const [mode, setMode] = useState<Mode>(modeAwal ?? "bulan");
  const [labelFilter, setLabelFilter] = useState("");
  const [personFilter, setPersonFilter] = useState("");
  const [tampilkanSelesai, setTampilkanSelesai] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const pressTimer = useRef<number | null>(null);
  const tadiSeret = useRef(false);
  const openCardId = useOpenCard();

  const board = state.status === "ready" ? state.data : null;
  const canWork = Boolean(board && board.ruang.peranSaya !== "peninjau" && board.ruang.status === "aktif");

  // §22.2: every card of the board, filtered the way the board filters it, closed ones hidden.
  const kartu = useMemo(() => {
    const all = (board?.kolom ?? []).flatMap((column) => column.kartu);
    return all.filter((card) => {
      if (!tampilkanSelesai && card.selesaiJenis) return false;
      if (labelFilter && !card.label.some((label) => label.id === labelFilter)) return false;
      if (personFilter && !card.orang.some((person) => person.id === personFilter)) return false;
      return true;
    });
  }, [board, labelFilter, personFilter, tampilkanSelesai]);

  const bertanggal = useMemo(() => kartu.filter((card) => card.tenggatPada !== null), [kartu]);
  const belum = useMemo(() => kartu.filter((card) => card.tenggatPada === null), [kartu]);
  const jangkauan = useMemo(() => periode(jangkar, mode), [jangkar, mode]);
  const pekanJangkauan = useMemo(() => pekanDari(jangkauan.hari), [jangkauan]);

  /** §22.3: the drop writes the new deadline; the calendar shows it first and reloads on refusal. */
  const pindah = useCallback(async (kartuId: string, hari: Hari) => {
    if (!board) return;
    const card = board.kolom.flatMap((column) => column.kartu).find((item) => item.id === kartuId);
    if (!card) return;
    const body = geserKeHari(card, hari);
    if (!body) return;
    setData({
      ...board,
      kolom: board.kolom.map((column) => ({
        ...column,
        kartu: column.kartu.map((item) => (item.id === kartuId
          ? { ...item, tenggatPada: body.tenggat_pada, ...(body.mulai_pada ? { mulaiPada: body.mulai_pada } : {}) }
          : item)),
      })),
    });
    setError(null);
    try {
      await kerjaFetch(`/kartu/${kartuId}`, { method: "PATCH", body });
    } catch (failure) {
      setError(errorMessage(failure, "Tenggat belum bisa diubah."));
      await reload();
    }
  }, [board, reload, setData]);

  // ---- dragging a card onto a day ----

  const preventTouchScroll = useCallback((event: TouchEvent) => {
    if (dragRef.current?.active) event.preventDefault();
  }, []);

  const endDrag = useCallback(() => {
    if (pressTimer.current) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
    document.removeEventListener("touchmove", preventTouchScroll);
    dragRef.current = null;
    setDrag(null);
  }, [preventTouchScroll]);

  // Unmounting in the middle of a press must not leave the document listener behind: it would keep
  // swallowing touchmove and stop the whole app from scrolling until a reload.
  useEffect(() => () => {
    if (pressTimer.current) window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
    document.removeEventListener("touchmove", preventTouchScroll);
  }, [preventTouchScroll]);

  const hariAt = (x: number, y: number): Hari | null => {
    const cell = document.elementsFromPoint(x, y).find((element) => element instanceof HTMLElement && element.dataset.hari) as HTMLElement | undefined;
    return cell?.dataset.hari ?? null;
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>, card: KartuRingkas) => {
    tadiSeret.current = false;
    if (!canWork || event.button !== 0) return;
    const element = event.currentTarget;
    const state: DragState = {
      kartuId: card.id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      x: event.clientX, y: event.clientY, active: false, judul: card.judul, hari: null,
    };
    dragRef.current = state;
    if (event.pointerType !== "mouse") {
      // Touch: a 250 ms press starts the drag, so the agenda still scrolls under a normal swipe.
      pressTimer.current = window.setTimeout(() => {
        const current = dragRef.current;
        if (!current || current.kartuId !== card.id) return;
        current.active = true;
        capture(element, event.pointerId);
        document.addEventListener("touchmove", preventTouchScroll, { passive: false });
        navigator.vibrate?.(15);
        setDrag({ ...current });
      }, 250);
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const distance = Math.hypot(event.clientX - current.startX, event.clientY - current.startY);
    if (!current.active) {
      if (event.pointerType === "mouse" && distance > 6) {
        current.active = true;
        capture(event.currentTarget, event.pointerId);
      } else {
        if (distance > 10) endDrag();
        return;
      }
    }
    current.x = event.clientX;
    current.y = event.clientY;
    current.hari = hariAt(event.clientX, event.clientY);
    setDrag({ ...current });
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const wasActive = current.active;
    const hari = current.hari;
    endDrag();
    // A press that never became a drag stays a click, and the click handler opens the card (§22.4);
    // one that did become a drag must not also open it.
    if (!wasActive) return;
    tadiSeret.current = true;
    if (hari) void pindah(current.kartuId, hari);
  };

  const kartuProps = (card: KartuRingkas): KartuHandlers => ({
    onPointerDown: (event) => onPointerDown(event, card),
    onPointerMove,
    onPointerUp,
    onPointerCancel: endDrag,
    // §22.4: every card opens as a pop-up, for a peninjau and in an archived room too. Click is its
    // own handler because assistive technology activates a button with a click, not with pointers.
    onClick: () => {
      if (tadiSeret.current) { tadiSeret.current = false; return; }
      openCard(card.id);
    },
    onKeyDown: (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openCard(card.id); }
    },
  });

  if (state.status === "loading") return <StateCard kind="loading" title="Memuat kalender" />;
  if (state.status === "error") {
    return <StateCard kind="error" title={state.code === "tidak_ditemukan" ? "Papan tidak ditemukan" : "Kalender belum dapat dimuat"} body={state.code === "tidak_ditemukan" ? "Papan ini tidak ada atau berada di ruang yang tidak Anda ikuti." : state.message} />;
  }
  const data = state.data;
  const geser = (arah: -1 | 1) => setJangkar(mode === "bulan" ? gantiBulan(jangkar, arah) : tambahHari(jangkar, arah * 7));
  const sedangDiseret = drag?.active === true ? drag.kartuId : null;
  const sasaran = drag?.active ? drag.hari : null;

  return (
    <div>
      <KepalaPapan data={data} tampilan="kalender" />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <button type="button" className={stepButton} onClick={() => geser(-1)} aria-label={mode === "bulan" ? "Bulan sebelumnya" : "Pekan sebelumnya"}><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
          <button type="button" className={stepButton} onClick={() => geser(1)} aria-label={mode === "bulan" ? "Bulan berikutnya" : "Pekan berikutnya"}><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
        </div>
        {/* On a phone the period has its own line: at 320 px it will not share one with the buttons. */}
        <h2 aria-live="polite" className="order-first w-full min-w-0 truncate font-display text-lg font-semibold text-brand-heading sm:order-none sm:w-auto">{jangkauan.judul}</h2>
        <button type="button" className={`${segmentButton(false)} border border-border bg-surface-raised`} onClick={() => setJangkar(today)}>Hari ini</button>
        {/* Phones show the agenda, never the grid, so the grid's own range switch stays off them. */}
        <div className="hidden rounded-xl bg-muted p-0.5 sm:flex" role="group" aria-label="Rentang kalender">
          <button type="button" aria-pressed={mode === "bulan"} className={segmentButton(mode === "bulan")} onClick={() => setMode("bulan")}>Bulan</button>
          <button type="button" aria-pressed={mode === "pekan"} className={segmentButton(mode === "pekan")} onClick={() => setMode("pekan")}>Pekan</button>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:items-center sm:justify-start">
        <div className="w-full sm:w-44"><select aria-label="Saring label" className="sq-admin-input" value={labelFilter} onChange={(event) => setLabelFilter(event.target.value)}>
          <option value="">Semua label</option>
          {data.label.map((label) => <option key={label.id} value={label.id}>{label.nama}</option>)}
        </select></div>
        <div className="w-full sm:w-52"><select aria-label="Saring penanggung jawab" className="sq-admin-input" value={personFilter} onChange={(event) => setPersonFilter(event.target.value)}>
          <option value="">Semua orang</option>
          {data.anggota.filter((member) => member.peran !== "peninjau").map((member) => <option key={member.id} value={member.id}>{member.nama}</option>)}
        </select></div>
        <label className="col-span-2 flex items-center gap-2 text-sm text-muted-foreground sm:ml-1">
          <input type="checkbox" className="h-4 w-4 rounded border-border" checked={tampilkanSelesai} onChange={(event) => setTampilkanSelesai(event.target.checked)} />
          Tampilkan yang selesai
        </label>
      </div>

      <ErrorNote message={error} />

      <div className="mt-2 flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          {/* Wide screens: whole weeks, Monday first, a card spanning the days it covers. */}
          <div className="hidden sm:block">
            <div className="mb-1 grid grid-cols-7 gap-1 text-xs font-semibold text-muted-foreground">
              {HARI_PENDEK.map((nama) => <div key={nama} className="px-2">{nama}</div>)}
            </div>
            {pekanJangkauan.map((pekan) => (
              <Pekan
                key={pekan[0]}
                hari={pekan}
                kartu={bertanggal}
                hariIni={today}
                dalamPeriode={jangkauan.dalamPeriode}
                tinggi={mode === "pekan" ? "min-h-[46vh]" : "min-h-24"}
                sasaran={sasaran}
                sedangDiseret={sedangDiseret}
                openCardId={openCardId}
                draggable={canWork}
                kartuProps={kartuProps}
              />
            ))}
          </div>

          {/* Phones: an agenda of the days that carry cards, because a month grid is unreadable. */}
          <div className="sm:hidden">
            <Agenda
              hari={jangkauan.hari.filter(jangkauan.dalamPeriode)}
              kartu={bertanggal}
              hariIni={today}
              sasaran={sasaran}
              sedangDiseret={sedangDiseret}
              openCardId={openCardId}
              draggable={canWork}
              kartuProps={kartuProps}
            />
          </div>
        </div>

        <section aria-labelledby="belum-bertanggal" className="rounded-[20px] bg-muted/60 p-3 lg:w-64 lg:shrink-0">
          <h2 id="belum-bertanggal" className="mb-2 text-sm font-semibold text-brand-heading">
            Belum bertanggal <span className="font-normal tabular-nums text-muted-foreground">{belum.length}</span>
          </h2>
          {belum.length === 0 ? (
            <p className="text-sm text-muted-foreground">Semua kartu yang tampil sudah punya tenggat.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {belum.map((card) => (
                <li key={card.id}>
                  <KartuKalender card={card} selected={openCardId === card.id} dragging={sedangDiseret === card.id} draggable={canWork} props={kartuProps(card)} />
                </li>
              ))}
            </ul>
          )}
          {canWork && belum.length > 0 ? <p className="mt-2 text-xs text-muted-foreground">Geser kartu ke sebuah tanggal untuk memberinya tenggat pukul 17.00.</p> : null}
        </section>
      </div>

      {drag?.active ? (
        <div className="pointer-events-none fixed z-50 max-w-[260px] truncate rounded-xl border border-brand-primary bg-surface-raised px-3 py-2 text-sm font-semibold shadow-[var(--shadow-raised)]" style={{ left: drag.x - 20, top: drag.y - 18 }}>
          {drag.judul}
        </div>
      ) : null}

      <CardDialog papan={data} onChanged={() => void reload()} />
    </div>
  );
}

/** Capture keeps the moves coming to the card itself; a pointer already gone must not throw. */
function capture(element: HTMLElement, pointerId: number): void {
  try {
    element.setPointerCapture?.(pointerId);
  } catch {
    // The pointer ended before the drag began; the move handlers work without capture.
  }
}

const stepButton = "inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-surface-raised text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function segmentButton(active: boolean): string {
  return `rounded-[10px] px-3 py-1.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "bg-surface-raised text-brand-primary-deep shadow-[0_1px_2px_rgba(0,0,0,0.06)]" : "text-muted-foreground hover:text-foreground"}`;
}


/**
 * One week. The day cells sit underneath as the drop targets; the cards are laid over them on a
 * grid of the same seven columns, so a card with a start and a deadline is one bar across the days
 * it covers (§22.2) instead of the same card drawn seven times.
 */
function Pekan({ hari, kartu, hariIni, dalamPeriode, tinggi, sasaran, sedangDiseret, openCardId, draggable, kartuProps }: {
  hari: Hari[];
  kartu: KartuRingkas[];
  hariIni: Hari;
  dalamPeriode: (hari: Hari) => boolean;
  tinggi: string;
  sasaran: Hari | null;
  sedangDiseret: string | null;
  openCardId: string | null;
  draggable: boolean;
  kartuProps: (card: KartuRingkas) => KartuHandlers;
}) {
  const batang = useMemo(() => susunBatang(kartu, hari), [kartu, hari]);
  return (
    <div className={`relative mb-1 ${tinggi}`}>
      <div className="absolute inset-0 grid grid-cols-7 gap-1">
        {hari.map((item) => (
          <div
            key={item}
            data-hari={item}
            className={`rounded-xl border ${sasaran === item ? "border-brand-primary bg-brand-primary-pale/60 ring-2 ring-brand-primary" : item === hariIni ? "border-cat-task bg-surface-raised" : `border-border/60 ${dalamPeriode(item) ? "bg-muted/50" : "bg-muted/20"}`}`}
          />
        ))}
      </div>
      <div className="relative grid grid-cols-7 gap-1 pb-1">
        {hari.map((item) => (
          <div key={item} className={`px-2 pt-1 text-xs tabular-nums ${dalamPeriode(item) ? "text-muted-foreground" : "text-muted-foreground/50"}`}>
            {item === hariIni ? <UbinHariIni hari={item} /> : <span aria-hidden="true">{Number(item.slice(8, 10))}</span>}
            <span className="sr-only">{formatHari(item)}{item === hariIni ? ", hari ini" : ""}</span>
          </div>
        ))}
        {batang.map((bar) => (
          <div key={bar.card.id} style={{ gridColumn: `${bar.kolom} / span ${bar.panjang}`, gridRow: bar.baris + 2 }} className="min-w-0">
            <KartuKalender
              card={bar.card}
              selected={openCardId === bar.card.id}
              dragging={sedangDiseret === bar.card.id}
              draggable={draggable}
              rentang={bar.panjang > 1 || bar.lanjut}
              orang={bar.panjang > 1}
              props={kartuProps(bar.card)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}


function Agenda({ hari, kartu, hariIni, sasaran, sedangDiseret, openCardId, draggable, kartuProps }: {
  hari: Hari[];
  kartu: KartuRingkas[];
  hariIni: Hari;
  sasaran: Hari | null;
  sedangDiseret: string | null;
  openCardId: string | null;
  draggable: boolean;
  kartuProps: (card: KartuRingkas) => KartuHandlers;
}) {
  const isi = hari.map((item) => ({ hari: item, kartu: kartuPadaHari(kartu, item) })).filter((row) => row.kartu.length > 0);
  if (isi.length === 0) {
    return <p className="rounded-xl bg-info-soft px-3 py-2 text-sm text-info-ink">Tidak ada kartu bertenggat pada periode ini. Pindah bulan dengan panah di atas, atau lihat daftar Belum bertanggal.</p>;
  }
  return (
    <ul className="flex flex-col gap-3">
      {isi.map((row) => (
        <li key={row.hari} data-hari={row.hari} className={`rounded-xl border p-2 ${sasaran === row.hari ? "border-brand-primary bg-brand-primary-pale/60" : row.hari === hariIni ? "border-cat-task bg-surface-raised" : "border-border/60 bg-muted/40"}`}>
          <h3 className="mb-2 flex flex-wrap items-center gap-2 px-1 text-sm font-semibold text-brand-heading">
            <span>{HARI_PENDEK[hariDalamPekan(row.hari)]}, {formatHari(row.hari)}</span>
            {row.hari === hariIni ? <span className="rounded-full border border-cat-task/40 bg-surface-raised px-2 py-0.5 text-[11px] font-bold text-cat-task">Hari ini</span> : null}
          </h3>
          <ul className="flex flex-col gap-2">
            {row.kartu.map((card) => (
              <li key={card.id}>
                <KartuKalender card={card} selected={openCardId === card.id} dragging={sedangDiseret === card.id} draggable={draggable} props={kartuProps(card)} />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

/** A card on the calendar: a button that opens the card pop-up, and the handle a drag starts from. */
/**
 * KERJA-DESIGN-001 L6: today is a date tile, not a coloured number — the same construction as
 * `DateTile` in ui.tsx, shrunk to fit a grid cell: a quiet month strip over a large day.
 */
function UbinHariIni({ hari }: { hari: Hari }) {
  return (
    <span className="inline-flex flex-col items-center overflow-hidden rounded-lg border border-cat-task bg-surface-raised leading-none" aria-hidden="true">
      <span className="w-full bg-muted/70 px-1.5 text-center text-[9px] font-medium leading-[14px] text-muted-foreground">{BULAN[Number(hari.slice(5, 7)) - 1]?.slice(0, 3)}</span>
      <span className="px-1.5 py-0.5 text-xs font-bold tabular-nums text-cat-task">{Number(hari.slice(8, 10))}</span>
    </span>
  );
}

function KartuKalender({ card, selected, dragging, draggable, rentang, orang = true, props }: {
  card: KartuRingkas;
  selected: boolean;
  dragging: boolean;
  draggable: boolean;
  rentang?: boolean;
  /** One day in a month grid is too narrow for both a title and faces; the title wins there. */
  orang?: boolean;
  props: KartuHandlers;
}) {
  const label = card.label[0];
  return (
    <div
      tabIndex={0}
      role="button"
      data-kartu-id={card.id}
      aria-label={`${card.judul}${card.selesaiJenis ? `, ${JENIS_SELESAI[card.selesaiJenis]}` : ""}`}
      {...props}
      // L6: the same shape as a board card — radius, border tone, shadow and hover alike.
      className={`w-full cursor-pointer select-none overflow-hidden rounded-xl border px-2 py-1 text-left text-xs shadow-[0_1px_2px_rgba(0,0,0,0.05)] outline-none transition-colors hover:border-brand-primary/40 focus-visible:ring-2 focus-visible:ring-ring ${selected ? "border-brand-primary" : "border-border/70"} ${card.selesaiJenis ? "bg-muted text-muted-foreground" : "bg-surface-raised"} ${dragging ? "opacity-40" : ""}`}
      style={{ touchAction: draggable ? "manipulation" : "auto" }}
    >
      <div className="flex items-center gap-1.5">
        {label ? <span className={`h-2 w-2 shrink-0 rounded-full ${WARNA[label.warna].titik}`} title={label.nama} aria-hidden="true" /> : null}
        <span className={`min-w-0 flex-1 truncate font-medium ${card.selesaiJenis === "tuntas" || card.selesaiJenis === "batal" ? "line-through" : ""}`}>{card.judul}</span>
        {rentang ? <span className="shrink-0 text-[10px] text-muted-foreground" aria-hidden="true">↔</span> : null}
        {orang && card.orang.length > 0 ? <span className="shrink-0"><AvatarStack people={card.orang} max={2} /></span> : null}
      </div>
    </div>
  );
}
