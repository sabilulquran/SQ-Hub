import { Archive, ArchiveRestore, CheckCircle2, Copy, History, MoreHorizontal, MoveRight, Paperclip, Pencil, RotateCcw, Trash2, Upload, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { DetailDialog } from "@/components/DetailDialog";
import { useDismiss } from "@/components/useDismiss";

import { TombolApresiasi } from "@/kerja/Apresiasi";
import { errorMessage, kerjaFetch, kerjaUpload, lampiranUrl, type JenisSelesai, type KartuDetail, type KegiatanRingkas, type Lampiran, type Orang, type Papan, type Pembaca, type PeranJenis } from "@/kerja/api";
import { ALASAN_LABEL, PERAN_LABEL } from "@/kerja/cetakanDraf";
import { Composer, RichText } from "@/kerja/Composer";
import { formatTanggal, fromWibInput, JENIS_SELESAI, RIWAYAT, toWibInput, ukuranBerkas } from "@/kerja/format";
import { Avatar, dangerButton, ErrorNote, LabelChip, Link, primaryButton, secondaryButton, StateCard, useLoad, useViewerId } from "@/kerja/ui";

interface KartuPanelProps {
  kartuId: string;
  /** The board it was opened from, so columns, labels and members need no second request. */
  papan?: Papan | null;
  onClose?: () => void;
  onChanged?: () => void;
  preview?: { detail: KartuDetail; papan: Papan; dibaca?: Pembaca[] };
}

/**
 * §8 Kartu: a side panel next to the board on wide screens, a full page on phones. Everything
 * a card holds, with the actions the viewer's room role allows (§7.3).
 */
export function KartuPanel({ kartuId, papan: boardFromParent, onClose, onChanged, preview }: KartuPanelProps) {
  const { state, reload } = useLoad<KartuDetail>(() => (preview ? Promise.resolve(preview.detail) : kerjaFetch<KartuDetail>(`/kartu/${kartuId}`)), kartuId, preview?.detail);
  const detail = state.status === "ready" ? state.data : null;
  const boardNeeded = detail && (!boardFromParent || boardFromParent.id !== detail.papan.id);
  const board = useLoad<Papan | null>(
    () => (preview ? Promise.resolve(preview.papan) : boardNeeded && detail ? kerjaFetch<Papan>(`/papan/${detail.papan.id}`) : Promise.resolve(boardFromParent ?? null)),
    `${detail?.papan.id ?? ""}:${boardNeeded ? "own" : "parent"}`,
    preview?.papan,
  );
  const papan = board.state.status === "ready" ? board.state.data ?? boardFromParent ?? null : boardFromParent ?? null;
  const [error, setError] = useState<string | null>(null);

  if (state.status === "loading") return <StateCard kind="loading" title="Memuat kartu" />;
  if (state.status === "error") {
    return <StateCard kind="error" title={state.code === "tidak_ditemukan" ? "Kartu tidak ditemukan" : "Kartu belum dapat dimuat"} body={state.code === "tidak_ditemukan" ? "Kartu ini tidak ada atau berada di ruang yang tidak Anda ikuti." : state.message} />;
  }
  const card = state.data;
  const canWork = card.ruang.peranSaya !== "peninjau" && card.ruang.status === "aktif" && !card.arsip;
  const members = (papan?.anggota ?? []).filter((member) => member.peran !== "peninjau");

  const act = async (run: () => Promise<unknown>) => {
    setError(null);
    try {
      await run();
      await reload();
      onChanged?.();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };

  const canRestore = card.ruang.peranSaya !== "peninjau" && card.ruang.status === "aktif";
  // §20.2: a card's apresiasi goes to whoever holds it, or to whoever made a card nobody holds.
  const penerima = (card.orang.length > 0 ? card.orang : [card.dibuatOleh]).map((orang) => orang.nama).join(", ");

  return (
    <article className="flex flex-col gap-6" aria-labelledby="kartu-judul">
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs text-muted-foreground">
            <Link href={`/ruang/${card.ruang.id}`} className="hover:underline">{card.ruang.nama}</Link> ·{" "}
            <Link href={`/papan/${card.papan.id}`} className="hover:underline">{card.papan.nama}</Link> · {card.kolom.nama}
          </p>
          <TitleEditor key={card.judul} judul={card.judul} editable={canWork} onSave={(judul) => act(() => kerjaFetch(`/kartu/${card.id}`, { method: "PATCH", body: { judul } }))} />
        </div>
        <CardMenu card={card} papan={papan} canWork={canWork} canRestore={canRestore} act={act} />
        {onClose ? (
          <button type="button" onClick={onClose} aria-label="Tutup panel kartu" className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        ) : null}
      </header>

      {card.arsip ? <p className="rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning-ink">Kartu ini diarsipkan. Pulihkan dulu untuk mengubahnya</p> : null}
      {card.ruang.peranSaya === "peninjau" ? <p className="rounded-xl bg-info-soft px-3 py-2 text-sm text-info-ink">Anda peninjau di ruang ini: kartu hanya bisa dibaca</p> : null}
      <ErrorNote message={error} />

      <div className="flex flex-col gap-8 md:grid md:grid-cols-[minmax(0,1fr)_17rem] md:items-start">
        <div className="flex min-w-0 flex-col gap-8">
          {card.pengaju ? (
            <Section title="Permintaan">
              <div className="rounded-xl border border-cat-task/40 bg-cat-task-soft/30 p-3">
                <p className="text-sm">
                  <strong>{card.pengaju.nama}</strong> mengajukan lewat <strong>{card.pengaju.pintuNama}</strong>
                  {card.pengaju.dimintaPada ? `, diminta selesai ${formatTanggal(card.pengaju.dimintaPada, false)}` : ""}.
                </p>
                {card.pengaju.isian.length > 0 ? (
                  <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                    {card.pengaju.isian.map((isian) => (
                      <div key={isian.nama}>
                        <dt className="text-xs text-muted-foreground">{isian.nama}</dt>
                        <dd className="text-sm">{Array.isArray(isian.nilai) ? isian.nilai.join(", ") : isian.nilai ?? "—"}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
              </div>
            </Section>
          ) : null}

          <Section title="Uraian">
            {/* KERJA-IMPL-003 §8: a request's words are the requester's; the API refuses a rewrite. */}
            <DescriptionEditor key={card.uraian} html={card.uraian} members={papan?.anggota ?? []} editable={canWork && !card.pengaju} onSave={(uraian) => act(() => kerjaFetch(`/kartu/${card.id}`, { method: "PATCH", body: { uraian } }))} />
          </Section>

          <Section title="Ceklis">
            <Checklists card={card} members={members} canWork={canWork} act={act} />
          </Section>

          <Section title="Lampiran">
            <Attachments items={card.lampiran} canWork={canWork} canDeleteAll={card.ruang.peranSaya === "pj"} uploadPath={`/kartu/${card.id}/lampiran`} act={act} setError={setError} pengajuNama={card.pengaju?.nama} />
          </Section>

          <Section title="Komentar" count={card.komentar.reduce((sum, item) => sum + (item.dihapus ? 0 : 1) + item.balasan.filter((reply) => !reply.dihapus).length, 0)}>
            <Comments card={card} members={papan?.anggota ?? []} canWork={canWork} act={act} />
          </Section>

          <HistoryList items={card.riwayat} />
        </div>

        <aside className="order-first flex flex-col gap-6 rounded-2xl bg-muted/50 p-4 md:sticky md:top-0 md:order-none" aria-label="Rincian kartu">
          <StatusBlock card={card} canWork={canWork} act={act} />

          <Section title="Waktu">
            <div className="grid gap-3">
              <DateField label="Tenggat" value={card.tenggatPada} disabled={!canWork} onSave={(value) => act(() => kerjaFetch(`/kartu/${card.id}`, { method: "PATCH", body: { tenggat_pada: value } }))} />
              <DateField label="Mulai" value={card.mulaiPada} disabled={!canWork} onSave={(value) => act(() => kerjaFetch(`/kartu/${card.id}`, { method: "PATCH", body: { mulai_pada: value } }))} />
            </div>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">WIB, format 24 jam. Pengingat H−1 hari dan H−1 jam</p>
          </Section>

          <Section title="Penanggung jawab">
            <PeoplePicker
              selected={card.orang}
              options={members}
              disabled={!canWork}
              onSave={(ids) => act(() => kerjaFetch(`/kartu/${card.id}/orang`, { method: "PUT", body: { orang: ids } }))}
            />
          </Section>

          <Section title="Label">
            <div className="flex flex-wrap gap-1.5">
              {(papan?.label ?? card.label).map((label) => {
                const on = card.label.some((item) => item.id === label.id);
                return canWork ? (
                  <button
                    key={label.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => act(() => kerjaFetch(`/kartu/${card.id}/label`, { method: "PUT", body: { label: on ? card.label.filter((item) => item.id !== label.id).map((item) => item.id) : [...card.label.map((item) => item.id), label.id] } }))}
                    className={`rounded-lg transition-opacity ${on ? "ring-2 ring-brand-primary ring-offset-1 ring-offset-surface-raised" : "opacity-50 hover:opacity-100"}`}
                  >
                    <LabelChip label={label} />
                  </button>
                ) : on ? <LabelChip key={label.id} label={label} /> : null;
              })}
              {(papan?.label ?? card.label).length === 0 ? <p className="text-xs leading-5 text-muted-foreground">Belum ada label. Penanggung jawab ruang menambahkannya di Pengaturan</p> : null}
            </div>
          </Section>

          {card.ruang.jenis === "tetap" && card.kegiatan !== undefined && (card.kegiatan || canWork) ? (
            <Section title="Kegiatan program">
              <KegiatanPicker card={card} canWork={canWork} act={act} />
            </Section>
          ) : null}

          {card.apresiasi && (card.apresiasi.bisaSaya || card.apresiasi.jumlah > 0) ? (
            <Section title="Apresiasi">
              <TombolApresiasi jenis="kartu" id={card.id} nilai={card.apresiasi} untuk={penerima} />
              <p className="mt-1 text-xs leading-5 text-muted-foreground">Untuk {penerima}</p>
            </Section>
          ) : null}

          <DibacaOleh kartuId={card.id} {...(preview ? { preview: preview.dibaca ?? [] } : {})} />
        </aside>
      </div>
    </article>
  );
}

/**
 * KERJA-IMPL-002 §8, §19.2: opening the panel records the viewer as a reader, once, and the same
 * request answers with everyone who has opened the card. Names and times stay folded until asked.
 */
function DibacaOleh({ kartuId, preview }: { kartuId: string; preview?: Pembaca[] }) {
  const [daftar, setDaftar] = useState<Pembaca[] | "gagal" | null>(preview ?? null);
  const [rinci, setRinci] = useState(false);
  useEffect(() => {
    if (preview) return;
    let alive = true;
    kerjaFetch<{ dibaca: Pembaca[] }>(`/kartu/${kartuId}/terbaca`, { method: "POST" })
      .then((body) => { if (alive) setDaftar(body.dibaca); })
      .catch(() => { if (alive) setDaftar("gagal"); });
    return () => { alive = false; };
  }, [kartuId, preview]);

  const MAKS = 8;
  return (
    <Section title="Dibaca oleh" {...(Array.isArray(daftar) ? { count: daftar.length } : {})}>
      {daftar === null ? <p className="text-xs text-muted-foreground">Memuat</p> : null}
      {daftar === "gagal" ? <p className="text-xs leading-5 text-muted-foreground">Daftar pembaca belum dapat dimuat</p> : null}
      {Array.isArray(daftar) && daftar.length === 0 ? <p className="text-xs leading-5 text-muted-foreground">Belum ada yang membuka kartu ini</p> : null}
      {Array.isArray(daftar) && daftar.length > 0 ? (
        <>
          <div className="flex flex-wrap items-center gap-1">
            <span className="sr-only">{daftar.map((orang) => orang.nama).join(", ")}</span>
            {daftar.slice(0, MAKS).map((orang) => <Avatar key={orang.id} orang={orang} />)}
            {daftar.length > MAKS ? <span aria-hidden="true" className="text-xs font-semibold text-muted-foreground">+{daftar.length - MAKS}</span> : null}
          </div>
          <button type="button" aria-expanded={rinci} onClick={() => setRinci((open) => !open)} className="-ml-1 mt-1 inline-flex min-h-9 items-center rounded-lg px-1 text-xs font-semibold text-brand-primary-deep hover:underline">
            {rinci ? "Sembunyikan rincian" : "Lihat nama dan waktu"}
          </button>
          {rinci ? (
            <ul className="mt-1 space-y-1.5">
              {daftar.map((orang) => (
                <li key={orang.id} className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="min-w-0 truncate text-foreground">{orang.nama}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{formatTanggal(orang.pada)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </Section>
  );
}

/**
 * KERJA-IMPL-006 §3.4: which kegiatan of this room's active programs the card works on. The list is
 * fetched only when the reader opens the picker, so a card that never links costs no request.
 */
function KegiatanPicker({ card, canWork, act }: { card: KartuDetail; canWork: boolean; act: (run: () => Promise<unknown>) => Promise<void> }) {
  const [pilihan, setPilihan] = useState<KegiatanRingkas[] | null>(null);
  const [memuat, setMemuat] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const kegiatan = card.kegiatan ?? null;

  async function buka() {
    setMemuat(true);
    setGalat(null);
    try {
      setPilihan((await kerjaFetch<{ items: KegiatanRingkas[] }>(`/ruang/${card.ruang.id}/kegiatan`)).items);
    } catch (failure) {
      setGalat(errorMessage(failure));
    } finally {
      setMemuat(false);
    }
  }

  function simpan(id: string | null) {
    setPilihan(null);
    void act(() => kerjaFetch(`/kartu/${card.id}/kegiatan`, { method: "PUT", body: { kegiatan_id: id } }));
  }

  if (pilihan !== null) {
    // The current kegiatan stays selectable even when its program is no longer active (§3.4).
    const opsi = kegiatan && !pilihan.some((item) => item.id === kegiatan.id) ? [kegiatan, ...pilihan] : pilihan;
    return (
      <div className="grid gap-2">
        {opsi.length === 0 ? <p className="text-xs leading-5 text-muted-foreground">Belum ada program aktif di ruang ini.</p> : (
          <select
            aria-label="Kegiatan program"
            className="sq-admin-input"
            value={kegiatan?.id ?? ""}
            onChange={(event) => simpan(event.target.value || null)}
          >
            <option value="">Tanpa kegiatan</option>
            {opsi.map((item) => <option key={item.id} value={item.id}>{item.program.kode} · {item.nama}</option>)}
          </select>
        )}
        <button type="button" className="justify-self-start text-xs font-semibold text-brand-primary-deep hover:underline" onClick={() => setPilihan(null)}>Batal</button>
      </div>
    );
  }
  return (
    <div className="grid gap-1.5">
      {kegiatan ? (
        <Link href={`/program/${kegiatan.program.id}`} className="block text-sm hover:underline">
          <span className="block font-semibold">{kegiatan.nama}</span>
          <span className="block text-xs text-muted-foreground">{kegiatan.program.kode} · {kegiatan.program.nama}</span>
        </Link>
      ) : null}
      {canWork ? (
        <div className="flex gap-3">
          <button type="button" disabled={memuat} className="text-xs font-semibold text-brand-primary-deep hover:underline disabled:opacity-60" onClick={() => void buka()}>{kegiatan ? "Ganti kegiatan" : "Hubungkan ke kegiatan"}</button>
          {/* §3.5: unlinking is always allowed, also when the program has ended. */}
          {kegiatan ? <button type="button" className="text-xs font-semibold text-muted-foreground hover:underline" onClick={() => simpan(null)}>Lepas</button> : null}
        </div>
      ) : null}
      <ErrorNote message={galat} />
    </div>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-3 flex items-baseline gap-2 text-sm font-semibold text-brand-heading">{title}{count !== undefined ? <span className="text-xs font-normal tabular-nums text-muted-foreground">{count}</span> : null}</h3>
      {children}
    </section>
  );
}

function TitleEditor({ judul, editable, onSave }: { judul: string; editable: boolean; onSave: (judul: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(judul);
  if (!editing) {
    return (
      <h2 id="kartu-judul" className="mt-1 font-display text-xl font-semibold leading-snug tracking-[-0.01em] text-brand-heading">
        {editable ? (
          <button type="button" className="text-left hover:underline" onClick={() => setEditing(true)} title="Ubah judul">{judul}</button>
        ) : judul}
      </h2>
    );
  }
  return (
    <form
      className="mt-1 flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim() && value.trim() !== judul) void onSave(value.trim());
        setEditing(false);
      }}
    >
      <input id="kartu-judul" aria-label="Judul kartu" className="sq-admin-input" value={value} maxLength={200} autoFocus onChange={(event) => setValue(event.target.value)} />
      <button type="submit" className={primaryButton}>Simpan</button>
    </form>
  );
}

function StatusBlock({ card, canWork, act }: { card: KartuDetail; canWork: boolean; act: (run: () => Promise<unknown>) => Promise<void> }) {
  const [choosing, setChoosing] = useState(false);
  if (card.selesai) {
    return (
      <div className="flex flex-col gap-2">
        <p className="flex items-start gap-2 text-sm">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success-ink" aria-hidden="true" />
          <span><span className="font-semibold text-success-ink">{JENIS_SELESAI[card.selesai.jenis]}</span><span className="block text-xs text-muted-foreground">{card.selesai.oleh.nama} · {formatTanggal(card.selesai.pada)}</span></span>
        </p>
        {canWork ? <button type="button" className={secondaryButton} onClick={() => void act(() => kerjaFetch(`/kartu/${card.id}/buka`, { method: "POST" }))}><RotateCcw className="h-4 w-4" aria-hidden="true" />Buka kembali</button> : null}
      </div>
    );
  }
  if (!canWork) return null;
  if (!choosing) {
    return <button type="button" className={`${primaryButton} w-full`} onClick={() => setChoosing(true)}><CheckCircle2 className="h-4 w-4" aria-hidden="true" />Tutup kartu</button>;
  }
  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Pilih jenis selesai">
      <p className="text-xs text-muted-foreground">Selesai sebagai</p>
      {(Object.keys(JENIS_SELESAI) as JenisSelesai[]).map((jenis) => (
        <button key={jenis} type="button" className={jenis === "tuntas" ? `${primaryButton} w-full` : `${secondaryButton} w-full`} onClick={() => { setChoosing(false); void act(() => kerjaFetch(`/kartu/${card.id}/tutup`, { method: "POST", body: { jenis } })); }}>
          {JENIS_SELESAI[jenis]}
        </button>
      ))}
      <button type="button" className="min-h-10 text-sm text-muted-foreground hover:underline" onClick={() => setChoosing(false)}>Jangan tutup</button>
    </div>
  );
}

function CardMenu({ card, papan, canWork, canRestore, act }: { card: KartuDetail; papan: Papan | null; canWork: boolean; canRestore: boolean; act: (run: () => Promise<unknown>) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<"salin" | "pindah" | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, rootRef, triggerRef);
  const columns = papan?.kolom ?? [];
  const items: Array<{ key: string; label: string; icon: typeof Copy; run: () => void }> = [
    ...(canWork && columns.length > 0 ? [{ key: "pindah", label: "Pindahkan", icon: MoveRight, run: () => setForm("pindah") }] : []),
    ...(canWork ? [{ key: "salin", label: "Salin", icon: Copy, run: () => setForm("salin") }] : []),
    ...(canWork ? [{ key: "arsip", label: "Arsipkan", icon: Archive, run: () => void act(() => kerjaFetch(`/kartu/${card.id}/arsip`, { method: "POST" })) }] : []),
    ...(card.arsip && canRestore ? [{ key: "pulihkan", label: "Pulihkan", icon: ArchiveRestore, run: () => void act(() => kerjaFetch(`/kartu/${card.id}/pulihkan`, { method: "POST" })) }] : []),
  ];
  if (items.length === 0) return null;
  return (
    <div className="relative" ref={rootRef}>
      <button ref={triggerRef} type="button" aria-label="Tindakan lain" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted">
        <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
      </button>
      {open ? (
        <ul role="menu" className="absolute right-0 top-11 z-10 w-48 rounded-xl border border-border bg-surface-raised p-1 shadow-[0_8px_24px_rgba(0,0,0,0.08)]">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.key} role="none">
                <button type="button" role="menuitem" className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm text-foreground transition-colors hover:bg-muted" onClick={() => { setOpen(false); item.run(); }}>
                  <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />{item.label}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {form ? (
        <DetailDialog label={form === "salin" ? "Salin kartu" : "Pindahkan kartu"} onClose={() => setForm(null)}>
          <div className="mb-4 flex items-start justify-between gap-3">
            <h2 className="font-display text-lg font-semibold text-brand-heading">{form === "salin" ? "Salin kartu" : "Pindahkan kartu"}</h2>
            <button type="button" aria-label="Tutup" onClick={() => setForm(null)} className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted"><X className="h-5 w-5" aria-hidden="true" /></button>
          </div>
          {form === "pindah" ? <MoveForm card={card} columns={columns} onMove={(kolomId) => { setForm(null); return act(() => kerjaFetch(`/kartu/${card.id}/pindah`, { method: "POST", body: { kolom_id: kolomId, indeks: 100000 } })); }} /> : null}
          {form === "salin" ? <CopyForm card={card} onCopy={(options) => { setForm(null); return act(() => kerjaFetch(`/kartu/${card.id}/salin`, { method: "POST", body: options })); }} /> : null}
        </DetailDialog>
      ) : null}
    </div>
  );
}

function MoveForm({ card, columns, onMove }: { card: KartuDetail; columns: Papan["kolom"]; onMove: (kolomId: string) => Promise<void> }) {
  const [kolom, setKolom] = useState(columns.find((column) => column.id !== card.kolom.id)?.id ?? "");
  const target = columns.find((column) => column.id === kolom);
  // §5.1: the column's category decides the outcome; the form only names it so there is no surprise.
  const akibat = target && !card.selesai && (target.kategori === "selesai" || target.kategori === "batal")
    ? (target.kategori === "selesai" ? "Kartu ditutup sebagai tuntas." : "Kartu ditutup sebagai batal.")
    : target && card.selesai && target.kategori !== "selesai" && target.kategori !== "batal"
      ? "Kartu dibuka kembali."
      : null;
  return (
    <form className="flex flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-end" onSubmit={(event) => { event.preventDefault(); if (kolom) void onMove(kolom); }}>
      <label className="flex-1 text-xs font-bold text-brand-heading">Ke kolom
        <select className="sq-admin-input mt-1" value={kolom} onChange={(event) => setKolom(event.target.value)}>
          {columns.map((column) => <option key={column.id} value={column.id}>{column.nama}{column.id === card.kolom.id ? " (sekarang)" : ""}</option>)}
        </select>
        {akibat ? <span className="mt-1 block text-xs font-normal text-muted-foreground">{akibat}</span> : null}
      </label>
      <button type="submit" className={primaryButton} disabled={!kolom}>Pindahkan</button>
    </form>
  );
}

function CopyForm({ card, onCopy }: { card: KartuDetail; onCopy: (options: Record<string, unknown>) => Promise<void> }) {
  const [judul, setJudul] = useState(`${card.judul} (salinan)`.slice(0, 200));
  const [options, setOptions] = useState({ label: true, orang: false, ceklis: true, ceklis_isi: true, lampiran: false });
  const toggles: Array<[keyof typeof options, string]> = [["label", "Label"], ["orang", "Penanggung jawab"], ["ceklis", "Ceklis"], ["ceklis_isi", "Isi butir ceklis"], ["lampiran", "Lampiran"]];
  return (
    <form className="rounded-xl border border-border p-3" onSubmit={(event) => { event.preventDefault(); void onCopy({ judul, ...options, ceklis: options.ceklis || options.ceklis_isi }); }}>
      <label className="block text-xs font-bold text-brand-heading">Judul salinan
        <input className="sq-admin-input mt-1" value={judul} maxLength={200} onChange={(event) => setJudul(event.target.value)} />
      </label>
      <fieldset className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        <legend className="mb-1 text-xs font-bold text-brand-heading">Ikut disalin</legend>
        {toggles.map(([key, label]) => (
          <label key={key} className="inline-flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={options[key]} onChange={(event) => setOptions({ ...options, [key]: event.target.checked })} /> {label}
          </label>
        ))}
      </fieldset>
      <p className="mt-2 text-xs text-muted-foreground">Komentar, riwayat, dan status selesai tidak pernah ikut disalin</p>
      <button type="submit" className={`${primaryButton} mt-3`} disabled={!judul.trim()}>Buat salinan</button>
    </form>
  );
}

function DateField({ label, value, disabled, onSave }: { label: string; value: string | null; disabled: boolean; onSave: (value: string | null) => Promise<void> }) {
  const [draft, setDraft] = useState(toWibInput(value));
  useEffect(() => setDraft(toWibInput(value)), [value]);
  const commit = () => {
    if (draft === toWibInput(value)) return;
    void onSave(fromWibInput(draft));
  };
  return (
    <div>
      <label className="block text-xs text-muted-foreground">
        {label}
        <input type="datetime-local" className="sq-admin-input mt-1 min-w-0 tabular-nums" value={draft} disabled={disabled} onChange={(event) => setDraft(event.target.value)} onBlur={commit} />
      </label>
      {!disabled && value ? <button type="button" className="mt-1 text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={() => { setDraft(""); void onSave(null); }}>Kosongkan {label.toLowerCase()}</button> : null}
    </div>
  );
}

function PeoplePicker({ selected, options, disabled, onSave, compact = false }: { selected: Orang[]; options: Orang[]; disabled: boolean; onSave: (ids: string[]) => Promise<void>; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const selectedIds = selected.map((person) => person.id);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5">
        {selected.map((person) => (
          <span key={person.id} className={`inline-flex items-center gap-1.5 rounded-full border border-border py-0.5 pl-0.5 pr-2 text-xs font-semibold ${person.aktif ? "" : "text-muted-foreground"}`}>
            <Avatar orang={person} /> {person.nama}{person.aktif ? "" : " (tidak aktif)"}
          </span>
        ))}
        {selected.length === 0 && !compact ? <span className="text-sm text-muted-foreground">Belum ada</span> : null}
        {!disabled ? <button type="button" className="text-xs font-bold text-brand-primary-deep hover:underline" onClick={() => setOpen(!open)}>{open ? "Selesai" : "Atur"}</button> : null}
      </div>
      {open ? (
        <ul className="mt-2 grid gap-1 rounded-xl border border-border p-1.5 sm:grid-cols-2">
          {options.map((person) => {
            const on = selectedIds.includes(person.id);
            return (
              <li key={person.id}>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted">
                  <input type="checkbox" checked={on} onChange={() => void onSave(on ? selectedIds.filter((id) => id !== person.id) : [...selectedIds, person.id])} />
                  {person.nama}
                </label>
              </li>
            );
          })}
          {options.length === 0 ? <li className="px-2 py-1.5 text-sm text-muted-foreground">Belum ada anggota yang bisa ditugaskan</li> : null}
        </ul>
      ) : null}
    </div>
  );
}

function DescriptionEditor({ html, members, editable, onSave }: { html: string; members: Orang[]; editable: boolean; onSave: (html: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const draft = useRef(html);
  if (!editing) {
    return (
      <div>
        <RichText html={html} empty={editable ? "Belum ada uraian. Tulis tujuan, langkah, atau bahan yang dibutuhkan" : "Belum ada uraian."} />
        {editable ? <button type="button" className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-brand-primary-deep hover:underline" onClick={() => setEditing(true)}><Pencil className="h-3.5 w-3.5" aria-hidden="true" />Ubah uraian</button> : null}
      </div>
    );
  }
  return (
    <div>
      <Composer initialHtml={html} members={members} label="Uraian kartu" placeholder="Tulis uraian. Ketik @ untuk menyebut anggota ruang." autoFocus onChange={(value) => { draft.current = value; }} />
      <div className="mt-2 flex gap-2">
        <button type="button" className={primaryButton} onClick={() => { setEditing(false); void onSave(draft.current); }}>Simpan</button>
        <button type="button" className={secondaryButton} onClick={() => setEditing(false)}>Batal</button>
      </div>
    </div>
  );
}

function Checklists({ card, members, canWork, act }: { card: KartuDetail; members: Orang[]; canWork: boolean; act: (run: () => Promise<unknown>) => Promise<void> }) {
  const [newList, setNewList] = useState("");
  return (
    <div className="space-y-4">
      {card.ceklis.map((list) => (
        <div key={list.id} className="rounded-xl border border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="font-bold text-foreground">{list.nama}</p>
            <span className="text-xs font-semibold text-muted-foreground">{list.kemajuan.selesai}/{list.kemajuan.total}</span>
            {canWork ? <button type="button" aria-label={`Hapus ceklis ${list.nama}`} className="text-muted-foreground hover:text-destructive" onClick={() => void act(() => kerjaFetch(`/ceklis/${list.id}`, { method: "DELETE" }))}><Trash2 className="h-4 w-4" aria-hidden="true" /></button> : null}
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div className="h-full bg-brand-primary" style={{ width: `${list.kemajuan.total ? (list.kemajuan.selesai / list.kemajuan.total) * 100 : 0}%` }} />
          </div>
          <ul className="mt-2 space-y-1.5">
            {list.butir.map((item) => (
              <li key={item.id} className="rounded-lg px-1 py-1 hover:bg-muted/50">
                <div className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1" aria-label={`Selesai: ${item.nama}`} checked={item.selesai} disabled={!canWork} onChange={() => void act(() => kerjaFetch(`/butir/${item.id}`, { method: "PATCH", body: { selesai: !item.selesai } }))} />
                  <div className="min-w-0 flex-1">
                    <p className={`text-sm ${item.selesai ? "text-muted-foreground line-through" : ""}`}>{item.nama}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {item.tenggatPada ? <span>Tenggat {formatTanggal(item.tenggatPada)}</span> : null}
                      {item.lampiran.map((file) => <a key={file.id} href={lampiranUrl(file.id)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-brand-primary-deep hover:underline"><Paperclip className="h-3 w-3" aria-hidden="true" />{file.nama}</a>)}
                    </div>
                    <ItemDetails item={item} members={members} canWork={canWork} act={act} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {canWork ? <AddLine label="Tambah butir" placeholder="Butir baru" onAdd={(nama) => act(() => kerjaFetch(`/ceklis/${list.id}/butir`, { method: "POST", body: { nama } }))} /> : null}
        </div>
      ))}
      {card.ceklis.length === 0 && !canWork ? <p className="text-sm text-muted-foreground">Belum ada ceklis</p> : null}
      {canWork ? (
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (newList.trim()) { void act(() => kerjaFetch(`/kartu/${card.id}/ceklis`, { method: "POST", body: { nama: newList.trim() } })); setNewList(""); } }}>
          <input className="sq-admin-input" placeholder="Nama ceklis baru, misalnya Persiapan" aria-label="Nama ceklis baru" value={newList} maxLength={120} onChange={(event) => setNewList(event.target.value)} />
          <button type="submit" className={secondaryButton} disabled={!newList.trim()}>Tambah ceklis</button>
        </form>
      ) : null}
    </div>
  );
}

function ItemDetails({ item, members, canWork, act }: { item: KartuDetail["ceklis"][number]["butir"][number]; members: Orang[]; canWork: boolean; act: (run: () => Promise<unknown>) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <div className="mt-1">
      <div className="flex flex-wrap items-center gap-1.5">
        {item.orang.map((person) => <span key={person.id} className="inline-flex items-center gap-1 text-xs"><Avatar orang={person} />{person.nama}</span>)}
        {canWork ? <button type="button" className="text-xs font-bold text-brand-primary-deep hover:underline" onClick={() => setOpen(!open)}>{open ? "Tutup" : "Rincian"}</button> : null}
      </div>
      {open ? (
        <div className="mt-2 space-y-2 rounded-lg border border-border p-2">
          <DateField label="Tenggat butir" value={item.tenggatPada} disabled={!canWork} onSave={(value) => act(() => kerjaFetch(`/butir/${item.id}`, { method: "PATCH", body: { tenggat_pada: value } }))} />
          <PeoplePicker compact selected={item.orang} options={members} disabled={!canWork} onSave={(ids) => act(() => kerjaFetch(`/butir/${item.id}`, { method: "PATCH", body: { orang: ids } }))} />
          <div className="flex flex-wrap gap-2">
            <input ref={fileRef} type="file" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void act(() => kerjaUpload(`/butir/${item.id}/lampiran`, file)); event.target.value = ""; }} />
            <button type="button" className={secondaryButton} onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4" aria-hidden="true" />Lampirkan</button>
            <button type="button" className={dangerButton} onClick={() => void act(() => kerjaFetch(`/butir/${item.id}`, { method: "DELETE" }))}><Trash2 className="h-4 w-4" aria-hidden="true" />Hapus butir</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function AddLine({ label, placeholder, onAdd }: { label: string; placeholder: string; onAdd: (value: string) => Promise<void> }) {
  const [value, setValue] = useState("");
  return (
    <form className="mt-2 flex gap-2" onSubmit={(event) => { event.preventDefault(); if (value.trim()) { void onAdd(value.trim()); setValue(""); } }}>
      <input className="sq-admin-input" placeholder={placeholder} aria-label={label} value={value} maxLength={300} onChange={(event) => setValue(event.target.value)} />
      <button type="submit" className={secondaryButton} disabled={!value.trim()}>Tambah</button>
    </form>
  );
}

export function Attachments({ items, canWork, canDeleteAll, uploadPath, act, setError, pengajuNama }: { items: Lampiran[]; canWork: boolean; canDeleteAll: boolean; uploadPath: string; act: (run: () => Promise<unknown>) => Promise<void>; setError: (message: string | null) => void; pengajuNama?: string }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const viewerId = useViewerId();
  return (
    <div>
      {items.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada lampiran</p> : null}
      <ul className="space-y-1.5">
        {items.map((file) => (
          <li key={file.id} className="flex items-center gap-2 rounded-lg border border-border px-2.5 py-2">
            <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              {file.diArsip ? <span className="block truncate text-sm font-semibold">{file.nama}</span> : <a href={lampiranUrl(file.id)} target="_blank" rel="noreferrer" className="block truncate text-sm font-semibold text-brand-primary-deep hover:underline">{file.nama}</a>}
              <span className="block text-xs text-muted-foreground">{ukuranBerkas(file.ukuran)} · {file.diunggahOleh.nama} · {formatTanggal(file.diunggahPada)}{file.diArsip ? " · di arsip" : ""}</span>
              {/* §7.4: a member must be able to see which files the requester already has. */}
              {pengajuNama && file.untukPengaju ? (
                <span className="mt-0.5 inline-flex rounded-full bg-cat-task-soft px-2 py-0.5 text-[11px] font-medium text-cat-task">Terlihat {pengajuNama}</span>
              ) : null}
            </div>
            {canWork && pengajuNama ? (
              <button
                type="button"
                className="text-xs font-bold text-brand-primary-deep hover:underline"
                onClick={() => void act(() => kerjaFetch(`/lampiran/${file.id}/untuk-pengaju`, { method: "POST", body: { untukPengaju: !file.untukPengaju } }))}
              >
                {file.untukPengaju ? "Sembunyikan" : "Bagikan ke pengaju"}
              </button>
            ) : null}
            {!file.diArsip ? <a href={lampiranUrl(file.id, true)} className="text-xs font-bold text-brand-primary-deep hover:underline">Unduh</a> : null}
            <TombolApresiasi jenis="lampiran" id={file.id} nilai={file.apresiasi} untuk={file.diunggahOleh.nama} ringkas />
            {canWork && (canDeleteAll || file.diunggahOleh.id === viewerId) ? <button type="button" aria-label={`Hapus ${file.nama}`} className="text-muted-foreground hover:text-destructive" onClick={() => void act(() => kerjaFetch(`/lampiran/${file.id}`, { method: "DELETE" }))}><Trash2 className="h-4 w-4" aria-hidden="true" /></button> : null}
          </li>
        ))}
      </ul>
      {canWork ? (
        <>
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              if (file.size > 25 * 1024 * 1024) {
                setError("Lampiran melebihi batas 25 MB.");
                return;
              }
              setBusy(true);
              void act(() => kerjaUpload(uploadPath, file)).finally(() => setBusy(false));
            }}
          />
          <button type="button" className={`${secondaryButton} mt-2`} disabled={busy} onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4" aria-hidden="true" />{busy ? "Mengunggah…" : "Unggah lampiran"}</button>
          <p className="mt-1 text-xs text-muted-foreground">PDF, gambar, dokumen Office, teks, atau zip; paling besar 25 MB</p>
        </>
      ) : null}
    </div>
  );
}

function Comments({ card, members, canWork, act }: { card: KartuDetail; members: Orang[]; canWork: boolean; act: (run: () => Promise<unknown>) => Promise<void> }) {
  const [composerKey, setComposerKey] = useState(0);
  const draft = useRef("");
  const [hasText, setHasText] = useState(false);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  // Defaults to the internal lane. A member who forgets to choose must not publish to a requester.
  const [untukPengaju, setUntukPengaju] = useState(false);
  const send = (induk?: string) => {
    const isi = draft.current;
    draft.current = "";
    setHasText(false);
    setComposerKey((key) => key + 1);
    setReplyTo(null);
    // KERJA-IMPL-003 D-6: a reply inherits its parent's lane and the API refuses a mismatch, so
    // the lane is sent from the parent, never from the toggle, when replying.
    const lane = induk ? laneOf(induk) : untukPengaju;
    return act(() => kerjaFetch(`/kartu/${card.id}/komentar`, { method: "POST", body: { isi, untuk_pengaju: lane, ...(induk ? { induk_id: induk } : {}) } }));
  };
  function laneOf(komentarId: string): boolean {
    return card.komentar.find((row) => row.id === komentarId)?.untukPengaju ?? false;
  }
  return (
    <div className="space-y-3">
      {card.komentar.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada komentar. Diskusi tentang kartu ini ditulis di sini, bukan di grup WhatsApp</p> : null}
      {card.komentar.map((comment) => (
        <div key={comment.id}>
          <CommentItem comment={comment} card={card} members={members} canWork={canWork} act={act} />
          <div className="ml-8 mt-2 space-y-2 border-l-2 border-border pl-3">
            {comment.balasan.map((reply) => <CommentItem key={reply.id} comment={reply} card={card} members={members} canWork={canWork} act={act} />)}
            {canWork && !comment.dihapus ? (
              replyTo === comment.id ? (
                <div>
                  <Composer key={`reply-${composerKey}`} members={members} label="Balasan" placeholder="Tulis balasan" autoFocus onChange={(html, text) => { draft.current = html; setHasText(text.length > 0); }} />
                  <div className="mt-2 flex gap-2">
                    <button type="button" className={primaryButton} disabled={!hasText} onClick={() => void send(comment.id)}>Balas</button>
                    <button type="button" className={secondaryButton} onClick={() => setReplyTo(null)}>Batal</button>
                  </div>
                </div>
              ) : <button type="button" className="text-xs font-bold text-brand-primary-deep hover:underline" onClick={() => { draft.current = ""; setHasText(false); setReplyTo(comment.id); }}>Balas</button>
            ) : null}
          </div>
        </div>
      ))}
      {canWork && replyTo === null ? (
        <div>
          <Composer key={`new-${composerKey}`} members={members} label="Komentar baru" placeholder="Tulis komentar. Ketik @ untuk menyebut anggota ruang." onChange={(html, text) => { draft.current = html; setHasText(text.length > 0); }} />
          {card.pengaju ? (
            <fieldset className="mt-2 rounded-lg border border-border p-3">
              <legend className="px-1 text-xs font-medium text-muted-foreground">Siapa yang membaca</legend>
              <label className="flex items-center gap-2 text-sm">
                <input type="radio" name="jalur" checked={!untukPengaju} onChange={() => setUntukPengaju(false)} />
                Hanya anggota ruang ini
              </label>
              <label className="mt-1 flex items-center gap-2 text-sm">
                <input type="radio" name="jalur" checked={untukPengaju} onChange={() => setUntukPengaju(true)} />
                <span>Juga <strong>{card.pengaju.nama}</strong>, yang mengajukan</span>
              </label>
            </fieldset>
          ) : null}
          <button type="button" className={`${primaryButton} mt-2`} disabled={!hasText} onClick={() => void send()}>
            {untukPengaju && card.pengaju ? `Kirim ke ${card.pengaju.nama}` : "Kirim komentar"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function CommentItem({ comment, card, members, canWork, act }: { comment: KartuDetail["komentar"][number] | KartuDetail["komentar"][number]["balasan"][number]; card: KartuDetail; members: Orang[]; canWork: boolean; act: (run: () => Promise<unknown>) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const draft = useRef(comment.isi);
  if (comment.dihapus) return <p className="text-sm text-muted-foreground">Komentar dihapus</p>;
  return (
    <div className={`flex gap-2.5 ${comment.untukPengaju ? "rounded-lg border-l-2 border-cat-task bg-cat-task-soft/40 py-2 pl-2 pr-1" : ""}`}>
      <Avatar orang={comment.penulis} size="md" />
      <div className="min-w-0 flex-1">
        <p className="text-xs"><span className="font-bold text-foreground">{comment.penulis.nama}</span> <span className="text-muted-foreground">· {formatTanggal(comment.dibuatPada)}{comment.disuntingPada ? " · disunting" : ""}</span></p>
        {/* §11: the lane must be unmistakable at a glance, because D-6 makes it permanent. */}
        {comment.untukPengaju ? (
          <p className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-cat-task-soft px-2 py-0.5 text-[11px] font-medium text-cat-task">
            Terbaca {card.pengaju?.nama ?? "pengaju"}
          </p>
        ) : null}
        {editing ? (
          <div className="mt-1">
            <Composer initialHtml={comment.isi} members={members} label="Sunting komentar" placeholder="" autoFocus onChange={(html) => { draft.current = html; }} />
            <div className="mt-2 flex gap-2">
              <button type="button" className={primaryButton} onClick={() => { setEditing(false); void act(() => kerjaFetch(`/komentar/${comment.id}`, { method: "PATCH", body: { isi: draft.current } })); }}>Simpan</button>
              <button type="button" className={secondaryButton} onClick={() => setEditing(false)}>Batal</button>
            </div>
          </div>
        ) : <div className="mt-0.5"><RichText html={comment.isi} /></div>}
        {!editing ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-bold">
            <TombolApresiasi jenis="komentar" id={comment.id} nilai={comment.apresiasi} untuk={comment.penulis.nama} />
            {canWork && comment.milikSaya ? <button type="button" className="text-brand-primary-deep hover:underline" onClick={() => setEditing(true)}>Sunting</button> : null}
            {canWork && (comment.milikSaya || card.ruang.peranSaya === "pj") ? <button type="button" className="text-destructive hover:underline" onClick={() => void act(() => kerjaFetch(`/komentar/${comment.id}`, { method: "DELETE" }))}>Hapus</button> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function HistoryList({ items }: { items: KartuDetail["riwayat"] }) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <button type="button" className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-heading" aria-expanded={open} onClick={() => setOpen(!open)}>
        <History className="h-4 w-4" aria-hidden="true" /> Riwayat kartu ({items.length})
      </button>
      {open ? (
        <ol className="mt-2 space-y-1.5 border-l-2 border-border pl-3">
          {items.map((item, index) => (
            <li key={`${item.pada}-${index}`} className="text-sm">
              <span className="font-semibold">{item.aktor.nama}</span> {RIWAYAT[item.aksi] ?? item.aksi}
              {describeChange(item) ? <span className="text-muted-foreground"> {describeChange(item)}</span> : null}
              <span className="block text-xs text-muted-foreground">{formatTanggal(item.pada)}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

function describeChange(item: KartuDetail["riwayat"][number]): string {
  const baru = item.baru ?? {};
  const lama = item.lama ?? {};
  if (item.aksi === "pindah_kolom") return `ke ${String(baru.kolom ?? "")}`;
  if (item.aksi === "tambah_orang") {
    // KERJA-IMPL-005 §5: a card from a paket says why it went to this person.
    const orang = String(baru.orang ?? "");
    if (baru.pemilik === true) return `${orang}, yang menjalankan paket, karena ${ALASAN_LABEL[String(baru.alasan)] ?? "tidak ada yang cocok"}`;
    if (typeof baru.penugasan === "string") return `${orang} sebagai ${(PERAN_LABEL[baru.penugasan as PeranJenis] ?? "").toLowerCase()}`;
    return orang;
  }
  if (item.aksi === "dibuat" && typeof baru.tanpa_penanggung_jawab === "string") {
    return `tanpa penanggung jawab karena ${ALASAN_LABEL[baru.tanpa_penanggung_jawab] ?? "tidak ada yang cocok"}`;
  }
  if (item.aksi === "lepas_orang") return String(lama.orang ?? "");
  if (item.aksi === "ditutup") return `sebagai ${JENIS_SELESAI[baru.jenis as JenisSelesai] ?? ""}`.toLowerCase();
  if (item.aksi === "ubah_tenggat") return `menjadi ${formatTanggal((baru.tenggat_pada as string | null) ?? null)}`;
  if (item.aksi === "ubah_mulai") return `menjadi ${formatTanggal((baru.mulai_pada as string | null) ?? null)}`;
  if (item.aksi === "ubah_judul") return `menjadi "${String(baru.judul ?? "")}"`;
  if (item.aksi === "ubah_kegiatan") return baru.kegiatan ? `menjadi ${String(baru.kegiatan)}` : `dari ${String(lama.kegiatan ?? "")} menjadi tanpa kegiatan`;
  return "";
}
