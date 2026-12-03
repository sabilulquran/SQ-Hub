import { ArrowLeft, Search } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { useListQuery, type ListQueryOptions } from "@/components/useListQuery";

import { CardDialog, CardLink } from "@/kerja/CardDialog";
import { KERJA_MAX_PAGE, KERJA_PAGE_SIZE, kerjaFetch, type KartuRingkas, type Lampiran, type RuangDetail } from "@/kerja/api";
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

export function CardRows({ items, empty }: { items: KartuRingkas[]; empty: string }) {
  if (items.length === 0) return <p className="rounded-xl bg-muted px-3 py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <>
    <ul className="space-y-2">
      {items.map((card) => (
        <li key={card.id}>
          <CardLink kartuId={card.id} className="block rounded-2xl border border-border/70 bg-surface-raised p-3 hover:border-brand-primary/50">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-muted-foreground">{card.papanNama} · {card.kolomNama}</p>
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
 * Cari, Arsip and Tugas Saya page through the server (limit/offset, `page.hasMore`; audit 2026-12-03) instead
 * of stopping silently at 100/200/300 cards. The server sends no total, so the range reads "Kartu 51–100".
 */
// The page size and deepest page live in api.ts: TugasPage needs them at module load, and it and this file
// import each other.
export { KERJA_MAX_PAGE, KERJA_PAGE_SIZE };

export interface KerjaPageInfo {
  offset: number;
  limit: number;
  hasMore: boolean;
}

interface PagedCards {
  items: KartuRingkas[];
  page?: KerjaPageInfo;
}

export function kerjaPageQuery(page: number): string {
  return `limit=${KERJA_PAGE_SIZE}&offset=${(page - 1) * KERJA_PAGE_SIZE}`;
}

/** "Kartu 51–100", or null when the page is empty. */
export function kerjaRangeText(page: number, shown: number): string | null {
  if (shown === 0) return null;
  const first = (page - 1) * KERJA_PAGE_SIZE + 1;
  return `Kartu ${first}–${first + shown - 1}`;
}

/** An empty page past the first (old link, cards restored meanwhile) goes back to page 1; there is no total to aim at. */
export function kerjaPageClamp(page: number, shown: number): number | null {
  return page > 1 && shown === 0 ? 1 : null;
}

/**
 * kerjaPageClamp, but only for data loaded for the page now asked (`dataKey === key`): for one render after
 * a page or filter change the previous page's data is still shown, and it must not move the new page.
 */
export function kerjaFreshPageClamp(page: number, shown: number | null, dataKey: string | null, key: string): number | null {
  return shown !== null && dataKey === key ? kerjaPageClamp(page, shown) : null;
}

export function PageNav({ label, page, shown, hasMore, onPage }: { label: string; page: number; shown: number; hasMore: boolean; onPage: (page: number) => void }) {
  if (page <= 1 && !hasMore) return null;
  const range = kerjaRangeText(page, shown);
  const button = "inline-flex min-h-11 items-center rounded-xl border border-border bg-surface-raised px-4 text-sm font-bold text-brand-primary-deep disabled:opacity-50";
  return (
    <nav aria-label={label} className="mt-4 flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground" aria-live="polite">{range ?? `Halaman ${page}`}</p>
      <span className="flex gap-2">
        <button type="button" className={button} disabled={page <= 1} onClick={() => onPage(page - 1)}>Sebelumnya</button>
        <button type="button" className={button} disabled={!hasMore} onClick={() => onPage(page + 1)}>Berikutnya</button>
      </span>
    </nav>
  );
}

/** Search filters and page in the URL, so Back from an opened card or a reload shows the same results. */
const CARI_DEFAULTS = { dicari: "", q: "", status: "semua", orang: "", label: "", arsip: "false", tenggat_dari: "", tenggat_sampai: "", page: 1 };
const CARI_QUERY: ListQueryOptions<typeof CARI_DEFAULTS> = {
  params: { page: "halaman" },
  maxPage: KERJA_MAX_PAGE,
  allowed: { dicari: ["1"], status: ["semua", "terbuka", ...Object.keys(JENIS_SELESAI)], arsip: ["true", "false"] },
};
type CariForm = Omit<typeof CARI_DEFAULTS, "dicari" | "page">;

export function cariApiQuery(list: typeof CARI_DEFAULTS): string {
  const filters: Array<[string, string]> = (["q", "status", "orang", "label", "arsip", "tenggat_dari", "tenggat_sampai"] as const)
    .map((key): [string, string] => [key, list[key]])
    .filter(([, value]) => value !== "");
  return `${new URLSearchParams(filters).toString()}&${kerjaPageQuery(list.page)}`;
}

/** §6.6: search inside one room, with its filters. */
export function CariPage({ ruangId }: { ruangId: string }) {
  const [list, setList] = useListQuery(CARI_DEFAULTS, CARI_QUERY);
  const fromList = (value: typeof CARI_DEFAULTS): CariForm => ({ q: value.q, status: value.status, orang: value.orang, label: value.label, arsip: value.arsip, tenggat_dari: value.tenggat_dari, tenggat_sampai: value.tenggat_sampai });
  const [form, setForm] = useState<CariForm>(() => fromList(list));
  const submitted = list.dicari === "1";
  const query = submitted ? cariApiQuery(list) : "";
  // Back/Forward onto another search: the form follows the URL.
  useEffect(() => {
    setForm(fromList(list));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.q, list.status, list.orang, list.label, list.arsip, list.tenggat_dari, list.tenggat_sampai]);
  const loadKey = `${ruangId}?${query}`;
  const results = useLoad<PagedCards | null>(() => (submitted ? kerjaFetch(`/ruang/${ruangId}/cari?${query}`) : Promise.resolve(null)), loadKey);
  const data = results.state.status === "ready" ? results.state.data : null;
  const clamp = kerjaFreshPageClamp(list.page, data ? data.items.length : null, results.dataKey, loadKey);
  useEffect(() => {
    if (clamp !== null) setList({ ...list, page: clamp });
  }, [clamp, list, setList]);
  return (
    <RoomFrame ruangId={ruangId} title="Cari kartu">
      {(room) => (
        <>
          <form className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(event) => { event.preventDefault(); setList({ ...form, dicari: "1", page: 1 }); }}>
            <label className="sm:col-span-2 lg:col-span-4">
              <span className="sr-only">Kata kunci</span>
              <span className="flex gap-2">
                <input className="sq-admin-input" type="search" placeholder="Judul, uraian, atau isi komentar" value={form.q} maxLength={200} onChange={(event) => setForm({ ...form, q: event.target.value })} />
                <button type="submit" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand-primary px-4 text-sm font-bold text-brand-foreground"><Search className="h-4 w-4" aria-hidden="true" />Cari</button>
              </span>
            </label>
            <select aria-label="Status" className="sq-admin-input" value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>
              <option value="semua">Semua status</option><option value="terbuka">Belum selesai</option>
              {Object.entries(JENIS_SELESAI).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <select aria-label="Penanggung jawab" className="sq-admin-input" value={form.orang} onChange={(event) => setForm({ ...form, orang: event.target.value })}>
              <option value="">Semua orang</option>
              {room.anggota.filter((member) => member.peran !== "peninjau").map((member) => <option key={member.id} value={member.id}>{member.nama}</option>)}
            </select>
            <label className="text-xs font-bold text-brand-heading">Tenggat dari<input type="date" className="sq-admin-input mt-1" value={form.tenggat_dari} onChange={(event) => setForm({ ...form, tenggat_dari: event.target.value })} /></label>
            <label className="text-xs font-bold text-brand-heading">sampai<input type="date" className="sq-admin-input mt-1" value={form.tenggat_sampai} onChange={(event) => setForm({ ...form, tenggat_sampai: event.target.value })} /></label>
            <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" checked={form.arsip === "true"} onChange={(event) => setForm({ ...form, arsip: event.target.checked ? "true" : "false" })} /> Termasuk kartu arsip</label>
          </form>
          {!submitted ? <p className="text-sm text-muted-foreground">Pencarian hanya di ruang ini. Ketik kata kunci atau pilih penyaring, lalu tekan Cari.</p> : null}
          {results.state.status === "loading" && submitted ? <StateCard kind="loading" title="Mencari" /> : null}
          {results.state.status === "error" ? <StateCard kind="error" title="Pencarian gagal" body={results.state.message} /> : null}
          {data ? (
            <>
              <CardRows items={data.items} empty="Tidak ada kartu yang cocok di ruang ini." />
              <PageNav label="Halaman hasil pencarian" page={list.page} shown={data.items.length} hasMore={data.page?.hasMore ?? false} onPage={(page) => setList({ ...list, page })} />
            </>
          ) : null}
        </>
      )}
    </RoomFrame>
  );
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
const ARSIP_DEFAULTS = { page: 1 };
const ARSIP_QUERY: ListQueryOptions<typeof ARSIP_DEFAULTS> = { params: { page: "halaman" }, maxPage: KERJA_MAX_PAGE };

export function ArsipPage({ ruangId }: { ruangId: string }) {
  const [list, setList] = useListQuery(ARSIP_DEFAULTS, ARSIP_QUERY);
  const loadKey = `${ruangId}?${list.page}`;
  const cards = useLoad<PagedCards>(() => kerjaFetch(`/ruang/${ruangId}/arsip?${kerjaPageQuery(list.page)}`), loadKey);
  const data = cards.state.status === "ready" ? cards.state.data : null;
  const clamp = kerjaFreshPageClamp(list.page, data ? data.items.length : null, cards.dataKey, loadKey);
  useEffect(() => {
    if (clamp !== null) setList({ page: clamp });
  }, [clamp, setList]);
  return (
    <RoomFrame ruangId={ruangId} title="Arsip ruang">
      {() => data
        ? (
          <>
            <CardRows items={data.items} empty="Belum ada kartu yang diarsipkan." />
            <PageNav label="Halaman arsip" page={list.page} shown={data.items.length} hasMore={data.page?.hasMore ?? false} onPage={(page) => setList({ page })} />
          </>
        )
        : cards.state.status === "error" ? <StateCard kind="error" title="Arsip belum dapat dimuat" body={cards.state.message} /> : <StateCard kind="loading" title="Memuat arsip" />}
    </RoomFrame>
  );
}
