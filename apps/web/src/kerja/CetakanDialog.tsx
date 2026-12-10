import { ArrowDown, ArrowLeft, ArrowUp, Pencil, Play, Plus, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

import { DetailDialog } from "@/components/DetailDialog";
import { errorMessage, kerjaFetch, type CetakanDetail, type Papan, type PeranJenis, type PilihanPeran, type RuangDetail } from "@/kerja/api";
import {
  badanDari, drafDari, drafKosong, jumlahButir, kartuKosong, kolomTerbuka, MAKS_LAHIR, PERAN_LABEL, periksaDraf, periksaKartu, perluSubjek, teksBerikutnya, teksLahir,
  type Draf, type DrafKartu, type DrafPenugasan, type JenisCetakan,
} from "@/kerja/cetakanDraf";
import { CETAKAN_PARAM, closeCetakan, openCetakan, useOpenCetakan } from "@/kerja/cetakanUrl";
import { Composer, RichText } from "@/kerja/Composer";
import { BULAN, formatHari, formatTanggal, HARI, teksOffset } from "@/kerja/format";
import { PilihKotak } from "@/kerja/massal";
import { Avatar, AvatarStack, ErrorNote, Field, LabelChip, primaryButton, secondaryButton, StateCard, useLoad } from "@/kerja/ui";

/**
 * KERJA-IMPL-002 §6, §8: one cetakan as a pop-up over the Cetakan page (see `cetakanUrl.ts` for
 * how it opens). Reading is for every role of the room; editing is the penanggung jawab's (§9).
 *
 * UX-FLOW-001: the editor is a short flow inside the dialog. Its list of baku cards and the form
 * of one card never show together — "Sunting" replaces the list with that card, and "Pakai kartu
 * ini" brings the list back. Nothing reaches the server until "Simpan cetakan".
 */

/** Opens a cetakan as a pop-up; middle-click and copy-link still give a real URL. */
export function CetakanLink({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  return (
    <a
      href={`?${CETAKAN_PARAM}=${id}`}
      className={className}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openCetakan(id);
      }}
    >
      {children}
    </a>
  );
}

export interface PermintaanJalan {
  id: string;
  nama: string;
  jumlahKartu: number;
  /** KERJA-IMPL-005 §4: false when no card needs the person the run is about; unknown from the list. */
  perluSubjek?: boolean;
}

export function CetakanDialog({
  ruang,
  batas,
  versi,
  onChanged,
  onJalankan,
}: {
  ruang: RuangDetail;
  batas: { kartu: number; butir: number };
  /** Bumped by the page after a run, so the open cetakan shows its new run history. */
  versi: number;
  /** The list behind the dialog is stale: reload it, and show this line. */
  onChanged: (pesan: string) => void;
  onJalankan: (item: PermintaanJalan) => void;
}) {
  const id = useOpenCetakan();
  // Asked before closing while the editor holds changes; the editor sets it.
  const kotor = useRef(false);
  if (!id) return null;
  const tutup = () => {
    if (kotor.current && !window.confirm("Buang perubahan yang belum disimpan?")) return;
    kotor.current = false;
    closeCetakan();
  };
  const bolehSunting = ruang.peranSaya === "pj" && ruang.status === "aktif";
  return (
    <DetailDialog label={id === "baru" ? "Cetakan baru" : "Cetakan"} onClose={tutup}>
      {id === "baru" ? (
        bolehSunting ? (
          <Penyunting
            ruang={ruang}
            batas={batas}
            awal={null}
            kotor={kotor}
            onBatal={tutup}
            onSimpan={() => { kotor.current = false; closeCetakan(); onChanged("Cetakan disimpan."); }}
          />
        ) : (
          <>
            <Kepala judul="Cetakan baru" onClose={tutup} />
            <StateCard kind="forbidden" title="Hanya penanggung jawab ruang yang bisa membuat cetakan" />
          </>
        )
      ) : (
        <Rincian key={id} id={id} ruang={ruang} batas={batas} versi={versi} kotor={kotor} onClose={tutup} onChanged={onChanged} onJalankan={onJalankan} />
      )}
    </DetailDialog>
  );
}

function Kepala({ judul, keterangan, onClose, onKembali }: { judul: string; keterangan?: ReactNode; onClose: () => void; onKembali?: () => void }) {
  return (
    <div className="mb-4 flex items-start gap-2">
      {onKembali ? (
        <button type="button" onClick={onKembali} aria-label="Kembali ke daftar kartu" className="-ml-2 inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground">
          <ArrowLeft className="size-5" aria-hidden="true" />
        </button>
      ) : null}
      <div className="min-w-0 flex-1">
        <h2 className="break-words font-display text-lg font-bold text-brand-heading">{judul}</h2>
        {keterangan ? <div className="mt-0.5 text-sm text-muted-foreground">{keterangan}</div> : null}
      </div>
      <button type="button" onClick={onClose} aria-label="Tutup" className="-mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground">
        <X className="size-5" aria-hidden="true" />
      </button>
    </div>
  );
}

function Bagian({ judul, sisi, children }: { judul: string; sisi?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-5">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-bold text-brand-heading">{judul}</h3>
        {sisi ? <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{sisi}</span> : null}
      </div>
      {children}
    </section>
  );
}

// ── reading ─────────────────────────────────────────────────────

export function Rincian({
  id,
  ruang,
  batas,
  versi,
  kotor,
  onClose,
  onChanged,
  onJalankan,
  preview,
}: {
  id: string;
  ruang: RuangDetail;
  batas: { kartu: number; butir: number };
  versi: number;
  kotor: { current: boolean };
  onClose: () => void;
  onChanged: (pesan: string) => void;
  onJalankan: (item: PermintaanJalan) => void;
  preview?: CetakanDetail;
}) {
  const { state, reload } = useLoad<CetakanDetail>(() => kerjaFetch<CetakanDetail>(`/cetakan/${id}`), `${id}:${versi}`, preview);
  const [menyunting, setMenyunting] = useState(false);
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);

  if (state.status === "loading") return <><Kepala judul="Cetakan" onClose={onClose} /><StateCard kind="loading" title="Memuat cetakan" /></>;
  if (state.status === "error") {
    const hilang = state.code === "tidak_ditemukan";
    return (
      <>
        <Kepala judul="Cetakan" onClose={onClose} />
        <StateCard kind="error" title={hilang ? "Cetakan tidak ditemukan" : "Cetakan belum dapat dimuat"} body={hilang ? "Cetakan ini tidak ada atau berada di ruang yang tidak Anda ikuti." : state.message} />
      </>
    );
  }
  const data = state.data;
  const pj = data.ruang.peranSaya === "pj" && data.ruang.status === "aktif";
  const bolehJalan = data.jadwal === null && data.aktif && data.ruang.status === "aktif" && data.ruang.peranSaya !== "peninjau";

  if (menyunting && pj) {
    return (
      <Penyunting
        ruang={ruang}
        batas={batas}
        awal={data}
        kotor={kotor}
        onBatal={() => {
          if (kotor.current && !window.confirm("Buang perubahan yang belum disimpan?")) return;
          kotor.current = false;
          setMenyunting(false);
        }}
        onSimpan={() => { kotor.current = false; setMenyunting(false); void reload(); onChanged("Cetakan disimpan."); }}
      />
    );
  }

  const setAktif = async (aktif: boolean) => {
    setSibuk(true);
    setGalat(null);
    try {
      await kerjaFetch(`/cetakan/${id}/aktif`, { method: "POST", body: { aktif } });
      await reload();
      onChanged(aktif ? "Cetakan diaktifkan." : "Cetakan dinonaktifkan.");
    } catch (failure) {
      setGalat(errorMessage(failure));
    } finally {
      setSibuk(false);
    }
  };

  const jenis = data.jadwal ? "Tugas berulang" : "Paket tugas";
  return (
    <>
      <Kepala
        judul={data.nama}
        keterangan={<>{jenis}{data.aktif ? "" : " · nonaktif"}{data.jadwal ? <> · {teksLahir(data)}</> : null}</>}
        onClose={onClose}
      />
      {data.jadwal && data.aktif ? <p className="text-sm text-foreground">{teksBerikutnya(data.berikutnya) ?? "Tidak berjalan selama ruang ini diarsipkan."}</p> : null}
      {!data.aktif ? <p className="rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">{data.jadwal ? "Nonaktif: tidak ada kartu yang lahir sampai diaktifkan kembali." : "Nonaktif: paket ini tidak bisa dijalankan sampai diaktifkan kembali."}</p> : null}
      {bolehJalan || pj ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {bolehJalan ? (
            <button type="button" className={primaryButton} disabled={sibuk} onClick={() => onJalankan({ id: data.id, nama: data.nama, jumlahKartu: data.kartu.length, perluSubjek: data.kartu.some((kartu) => perluSubjek(kartu.penugasan?.jenis)) })}>
              <Play className="h-4 w-4" aria-hidden="true" />Jalankan sekarang
            </button>
          ) : null}
          {pj ? <button type="button" className={secondaryButton} disabled={sibuk} onClick={() => setMenyunting(true)}><Pencil className="h-4 w-4" aria-hidden="true" />Sunting</button> : null}
          {pj ? <button type="button" className={secondaryButton} disabled={sibuk} onClick={() => void setAktif(!data.aktif)}>{data.aktif ? "Nonaktifkan" : "Aktifkan"}</button> : null}
        </div>
      ) : null}
      <ErrorNote message={galat} />

      <Bagian judul="Kartu yang dibuat" sisi={`${data.kartu.length} kartu`}>
        <ol className="space-y-2">
          {data.kartu.map((kartu) => (
            <li key={kartu.id} className="rounded-xl border border-border/70 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="break-words font-semibold text-foreground">{kartu.judul}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{kartu.papan.nama} · {kartu.kolom.nama}</p>
                </div>
                <AvatarStack people={kartu.orang.filter((person) => person.anggota)} />
              </div>
              {!kartu.kolom.tersedia ? <p className="mt-1.5 rounded-lg bg-warning-soft px-2 py-1 text-xs text-warning-ink">Kolom ini sudah dihapus atau kini menutup kartu. Kartu lahir di kolom terbuka pertama papan itu.</p> : null}
              {kartu.penugasan ? (
                <p className="mt-1.5 text-xs text-foreground">
                  Menurut peran: {kartu.penugasan.jenis === "POSITION" || kartu.penugasan.jenis === "UNIT" ? `${kartu.penugasan.label}, ${kartu.penugasan.nama}` : kartu.penugasan.label}
                </p>
              ) : null}
              {kartu.penugasan && !kartu.penugasan.tersedia ? (
                <p className="mt-1.5 rounded-lg bg-warning-soft px-2 py-1 text-xs text-warning-ink">
                  {kartu.penugasan.jenis === "UNIT" ? "Unit" : "Jabatan"} ini sudah tidak aktif di Direktori Organisasi. Kartunya lahir untuk orang yang menjalankan paket, atau tanpa penanggung jawab pada tugas berulang.
                </p>
              ) : null}
              {kartu.orang.some((person) => !person.anggota) ? (
                <p className="mt-1.5 rounded-lg bg-warning-soft px-2 py-1 text-xs text-warning-ink">
                  {kartu.orang.filter((person) => !person.anggota).map((person) => person.nama).join(", ")} sudah bukan anggota ruang dan dilewati saat kartu lahir.
                </p>
              ) : null}
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {kartu.tenggatOffsetHari !== null ? <span>Tenggat {teksOffset(kartu.tenggatOffsetHari)}</span> : <span>Tanpa tenggat</span>}
                {kartu.mulaiOffsetHari !== null ? <span>Mulai {teksOffset(kartu.mulaiOffsetHari)}</span> : null}
                {kartu.ceklis.length > 0 ? <span>{kartu.ceklis.reduce((sum, list) => sum + list.butir.length, 0)} butir ceklis</span> : null}
                {kartu.label.map((label) => <LabelChip key={label.id} label={label} />)}
              </div>
              {kartu.uraian.trim() ? <div className="mt-2 border-t border-border/60 pt-2 text-sm"><RichText html={kartu.uraian} /></div> : null}
            </li>
          ))}
        </ol>
        <p className="mt-2 text-xs text-muted-foreground">Hari H adalah {data.jadwal ? "tanggal periode jadwalnya" : "tanggal acuan yang dipilih saat paket dijalankan, bawaannya hari itu"}. Tenggat lahir pukul 16.00 dan mulai pukul 08.00 WIB.</p>
      </Bagian>

      <Bagian judul="Riwayat jalan">
        {data.jalan.length === 0 ? (
          <p className="rounded-xl bg-muted px-3 py-3 text-sm text-muted-foreground">Belum pernah dijalankan.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {data.jalan.map((jalan) => (
              <li key={`${jalan.pada}:${jalan.periode ?? ""}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2">
                <span className="text-foreground">{formatTanggal(jalan.pada)} · {jalan.oleh.nama}</span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {jalan.periode ? `Periode ${formatHari(jalan.periode)} · ` : jalan.tanggalAcuan ? `Hari H ${formatHari(jalan.tanggalAcuan)} · ` : ""}
                  {jalan.subjek ? `tentang ${jalan.subjek.nama} · ` : ""}{jalan.kartuDibuat} kartu
                </span>
              </li>
            ))}
          </ul>
        )}
      </Bagian>
      <p className="mt-4 text-xs text-muted-foreground">Dibuat {data.dibuatOleh.nama}, {formatTanggal(data.dibuatPada, false)}.</p>
    </>
  );
}

// ── editing ─────────────────────────────────────────────────────

const JENIS: Array<{ id: JenisCetakan; nama: string }> = [
  { id: "harian", nama: "Setiap hari" },
  { id: "mingguan", nama: "Setiap minggu" },
  { id: "bulanan", nama: "Setiap bulan" },
  { id: "tahunan", nama: "Setiap tahun" },
];

export function Penyunting({
  ruang,
  batas,
  awal,
  kotor,
  onBatal,
  onSimpan,
  preview,
}: {
  ruang: RuangDetail;
  batas: { kartu: number; butir: number };
  /** The stored cetakan, or null for a new one. */
  awal: CetakanDetail | null;
  kotor: { current: boolean };
  onBatal: () => void;
  onSimpan: (id: string) => void;
  preview?: Papan[];
}) {
  const papan = useLoad<Papan[]>(() => Promise.all(ruang.papan.map((item) => kerjaFetch<Papan>(`/papan/${item.id}`))), ruang.id, preview);
  if (papan.state.status === "loading") return <><Kepala judul={awal ? "Sunting cetakan" : "Cetakan baru"} onClose={onBatal} /><StateCard kind="loading" title="Memuat papan ruang" /></>;
  if (papan.state.status === "error") return <><Kepala judul={awal ? "Sunting cetakan" : "Cetakan baru"} onClose={onBatal} /><StateCard kind="error" title="Papan ruang belum dapat dimuat" body={papan.state.message} /></>;
  if (papan.state.data.length === 0) return <><Kepala judul="Cetakan baru" onClose={onBatal} /><StateCard kind="empty" title="Ruang ini belum punya papan" body="Tambahkan papan di Pengaturan ruang, lalu buat cetakan." /></>;
  return <Formulir ruang={ruang} batas={batas} awal={awal} papan={papan.state.data} kotor={kotor} onBatal={onBatal} onSimpan={onSimpan} />;
}

function Formulir({ ruang, batas, awal, papan, kotor, onBatal, onSimpan }: {
  ruang: RuangDetail;
  batas: { kartu: number; butir: number };
  awal: CetakanDetail | null;
  papan: Papan[];
  kotor: { current: boolean };
  onBatal: () => void;
  onSimpan: (id: string) => void;
}) {
  const [mulai] = useState(() => (awal ? drafDari(awal, papan) : { draf: drafKosong(), catatan: [] }));
  const [draf, setDraf] = useState<Draf>(mulai.draf);
  // The card being edited: a copy, so "Batal" leaves the draft as it was.
  const [langkah, setLangkah] = useState<{ indeks: number; kartu: DrafKartu } | null>(null);
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);

  const ubah = (next: Partial<Draf>) => {
    kotor.current = true;
    setGalat(null);
    setDraf((current) => ({ ...current, ...next }));
  };
  const berulang = draf.jenis !== "paket";
  const maks = draf.jenis === "paket" ? 0 : MAKS_LAHIR[draf.jenis];

  if (langkah) {
    return (
      <KartuForm
        key={langkah.kartu.kunci}
        awal={langkah.kartu}
        baru={langkah.indeks >= draf.kartu.length}
        nomor={langkah.indeks + 1}
        papan={papan}
        ruang={ruang}
        berulang={draf.jenis !== "paket"}
        batasButir={batas.butir}
        onBatal={() => setLangkah(null)}
        onPakai={(kartu) => {
          const next = [...draf.kartu];
          next[langkah.indeks] = kartu;
          ubah({ kartu: next });
          setLangkah(null);
        }}
      />
    );
  }

  const simpan = async () => {
    const masalah = periksaDraf(draf, batas);
    if (masalah) return setGalat(masalah);
    setSibuk(true);
    setGalat(null);
    try {
      const hasil = awal
        ? await kerjaFetch<{ id: string }>(`/cetakan/${awal.id}`, { method: "PUT", body: badanDari(draf) })
        : await kerjaFetch<{ id: string }>(`/ruang/${ruang.id}/cetakan`, { method: "POST", body: badanDari(draf) });
      onSimpan(hasil.id);
    } catch (failure) {
      setGalat(errorMessage(failure, "Cetakan belum bisa disimpan."));
    } finally {
      setSibuk(false);
    }
  };
  const pindah = (indeks: number, arah: -1 | 1) => {
    const next = [...draf.kartu];
    const [item] = next.splice(indeks, 1);
    if (!item) return;
    next.splice(indeks + arah, 0, item);
    ubah({ kartu: next });
  };
  const namaKolom = (kartu: DrafKartu) => {
    const board = papan.find((item) => item.id === kartu.papanId);
    const kolom = board?.kolom.find((item) => item.id === kartu.kolomId);
    return `${board?.nama ?? "Papan"} · ${kolom?.nama ?? "kolom belum dipilih"}`;
  };

  return (
    <>
      <Kepala judul={awal ? "Sunting cetakan" : "Cetakan baru"} keterangan={ruang.nama} onClose={onBatal} />
      {mulai.catatan.map((catatan) => <p key={catatan} className="mb-2 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning-ink">{catatan}</p>)}
      <div className="space-y-4">
        <Field label="Nama cetakan">
          <input className="sq-admin-input" maxLength={120} value={draf.nama} onChange={(event) => ubah({ nama: event.target.value })} placeholder="Misalnya: Laporan bulanan unit" />
        </Field>
        <fieldset>
          <legend className="mb-1.5 block text-xs font-bold text-brand-heading">Cara dijalankan</legend>
          <div role="radiogroup" aria-label="Cara dijalankan" className="grid gap-2 sm:grid-cols-2">
            <Pilihan
              aktif={!berulang}
              judul="Paket tugas"
              uraian="Dijalankan dengan tombol, kapan pun diperlukan."
              onPilih={() => ubah({ jenis: "paket" })}
            />
            <Pilihan
              aktif={berulang}
              judul="Tugas berulang"
              uraian="Kartu lahir sendiri sesuai jadwal."
              onPilih={() => { if (!berulang) ubah({ jenis: "bulanan", lahirHMinus: 0 }); }}
            />
          </div>
        </fieldset>
        {berulang ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Jadwal">
              <select
                className="sq-admin-input"
                value={draf.jenis}
                onChange={(event) => {
                  const jenis = event.target.value as Exclude<JenisCetakan, "paket">;
                  ubah({ jenis, lahirHMinus: Math.min(draf.lahirHMinus, MAKS_LAHIR[jenis]) });
                }}
              >
                {JENIS.map((item) => <option key={item.id} value={item.id}>{item.nama}</option>)}
              </select>
            </Field>
            {draf.jenis === "mingguan" ? (
              <Field label="Hari">
                <select className="sq-admin-input" value={draf.hari} onChange={(event) => ubah({ hari: Number(event.target.value) })}>
                  {HARI.map((nama, index) => <option key={nama} value={index + 1}>{nama}</option>)}
                </select>
              </Field>
            ) : null}
            {draf.jenis === "tahunan" ? (
              <Field label="Bulan">
                <select className="sq-admin-input" value={draf.bulan} onChange={(event) => ubah({ bulan: Number(event.target.value) })}>
                  {BULAN.map((nama, index) => <option key={nama} value={index + 1}>{nama}</option>)}
                </select>
              </Field>
            ) : null}
            {draf.jenis === "bulanan" || draf.jenis === "tahunan" ? (
              <Field label="Tanggal" helper="Tanggal 29–31 jatuh pada hari terakhir bulan yang lebih pendek.">
                <select className="sq-admin-input" value={draf.tanggal} onChange={(event) => ubah({ tanggal: Number(event.target.value) })}>
                  {Array.from({ length: 31 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
                </select>
              </Field>
            ) : null}
            {maks > 0 ? (
              <Field label="Kartu lahir berapa hari sebelumnya" helper={`0 sampai ${maks} hari. 0 berarti lahir pada harinya.`}>
                <input
                  type="number"
                  inputMode="numeric"
                  className="sq-admin-input"
                  min={0}
                  max={maks}
                  value={draf.lahirHMinus}
                  onChange={(event) => ubah({ lahirHMinus: Math.max(0, Math.min(maks, Math.trunc(Number(event.target.value)) || 0)) })}
                />
              </Field>
            ) : null}
          </div>
        ) : null}
      </div>

      <Bagian judul="Kartu yang dibuat" sisi={`${draf.kartu.length} dari ${batas.kartu}`}>
        {draf.kartu.length === 0 ? (
          <p className="rounded-xl bg-muted px-3 py-3 text-sm text-muted-foreground">Belum ada kartu. Tambahkan kartu pertama: judul, kolom tujuan, dan tenggatnya dihitung dari hari H.</p>
        ) : (
          <ol className="space-y-2">
            {draf.kartu.map((kartu, indeks) => (
              <li key={kartu.kunci} className="flex flex-col gap-2 rounded-xl border border-border/70 p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="break-words font-semibold text-foreground">{indeks + 1}. {kartu.judul}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {namaKolom(kartu)} · {kartu.tenggat === null ? "tanpa tenggat" : `tenggat ${teksOffset(kartu.tenggat)}`}
                    {kartu.orang.length > 0 ? ` · ${kartu.orang.length} orang` : ""}{kartu.penugasan ? ` · ${kartu.penugasan.ref ? kartu.penugasan.nama : PERAN_LABEL[kartu.penugasan.jenis].toLowerCase()}` : ""}
                    {jumlahButir(kartu) > 0 ? ` · ${jumlahButir(kartu)} butir` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <IkonBtn label={`Naikkan kartu ${indeks + 1}`} disabled={indeks === 0} onClick={() => pindah(indeks, -1)}><ArrowUp className="h-4 w-4" aria-hidden="true" /></IkonBtn>
                  <IkonBtn label={`Turunkan kartu ${indeks + 1}`} disabled={indeks === draf.kartu.length - 1} onClick={() => pindah(indeks, 1)}><ArrowDown className="h-4 w-4" aria-hidden="true" /></IkonBtn>
                  <IkonBtn label={`Hapus kartu ${indeks + 1}`} onClick={() => ubah({ kartu: draf.kartu.filter((_, other) => other !== indeks) })}><Trash2 className="h-4 w-4" aria-hidden="true" /></IkonBtn>
                  <button type="button" aria-label={`Sunting kartu ${indeks + 1}`} className={`${secondaryButton} ml-auto sm:ml-1`} onClick={() => setLangkah({ indeks, kartu: { ...kartu } })}>Sunting</button>
                </div>
              </li>
            ))}
          </ol>
        )}
        <button
          type="button"
          className={`${secondaryButton} mt-2`}
          disabled={draf.kartu.length >= batas.kartu}
          onClick={() => setLangkah({ indeks: draf.kartu.length, kartu: kartuKosong(papan[0]) })}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />Tambah kartu
        </button>
      </Bagian>

      <ErrorNote message={galat} />
      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" className={secondaryButton} onClick={onBatal} disabled={sibuk}>Batal</button>
        <button type="button" className={primaryButton} onClick={() => void simpan()} disabled={sibuk}>Simpan cetakan</button>
      </div>
    </>
  );
}

function Pilihan({ aktif, judul, uraian, onPilih }: { aktif: boolean; judul: string; uraian: string; onPilih: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={aktif}
      onClick={onPilih}
      className={`rounded-xl border px-3 py-2.5 text-left ${aktif ? "border-brand-primary bg-brand-primary-pale" : "border-border bg-surface-raised hover:bg-muted/60"}`}
    >
      <span className={`block text-sm font-bold ${aktif ? "text-brand-primary-deep" : "text-foreground"}`}>{judul}</span>
      <span className="mt-0.5 block text-xs text-muted-foreground">{uraian}</span>
    </button>
  );
}

function IkonBtn({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40">
      {children}
    </button>
  );
}

/** A day offset from hari H: none, on the day, or a number of days after or before it. */
function OffsetField({ label, kosong, value, onChange }: { label: string; kosong: string; value: number | null; onChange: (value: number | null) => void }) {
  const arah = value === null ? "kosong" : value === 0 ? "h" : value > 0 ? "sesudah" : "sebelum";
  const hari = value === null || value === 0 ? 1 : Math.abs(value);
  const pilih = (next: string) => onChange(next === "kosong" ? null : next === "h" ? 0 : next === "sesudah" ? hari : -hari);
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <select aria-label={label} className="sq-admin-input" value={arah} onChange={(event) => pilih(event.target.value)}>
          <option value="kosong">{kosong}</option>
          <option value="h">Hari H</option>
          <option value="sesudah">Sesudah H</option>
          <option value="sebelum">Sebelum H</option>
        </select>
      </div>
      {arah === "sesudah" || arah === "sebelum" ? (
        <>
          <div className="w-20 shrink-0">
            <input
              type="number"
              inputMode="numeric"
              aria-label={`${label}: jumlah hari`}
              className="sq-admin-input"
              min={1}
              max={365}
              value={hari}
              onChange={(event) => {
                const jumlah = Math.max(1, Math.min(365, Math.trunc(Number(event.target.value)) || 1));
                onChange(arah === "sesudah" ? jumlah : -jumlah);
              }}
            />
          </div>
          <span className="shrink-0 text-sm text-muted-foreground">hari</span>
        </>
      ) : null}
    </div>
  );
}

function Kelompok({ judul, sisi, children }: { judul: string; sisi?: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="text-xs font-bold text-brand-heading">{judul}</span>
        {sisi ? <span className="text-xs tabular-nums text-muted-foreground">{sisi}</span> : null}
      </div>
      {children}
    </div>
  );
}

function KartuForm({ awal, baru, nomor, papan, ruang, berulang, batasButir, onBatal, onPakai }: {
  awal: DrafKartu;
  baru: boolean;
  nomor: number;
  papan: Papan[];
  ruang: RuangDetail;
  berulang: boolean;
  batasButir: number;
  onBatal: () => void;
  onPakai: (kartu: DrafKartu) => void;
}) {
  const [kartu, setKartu] = useState<DrafKartu>(awal);
  const [galat, setGalat] = useState<string | null>(null);
  const uraian = useRef(awal.uraian);
  const ubah = (next: Partial<DrafKartu>) => {
    setGalat(null);
    setKartu((current) => ({ ...current, ...next }));
  };
  const board = papan.find((item) => item.id === kartu.papanId) ?? papan[0];
  const kolom = kolomTerbuka(board);
  const anggota = ruang.anggota.filter((member) => member.peran !== "peninjau" && member.aktif);
  const butir = jumlahButir(kartu);
  const alih = (list: string[], id: string) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);
  const ubahCeklis = (indeks: number, next: Partial<DrafKartu["ceklis"][number]>) => ubah({ ceklis: kartu.ceklis.map((list, other) => (other === indeks ? { ...list, ...next } : list)) });

  const pakai = () => {
    const hasil = { ...kartu, uraian: uraian.current };
    const masalah = periksaKartu(hasil, batasButir);
    if (masalah) return setGalat(masalah);
    onPakai(hasil);
  };

  return (
    <>
      <Kepala judul={baru ? `Kartu ${nomor} (baru)` : `Kartu ${nomor}`} keterangan="Belum tersimpan sampai Anda menekan Simpan cetakan." onClose={onBatal} onKembali={onBatal} />
      <div className="space-y-4">
        <Field label="Judul kartu">
          <input className="sq-admin-input" maxLength={200} value={kartu.judul} onChange={(event) => ubah({ judul: event.target.value })} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          {papan.length > 1 ? (
            <Field label="Papan">
              <select
                className="sq-admin-input"
                value={board?.id ?? ""}
                onChange={(event) => {
                  const next = papan.find((item) => item.id === event.target.value);
                  // Labels belong to a board, so they do not follow the card to another one.
                  ubah({ papanId: event.target.value, kolomId: kolomTerbuka(next)[0]?.id ?? "", label: [] });
                }}
              >
                {papan.map((item) => <option key={item.id} value={item.id}>{item.nama}</option>)}
              </select>
            </Field>
          ) : null}
          <Field label="Kolom tujuan" helper="Kartu lahir di kolom yang belum selesai.">
            <select className="sq-admin-input" value={kartu.kolomId} onChange={(event) => ubah({ kolomId: event.target.value })}>
              {kolom.length === 0 ? <option value="">Tidak ada kolom terbuka</option> : null}
              {kolom.map((item) => <option key={item.id} value={item.id}>{item.nama}</option>)}
            </select>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Kelompok judul="Tenggat"><OffsetField label="Tenggat" kosong="Tanpa tenggat" value={kartu.tenggat} onChange={(tenggat) => ubah({ tenggat })} /></Kelompok>
          <Kelompok judul="Mulai"><OffsetField label="Mulai" kosong="Tanpa tanggal mulai" value={kartu.mulai} onChange={(mulai) => ubah({ mulai })} /></Kelompok>
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">Hari H adalah tanggal periode pada tugas berulang, atau tanggal acuan yang dipilih saat paket dijalankan.</p>

        <Kelompok judul="Penanggung jawab baku">
          {anggota.length === 0 ? (
            <p className="rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">Ruang ini belum punya anggota yang bisa ditugaskan.</p>
          ) : (
            <ul className="grid gap-1 sm:grid-cols-2">
              {anggota.map((person) => {
                const on = kartu.orang.includes(person.id);
                return (
                  <li key={person.id}>
                    <button type="button" aria-pressed={on} onClick={() => ubah({ orang: alih(kartu.orang, person.id) })} className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium ${on ? "bg-brand-primary-pale text-brand-primary-deep" : "hover:bg-muted/60"}`}>
                      <PilihKotak checked={on} />
                      <Avatar orang={person} />
                      <span className="min-w-0 flex-1 truncate">{person.nama}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Kelompok>

        <Kelompok judul="Penugasan menurut peran">
          <PenugasanField ruangId={ruang.id} berulang={berulang} value={kartu.penugasan} onChange={(penugasan) => ubah({ penugasan })} />
        </Kelompok>

        <Kelompok judul="Label">
          {(board?.label ?? []).length === 0 ? (
            <p className="rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">Papan ini belum punya label.</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {(board?.label ?? []).map((label) => {
                const on = kartu.label.includes(label.id);
                return (
                  <li key={label.id}>
                    <button type="button" aria-pressed={on} onClick={() => ubah({ label: alih(kartu.label, label.id) })} className={`inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-2 py-1 ${on ? "border-brand-primary bg-brand-primary-pale" : "border-border bg-surface-raised"}`}>
                      <PilihKotak checked={on} />
                      <LabelChip label={label} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Kelompok>

        <Kelompok judul="Ceklis" sisi={`${butir} dari ${batasButir} butir`}>
          <div className="space-y-3">
            {kartu.ceklis.map((list, indeks) => (
              <div key={indeks} className="rounded-xl border border-border/70 p-3">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1"><input aria-label={`Nama ceklis ${indeks + 1}`} className="sq-admin-input" maxLength={120} placeholder="Nama ceklis" value={list.nama} onChange={(event) => ubahCeklis(indeks, { nama: event.target.value })} /></div>
                  <IkonBtn label={`Hapus ceklis ${indeks + 1}`} onClick={() => ubah({ ceklis: kartu.ceklis.filter((_, other) => other !== indeks) })}><Trash2 className="h-4 w-4" aria-hidden="true" /></IkonBtn>
                </div>
                <ul className="mt-2 space-y-2">
                  {list.butir.map((item, nomorButir) => (
                    <li key={nomorButir} className="rounded-lg bg-muted/50 p-2">
                      <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <input
                            aria-label={`Butir ${nomorButir + 1} ceklis ${indeks + 1}`}
                            className="sq-admin-input"
                            maxLength={300}
                            placeholder="Nama butir"
                            value={item.nama}
                            onChange={(event) => ubahCeklis(indeks, { butir: list.butir.map((other, at) => (at === nomorButir ? { ...other, nama: event.target.value } : other)) })}
                          />
                        </div>
                        <IkonBtn label={`Hapus butir ${nomorButir + 1} ceklis ${indeks + 1}`} onClick={() => ubahCeklis(indeks, { butir: list.butir.filter((_, at) => at !== nomorButir) })}><X className="h-4 w-4" aria-hidden="true" /></IkonBtn>
                      </div>
                      <div className="mt-2">
                        <OffsetField
                          label={`Tenggat butir ${nomorButir + 1} ceklis ${indeks + 1}`}
                          kosong="Tanpa tenggat"
                          value={item.offset}
                          onChange={(offset) => ubahCeklis(indeks, { butir: list.butir.map((other, at) => (at === nomorButir ? { ...other, offset } : other)) })}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
                <button type="button" className={`${secondaryButton} mt-2`} disabled={butir >= batasButir} onClick={() => ubahCeklis(indeks, { butir: [...list.butir, { nama: "", offset: null }] })}>
                  <Plus className="h-4 w-4" aria-hidden="true" />Tambah butir
                </button>
              </div>
            ))}
            <button type="button" className={secondaryButton} disabled={kartu.ceklis.length >= batasButir} onClick={() => ubah({ ceklis: [...kartu.ceklis, { nama: "", butir: [] }] })}>
              <Plus className="h-4 w-4" aria-hidden="true" />Tambah ceklis
            </button>
          </div>
        </Kelompok>

        <Kelompok judul="Uraian">
          <Composer initialHtml={awal.uraian} members={anggota} label="Uraian kartu" placeholder="Tulis uraian. Ketik @ untuk menyebut anggota ruang." onChange={(html, text) => { uraian.current = text.length > 0 ? html : ""; }} />
        </Kelompok>
      </div>

      <ErrorNote message={galat} />
      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" className={secondaryButton} onClick={onBatal}>Batal</button>
        <button type="button" className={primaryButton} onClick={pakai}>Pakai kartu ini</button>
      </div>
    </>
  );
}

const PILIHAN_PERAN: Array<{ id: PeranJenis | ""; nama: string }> = [
  { id: "", nama: "Tidak ada" },
  { id: "POSITION", nama: PERAN_LABEL.POSITION },
  { id: "UNIT", nama: PERAN_LABEL.UNIT },
  { id: "SUBJECT_MANAGER", nama: PERAN_LABEL.SUBJECT_MANAGER },
  { id: "SUBJECT", nama: PERAN_LABEL.SUBJECT },
];

/**
 * KERJA-IMPL-005 §3: one role rule per baku card. The person is found when the card is born; a seat
 * or unit is picked from the Organization Directory by name (the list never shows people).
 */
function PenugasanField({ ruangId, berulang, value, onChange }: {
  ruangId: string;
  /** A tugas berulang is about no one: the subject rules are not offered (KERJA-IMPL-005 §3). */
  berulang: boolean;
  value: DrafPenugasan | null;
  onChange: (value: DrafPenugasan | null) => void;
}) {
  const jenis = value?.jenis ?? "";
  const pilihan = PILIHAN_PERAN.filter((item) => !berulang || !perluSubjek(item.id || null) || item.id === jenis);
  const pilihTempat = jenis === "POSITION" || jenis === "UNIT";
  return (
    <div className="space-y-2">
      <select
        aria-label="Penugasan menurut peran"
        className="sq-admin-input"
        value={jenis}
        onChange={(event) => {
          const next = event.target.value as PeranJenis | "";
          onChange(next === "" ? null : { jenis: next, ref: null, nama: PERAN_LABEL[next] });
        }}
      >
        {pilihan.map((item) => <option key={item.id} value={item.id}>{item.nama}</option>)}
      </select>
      {value && pilihTempat ? <PilihTempat ruangId={ruangId} value={value} onChange={onChange} /> : null}
      <p className="text-xs text-muted-foreground">
        {jenis === ""
          ? "Pilih peran bila orangnya bisa berganti, misalnya pemegang jabatan atau atasan pegawai baru."
          : perluSubjek(value?.jenis)
            ? "Orang yang bersangkutan dipilih saat paket dijalankan. Bila tidak ada, kartu jatuh ke orang yang menjalankan paket."
            : "Orangnya ditentukan saat kartu lahir. Bila kosong atau bukan anggota ruang, kartu jatuh ke orang yang menjalankan paket."}
      </p>
    </div>
  );
}

function PilihTempat({ ruangId, value, onChange }: { ruangId: string; value: DrafPenugasan; onChange: (value: DrafPenugasan) => void }) {
  const [cari, setCari] = useState("");
  const [hasil, setHasil] = useState<PilihanPeran | null>(null);
  const [galat, setGalat] = useState<string | null>(null);
  useEffect(() => {
    let batal = false;
    const timer = window.setTimeout(() => {
      kerjaFetch<PilihanPeran>(`/ruang/${ruangId}/peran-organisasi?q=${encodeURIComponent(cari.trim())}`)
        .then((data) => { if (!batal) { setHasil(data); setGalat(null); } })
        .catch((failure: unknown) => { if (!batal) setGalat(errorMessage(failure, "Daftar jabatan dan unit belum dapat dimuat.")); });
    }, 250);
    return () => { batal = true; window.clearTimeout(timer); };
  }, [ruangId, cari]);
  const jabatan = value.jenis === "POSITION";
  const pilihan = jabatan
    ? (hasil?.jabatan ?? []).map((item) => ({ id: item.id, nama: item.nama, rincian: item.unit }))
    : (hasil?.unit ?? []).map((item) => ({ id: item.id, nama: item.nama, rincian: null }));
  return (
    <div className="rounded-xl border border-border/70 p-3">
      <p className="text-sm text-foreground">
        {value.ref ? <>Terpilih: <span className="font-semibold">{value.nama}</span></> : <span className="text-muted-foreground">{jabatan ? "Belum ada jabatan yang dipilih." : "Belum ada unit yang dipilih."}</span>}
      </p>
      <input
        type="search"
        aria-label={jabatan ? "Cari jabatan" : "Cari unit"}
        className="sq-admin-input mt-2"
        maxLength={100}
        placeholder={jabatan ? "Cari nama jabatan atau unit" : "Cari nama unit"}
        value={cari}
        onChange={(event) => setCari(event.target.value)}
      />
      <ErrorNote message={galat} />
      {hasil && pilihan.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Tidak ada yang cocok.</p> : null}
      <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">
        {pilihan.map((item) => {
          const on = value.ref === item.id;
          return (
            <li key={item.id}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ jenis: value.jenis, ref: item.id, nama: item.rincian ? `${item.nama} (${item.rincian})` : item.nama })}
                className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm ${on ? "bg-brand-primary-pale text-brand-primary-deep" : "hover:bg-muted/60"}`}
              >
                <PilihKotak checked={on} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{item.nama}</span>
                  {item.rincian ? <span className="block truncate text-xs text-muted-foreground">{item.rincian}</span> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
