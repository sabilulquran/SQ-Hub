import { History, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";

import { errorMessage, kerjaFetch, type DaftarIndikator, type IndikatorRingkas, type JenisNilai, type PeriodeJenis, type RiwayatIndikator } from "@/kerja/api";
import { bacaAngka, formatPeriode, formatTanggal } from "@/kerja/format";
import { ErrorNote, Field, Panel, primaryButton, secondaryButton, useLoad } from "@/kerja/ui";

/**
 * KERJA-IMPL-006 tahap C: a program's indicators in one compact table (§5.2). Values are only ever
 * added; recording again for the same kind and period is a correction, and the history stays.
 */

const JENIS_PERIODE: Record<PeriodeJenis, string> = { bulan: "Bulanan", triwulan: "Triwulanan", semester: "Semesteran", tahun: "Tahunan" };
const JENIS_NILAI: Record<JenisNilai, string> = { baseline: "Baseline", target: "Target", aktual: "Aktual" };
const AWAL: Record<PeriodeJenis, Array<[number, string]>> = {
  bulan: [[1, "Januari"], [2, "Februari"], [3, "Maret"], [4, "April"], [5, "Mei"], [6, "Juni"], [7, "Juli"], [8, "Agustus"], [9, "September"], [10, "Oktober"], [11, "November"], [12, "Desember"]],
  triwulan: [[1, "Triwulan I"], [4, "Triwulan II"], [7, "Triwulan III"], [10, "Triwulan IV"]],
  semester: [[1, "Semester 1"], [7, "Semester 2"]],
  tahun: [[1, "Setahun"]],
};

const angka = (value: number) => value.toLocaleString("id-ID", { maximumFractionDigits: 4 });

function Nilai({ titik, satuan, jenis }: { titik: IndikatorRingkas["baseline"]; satuan: string; jenis: PeriodeJenis }) {
  if (!titik) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="block">
      <span className="tabular-nums">{angka(titik.nilai)}</span> <span className="text-xs text-muted-foreground">{satuan}</span>
      <span className="block text-xs text-muted-foreground">{formatPeriode(jenis, titik.periode)}</span>
    </span>
  );
}

function Capaian({ item }: { item: IndikatorRingkas }) {
  if (item.capaian === null) return <span className="text-xs text-muted-foreground">{item.aktual ? "Belum bisa dihitung" : "Belum ada aktual"}</span>;
  const width = Math.min(100, item.capaian);
  return (
    <span className="block min-w-24">
      <span className={`text-sm font-semibold tabular-nums ${item.tercapai ? "text-success-ink" : "text-foreground"}`}>{item.capaian.toLocaleString("id-ID")}%</span>
      <span className="mt-1 block h-1.5 rounded-full bg-muted" aria-hidden="true"><span className={`block h-1.5 rounded-full ${item.tercapai ? "bg-success-ink" : "bg-brand-primary"}`} style={{ width: `${width}%` }} /></span>
    </span>
  );
}

export function IndikatorPanel({ programId, tahun, preview }: { programId: string; tahun: number; preview?: DaftarIndikator }) {
  const { state, reload } = useLoad<DaftarIndikator>(() => kerjaFetch<DaftarIndikator>(`/program/${programId}/indikator`), `indikator:${programId}`, preview);
  const [menambah, setMenambah] = useState(false);
  const [mencatat, setMencatat] = useState<string | null>(null);
  const [riwayat, setRiwayat] = useState<string | null>(null);
  // Bumped after every saved change, so an open history list reloads too.
  const [muat, setMuat] = useState(0);
  const [error, setError] = useState<string | null>(null);
  if (state.status === "loading") return <Panel><p className="text-sm text-muted-foreground">Memuat indikator…</p></Panel>;
  if (state.status === "error") return <Panel><ErrorNote message={state.message} /></Panel>;
  const data = state.data;

  const act = async (run: () => Promise<unknown>): Promise<boolean> => {
    setError(null);
    try {
      await run();
      await reload();
      setMuat((n) => n + 1);
      return true;
    } catch (failure) {
      setError(errorMessage(failure));
      return false;
    }
  };

  const aktif = data.items.filter((item) => item.aktif);
  const nonaktif = data.items.filter((item) => !item.aktif);
  return (
    <Panel>
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="font-semibold text-brand-heading">Indikator</h2>
        {aktif.length > 0 ? <span className="text-xs text-muted-foreground">{aktif.filter((item) => item.tercapai).length} dari {aktif.length} mencapai target</span> : null}
      </div>
      {data.items.length === 0 ? <p className="rounded-xl bg-muted px-3 py-4 text-center text-sm text-muted-foreground">Belum ada indikator. Tambahkan ukuran keberhasilan program, misalnya jumlah peserta atau rata-rata nilai.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="pb-1 pr-3 font-semibold">Indikator</th><th className="pb-1 pr-3 font-semibold">Baseline</th><th className="pb-1 pr-3 font-semibold">Target</th>
                <th className="pb-1 pr-3 font-semibold">Aktual</th><th className="pb-1 font-semibold">Capaian</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {[...aktif, ...nonaktif].map((item) => (
                <tr key={item.id} className={item.aktif ? "" : "opacity-60"}>
                  <td className="py-2 pr-3 align-top">
                    <span className="block font-semibold">{item.nama}</span>
                    <span className="block text-xs text-muted-foreground">{JENIS_PERIODE[item.periodeJenis]} · {item.arah === "naik" ? "makin tinggi makin baik" : "makin rendah makin baik"}{item.aktif ? "" : " · tidak dipakai"}</span>
                    <span className="mt-1 flex gap-3">
                      {data.dapatKerja && item.aktif ? <button type="button" className="text-xs font-semibold text-brand-primary-deep hover:underline" aria-expanded={mencatat === item.id} onClick={() => setMencatat(mencatat === item.id ? null : item.id)}>Catat nilai</button> : null}
                      <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:underline" aria-expanded={riwayat === item.id} onClick={() => setRiwayat(riwayat === item.id ? null : item.id)}><History className="h-3 w-3" aria-hidden="true" />Riwayat</button>
                      {data.dapatKerja ? <button type="button" className="text-xs font-semibold text-muted-foreground hover:underline" onClick={() => void act(() => kerjaFetch(`/indikator/${item.id}`, { method: "PATCH", body: { aktif: !item.aktif } }))}>{item.aktif ? "Nonaktifkan" : "Aktifkan"}</button> : null}
                    </span>
                    {mencatat === item.id ? <CatatNilai item={item} tahun={tahun} onCancel={() => setMencatat(null)} onSave={async (body) => { if (await act(() => kerjaFetch(`/indikator/${item.id}/nilai`, { method: "POST", body }))) setMencatat(null); }} /> : null}
                    {riwayat === item.id ? <Riwayat indikatorId={item.id} jenis={item.periodeJenis} muat={muat} /> : null}
                  </td>
                  <td className="py-2 pr-3 align-top"><Nilai titik={item.baseline} satuan={item.satuan} jenis={item.periodeJenis} /></td>
                  <td className="py-2 pr-3 align-top"><Nilai titik={item.target} satuan={item.satuan} jenis={item.periodeJenis} /></td>
                  <td className="py-2 pr-3 align-top"><Nilai titik={item.aktual} satuan={item.satuan} jenis={item.periodeJenis} /></td>
                  <td className="py-2 align-top"><Capaian item={item} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ErrorNote message={error} />
      {data.dapatKerja && !menambah ? <button type="button" className={`${secondaryButton} mt-3`} onClick={() => setMenambah(true)}><Plus className="h-4 w-4" aria-hidden="true" />Tambah indikator</button> : null}
      {menambah ? <TambahIndikator onCancel={() => setMenambah(false)} onSave={async (body) => { if (await act(() => kerjaFetch(`/program/${programId}/indikator`, { method: "POST", body }))) setMenambah(false); }} /> : null}
    </Panel>
  );
}

function TambahIndikator({ onSave, onCancel }: { onSave: (body: Record<string, unknown>) => Promise<void>; onCancel: () => void }) {
  const [nama, setNama] = useState("");
  const [satuan, setSatuan] = useState("");
  const [periode, setPeriode] = useState<PeriodeJenis>("semester");
  const [arah, setArah] = useState<"naik" | "turun">("naik");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    await onSave({ nama: nama.trim(), satuan: satuan.trim(), periode_jenis: periode, arah });
    setBusy(false);
  }
  return (
    <form onSubmit={submit} className="mt-3 grid gap-3 rounded-xl bg-muted/50 p-3 sm:grid-cols-2">
      <Field label="Nama indikator"><input required maxLength={160} className="sq-admin-input" value={nama} onChange={(event) => setNama(event.target.value)} placeholder="Santri hafal 1 juz" /></Field>
      <Field label="Satuan"><input required maxLength={30} className="sq-admin-input" value={satuan} onChange={(event) => setSatuan(event.target.value)} placeholder="santri, %, nilai" /></Field>
      <Field label="Periode">
        <select className="sq-admin-input" value={periode} onChange={(event) => setPeriode(event.target.value as PeriodeJenis)}>
          {(Object.keys(JENIS_PERIODE) as PeriodeJenis[]).map((key) => <option key={key} value={key}>{JENIS_PERIODE[key]}</option>)}
        </select>
      </Field>
      <Field label="Arah">
        <select className="sq-admin-input" value={arah} onChange={(event) => setArah(event.target.value as "naik" | "turun")}>
          <option value="naik">Makin tinggi makin baik</option>
          <option value="turun">Makin rendah makin baik</option>
        </select>
      </Field>
      <div className="flex gap-2 sm:col-span-2">
        <button type="submit" disabled={busy} className={primaryButton}>Simpan indikator</button>
        <button type="button" className={secondaryButton} onClick={onCancel}>Batal</button>
      </div>
    </form>
  );
}

function CatatNilai({ item, tahun, onSave, onCancel }: { item: IndikatorRingkas; tahun: number; onSave: (body: Record<string, unknown>) => Promise<void>; onCancel: () => void }) {
  const [jenis, setJenis] = useState<JenisNilai>(item.baseline ? (item.target ? "aktual" : "target") : "baseline");
  const [year, setYear] = useState(tahun);
  // Start at the period running today (WIB) when the program is this year's; otherwise its first period.
  const [month, setMonth] = useState(() => {
    const wib = new Date(Date.now() + 7 * 3_600_000);
    const bulan = wib.getUTCFullYear() === tahun ? wib.getUTCMonth() + 1 : 1;
    return AWAL[item.periodeJenis].filter(([awal]) => awal <= bulan).at(-1)![0];
  });
  const [nilai, setNilai] = useState("");
  const [catatan, setCatatan] = useState("");
  const [busy, setBusy] = useState(false);
  const parsed = bacaAngka(nilai);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    await onSave({ jenis, periode: `${year}-${String(month).padStart(2, "0")}-01`, nilai: parsed, catatan: catatan.trim() });
    setBusy(false);
  }
  return (
    <form onSubmit={submit} className="mt-2 grid max-w-xl gap-2 rounded-xl bg-muted/50 p-3 sm:grid-cols-2">
      <Field label="Jenis">
        <select className="sq-admin-input" value={jenis} onChange={(event) => setJenis(event.target.value as JenisNilai)}>
          {(Object.keys(JENIS_NILAI) as JenisNilai[]).map((key) => <option key={key} value={key}>{JENIS_NILAI[key]}</option>)}
        </select>
      </Field>
      <Field label="Periode">
        <span className="flex gap-2">
          {item.periodeJenis !== "tahun" ? (
            <select aria-label="Bagian tahun" className="sq-admin-input" value={month} onChange={(event) => setMonth(Number(event.target.value))}>
              {AWAL[item.periodeJenis].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          ) : null}
          <input aria-label="Tahun" type="number" min={2000} max={2100} className="sq-admin-input w-24" value={year} onChange={(event) => setYear(Number(event.target.value))} />
        </span>
      </Field>
      <Field label={`Nilai (${item.satuan})`}>
        <input required inputMode="decimal" className="sq-admin-input" value={nilai} onChange={(event) => setNilai(event.target.value)} aria-describedby={`nilai-${item.id}`} />
        {/* Values cannot be deleted, so say exactly what will be recorded before it is. */}
        <span id={`nilai-${item.id}`} className="mt-1 block text-xs text-muted-foreground" aria-live="polite">
          {nilai.trim() === "" ? "Titik untuk ribuan, koma untuk desimal: 1.250 atau 7,5." : parsed === null ? "Angka belum terbaca; tulis misalnya 1.250 atau 7,5." : `Akan dicatat: ${angka(parsed)} ${item.satuan}`}
        </span>
      </Field>
      <Field label="Catatan (boleh kosong)"><input maxLength={500} className="sq-admin-input" value={catatan} onChange={(event) => setCatatan(event.target.value)} /></Field>
      <p className="text-xs text-muted-foreground sm:col-span-2">Mencatat lagi untuk jenis dan periode yang sama mengoreksi nilai sebelumnya; riwayatnya tetap tersimpan.</p>
      <div className="flex gap-2 sm:col-span-2">
        <button type="submit" disabled={busy || parsed === null} className={primaryButton}>Catat</button>
        <button type="button" className={secondaryButton} onClick={onCancel}>Batal</button>
      </div>
    </form>
  );
}

function Riwayat({ indikatorId, jenis, muat }: { indikatorId: string; jenis: PeriodeJenis; muat: number }) {
  const { state } = useLoad<RiwayatIndikator>(() => kerjaFetch<RiwayatIndikator>(`/indikator/${indikatorId}/nilai`), `riwayat:${indikatorId}:${muat}`);
  if (state.status === "loading") return <p className="mt-2 text-xs text-muted-foreground">Memuat riwayat…</p>;
  if (state.status === "error") return <ErrorNote message={state.message} />;
  if (state.data.items.length === 0) return <p className="mt-2 text-xs text-muted-foreground">Belum ada nilai yang dicatat.</p>;
  return (
    <ul className="mt-2 space-y-1 text-xs">
      {state.data.items.map((row) => (
        <li key={row.id} className="text-muted-foreground">
          <span className="font-semibold text-foreground">{JENIS_NILAI[row.jenis]} {formatPeriode(jenis, row.periode)}: {angka(row.nilai)}</span>
          {" "}· {row.dicatatOleh.nama}, {formatTanggal(row.dicatatPada)}{row.catatan ? ` · ${row.catatan}` : ""}
        </li>
      ))}
      {state.data.terpotong ? <li className="text-muted-foreground">Hanya 500 nilai terbaru yang ditampilkan.</li> : null}
    </ul>
  );
}
