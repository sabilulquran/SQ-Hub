import { ArrowLeft, Search } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { CardDialog, CardLink } from "@/kerja/CardDialog";
import { errorMessage, kerjaFetch, type KartuRingkas, type Lampiran, type RuangDetail } from "@/kerja/api";
import { formatTanggal, JENIS_SELESAI, ukuranBerkas } from "@/kerja/format";
import { Attachments } from "@/kerja/KartuPanel";
import { CardCounters } from "@/kerja/TugasPage";
import { AvatarStack, ErrorNote, LabelChip, Link, PageHeader, StateCard, useLoad } from "@/kerja/ui";

function RoomFrame({ ruangId, title, children }: { ruangId: string; title: string; children: (room: RuangDetail) => ReactNode }) {
  const { state } = useLoad<RuangDetail>(() => kerjaFetch<RuangDetail>(`/ruang/${ruangId}`), ruangId);
  if (state.status === "loading") return <StateCard kind="loading" title="Memuat ruang" />;
  if (state.status === "error") {
    return <StateCard kind="error" title={state.code === "tidak_ditemukan" ? "Ruang tidak ditemukan" : "Ruang belum dapat dimuat"} body={state.code === "tidak_ditemukan" ? "Ruang ini tidak ada atau Anda bukan anggotanya." : state.message} />;
  }
  const room = state.data;
  return (
    <>
      <PageHeader
        eyebrow={<Link href={room.papan[0] ? `/papan/${room.papan[0].id}` : "/ruang"} className="inline-flex items-center gap-1 hover:underline"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />{room.nama}</Link>}
        title={title}
      />
      {children(room)}
    </>
  );
}

export function CardRows({ items, empty, ruang = false }: { items: KartuRingkas[]; empty: string; /** §23.3: name the room too when the rows can come from more than one. */ ruang?: boolean }) {
  if (items.length === 0) return <p className="rounded-xl bg-muted px-3 py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <>
    <ul className="space-y-2">
      {items.map((card) => (
        <li key={card.id}>
          <CardLink kartuId={card.id} className="block rounded-2xl border border-border/70 bg-surface-raised p-3 hover:border-brand-primary/50">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-muted-foreground">{ruang ? `${card.ruangNama} · ` : ""}{card.papanNama} · {card.kolomNama}</p>
                <p className="font-semibold text-foreground">{card.judul}</p>
              </div>
              <AvatarStack people={card.orang} />
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
              {card.selesaiJenis ? <span className="rounded-md bg-success-soft px-1.5 py-0.5 font-bold text-success-ink">{JENIS_SELESAI[card.selesaiJenis]}</span> : null}
              {card.tenggatPada ? <span className="text-muted-foreground">Tenggat {formatTanggal(card.tenggatPada)}</span> : null}
              {card.label.map((label) => <LabelChip key={label.id} label={label} />)}
              <CardCounters ceklis={card.ceklis} komentar={card.komentar} lampiran={card.lampiran} />
            </div>
          </CardLink>
        </li>
      ))}
    </ul>
    <CardDialog />
    </>
  );
}

/**
 * KERJA-IMPL-002 §23: the same search over one room or over every room the reader follows. The
 * scope button appears only when the switch of §11 is on, so the screen never offers a search the
 * server will refuse.
 */
export function CariPage({ ruangId }: { ruangId: string }) {
  const [form, setForm] = useState({ q: "", status: "semua", orang: "", label: "", arsip: "false", tenggat_dari: "", tenggat_sampai: "" });
  const [lingkup, setLingkup] = useState<"ruang" | "semua">("ruang");
  type Penyaring = typeof form;
  const [hasil, setHasil] = useState<{ items: KartuRingkas[]; berikutnya: string | null; lingkup: "ruang" | "semua"; penyaring: Penyaring } | null>(null);
  const [memuat, setMemuat] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const lingkupTersedia = useLoad<{ lintas: boolean }>(() => kerjaFetch("/cari/lingkup"), "cari-lingkup");
  const lintasBoleh = lingkupTersedia.state.status === "ready" && lingkupTersedia.state.data.lintas;

  // Muat lagi continues the search that is on screen, so it carries that search's scope and
  // filters — not whatever the form says now, which the reader may have changed without pressing
  // Cari. The counter drops any answer a newer search has overtaken, so two quick submissions, or
  // a Muat lagi still in flight when a new search is made, never mix their results.
  const urutan = useRef(0);
  async function cari(kursor?: string) {
    const lanjutan = Boolean(kursor) && hasil !== null;
    const scope = lanjutan ? hasil!.lingkup : lingkup;
    const penyaring = lanjutan ? hasil!.penyaring : form;
    const params = new URLSearchParams(
      // §23.3: the person filter is a room's member list, so it does not travel across rooms.
      Object.entries(penyaring).filter(([key, value]) => value !== "" && !(scope === "semua" && key === "orang")),
    );
    if (kursor) params.set("kursor", kursor);
    const seq = (urutan.current += 1);
    setMemuat(true);
    setGalat(null);
    try {
      const path = scope === "semua" ? `/cari?${params}` : `/ruang/${ruangId}/cari?${params}`;
      const body = await kerjaFetch<{ items: KartuRingkas[]; berikutnya: string | null }>(path);
      if (urutan.current !== seq) return;
      setHasil((prev) => (lanjutan && prev
        ? { items: [...prev.items, ...body.items], berikutnya: body.berikutnya, lingkup: scope, penyaring }
        : { items: body.items, berikutnya: body.berikutnya, lingkup: scope, penyaring }));
    } catch (failure) {
      if (urutan.current !== seq) return;
      setGalat(errorMessage(failure, "Pencarian gagal."));
    } finally {
      if (urutan.current === seq) setMemuat(false);
    }
  }

  return (
    <RoomFrame ruangId={ruangId} title="Cari kartu">
      {(room) => (
        <>
          <form className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(event) => { event.preventDefault(); void cari(); }}>
            <label className="sm:col-span-2 lg:col-span-4">
              <span className="sr-only">Kata kunci</span>
              <span className="flex gap-2">
                <input className="sq-admin-input" type="search" placeholder="Judul, uraian, atau isi komentar" value={form.q} maxLength={200} onChange={(event) => setForm({ ...form, q: event.target.value })} />
                <button type="submit" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground"><Search className="h-4 w-4" aria-hidden="true" />Cari</button>
              </span>
            </label>
            {lintasBoleh ? (
              <div role="group" aria-label="Lingkup pencarian" className="inline-flex rounded-xl bg-muted p-0.5 sm:col-span-2 lg:col-span-4">
                <button type="button" aria-pressed={lingkup === "ruang"} className={lingkupTombol(lingkup === "ruang")} onClick={() => setLingkup("ruang")}>Ruang ini</button>
                <button type="button" aria-pressed={lingkup === "semua"} className={lingkupTombol(lingkup === "semua")} onClick={() => setLingkup("semua")}>Semua ruang saya</button>
              </div>
            ) : null}
            <select aria-label="Status" className="sq-admin-input" value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>
              <option value="semua">Semua status</option><option value="terbuka">Belum selesai</option>
              {Object.entries(JENIS_SELESAI).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            {lingkup === "ruang" ? (
              <select aria-label="Penanggung jawab" className="sq-admin-input" value={form.orang} onChange={(event) => setForm({ ...form, orang: event.target.value })}>
                <option value="">Semua orang</option>
                {room.anggota.filter((member) => member.peran !== "peninjau").map((member) => <option key={member.id} value={member.id}>{member.nama}</option>)}
              </select>
            ) : null}
            <label className="text-xs font-bold text-brand-heading">Tenggat dari<input type="date" className="sq-admin-input mt-1" value={form.tenggat_dari} onChange={(event) => setForm({ ...form, tenggat_dari: event.target.value })} /></label>
            <label className="text-xs font-bold text-brand-heading">sampai<input type="date" className="sq-admin-input mt-1" value={form.tenggat_sampai} onChange={(event) => setForm({ ...form, tenggat_sampai: event.target.value })} /></label>
            <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" checked={form.arsip === "true"} onChange={(event) => setForm({ ...form, arsip: event.target.checked ? "true" : "false" })} /> Termasuk kartu arsip</label>
          </form>
          <ErrorNote message={galat} />
          {!hasil && !memuat ? (
            <p className="text-sm text-muted-foreground">
              {lingkup === "semua" ? "Pencarian di seluruh ruang yang Anda ikuti." : "Pencarian hanya di ruang ini."} Ketik kata kunci atau pilih penyaring, lalu tekan Cari.
            </p>
          ) : null}
          {memuat && !hasil ? <StateCard kind="loading" title="Mencari" /> : null}
          {hasil ? (
            <>
              <CardRows
                items={hasil.items}
                ruang={hasil.lingkup === "semua"}
                empty={hasil.lingkup === "semua" ? "Tidak ada kartu yang cocok di ruang yang Anda ikuti." : "Tidak ada kartu yang cocok di ruang ini."}
              />
              {hasil.berikutnya ? (
                <button type="button" disabled={memuat} className="mt-3 min-h-11 w-full rounded-xl border border-border bg-surface-raised px-4 text-sm font-semibold text-brand-primary-deep disabled:opacity-60" onClick={() => void cari(hasil.berikutnya ?? undefined)}>
                  {memuat ? "Memuat…" : "Muat lagi"}
                </button>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </RoomFrame>
  );
}

function lingkupTombol(active: boolean): string {
  return `min-h-11 rounded-[10px] px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "bg-surface-raised text-brand-primary-deep shadow-[0_1px_2px_rgba(0,0,0,0.06)]" : "text-muted-foreground hover:text-foreground"}`;
}

/** §8 Berkas ruang: files that belong to the room rather than one card, with the quota. */
export function BerkasPage({ ruangId }: { ruangId: string }) {
  const files = useLoad<{ items: Lampiran[]; kuota: { terpakai: number; batas: number } }>(() => kerjaFetch(`/ruang/${ruangId}/berkas`), ruangId);
  const [error, setError] = useState<string | null>(null);
  return (
    <RoomFrame ruangId={ruangId} title="Berkas ruang">
      {(room) => {
        if (files.state.status !== "ready") return files.state.status === "error" ? <StateCard kind="error" title="Berkas belum dapat dimuat" body={files.state.message} /> : <StateCard kind="loading" title="Memuat berkas" />;
        const { items, kuota } = files.state.data;
        const canWork = room.peranSaya !== "peninjau" && room.status === "aktif";
        const percent = Math.min(100, Math.round((kuota.terpakai / kuota.batas) * 100));
        return (
          <>
            <div className="mb-4 rounded-2xl border border-border/70 bg-surface-raised p-4">
              <p className="text-sm font-semibold">Kuota lampiran ruang: {ukuranBerkas(kuota.terpakai)} dari {ukuranBerkas(kuota.batas)}</p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className={`h-full ${percent > 90 ? "bg-destructive" : "bg-brand-primary"}`} style={{ width: `${percent}%` }} /></div>
              <p className="mt-1 text-xs text-muted-foreground">Termasuk lampiran semua kartu di ruang ini, dan lampiran yang baru dihapus sampai dibersihkan esok hari.</p>
            </div>
            <ErrorNote message={error} />
            <Attachments items={items} canWork={canWork} canDeleteAll={room.peranSaya === "pj"} uploadPath={`/ruang/${ruangId}/lampiran`} act={async (run) => { setError(null); try { await run(); await files.reload(); } catch (failure) { setError(failure instanceof Error ? failure.message : "Gagal."); } }} setError={setError} />
          </>
        );
      }}
    </RoomFrame>
  );
}

/** §8 Arsip ruang: archived cards; each opens read-only and can be restored by pj or anggota. */
export function ArsipPage({ ruangId }: { ruangId: string }) {
  const cards = useLoad<{ items: KartuRingkas[] }>(() => kerjaFetch(`/ruang/${ruangId}/arsip`), ruangId);
  return (
    <RoomFrame ruangId={ruangId} title="Arsip ruang">
      {() => cards.state.status === "ready"
        ? <CardRows items={cards.state.data.items} empty="Belum ada kartu yang diarsipkan." />
        : cards.state.status === "error" ? <StateCard kind="error" title="Arsip belum dapat dimuat" body={cards.state.message} /> : <StateCard kind="loading" title="Memuat arsip" />}
    </RoomFrame>
  );
}
