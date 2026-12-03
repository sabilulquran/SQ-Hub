import { useRef, useState } from "react";

import { useListQuery, type ListQueryOptions } from "@/components/useListQuery";
import {
  errorMessage, formatTanggal, sekretariatFetch,
  type Jenis, type RegisterItem, type SekretariatContext,
} from "@/sekretariat/api";
import { Pager } from "@/sekretariat/KotakPages";
import { ErrorNote, PageHeader, Panel, ReasonDialog, secondaryButton, StateCard, StatusBadge, useLoad } from "@/sekretariat/ui";

interface SaringBuku {
  halaman: number;
  jenis: string;
  tahun: string;
  status: string;
}

/** Page and filters in the URL (`?jenis=07&tahun=2026&status=terpakai&halaman=2`), so reload and Back keep them. */
export const BUKU_DEFAULTS: SaringBuku = { halaman: 1, jenis: "", tahun: "", status: "" };
export const BUKU_QUERY: ListQueryOptions<SaringBuku> = { allowed: { status: ["", "terpakai", "dibatalkan"] } };

/** SEK-IMPL-001 §9 Buku nomor: the combined register, scoped by the server to the viewer's issuers. */
export function BukuPage({ context }: { context: SekretariatContext }) {
  const [saring, setSaring] = useListQuery(BUKU_DEFAULTS, BUKU_QUERY);
  const { halaman: page, ...filter } = saring;
  const setPage = (halaman: number) => setSaring({ ...saring, halaman });
  const setFilter = (next: typeof filter) => setSaring({ ...next, halaman: 1 });
  const tahun = /^\d{4}$/.test(filter.tahun) ? filter.tahun : "";
  const query = `page=${page}${filter.jenis ? `&jenis=${encodeURIComponent(filter.jenis)}` : ""}${tahun ? `&tahun=${tahun}` : ""}${filter.status ? `&status=${filter.status}` : ""}`;
  const { state, reload } = useLoad(
    async () => {
      const [register, jenis] = await Promise.all([
        sekretariatFetch<{ items: RegisterItem[]; total: number; pageSize: number }>(`/register?${query}`),
        sekretariatFetch<{ items: Jenis[] }>("/jenis"),
      ]);
      return { ...register, jenis: jenis.items };
    },
    query,
  );
  const [batal, setBatal] = useState<RegisterItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Filtering keeps the page (and the filter being typed in) on screen with the last rows until the
  // new ones arrive; replacing it with a loading card took the focus out of the Tahun box.
  const terakhir = useRef<Extract<typeof state, { status: "ready" }>["data"] | null>(null);
  if (state.status === "ready") terakhir.current = state.data;
  // A failed filter (for example a year the register refuses) keeps the filters visible to correct.
  const data = state.status === "ready" ? state.data : terakhir.current;
  if (!data) {
    return state.status === "error"
      ? <StateCard kind="error" title="Buku nomor belum dapat dimuat" body={state.message} />
      : <StateCard kind="loading" title="Memuat buku nomor" />;
  }
  return (
    <div className="space-y-4">
      <PageHeader title="Buku nomor surat" eyebrow="Satu buku untuk seluruh yayasan" actions={
        context.pengelola ? <a className={secondaryButton} href={`/api/admin/sekretariat/register/export?${query.replace(/^page=\d+&?/, "")}`}>Ekspor CSV</a> : null
      }>
        <p className="mt-1 text-sm text-muted-foreground">Pola pedoman: [kode jenis].[urut]/[kode penerbit]/[bulan Romawi]/[tahun]. Nomor batal tetap tercatat.</p>
      </PageHeader>
      <div className="flex flex-wrap gap-2">
        <select className="sq-admin-input !mt-0 w-auto" aria-label="Saring jenis" value={filter.jenis} onChange={(event) => setFilter({ ...filter, jenis: event.target.value })}>
          <option value="">Semua jenis</option>
          {data.jenis.map((item) => <option key={item.kode} value={item.kode}>{item.kode} — {item.nama}</option>)}
        </select>
        <input className="sq-admin-input !mt-0 w-28" aria-label="Saring tahun" placeholder="Tahun" inputMode="numeric" value={filter.tahun} onChange={(event) => setFilter({ ...filter, tahun: event.target.value.replace(/\D/g, "").slice(0, 4) })} />
        <select className="sq-admin-input !mt-0 w-auto" aria-label="Saring status" value={filter.status} onChange={(event) => setFilter({ ...filter, status: event.target.value })}>
          <option value="">Semua status</option>
          <option value="terpakai">Terpakai</option>
          <option value="dibatalkan">Dibatalkan</option>
        </select>
      </div>
      <ErrorNote message={state.status === "error" ? state.message : error} />
      {data.items.length === 0 ? (
        <StateCard kind="empty" title="Belum ada nomor pada saringan ini" body="Nomor muncul begitu surat pertama terbit, atau setelah migrasi DOC-003." />
      ) : (
        <Panel className="!p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs font-bold text-muted-foreground">
                  <th className="px-4 py-2">Nomor</th>
                  <th className="px-4 py-2">Tanggal</th>
                  <th className="px-4 py-2">Perihal</th>
                  <th className="px-4 py-2">Tujuan</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id} className="border-b border-border/50">
                    <td className="px-4 py-2 font-semibold text-foreground">{item.nomor}</td>
                    <td className="px-4 py-2 text-muted-foreground">{formatTanggal(item.tanggal)}</td>
                    <td className="max-w-56 truncate px-4 py-2">{item.perihal}</td>
                    <td className="max-w-40 truncate px-4 py-2 text-muted-foreground">{item.tujuan}</td>
                    <td className="px-4 py-2">
                      <StatusBadge label={item.status === "terpakai" ? "Terpakai" : "Dibatalkan"} tone={item.status === "terpakai" ? "baik" : "bahaya"} />
                      {item.sumber === "migrasi-doc003" ? <span className="ml-1 text-[11px] text-muted-foreground">migrasi</span> : null}
                      {item.sumber === "mesin" ? <span className="ml-1 text-[11px] text-muted-foreground">HCIS</span> : null}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {item.status === "terpakai" ? (
                        <button type="button" className="text-xs font-bold text-destructive hover:underline" onClick={() => setBatal(item)}>Batalkan</button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      <Pager page={page} total={data.total} pageSize={data.pageSize} onPage={setPage} />
      {batal ? (
        <ReasonDialog
          title={`Batalkan nomor ${batal.nomor}?`}
          body="Nomor yang batal tetap tercatat di buku dan tidak pernah dipakai ulang (DOC-003 D-08)."
          confirmLabel="Batalkan nomor"
          danger
          busy={busy}
          error={error}
          onConfirm={(alasan) => {
            setBusy(true);
            setError(null);
            sekretariatFetch(`/nomor/${batal.id}/batal`, { method: "POST", body: { alasan } })
              .then(() => {
                setBatal(null);
                void reload();
              })
              .catch((failure) => setError(errorMessage(failure)))
              .finally(() => setBusy(false));
          }}
          onClose={() => setBatal(null)}
        />
      ) : null}
    </div>
  );
}
