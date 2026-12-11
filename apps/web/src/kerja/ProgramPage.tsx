import { ArrowLeft, Download, Pencil, Plus, Target, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";

import {
  errorMessage, kerjaFetch, type BarisAnggaran, type BarisBody, type DaftarProgram, type DaftarIndikator, type DaftarVersi, type KatalogDimensi, type KemajuanKartu, type ProgramDetail, type StatusProgram,
} from "@/kerja/api";
import { formatBulan, formatHari, formatRupiah } from "@/kerja/format";
import { navigate } from "@/kerja/routes";
import { ErrorNote, Field, Link, PageHeader, Panel, primaryButton, secondaryButton, StateCard, useLoad } from "@/kerja/ui";
import { IndikatorPanel } from "@/kerja/IndikatorPanel";
import { VersiPanel } from "@/kerja/VersiPage";

/**
 * KERJA-IMPL-006 tahap A: a room's programs and one program's kegiatan and budget worksheet. Every
 * line carries Unit, Sumber Dana, Program and Pos (ADR-0017); the screen shows names, the export
 * carries codes. Nothing here is a posted amount: actuals only ever come from Keuangan (§3.6).
 */

const STATUS: Record<StatusProgram, string> = { aktif: "Aktif", selesai: "Selesai", batal: "Batal" };

function Kemajuan({ nilai }: { nilai: KemajuanKartu }) {
  const total = nilai.terbuka + nilai.tuntas + nilai.batal + nilai.ditunda;
  if (total === 0) return <span className="text-xs text-muted-foreground">Belum ada kartu</span>;
  return <span className="text-xs tabular-nums text-muted-foreground">{nilai.tuntas} dari {total} kartu tuntas{nilai.terbuka ? ` · ${nilai.terbuka} terbuka` : ""}</span>;
}

function StatusChip({ status }: { status: StatusProgram }) {
  if (status === "aktif") return null;
  return <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-bold text-muted-foreground">{STATUS[status]}</span>;
}

/** §2 `/ruang/:id/program`. */
export function ProgramListPage({ ruangId, preview }: { ruangId: string; preview?: DaftarProgram }) {
  const { state } = useLoad<DaftarProgram>(() => kerjaFetch<DaftarProgram>(`/ruang/${ruangId}/program`), ruangId, preview);
  const [membuat, setMembuat] = useState(false);
  const [nama, setNama] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (state.status === "loading") return <StateCard kind="loading" title="Memuat program" />;
  if (state.status === "error") {
    return <StateCard kind="error" title={state.code === "tidak_ditemukan" ? "Ruang tidak ditemukan" : "Program belum dapat dimuat"} body={state.code === "tidak_ditemukan" ? "Ruang ini tidak ada atau Anda bukan anggotanya." : state.message} />;
  }
  const data = state.data;

  async function buat(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      const created = await kerjaFetch<{ id: string }>(`/ruang/${ruangId}/program`, { method: "POST", body: { nama } });
      navigate(`/program/${created.id}`);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={<Link href={`/ruang/${ruangId}`} className="inline-flex items-center gap-1 hover:underline"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />{data.ruang.nama}</Link>}
        icon={Target}
        title="Program"
        actions={data.dapatMembuat && !membuat ? <button type="button" className={primaryButton} onClick={() => setMembuat(true)}><Plus className="h-4 w-4" aria-hidden="true" />Program baru</button> : undefined}
      >
        <p className="mt-1 text-sm text-muted-foreground">Program kerja ruang ini, dengan kegiatan dan rencana anggarannya.</p>
      </PageHeader>
      {data.ruang.jenis !== "tetap" ? <p className="mb-4 rounded-xl bg-info-soft px-3 py-2 text-sm text-info-ink">Program hanya ada di ruang tetap, karena anggarannya ditanggung sebuah unit.</p> : null}
      {membuat ? (
        <Panel className="mb-4">
          <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={(event) => void buat(event)}>
            <div className="flex-1"><Field label="Nama program"><input className="sq-admin-input" value={nama} maxLength={160} required autoFocus onChange={(event) => setNama(event.target.value)} /></Field></div>
            <button type="submit" className={primaryButton} disabled={!nama.trim()}>Buat</button>
            <button type="button" className={secondaryButton} onClick={() => setMembuat(false)}>Batal</button>
          </form>
          <p className="mt-2 text-xs text-muted-foreground">Kode program (PRG-tahun-nomor) diberikan otomatis dan tidak pernah berubah.</p>
          <ErrorNote message={error} />
        </Panel>
      ) : null}
      {data.items.length === 0 ? (
        <p className="rounded-xl bg-muted px-3 py-6 text-center text-sm text-muted-foreground">Belum ada program di ruang ini.</p>
      ) : (
        <ul className="space-y-2">
          {data.items.map((item) => (
            <li key={item.id}>
              <Link href={`/program/${item.id}`} className="block rounded-2xl border border-border/70 bg-surface-raised p-3 hover:border-brand-primary/50">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold tabular-nums text-muted-foreground">{item.kode}</p>
                    <p className="font-semibold text-foreground">{item.nama} <StatusChip status={item.status} /></p>
                  </div>
                  <p className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{formatRupiah(item.rencana)}</p>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span>{item.kegiatan} kegiatan</span>
                  <Kemajuan nilai={item.kemajuan} />
                  {item.indikator.total > 0 ? <span>{item.indikator.tercapai}/{item.indikator.total} indikator mencapai target</span> : null}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** §2 `/program/:id`. */
export function ProgramDetailPage({ programId, preview }: { programId: string; preview?: { program: ProgramDetail; dimensi: KatalogDimensi; versi?: DaftarVersi; indikator?: DaftarIndikator } }) {
  const { state, reload } = useLoad<ProgramDetail>(() => kerjaFetch<ProgramDetail>(`/program/${programId}`), programId, preview?.program);
  const katalog = useLoad<KatalogDimensi>(() => kerjaFetch<KatalogDimensi>("/dimensi"), "dimensi", preview?.dimensi);
  const [error, setError] = useState<string | null>(null);
  const [mengubah, setMengubah] = useState(false);
  if (state.status === "loading") return <StateCard kind="loading" title="Memuat program" />;
  if (state.status === "error") {
    return <StateCard kind="error" title={state.code === "tidak_ditemukan" ? "Program tidak ditemukan" : "Program belum dapat dimuat"} body={state.code === "tidak_ditemukan" ? "Program ini tidak ada atau Anda bukan anggota ruangnya." : state.message} />;
  }
  const program = state.data;
  const dimensi = katalog.state.status === "ready" ? katalog.state.data : null;

  const act = async (run: () => Promise<unknown>): Promise<boolean> => {
    setError(null);
    try {
      await run();
      await reload();
      return true;
    } catch (failure) {
      setError(errorMessage(failure));
      return false;
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={<Link href={`/ruang/${program.ruang.id}/program`} className="inline-flex items-center gap-1 hover:underline"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />{program.ruang.nama} · Program</Link>}
        title={program.nama}
        actions={
          <>
            <a href={`/api/kerja/program/${program.id}/ekspor.csv`} className={secondaryButton} download><Download className="h-4 w-4" aria-hidden="true" />Ekspor CSV</a>
            {program.dapatKelola && !mengubah ? <button type="button" className={secondaryButton} onClick={() => setMengubah(true)}><Pencil className="h-4 w-4" aria-hidden="true" />Ubah</button> : null}
          </>
        }
      >
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span className="font-semibold tabular-nums">{program.kode}</span>
          <span>·</span><span>{program.unit.nama ?? "Unit tidak tersedia"}</span>
          {program.mulai || program.selesai ? <><span>·</span><span>{program.mulai ? formatHari(program.mulai) : "—"} – {program.selesai ? formatHari(program.selesai) : "—"}</span></> : null}
          <StatusChip status={program.status} />
        </p>
      </PageHeader>
      {program.status !== "aktif" ? <p className="mb-4 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning-ink">Program ini {STATUS[program.status].toLowerCase()}: kegiatan dan anggarannya hanya bisa dibaca.</p> : null}
      {mengubah ? <ProgramForm program={program} onCancel={() => setMengubah(false)} onSave={async (body) => { if (await act(() => kerjaFetch(`/program/${program.id}`, { method: "PATCH", body }))) setMengubah(false); }} /> : null}
      {program.uraian ? <p className="mb-4 whitespace-pre-line text-sm text-foreground">{program.uraian}</p> : null}
      <ErrorNote message={error} />

      <div className="mt-4 flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="flex min-w-0 flex-col gap-4">
          {/* Remounts when the program closes, so recording follows its status. */}
          <IndikatorPanel key={program.status} programId={program.id} tahun={program.tahun} {...(preview?.indikator ? { preview: preview.indikator } : {})} />
          {program.kegiatan.length === 0 ? <p className="rounded-xl bg-muted px-3 py-6 text-center text-sm text-muted-foreground">Belum ada kegiatan. Tambahkan kegiatan, lalu isi rencana anggarannya.</p> : null}
          {program.kegiatan.map((kegiatan) => (
            <KegiatanPanel key={kegiatan.id} kegiatan={kegiatan} dapatKerja={program.dapatKerja} dimensi={dimensi} act={act} />
          ))}
          {program.dapatKerja ? <TambahKegiatan onAdd={(nama) => act(() => kerjaFetch(`/program/${program.id}/kegiatan`, { method: "POST", body: { nama } }))} /> : null}
        </div>
        <div className="flex flex-col gap-4">
          <Ringkasan program={program} />
          {/* Remounts when the worksheet changes, so "Ajukan versi" follows it (empty → not empty). */}
          <VersiPanel key={`${program.total}:${program.kegiatan.reduce((n, item) => n + item.baris.length, 0)}`} programId={program.id} {...(preview?.versi ? { preview: preview.versi } : {})} />
        </div>
      </div>
    </>
  );
}

function Ringkasan({ program }: { program: ProgramDetail }) {
  return (
    <aside className="flex flex-col gap-4 rounded-2xl bg-muted/50 p-4" aria-label="Ringkasan anggaran">
      <div>
        <p className="text-xs font-bold text-brand-heading">Total rencana</p>
        <p className="font-display text-2xl font-semibold tabular-nums text-foreground">{formatRupiah(program.total)}</p>
        <p className="mt-1 text-xs text-muted-foreground">Lembar kerja, belum versi yang disetujui.</p>
      </div>
      <div>
        <p className="mb-1.5 text-xs font-bold text-brand-heading">Per sumber dana</p>
        {program.perSumberDana.length === 0 ? <p className="text-xs text-muted-foreground">—</p> : (
          <ul className="space-y-1 text-sm">
            {program.perSumberDana.map((row) => (
              <li key={row.kode} className="flex justify-between gap-2">
                <span className="min-w-0 truncate">{row.nama}{row.pembatasan === "dengan" ? <span className="text-xs text-muted-foreground"> · terikat</span> : null}</span>
                <span className="shrink-0 tabular-nums">{formatRupiah(row.rencana)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <p className="mb-1.5 text-xs font-bold text-brand-heading">Per pos</p>
        {program.perPos.length === 0 ? <p className="text-xs text-muted-foreground">—</p> : (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="pr-2 font-semibold">Pos</th><th className="pl-2 text-right font-semibold">Rencana</th><th className="pl-3 text-right font-semibold">Realisasi</th></tr></thead>
            <tbody>
              {program.perPos.map((row) => (
                <tr key={row.pos}><td className="py-0.5 pr-2">{row.nama}</td><td className="py-0.5 pl-2 text-right tabular-nums">{formatRupiah(row.rencana)}</td><td className="py-0.5 pl-3 text-right tabular-nums text-muted-foreground">{program.realisasi.tersambung ? formatRupiah(row.realisasi) : "—"}</td></tr>
              ))}
            </tbody>
          </table>
        )}
        {!program.realisasi.tersambung ? <p className="mt-2 text-xs text-muted-foreground">Realisasi akan datang dari Keuangan; belum ada yang tersambung.</p> : null}
      </div>
      <p className="text-xs text-muted-foreground">Kode Pos dan Sumber Dana mengikuti katalog {program.katalog}.</p>
    </aside>
  );
}

type KegiatanData = ProgramDetail["kegiatan"][number];

function KegiatanPanel({ kegiatan, dapatKerja, dimensi, act }: { kegiatan: KegiatanData; dapatKerja: boolean; dimensi: KatalogDimensi | null; act: (run: () => Promise<unknown>) => Promise<boolean> }) {
  const [menambah, setMenambah] = useState(false);
  const [mengubah, setMengubah] = useState<string | null>(null);
  const [namaBaru, setNamaBaru] = useState<string | null>(null);
  return (
    <Panel>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {namaBaru !== null ? (
            <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void act(() => kerjaFetch(`/kegiatan/${kegiatan.id}`, { method: "PATCH", body: { nama: namaBaru } })).then((ok) => ok && setNamaBaru(null)); }}>
              <input aria-label="Nama kegiatan" className="sq-admin-input" value={namaBaru} maxLength={160} required onChange={(event) => setNamaBaru(event.target.value)} />
              <button type="submit" className={secondaryButton}>Simpan</button>
            </form>
          ) : <h2 className="font-semibold text-brand-heading">{kegiatan.nama}</h2>}
          <Kemajuan nilai={kegiatan.kemajuan} />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className="text-sm font-semibold tabular-nums">{formatRupiah(kegiatan.total)}</span>
          {dapatKerja && namaBaru === null ? (
            <>
              <button type="button" className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted" aria-label={`Ubah nama ${kegiatan.nama}`} onClick={() => setNamaBaru(kegiatan.nama)}><Pencil className="h-4 w-4" aria-hidden="true" /></button>
              {kegiatan.baris.length === 0 ? <button type="button" className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted" aria-label={`Hapus ${kegiatan.nama}`} onClick={() => void act(() => kerjaFetch(`/kegiatan/${kegiatan.id}`, { method: "DELETE" }))}><Trash2 className="h-4 w-4" aria-hidden="true" /></button> : null}
            </>
          ) : null}
        </div>
      </div>
      {kegiatan.baris.length > 0 ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="py-1.5 pr-2 font-semibold">Uraian</th><th className="py-1.5 pr-2 font-semibold">Pos</th><th className="py-1.5 pr-2 font-semibold">Sumber dana</th>
                <th className="py-1.5 pr-2 text-right font-semibold">Volume × harga</th><th className="py-1.5 pr-2 text-right font-semibold">Jumlah</th><th className="py-1.5 pr-2 font-semibold">Bulan</th>
                {dapatKerja ? <th className="py-1.5"><span className="sr-only">Tindakan</span></th> : null}
              </tr>
            </thead>
            <tbody>
              {kegiatan.baris.map((line) => mengubah === line.id && dimensi ? (
                <tr key={line.id}><td colSpan={7} className="py-2">
                  <BarisForm dimensi={dimensi} awal={line} onCancel={() => setMengubah(null)} onSave={async (body) => { if (await act(() => kerjaFetch(`/anggaran/${line.id}`, { method: "PATCH", body }))) setMengubah(null); }} />
                </td></tr>
              ) : (
                <tr key={line.id} className="border-b border-border/60 align-top">
                  <td className="py-1.5 pr-2">{line.uraian}</td>
                  <td className="py-1.5 pr-2">{line.posNama}{line.posAktif ? null : <span className="text-xs text-muted-foreground"> (tidak dipakai lagi)</span>}</td>
                  <td className="py-1.5 pr-2">{line.sumberDanaNama}{line.sumberDanaAktif ? null : <span className="text-xs text-muted-foreground"> (tidak dipakai lagi)</span>}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{String(line.volume).replace(".", ",")} {line.satuan} × {formatRupiah(line.hargaSatuan)}</td>
                  <td className="py-1.5 pr-2 text-right font-semibold tabular-nums">{formatRupiah(line.jumlah)}</td>
                  <td className="py-1.5 pr-2">{formatBulan(line.bulan)}</td>
                  {dapatKerja ? (
                    <td className="py-1 text-right whitespace-nowrap">
                      <button type="button" className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted disabled:opacity-40" aria-label={`Ubah ${line.uraian}`} disabled={!dimensi} onClick={() => setMengubah(line.id)}><Pencil className="h-4 w-4" aria-hidden="true" /></button>
                      <button type="button" className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted" aria-label={`Hapus ${line.uraian}`} onClick={() => void act(() => kerjaFetch(`/anggaran/${line.id}`, { method: "DELETE" }))}><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="mt-2 text-xs text-muted-foreground">Belum ada baris anggaran.</p>}
      {dapatKerja && dimensi ? (
        menambah
          ? <div className="mt-3"><BarisForm dimensi={dimensi} onCancel={() => setMenambah(false)} onSave={async (body) => { if (await act(() => kerjaFetch(`/kegiatan/${kegiatan.id}/anggaran`, { method: "POST", body }))) setMenambah(false); }} /></div>
          : <button type="button" className={`${secondaryButton} mt-3`} onClick={() => setMenambah(true)}><Plus className="h-4 w-4" aria-hidden="true" />Tambah baris</button>
      ) : null}
    </Panel>
  );
}

/**
 * One budget line. The choices are the active codes, plus the line's own code when it has since been
 * retired (ADR-0017 D3), so editing the quantity never forces a new code.
 */
function BarisForm({ dimensi, awal, onSave, onCancel }: { dimensi: KatalogDimensi; awal?: BarisAnggaran; onSave: (body: BarisBody) => Promise<void>; onCancel: () => void }) {
  const [form, setForm] = useState({
    uraian: awal?.uraian ?? "",
    pos: awal?.pos ?? "",
    sumber_dana: awal?.sumberDana ?? "",
    volume: awal ? String(awal.volume).replace(".", ",") : "1",
    satuan: awal?.satuan ?? "",
    harga_satuan: awal ? String(awal.hargaSatuan) : "",
    bulan: awal?.bulan ?? "",
  });
  const [salah, setSalah] = useState<string | null>(null);
  const pos = dimensi.pos.filter((item) => item.aktif || item.kode === awal?.pos);
  const sumber = dimensi.sumberDana.filter((item) => item.aktif || item.kode === awal?.sumberDana);
  const volume = Number(form.volume.replace(",", "."));
  const harga = Number(form.harga_satuan.replace(/\./g, ""));
  const jumlah = Number.isFinite(volume) && Number.isFinite(harga) ? Math.round(volume * harga) : 0;

  async function simpan(event: FormEvent) {
    event.preventDefault();
    if (!Number.isFinite(volume) || volume <= 0) { setSalah("Volume harus lebih dari nol."); return; }
    if (!Number.isInteger(harga) || harga < 0) { setSalah("Harga satuan dalam rupiah bulat."); return; }
    setSalah(null);
    await onSave({ uraian: form.uraian, pos: form.pos, sumber_dana: form.sumber_dana, volume, satuan: form.satuan, harga_satuan: harga, bulan: form.bulan || null });
  }

  return (
    <form className="grid gap-3 rounded-xl border border-border/70 p-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(event) => void simpan(event)}>
      <div className="sm:col-span-2 lg:col-span-4"><Field label="Uraian"><input className="sq-admin-input" value={form.uraian} maxLength={300} required onChange={(event) => setForm({ ...form, uraian: event.target.value })} /></Field></div>
      <div className="sm:col-span-1 lg:col-span-2"><Field label="Pos">
        <select className="sq-admin-input" value={form.pos} required onChange={(event) => setForm({ ...form, pos: event.target.value })}>
          <option value="">Pilih pos</option>
          {(["belanja", "pendapatan"] as const).map((jenis) => (
            <optgroup key={jenis} label={jenis === "belanja" ? "Belanja" : "Pendapatan"}>
              {pos.filter((item) => item.jenis === jenis).map((item) => <option key={item.kode} value={item.kode}>{item.nama}</option>)}
            </optgroup>
          ))}
        </select>
      </Field></div>
      <div className="sm:col-span-1 lg:col-span-2"><Field label="Sumber dana">
        <select className="sq-admin-input" value={form.sumber_dana} required onChange={(event) => setForm({ ...form, sumber_dana: event.target.value })}>
          <option value="">Pilih sumber dana</option>
          {sumber.map((item) => <option key={item.kode} value={item.kode}>{item.nama}</option>)}
        </select>
      </Field></div>
      <Field label="Volume"><input className="sq-admin-input" inputMode="decimal" value={form.volume} required onChange={(event) => setForm({ ...form, volume: event.target.value })} /></Field>
      <Field label="Satuan"><input className="sq-admin-input" value={form.satuan} maxLength={30} required placeholder="orang, kotak, paket" onChange={(event) => setForm({ ...form, satuan: event.target.value })} /></Field>
      <Field label="Harga satuan (Rp)"><input className="sq-admin-input" inputMode="numeric" value={form.harga_satuan} required onChange={(event) => setForm({ ...form, harga_satuan: event.target.value })} /></Field>
      <Field label="Bulan" helper="Boleh kosong"><input className="sq-admin-input" type="month" value={form.bulan} onChange={(event) => setForm({ ...form, bulan: event.target.value })} /></Field>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
        <span className="mr-auto text-sm">Jumlah <span className="font-semibold tabular-nums">{formatRupiah(jumlah)}</span></span>
        <button type="button" className={secondaryButton} onClick={onCancel}>Batal</button>
        <button type="submit" className={primaryButton}>Simpan baris</button>
      </div>
      {salah ? <p role="alert" className="text-sm text-danger-ink sm:col-span-2 lg:col-span-4">{salah}</p> : null}
    </form>
  );
}

function TambahKegiatan({ onAdd }: { onAdd: (nama: string) => Promise<boolean> }) {
  const [nama, setNama] = useState("");
  return (
    <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void onAdd(nama).then((ok) => ok && setNama("")); }}>
      <input aria-label="Nama kegiatan baru" className="sq-admin-input" placeholder="Kegiatan baru, misalnya Persiapan" value={nama} maxLength={160} onChange={(event) => setNama(event.target.value)} />
      <button type="submit" className={secondaryButton} disabled={!nama.trim()}><Plus className="h-4 w-4" aria-hidden="true" />Kegiatan</button>
    </form>
  );
}

function ProgramForm({ program, onSave, onCancel }: { program: ProgramDetail; onSave: (body: Record<string, unknown>) => Promise<void>; onCancel: () => void }) {
  const [form, setForm] = useState({ nama: program.nama, uraian: program.uraian, mulai: program.mulai ?? "", selesai: program.selesai ?? "", status: program.status });
  return (
    <Panel className="mb-4">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void onSave({ ...form, mulai: form.mulai || null, selesai: form.selesai || null }); }}>
        <div className="sm:col-span-2"><Field label="Nama program"><input className="sq-admin-input" value={form.nama} maxLength={160} required onChange={(event) => setForm({ ...form, nama: event.target.value })} /></Field></div>
        <div className="sm:col-span-2"><Field label="Uraian"><textarea className="sq-admin-input min-h-24" value={form.uraian} maxLength={5000} onChange={(event) => setForm({ ...form, uraian: event.target.value })} /></Field></div>
        <Field label="Mulai"><input className="sq-admin-input" type="date" value={form.mulai} onChange={(event) => setForm({ ...form, mulai: event.target.value })} /></Field>
        <Field label="Selesai"><input className="sq-admin-input" type="date" value={form.selesai} onChange={(event) => setForm({ ...form, selesai: event.target.value })} /></Field>
        <Field label="Status" helper="Program yang selesai atau batal hanya bisa dibaca">
          <select className="sq-admin-input" value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as StatusProgram })}>
            {Object.entries(STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
        <div className="flex items-end justify-end gap-2">
          <button type="button" className={secondaryButton} onClick={onCancel}>Batal</button>
          <button type="submit" className={primaryButton}>Simpan</button>
        </div>
      </form>
    </Panel>
  );
}
