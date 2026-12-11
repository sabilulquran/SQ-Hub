import { CalendarDays, CheckSquare, Columns3, CopyPlus, FolderOpen, Megaphone, Plus, Search, Settings2, Target } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import { errorMessage, KerjaRequestError, kerjaFetch, type DaftarTampilan, type KartuRingkas, type Papan } from "@/kerja/api";
import { JENIS_SELESAI, KATEGORI, namaMenyebutKategori, relatifTenggat } from "@/kerja/format";
import { CardDialog, openCard, useOpenCard } from "@/kerja/CardDialog";
import { BilahMassal, FlashNote, PilihKotak, PilihToggle, usePilihan, type Tautan } from "@/kerja/massal";
import { navigate } from "@/kerja/routes";
import { BilahTampilan } from "@/kerja/Tampilan";
import { CardCounters } from "@/kerja/TugasPage";
import { AvatarStack, DateTile, DueTime, ErrorNote, LabelChip, Link, primaryButton, secondaryButton, StateCard, useLoad } from "@/kerja/ui";

interface DragState {
  kartuId: string;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  active: boolean;
  judul: string;
  width: number;
  target: { kolomId: string; indeks: number } | null;
}

/**
 * §8 Papan: columns and cards. Cards move by dragging (mouse at once, touch after a short press
 * so the page still scrolls), or from the card panel's "Pindahkan". Positions are fractional on
 * the server (§6.1), so a move writes one row; the board updates first and reloads on failure.
 */
export function PapanPage({ papanId, preview, tampilan }: { papanId: string; preview?: Papan; tampilan?: DaftarTampilan }) {
  const { state, reload, setData } = useLoad<Papan>(() => (preview ? Promise.resolve(preview) : kerjaFetch<Papan>(`/papan/${papanId}`)), papanId, preview);
  const openCardId = useOpenCard();
  const pilih = usePilihan();
  const [flash, setFlash] = useState<{ pesan: string; tautan?: Tautan } | null>(null);
  const [labelFilter, setLabelFilter] = useState("");
  const [personFilter, setPersonFilter] = useState("");
  const [mobileColumn, setMobileColumn] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const pressTimer = useRef<number | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);

  const board = state.status === "ready" ? state.data : null;
  const canWork = Boolean(board && board.ruang.peranSaya !== "peninjau" && board.ruang.status === "aktif");

  // The card opens as a pop-up over the board; the board keeps its layout (sq-core-app-shell.md).
  const openPanel = (kartuId: string) => openCard(kartuId);

  const visible = useCallback((card: KartuRingkas) => {
    if (labelFilter && !card.label.some((label) => label.id === labelFilter)) return false;
    if (personFilter && !card.orang.some((person) => person.id === personFilter)) return false;
    return true;
  }, [labelFilter, personFilter]);

  const move = useCallback(async (kartuId: string, kolomId: string, indeks: number) => {
    if (!board) return;
    const source = board.kolom.find((column) => column.kartu.some((card) => card.id === kartuId));
    const card = source?.kartu.find((item) => item.id === kartuId);
    const target = board.kolom.find((column) => column.id === kolomId);
    if (!source || !card || !target) return;
    // §5.1: the target column's category decides whether this move closes, reopens, or neither.
    const closes = target.kategori === "selesai" || target.kategori === "batal";
    const nextJenis = closes && !card.selesaiJenis ? (target.kategori === "selesai" ? "tuntas" : "batal") : card.selesaiJenis;
    const reopened = !closes && card.selesaiJenis;
    // Optimistic: the card shows in its new place at once, with its new closed state.
    const next: Papan = {
      ...board,
      kolom: board.kolom.map((column) => {
        const without = column.kartu.filter((item) => item.id !== kartuId);
        if (column.id !== kolomId) return { ...column, kartu: without };
        const moved = { ...card, kolomId, selesaiJenis: reopened ? null : nextJenis };
        return { ...column, kartu: [...without.slice(0, indeks), moved, ...without.slice(indeks)] };
      }),
    };
    setData(next);
    setError(null);
    try {
      await kerjaFetch(`/kartu/${kartuId}/pindah`, { method: "POST", body: { kolom_id: kolomId, indeks } });
      // A move that changes the closed state touches history; reload to show it.
      if (closes || card.selesaiJenis) await reload();
    } catch (failure) {
      setError(errorMessage(failure, "Kartu belum bisa dipindah."));
      await reload();
    }
  }, [board, reload, setData]);

  // ---- pointer drag ----

  /** With a filter on, the drop index counts visible cards; the server orders the whole column. */
  const fullIndex = (kolomId: string, kartuId: string, visibleIndex: number): number => {
    const column = board?.kolom.find((item) => item.id === kolomId);
    if (!column) return visibleIndex;
    const all = column.kartu.filter((card) => card.id !== kartuId);
    const shown = all.filter(visible);
    if (visibleIndex < shown.length) return all.indexOf(shown[visibleIndex]!);
    return shown.length === 0 ? all.length : all.indexOf(shown[shown.length - 1]!) + 1;
  };

  const targetAt = (x: number, y: number, kartuId: string): DragState["target"] => {
    const elements = document.elementsFromPoint(x, y);
    const tab = elements.find((element) => element instanceof HTMLElement && element.dataset.kolomTab) as HTMLElement | undefined;
    if (tab && board) {
      const column = board.kolom.find((item) => item.id === tab.dataset.kolomTab);
      return column ? { kolomId: column.id, indeks: column.kartu.filter((card) => card.id !== kartuId && visible(card)).length } : null;
    }
    const columnElement = elements.find((element) => element instanceof HTMLElement && element.dataset.kolomId) as HTMLElement | undefined;
    if (!columnElement) return null;
    const cards = [...columnElement.querySelectorAll<HTMLElement>("[data-kartu-id]")].filter((element) => element.dataset.kartuId !== kartuId);
    let indeks = cards.length;
    for (const [index, element] of cards.entries()) {
      const box = element.getBoundingClientRect();
      if (y < box.top + box.height / 2) {
        indeks = index;
        break;
      }
    }
    return { kolomId: columnElement.dataset.kolomId!, indeks };
  };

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

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>, card: KartuRingkas) => {
    if (!canWork || event.button !== 0) return;
    const element = event.currentTarget;
    const state: DragState = {
      kartuId: card.id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
      active: false, judul: card.judul, width: element.getBoundingClientRect().width, target: null,
    };
    dragRef.current = state;
    if (event.pointerType !== "mouse") {
      // Touch: a 250 ms press starts the drag; moving earlier scrolls the page as usual.
      pressTimer.current = window.setTimeout(() => {
        const current = dragRef.current;
        if (!current || current.kartuId !== card.id) return;
        current.active = true;
        element.setPointerCapture?.(event.pointerId);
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
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } else {
        if (distance > 10) endDrag();
        return;
      }
    }
    current.x = event.clientX;
    current.y = event.clientY;
    current.target = targetAt(event.clientX, event.clientY, current.kartuId);
    // Keep the board scrolling sideways while dragging near its edges.
    const scroller = boardRef.current;
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      if (event.clientX > box.right - 40) scroller.scrollBy({ left: 16 });
      if (event.clientX < box.left + 40) scroller.scrollBy({ left: -16 });
    }
    setDrag({ ...current });
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLElement>, card: KartuRingkas) => {
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const wasActive = current.active;
    const target = current.target;
    endDrag();
    if (!wasActive) {
      openPanel(card.id);
      return;
    }
    if (target) void move(current.kartuId, target.kolomId, fullIndex(target.kolomId, current.kartuId, target.indeks));
  };

  useEffect(() => () => document.removeEventListener("touchmove", preventTouchScroll), [preventTouchScroll]);

  // The bulk-action result line clears itself so it does not linger over the board; a line that
  // carries a link (a paket tugas was made) stays long enough to be followed.
  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), flash.tautan ? 12000 : 5000);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const columns = useMemo(() => board?.kolom ?? [], [board]);

  if (state.status === "loading") return <StateCard kind="loading" title="Memuat papan" />;
  if (state.status === "error") {
    return <StateCard kind="error" title={state.code === "tidak_ditemukan" ? "Papan tidak ditemukan" : "Papan belum dapat dimuat"} body={state.code === "tidak_ditemukan" ? "Papan ini tidak ada atau berada di ruang yang tidak Anda ikuti." : state.message} />;
  }
  const data = state.data;
  const totalCards = data.kolom.reduce((sum, column) => sum + column.kartu.length, 0);

  return (
    <div>
      <div className="min-w-0">
        <KepalaPapan
          data={data}
          tampilan="papan"
          actions={canWork ? <PilihToggle mode={pilih.mode} onToggle={() => (pilih.mode ? pilih.keluar() : pilih.masuk())} /> : null}
          pemilih={(
            <BilahTampilan
              basis={data.ruang.id}
              penyaring={{ papan: data.id, ...(labelFilter ? { label: labelFilter } : {}), ...(personFilter ? { orang: personFilter } : {}) }}
              onPakai={(penyaring) => {
                const dipakai = penyaring as { papan?: string; label?: string; orang?: string };
                if (dipakai.papan && dipakai.papan !== data.id) { navigate(`/papan/${dipakai.papan}`); return; }
                setLabelFilter(dipakai.label ?? "");
                setPersonFilter(dipakai.orang ?? "");
              }}
              {...(tampilan ? { preview: tampilan } : {})}
            />
          )}
        />
        <div className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:justify-start">
          <div className="w-full sm:w-44"><select aria-label="Saring label" className="sq-admin-input" value={labelFilter} onChange={(event) => setLabelFilter(event.target.value)}>
            <option value="">Semua label</option>
            {data.label.map((label) => <option key={label.id} value={label.id}>{label.nama}</option>)}
          </select></div>
          <div className="w-full sm:w-52"><select aria-label="Saring penanggung jawab" className="sq-admin-input" value={personFilter} onChange={(event) => setPersonFilter(event.target.value)}>
            <option value="">Semua orang</option>
            {data.anggota.filter((member) => member.peran !== "peninjau").map((member) => <option key={member.id} value={member.id}>{member.nama}</option>)}
          </select></div>
        </div>
        <FlashNote message={flash?.pesan ?? null} {...(flash?.tautan ? { tautan: flash.tautan } : {})} />
        <ErrorNote message={error} />
        {totalCards === 0 && canWork ? <p className="mb-3 rounded-xl bg-info-soft px-3 py-2 text-sm text-info-ink">Papan ini masih kosong. Buat kartu pertama di kolom paling kiri, lalu tugaskan kepada anggota ruang.</p> : null}

        {/* Phones: one column at a time; the tabs are also drop targets. */}
        <div className="mb-2 flex gap-1 overflow-x-auto sm:hidden" role="tablist" aria-label="Kolom">
          {columns.map((column, index) => (
            <button
              key={column.id}
              type="button"
              role="tab"
              aria-selected={index === mobileColumn}
              data-kolom-tab={column.id}
              onClick={() => setMobileColumn(index)}
              className={`shrink-0 rounded-xl px-3 py-2 text-sm ${index === mobileColumn ? "bg-brand-primary-pale font-bold text-brand-primary-deep" : "font-semibold text-muted-foreground"} ${drag?.active && drag.target?.kolomId === column.id ? "ring-2 ring-brand-primary" : ""}`}
            >
              <span className={`mr-1.5 inline-block h-2 w-2 rounded-full align-middle ${KATEGORI[column.kategori].titik}`} aria-hidden="true" />
              {column.nama} <span className="text-xs">({column.kartu.filter(visible).length})</span>
            </button>
          ))}
        </div>

        {/* Columns run tall from sm so an empty column is still a real drop target. */}
        <div ref={boardRef} className="flex gap-3 overflow-x-auto pb-4 sm:min-h-[55vh] sm:snap-none" aria-label={`Papan ${data.nama}`}>
          {columns.map((column, index) => {
            const cards = column.kartu.filter(visible);
            const isTarget = drag?.active && drag.target?.kolomId === column.id;
            return (
              <section
                key={column.id}
                data-kolom-id={column.id}
                aria-label={`Kolom ${column.nama}`}
                className={`w-full shrink-0 rounded-[20px] border border-border/50 bg-muted/25 p-2 sm:w-72 ${index === mobileColumn ? "block" : "hidden sm:block"} ${isTarget ? "ring-2 ring-brand-primary" : ""}`}
              >
                {/* L5: a column's face is a short rule in its category colour over a quieter box,
                    not a grey tray with a dot. The colour stays on the column, never on the cards
                    (Desain C rule 3: one category colour per card). */}
                <span className={`mx-2 mb-2 block h-1 w-10 rounded-full ${KATEGORI[column.kategori].titik}`} title={`Kategori: ${KATEGORI[column.kategori].nama}`} aria-hidden="true" />
                <h2 className="flex items-center gap-2 px-2 pb-2 text-sm font-semibold text-brand-heading">
                  <span className="min-w-0 flex-1 truncate">{column.nama}</span>
                  {/* The rule carries the category; the chip appears only when the name does not say it. */}
                  {column.kategori !== "akan" && !namaMenyebutKategori(column.nama, column.kategori)
                    ? <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${KATEGORI[column.kategori].kelas}`}>{KATEGORI[column.kategori].nama}</span>
                    : <span className="sr-only">, kategori {KATEGORI[column.kategori].nama}</span>}
                  <span className="shrink-0 rounded-full bg-surface-raised px-2 py-0.5 text-xs font-normal tabular-nums text-muted-foreground">{cards.length}</span>
                </h2>
                <ul className="flex min-h-12 flex-col gap-2">
                  {cards.map((card, cardIndex) => (
                    <li key={card.id}>
                      {isTarget && drag.target?.indeks === cardIndex && drag.kartuId !== card.id ? <div className="mb-2 h-1 rounded-full bg-brand-primary" /> : null}
                      <CardTile
                        card={card}
                        dragging={drag?.active === true && drag.kartuId === card.id}
                        selected={openCardId === card.id}
                        draggable={canWork && !pilih.mode}
                        selectMode={pilih.mode}
                        checked={pilih.ada(card.id)}
                        onToggle={() => pilih.alih(card.id)}
                        onPointerDown={(event) => onPointerDown(event, card)}
                        onPointerMove={onPointerMove}
                        onPointerUp={(event) => onPointerUp(event, card)}
                        onPointerCancel={endDrag}
                        onOpen={() => openPanel(card.id)}
                      />
                    </li>
                  ))}
                  {isTarget && drag.target && drag.target.indeks >= cards.filter((card) => card.id !== drag.kartuId).length ? <li className="h-1 rounded-full bg-brand-primary" /> : null}
                </ul>
                {canWork && column.kategori !== "selesai" && column.kategori !== "batal" ? <AddCard kolomId={column.id} onAdded={(id) => { void reload(); openPanel(id); }} /> : null}
              </section>
            );
          })}
        </div>
      </div>

      {drag?.active ? (
        <div className="pointer-events-none fixed z-50 rounded-xl border border-brand-primary bg-surface-raised px-3 py-2 text-sm font-semibold shadow-[var(--shadow-raised)]" style={{ left: drag.x - 20, top: drag.y - 18, width: Math.min(drag.width, 280) }}>
          {drag.judul}
        </div>
      ) : null}

      {pilih.ids.length > 0 ? <div aria-hidden="true" className="h-28 md:h-20" /> : null}
      <BilahMassal
        papan={data}
        kartu={pilih.ids}
        onBatal={pilih.kosongkan}
        onSelesai={(ringkas, tautan) => { setFlash({ pesan: ringkas, ...(tautan ? { tautan } : {}) }); pilih.kosongkan(); void reload(); }}
      />

      <CardDialog papan={data} onChanged={() => void reload()} />
    </div>
  );
}

/**
 * The head both views of a board share: where it sits, what it is called, the room's other pages,
 * the room's other boards, and the Papan / Kalender switch (KERJA-IMPL-002 §8, §22.4).
 */
export function KepalaPapan({ data, tampilan, actions, pemilih }: { data: Papan; tampilan: "papan" | "kalender"; actions?: ReactNode; /** L4: the saved-view picker, beside the Papan / Kalender switch. */ pemilih?: ReactNode }) {
  const pengumumanBaru = data.ruang.pengumumanBaru ?? 0;
  return (
    <>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cat-task-soft text-cat-task sm:flex" aria-hidden="true">
            {tampilan === "kalender" ? <CalendarDays className="h-5 w-5" /> : <Columns3 className="h-5 w-5" />}
          </span>
          <div className="min-w-0">
            <Link href={`/ruang/${data.ruang.id}`} className="text-xs text-muted-foreground hover:underline">{data.ruang.nama}{data.ruang.status === "arsip" ? " · diarsipkan" : ""}</Link>
            <h1 className="font-display text-2xl font-semibold tracking-[-0.01em] text-brand-heading">{data.nama}</h1>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {actions}
          <Link href={`/ruang/${data.ruang.id}/pengumuman`} className={secondaryButton}>
            <Megaphone className="h-4 w-4" aria-hidden="true" />Pengumuman
            {pengumumanBaru > 0 ? (
              <>
                <span aria-hidden="true" className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-primary px-1 text-[11px] font-bold tabular-nums text-brand-foreground">{pengumumanBaru}</span>
                <span className="sr-only">, {pengumumanBaru} belum dibaca</span>
              </>
            ) : null}
          </Link>
          <Link href={`/ruang/${data.ruang.id}/cari`} className={secondaryButton}><Search className="h-4 w-4" aria-hidden="true" />Cari</Link>
          <Link href={`/ruang/${data.ruang.id}/berkas`} className={secondaryButton}><FolderOpen className="h-4 w-4" aria-hidden="true" />Berkas</Link>
          <Link href={`/ruang/${data.ruang.id}/cetakan`} className={secondaryButton}><CopyPlus className="h-4 w-4" aria-hidden="true" />Cetakan</Link>
          {data.ruang.jenis === "tetap" ? <Link href={`/ruang/${data.ruang.id}/program`} className={secondaryButton}><Target className="h-4 w-4" aria-hidden="true" />Program</Link> : null}
          {data.ruang.peranSaya === "pj" ? <Link href={`/ruang/${data.ruang.id}/pengaturan`} className={secondaryButton}><Settings2 className="h-4 w-4" aria-hidden="true" />Pengaturan</Link> : null}
        </div>
      </div>
      {data.papanRuang.length > 1 ? (
        <nav aria-label="Papan di ruang ini" className="mb-3 flex gap-1 overflow-x-auto">
          {data.papanRuang.map((item) => (
            <Link key={item.id} href={`/papan/${item.id}`} ariaCurrent={item.id === data.id} className={`shrink-0 rounded-xl px-3 py-1.5 text-sm ${item.id === data.id ? "bg-brand-primary-pale font-bold text-brand-primary-deep" : "font-semibold text-muted-foreground hover:bg-muted"}`}>{item.nama}</Link>
          ))}
        </nav>
      ) : null}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {/* §22.1: the calendar is a page of its own, so the link is a real link and Back works. */}
        <nav aria-label="Tampilan papan" className="inline-flex rounded-xl bg-muted p-0.5">
          <Link href={`/papan/${data.id}`} ariaCurrent={tampilan === "papan"} className={tampilanTab(tampilan === "papan")}><Columns3 className="h-4 w-4" aria-hidden="true" />Papan</Link>
          <Link href={`/papan/${data.id}/kalender`} ariaCurrent={tampilan === "kalender"} className={tampilanTab(tampilan === "kalender")}><CalendarDays className="h-4 w-4" aria-hidden="true" />Kalender</Link>
        </nav>
        {pemilih}
      </div>
    </>
  );
}

function tampilanTab(active: boolean): string {
  return `inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-sm font-semibold ${active ? "bg-surface-raised text-brand-primary-deep shadow-[0_1px_2px_rgba(0,0,0,0.06)]" : "text-muted-foreground hover:text-foreground"}`;
}

function CardTile({
  card, dragging, selected, draggable, selectMode, checked, onToggle, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onOpen,
}: {
  card: KartuRingkas;
  dragging: boolean;
  selected: boolean;
  draggable: boolean;
  selectMode: boolean;
  checked: boolean;
  onToggle: () => void;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: () => void;
  onOpen: () => void;
}) {
  const due = relatifTenggat(card.tenggatPada);
  // While selecting, the whole card is a checkbox: a tap toggles it and dragging is off (§8).
  const selectHandlers = selectMode
    ? {
        role: "button" as const,
        "aria-pressed": checked,
        onClick: onToggle,
        onKeyDown: (event: ReactKeyboardEvent) => {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onToggle(); }
        },
      }
    : {
        role: "button" as const,
        onKeyDown: (event: ReactKeyboardEvent) => {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(); }
        },
        onPointerDown,
        onPointerMove,
        onPointerUp,
        onPointerCancel,
        onContextMenu: (event: ReactMouseEvent) => { if (draggable) event.preventDefault(); },
      };
  return (
    <div
      tabIndex={0}
      data-kartu-id={card.id}
      aria-label={card.judul}
      {...selectHandlers}
      className={`cursor-pointer select-none rounded-xl border p-3 shadow-[0_1px_2px_rgba(0,0,0,0.05)] outline-none transition-colors hover:border-brand-primary/40 focus-visible:ring-2 focus-visible:ring-ring ${selectMode && checked ? "border-brand-primary bg-brand-primary-pale/50 ring-2 ring-brand-primary" : `bg-surface-raised ${selected ? "border-brand-primary" : "border-border/70"}`} ${dragging ? "opacity-40" : ""}`}
      style={{ touchAction: "manipulation", WebkitTouchCallout: "none" }}
    >
      {/* L2: the deadline rises to a date tile at the left — the signature shape of Kerja SQ —
          and the title sits beside it. Counters and faces drop to a quiet footer row. */}
      <div className="flex items-start gap-3">
        {selectMode ? <span className="mt-0.5"><PilihKotak checked={checked} /></span> : null}
        <DateTile iso={card.tenggatPada} nada={card.selesaiJenis ? "selesai" : due?.nada} size="sm" />
        <div className="min-w-0 flex-1">
          <p className={`text-sm font-medium leading-snug ${card.selesaiJenis ? "text-muted-foreground" : "text-foreground"} ${card.selesaiJenis === "tuntas" || card.selesaiJenis === "batal" ? "line-through" : ""}`}>{card.judul}</p>
          {card.label.length > 0 ? <div className="mt-1.5 flex flex-wrap gap-1">{card.label.map((label) => <LabelChip key={label.id} label={label} />)}</div> : null}
        </div>
      </div>
      <div className="mt-2 flex min-h-6 flex-wrap items-center gap-3">
        {card.selesaiJenis ? <span className="inline-flex items-center gap-1 text-xs font-medium text-success-ink"><CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />{JENIS_SELESAI[card.selesaiJenis]}</span> : null}
        {due && !card.selesaiJenis && card.tenggatPada ? <DueTime iso={card.tenggatPada} nada={due.nada} /> : null}
        <CardCounters ceklis={card.ceklis} komentar={card.komentar} lampiran={card.lampiran} />
        <span className="ml-auto"><AvatarStack people={card.orang} /></span>
      </div>
    </div>
  );
}

function AddCard({ kolomId, onAdded }: { kolomId: string; onAdded: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [judul, setJudul] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-2 flex w-full items-center gap-1.5 rounded-xl px-2 py-2 text-sm font-semibold text-muted-foreground hover:bg-surface-raised">
        <Plus className="h-4 w-4" aria-hidden="true" /> Tambah kartu
      </button>
    );
  }
  return (
    <form
      className="mt-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!judul.trim()) return;
        void kerjaFetch<{ id: string }>(`/kolom/${kolomId}/kartu`, { method: "POST", body: { judul: judul.trim() } })
          .then((created) => { setJudul(""); setOpen(false); onAdded(created.id); })
          .catch((failure: unknown) => setError(failure instanceof KerjaRequestError ? failure.message : "Kartu belum bisa dibuat."));
      }}
    >
      <textarea className="sq-admin-input" rows={2} autoFocus aria-label="Judul kartu baru" placeholder="Judul kartu" maxLength={200} value={judul} onChange={(event) => setJudul(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } if (event.key === "Escape") setOpen(false); }} />
      <ErrorNote message={error} />
      <div className="mt-2 flex gap-2">
        <button type="submit" className={primaryButton} disabled={!judul.trim()}>Tambah</button>
        <button type="button" className={secondaryButton} onClick={() => setOpen(false)}>Batal</button>
      </div>
    </form>
  );
}

/** A room opens on its first board. */
export function RuangRedirect({ ruangId }: { ruangId: string }) {
  const { state } = useLoad<{ papan: Array<{ id: string }> }>(() => kerjaFetch(`/ruang/${ruangId}`), ruangId);
  useEffect(() => {
    if (state.status === "ready" && state.data.papan[0]) navigate(`/papan/${state.data.papan[0].id}`, true);
  }, [state]);
  if (state.status === "error") return <StateCard kind="error" title={state.code === "tidak_ditemukan" ? "Ruang tidak ditemukan" : "Ruang belum dapat dimuat"} body={state.code === "tidak_ditemukan" ? "Ruang ini tidak ada atau Anda bukan anggotanya." : state.message} />;
  if (state.status === "ready" && !state.data.papan[0]) return <StateCard kind="empty" title="Ruang ini belum punya papan" body="Penanggung jawab ruang bisa menambah papan di Pengaturan." />;
  return <StateCard kind="loading" title="Membuka ruang" />;
}
