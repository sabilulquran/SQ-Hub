import { ArrowLeft, Check, Download, Send, Stamp, Undo2, X } from "lucide-react";
import { useState, type FormEvent } from "react";

import {
  errorMessage, kerjaFetch, type DaftarPersetujuan, type DaftarVersi, type PersetujuanItem, type StatusVersi, type VersiDetail,
} from "@/kerja/api";
import { formatBulan, formatRupiah, formatTanggal } from "@/kerja/format";
import { dangerButton, ErrorNote, Field, Link, PageHeader, Panel, primaryButton, secondaryButton, StateCard, useLoad } from "@/kerja/ui";

/**
 * KERJA-IMPL-006 tahap B: budget versions. Submitting freezes the worksheet into version n; the
 * approvers were resolved when it was submitted (A-01, DRAFT) and only they decide. The newest
 * approved version is the one that applies.
 */

const STATUS_VERSI: Record<StatusVersi, string> = { diajukan: "Menunggu keputusan", disetujui: "Disetujui", ditolak: "Ditolak", ditarik: "Ditarik" };
const NADA: Record<StatusVersi, string> = {
  diajukan: "bg-warning-soft text-warning-ink",
  disetujui: "bg-success-soft text-success-ink",
  ditolak: "bg-danger-soft text-danger-ink",
  ditarik: "bg-muted text-muted-foreground",
};

function StatusVersiChip({ status }: { status: StatusVersi }) {
  return <span className={`rounded-md px-1.5 py-0.5 text-xs font-bold ${NADA[status]}`}>{STATUS_VERSI[status]}</span>;
}

const names = (people: Array<{ nama: string }>) => people.map((person) => person.nama).join(", ");

/** §2 bagian Versi on `/program/:id`: what applies, the history, and "Ajukan versi". */
export function VersiPanel({ programId, preview }: { programId: string; preview?: DaftarVersi }) {
  const { state, reload } = useLoad<DaftarVersi>(() => kerjaFetch<DaftarVersi>(`/program/${programId}/versi`), `versi:${programId}`, preview);
  const [menulis, setMenulis] = useState(false);
  const [catatan, setCatatan] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (state.status === "loading") return <p className="text-xs text-muted-foreground">Memuat versi anggaran…</p>;
  if (state.status === "error") return <ErrorNote message={state.message} />;
  const data = state.data;

  async function ajukan(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await kerjaFetch(`/program/${programId}/versi`, { method: "POST", body: { catatan: catatan.trim() } });
      setMenulis(false);
      setCatatan("");
      await reload();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Versi anggaran" className="flex flex-col gap-3 rounded-2xl border border-border/70 p-4">
      <div>
        <p className="text-xs font-bold text-brand-heading">Anggaran yang berlaku</p>
        {data.berlaku ? (
          <Link href={`/anggaran-versi/${data.berlaku.id}`} className="block hover:underline">
            <span className="font-display text-xl font-semibold tabular-nums">{formatRupiah(data.berlaku.total)}</span>
            <span className="block text-xs text-muted-foreground">Versi {data.berlaku.nomor}, disetujui</span>
          </Link>
        ) : <p className="text-sm text-muted-foreground">Belum ada versi yang disetujui.</p>}
      </div>
      {data.items.length > 0 ? (
        <ul className="divide-y divide-border/70 text-sm">
          {data.items.map((item) => (
            <li key={item.id} className="py-1.5">
              <Link href={`/anggaran-versi/${item.id}`} className="flex items-center justify-between gap-2 hover:underline">
                <span className="min-w-0"><span className="font-semibold">Versi {item.nomor}</span> <StatusVersiChip status={item.status} /></span>
                <span className="shrink-0 tabular-nums">{formatRupiah(item.total)}</span>
              </Link>
              <span className="block text-xs text-muted-foreground">
                {item.status === "diajukan" ? `Menunggu ${names(item.penyetuju)}` : `${item.diajukanOleh.nama} · ${formatTanggal(item.diajukanPada, false)}`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {data.dapatMengajukan && !menulis ? (
        <button type="button" className={`${secondaryButton} justify-self-start`} onClick={() => setMenulis(true)}><Send className="h-4 w-4" aria-hidden="true" />Ajukan versi</button>
      ) : null}
      {menulis ? (
        <form onSubmit={ajukan} className="grid gap-2">
          <p className="text-xs text-muted-foreground">Isi lembar kerja saat ini dibekukan menjadi versi baru. Lembar kerja tetap bisa diubah sesudahnya.</p>
          <Field label="Catatan untuk penyetuju (boleh kosong)">
            <textarea className="sq-admin-input min-h-20" maxLength={2000} value={catatan} onChange={(event) => setCatatan(event.target.value)} />
          </Field>
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={primaryButton}>Ajukan</button>
            <button type="button" className={secondaryButton} onClick={() => setMenulis(false)}>Batal</button>
          </div>
        </form>
      ) : null}
      <ErrorNote message={error} />
    </section>
  );
}

/** §2 `/anggaran-versi/:id`: one frozen version; the candidate decides, the submitter or pj withdraws. */
export function VersiPage({ versiId, preview }: { versiId: string; preview?: VersiDetail }) {
  const { state, reload } = useLoad<VersiDetail>(() => kerjaFetch<VersiDetail>(`/anggaran-versi/${versiId}`), versiId, preview);
  const [menolak, setMenolak] = useState(false);
  const [konfirmasi, setKonfirmasi] = useState<"setujui" | "tarik" | null>(null);
  const [alasan, setAlasan] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (state.status === "loading") return <StateCard kind="loading" title="Memuat versi anggaran" />;
  if (state.status === "error") {
    return <StateCard kind="error" title={state.code === "tidak_ditemukan" ? "Versi anggaran tidak ditemukan" : "Versi anggaran belum dapat dimuat"} body={state.code === "tidak_ditemukan" ? "Versi ini tidak ada, atau Anda bukan anggota ruangnya dan bukan penyetujunya." : state.message} />;
  }
  const versi = state.data;

  async function run(path: string, body?: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      await kerjaFetch(`/anggaran-versi/${versi.id}/${path}`, { method: "POST", ...(body ? { body } : {}) });
      setMenolak(false);
      setKonfirmasi(null);
      await reload();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={versi.ruang.anggota
          ? <Link href={`/program/${versi.program.id}`} className="inline-flex items-center gap-1 hover:underline"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />{versi.program.kode} · {versi.program.nama}</Link>
          : <Link href="/persetujuan" className="inline-flex items-center gap-1 hover:underline"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />Persetujuan</Link>}
        title={`Anggaran versi ${versi.nomor}`}
        actions={<a href={`/api/kerja/anggaran-versi/${versi.id}/ekspor.csv`} className={secondaryButton} download><Download className="h-4 w-4" aria-hidden="true" />Ekspor CSV</a>}
      >
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span className="font-semibold tabular-nums">{versi.program.kode}</span><span>·</span><span>{versi.program.nama}</span>
          <span>·</span><span>{versi.unit.nama ?? "Unit tidak tersedia"}</span>
          <StatusVersiChip status={versi.status} />
          {versi.berlaku ? <span className="rounded-md bg-brand-primary-pale px-1.5 py-0.5 text-xs font-bold text-brand-primary-deep">Berlaku</span> : null}
        </p>
      </PageHeader>

      <Panel className="mb-4">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-xs font-bold text-brand-heading">Diajukan</dt><dd>{versi.diajukanOleh.nama} · {formatTanggal(versi.diajukanPada)}</dd></div>
          <div>
            <dt className="text-xs font-bold text-brand-heading">Penyetuju</dt>
            <dd>{names(versi.penyetuju)}</dd>
            <dd className="text-xs text-muted-foreground">{versi.dasar.aturan === "unit_induk" ? `Penanggung jawab ruang ${versi.dasar.unit ?? "unit induk"}` : "Penanggung jawab ruang program"}, ditetapkan saat diajukan</dd>
          </div>
          {versi.catatan ? <div className="sm:col-span-2"><dt className="text-xs font-bold text-brand-heading">Catatan pengaju</dt><dd className="whitespace-pre-line">{versi.catatan}</dd></div> : null}
          {versi.diputusOleh ? (
            <div className="sm:col-span-2">
              <dt className="text-xs font-bold text-brand-heading">{STATUS_VERSI[versi.status]}</dt>
              <dd>{versi.diputusOleh.nama} · {formatTanggal(versi.diputusPada)}</dd>
              {versi.alasan ? <dd className="whitespace-pre-line text-muted-foreground">{versi.alasan}</dd> : null}
            </div>
          ) : null}
        </dl>
        {(versi.dapatMemutus || versi.dapatMenarik) && !konfirmasi && !menolak ? (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-border/70 pt-4">
            {versi.dapatMemutus ? <button type="button" disabled={busy} className={primaryButton} onClick={() => setKonfirmasi("setujui")}><Check className="h-4 w-4" aria-hidden="true" />Setujui</button> : null}
            {versi.dapatMemutus ? <button type="button" disabled={busy} className={dangerButton} onClick={() => setMenolak(true)}><X className="h-4 w-4" aria-hidden="true" />Tolak</button> : null}
            {versi.dapatMenarik ? <button type="button" disabled={busy} className={secondaryButton} onClick={() => setKonfirmasi("tarik")}><Undo2 className="h-4 w-4" aria-hidden="true" />Tarik</button> : null}
          </div>
        ) : null}
        {konfirmasi ? (
          // Both are final: an approved version applies from now on; a withdrawn one cannot be resubmitted as is.
          <div className="mt-4 grid gap-2 border-t border-border/70 pt-4" role="group" aria-label="Konfirmasi">
            <p className="text-sm">
              {konfirmasi === "setujui"
                ? `Setujui anggaran versi ${versi.nomor} senilai ${formatRupiah(versi.total)}? Versi ini lalu berlaku dan tidak bisa diubah.`
                : `Tarik versi ${versi.nomor}? Penyetuju tidak bisa memutusnya lagi; ajukan versi baru bila perlu.`}
            </p>
            <div className="flex gap-2">
              <button type="button" disabled={busy} className={konfirmasi === "setujui" ? primaryButton : secondaryButton} onClick={() => void run(konfirmasi)}>{konfirmasi === "setujui" ? "Ya, setujui" : "Ya, tarik"}</button>
              <button type="button" className={secondaryButton} onClick={() => setKonfirmasi(null)}>Batal</button>
            </div>
          </div>
        ) : null}
        {menolak ? (
          <form className="mt-3 grid gap-2" onSubmit={(event) => { event.preventDefault(); void run("tolak", { alasan: alasan.trim() }); }}>
            <Field label="Alasan penolakan">
              <textarea required className="sq-admin-input min-h-20" maxLength={2000} value={alasan} onChange={(event) => setAlasan(event.target.value)} />
            </Field>
            <div className="flex gap-2">
              <button type="submit" disabled={busy || alasan.trim() === ""} className={dangerButton}>Tolak versi</button>
              <button type="button" className={secondaryButton} onClick={() => setMenolak(false)}>Batal</button>
            </div>
          </form>
        ) : null}
        <ErrorNote message={error} />
      </Panel>

      <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="flex min-w-0 flex-col gap-4">
          {versi.kegiatan.map((kegiatan) => (
            <Panel key={kegiatan.id}>
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <h2 className="font-semibold text-brand-heading">{kegiatan.nama}</h2>
                <span className="text-sm font-semibold tabular-nums">{formatRupiah(kegiatan.total)}</span>
              </div>
              <ul className="divide-y divide-border/70 text-sm">
                {kegiatan.baris.map((line, index) => (
                  <li key={index} className="flex justify-between gap-3 py-1.5">
                    <span className="min-w-0">
                      <span className="block">{line.uraian}</span>
                      <span className="block text-xs text-muted-foreground">
                        {line.volume.toLocaleString("id-ID")} {line.satuan} × {formatRupiah(line.hargaSatuan)} · {line.posNama} · {line.sumberDanaNama}{line.bulan ? ` · ${formatBulan(line.bulan)}` : ""}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums">{formatRupiah(line.jumlah)}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          ))}
        </div>
        <aside className="flex flex-col gap-4 rounded-2xl bg-muted/50 p-4" aria-label="Ringkasan versi">
          <div>
            <p className="text-xs font-bold text-brand-heading">Total versi {versi.nomor}</p>
            <p className="font-display text-2xl font-semibold tabular-nums">{formatRupiah(versi.total)}</p>
          </div>
          <div>
            <p className="mb-1.5 text-xs font-bold text-brand-heading">Per sumber dana</p>
            <ul className="space-y-1 text-sm">
              {versi.perSumberDana.map((row) => <li key={row.kode} className="flex justify-between gap-2"><span className="min-w-0 truncate">{row.nama}</span><span className="shrink-0 tabular-nums">{formatRupiah(row.rencana)}</span></li>)}
            </ul>
          </div>
          <div>
            <p className="mb-1.5 text-xs font-bold text-brand-heading">Per pos</p>
            <ul className="space-y-1 text-sm">
              {versi.perPos.map((row) => <li key={row.pos} className="flex justify-between gap-2"><span className="min-w-0 truncate">{row.nama}</span><span className="shrink-0 tabular-nums">{formatRupiah(row.rencana)}</span></li>)}
            </ul>
          </div>
          <p className="text-xs text-muted-foreground">Isi versi ini beku. Kode Pos dan Sumber Dana mengikuti katalog {versi.katalog}.</p>
        </aside>
      </div>
    </>
  );
}

function PersetujuanRow({ item }: { item: PersetujuanItem }) {
  return (
    <li className="py-2">
      <Link href={`/anggaran-versi/${item.id}`} className="flex items-start justify-between gap-3 hover:underline">
        <span className="min-w-0">
          <span className="block font-semibold">{item.program.kode} · {item.program.nama} <span className="font-normal text-muted-foreground">versi {item.nomor}</span></span>
          <span className="block text-xs text-muted-foreground">{item.ruang}{item.unit ? ` · ${item.unit}` : ""} · {item.diajukanOleh.nama}, {formatTanggal(item.diajukanPada, false)}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="tabular-nums">{formatRupiah(item.total)}</span>
          {item.status !== "diajukan" ? <StatusVersiChip status={item.status} /> : null}
        </span>
      </Link>
    </li>
  );
}

/** §2 `/persetujuan`: the versions waiting for my decision, and what I decided lately. */
export function PersetujuanPage({ preview }: { preview?: DaftarPersetujuan }) {
  const { state } = useLoad<DaftarPersetujuan>(() => kerjaFetch<DaftarPersetujuan>("/persetujuan"), "persetujuan", preview);
  if (state.status === "loading") return <StateCard kind="loading" title="Memuat persetujuan" />;
  if (state.status === "error") return <StateCard kind="error" title="Persetujuan belum dapat dimuat" body={state.message} />;
  const { menunggu, diputus } = state.data;
  return (
    <>
      <PageHeader icon={Stamp} title="Persetujuan anggaran" />
      <Panel className="mb-4">
        <h2 className="mb-1 text-sm font-semibold text-brand-heading">Menunggu keputusan Anda</h2>
        {menunggu.length === 0 ? <p className="py-4 text-sm text-muted-foreground">Tidak ada versi anggaran yang menunggu keputusan Anda.</p> : (
          <ul className="divide-y divide-border/70 text-sm">{menunggu.map((item) => <PersetujuanRow key={item.id} item={item} />)}</ul>
        )}
      </Panel>
      {diputus.length > 0 ? (
        <Panel>
          <h2 className="mb-1 text-sm font-semibold text-brand-heading">Sudah Anda putuskan</h2>
          <ul className="divide-y divide-border/70 text-sm">{diputus.map((item) => <PersetujuanRow key={item.id} item={item} />)}</ul>
        </Panel>
      ) : null}
    </>
  );
}
