import { ArrowLeft, Play, Plus, Repeat } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { errorMessage, kerjaFetch, type DaftarCetakan, type JalanBody, type RuangDetail } from "@/kerja/api";
import { CetakanDialog, CetakanLink, type PermintaanJalan } from "@/kerja/CetakanDialog";
import { teksBerikutnya, teksLahir } from "@/kerja/cetakanDraf";
import { openCetakan } from "@/kerja/cetakanUrl";
import { formatTanggal, wibDate } from "@/kerja/format";
import { FlashNote, Lembar } from "@/kerja/massal";
import { Field, Link, PageHeader, primaryButton, secondaryButton, StateCard, useLoad } from "@/kerja/ui";

/**
 * KERJA-IMPL-002 §6, §8: the room's cetakan. Two lists of one entity — paket tugas (run with the
 * button) and tugas berulang (born by the daily job). Every role of the room reads this page;
 * pj and anggota run a paket; only the pj makes or edits a cetakan (§9). It is a page of its own
 * and not a tab of Pengaturan, because Pengaturan is the pj's alone.
 */
export function CetakanPage({ ruangId, preview }: { ruangId: string; preview?: { ruang: RuangDetail; daftar: DaftarCetakan } }) {
  const ruang = useLoad<RuangDetail>(() => kerjaFetch<RuangDetail>(`/ruang/${ruangId}`), ruangId, preview?.ruang);
  const daftar = useLoad<DaftarCetakan>(() => kerjaFetch<DaftarCetakan>(`/ruang/${ruangId}/cetakan`), ruangId, preview?.daftar);
  const [flash, setFlash] = useState<{ pesan: string; tautan?: { href: string; teks: string } } | null>(null);
  const [akanJalan, setAkanJalanState] = useState<PermintaanJalan | null>(null);
  // KERJA-IMPL-005 §4: day H of the run (today by default) and whom it is about.
  const [tanggalAcuan, setTanggalAcuan] = useState("");
  const [subjek, setSubjek] = useState("");
  const setAkanJalan = (item: PermintaanJalan | null) => {
    setAkanJalanState(item);
    setTanggalAcuan(wibDate(new Date().toISOString()));
    setSubjek("");
  };
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const [versi, setVersi] = useState(0);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 8000);
    return () => window.clearTimeout(timer);
  }, [flash]);

  if (ruang.state.status === "loading" || daftar.state.status === "loading") return <StateCard kind="loading" title="Memuat cetakan" />;
  if (ruang.state.status === "error" || daftar.state.status === "error") {
    const failed = ruang.state.status === "error" ? ruang.state : daftar.state.status === "error" ? daftar.state : null;
    const hilang = failed?.code === "tidak_ditemukan";
    return <StateCard kind="error" title={hilang ? "Ruang tidak ditemukan" : "Cetakan belum dapat dimuat"} body={hilang ? "Ruang ini tidak ada atau Anda bukan anggotanya." : failed?.message ?? ""} />;
  }
  const room = ruang.state.data;
  const data = daftar.state.data;
  const aktif = room.status === "aktif";
  const pj = data.peranSaya === "pj" && aktif;
  const bolehJalan = data.peranSaya !== "peninjau" && aktif;
  const paket = data.items.filter((item) => item.jadwal === null);
  const berulang = data.items.filter((item) => item.jadwal !== null);
  const papanPertama = room.papan[0];

  const jalankan = async () => {
    if (!akanJalan) return;
    setSibuk(true);
    setGalat(null);
    try {
      const body: JalanBody = { ...(tanggalAcuan ? { tanggal_acuan: tanggalAcuan } : {}), ...(subjek ? { subjek } : {}) };
      const hasil = await kerjaFetch<{ kartuDibuat: number }>(`/cetakan/${akanJalan.id}/jalankan`, { method: "POST", body });
      setFlash({ pesan: `${hasil.kartuDibuat} kartu dibuat dari paket "${akanJalan.nama}".`, ...(papanPertama ? { tautan: { href: `/papan/${papanPertama.id}`, teks: "Buka papan" } } : {}) });
      setAkanJalan(null);
      setVersi((value) => value + 1);
      await daftar.reload();
    } catch (failure) {
      setGalat(errorMessage(failure, "Paket tugas belum bisa dijalankan."));
    } finally {
      setSibuk(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={<Link href={papanPertama ? `/papan/${papanPertama.id}` : "/ruang"} className="inline-flex items-center gap-1 hover:underline"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />{room.nama}</Link>}
        icon={Repeat}
        title="Cetakan"
        actions={pj ? <button type="button" className={`${primaryButton} col-span-2`} onClick={() => openCetakan("baru")}><Plus className="h-4 w-4" aria-hidden="true" />Buat cetakan</button> : undefined}
      >
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Susunan kartu yang dipakai berulang. Paket tugas dijalankan dengan tombol; tugas berulang melahirkan kartunya sendiri sesuai jadwal.</p>
      </PageHeader>
      {flash ? <FlashNote message={flash.pesan} {...(flash.tautan ? { tautan: flash.tautan } : {})} /> : null}
      {!aktif ? <p className="mb-3 rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">Ruang ini diarsipkan. Cetakannya tidak berjalan dan tidak bisa diubah.</p> : null}

      {data.items.length === 0 ? (
        <StateCard
          kind="empty"
          title="Belum ada cetakan"
          body={pj
            ? "Buat paket tugas untuk pekerjaan yang susunannya selalu sama, atau tugas berulang untuk laporan rutin. Cara tercepat: di papan, pilih beberapa kartu yang baru selesai, lalu tekan Jadikan paket."
            : "Penanggung jawab ruang bisa membuat paket tugas dan tugas berulang di sini."}
          action={pj ? <button type="button" className={primaryButton} onClick={() => openCetakan("baru")}><Plus className="h-4 w-4" aria-hidden="true" />Buat cetakan</button> : undefined}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Daftar judul="Paket tugas" jumlah={paket.length} kosong="Belum ada paket tugas.">
            {paket.map((item) => (
              <Baris key={item.id} id={item.id} nama={item.nama} aktif={item.aktif} rincian={`${item.jumlahKartu} kartu · ${item.terakhirJalanPada ? `terakhir dijalankan ${formatTanggal(item.terakhirJalanPada, false)}` : "belum pernah dijalankan"}`}>
                {bolehJalan && item.aktif ? (
                  <button type="button" className={secondaryButton} onClick={() => { setGalat(null); setAkanJalan({ id: item.id, nama: item.nama, jumlahKartu: item.jumlahKartu }); }}>
                    <Play className="h-4 w-4" aria-hidden="true" />Jalankan sekarang
                  </button>
                ) : null}
              </Baris>
            ))}
          </Daftar>
          <Daftar judul="Tugas berulang" jumlah={berulang.length} kosong="Belum ada tugas berulang.">
            {berulang.map((item) => (
              <Baris key={item.id} id={item.id} nama={item.nama} aktif={item.aktif} rincian={`${item.jumlahKartu} kartu · ${teksLahir(item) ?? ""}`} tambahan={item.aktif ? teksBerikutnya(item.berikutnya) : null} />
            ))}
          </Daftar>
        </div>
      )}

      <CetakanDialog
        ruang={room}
        batas={data.batas}
        versi={versi}
        onChanged={(pesan) => { setFlash({ pesan }); void daftar.reload(); }}
        onJalankan={(item) => { setGalat(null); setAkanJalan(item); }}
      />

      {akanJalan ? (
        <Lembar judul="Jalankan paket tugas" galat={galat} onBatal={() => { if (!sibuk) setAkanJalan(null); }}>
          <p className="text-sm leading-6 text-muted-foreground">
            <span className="font-semibold text-foreground">{akanJalan.nama}</span> akan membuat {akanJalan.jumlahKartu} kartu baru di papan ruang ini. Tenggatnya dihitung dari hari H.
          </p>
          <div className="mt-4 space-y-3">
            <Field label="Hari H" helper="Misalnya tanggal rapat, tanggal pegawai mulai bekerja, atau tanggal serah terima. Bawaannya hari ini.">
              <input type="date" className="sq-admin-input" value={tanggalAcuan} min={batasAcuan(-365)} max={batasAcuan(365)} onChange={(event) => setTanggalAcuan(event.target.value)} disabled={sibuk} />
            </Field>
            {akanJalan.perluSubjek !== false ? (
              <Field label="Orang yang bersangkutan" helper="Diisi bila paket ini tentang satu orang. Kartu untuk orang itu atau atasannya ditugaskan menurut pilihan ini.">
                <select className="sq-admin-input" value={subjek} onChange={(event) => setSubjek(event.target.value)} disabled={sibuk}>
                  <option value="">Tidak ada</option>
                  {room.anggota.filter((person) => person.aktif).map((person) => <option key={person.id} value={person.id}>{person.nama}</option>)}
                </select>
              </Field>
            ) : null}
          </div>
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" className={secondaryButton} onClick={() => setAkanJalan(null)} disabled={sibuk}>Batal</button>
            <button type="button" className={primaryButton} onClick={() => void jalankan()} disabled={sibuk}>Jalankan sekarang</button>
          </div>
        </Lembar>
      ) : null}
    </>
  );
}

/** KERJA-IMPL-005 §4: hari H lies within 365 days of today (WIB), as the server checks. */
function batasAcuan(hari: number): string {
  return wibDate(new Date(Date.now() + hari * 86_400_000).toISOString());
}

function Daftar({ judul, jumlah, kosong, children }: { judul: string; jumlah: number; kosong: string; children: ReactNode }) {
  return (
    <section aria-label={judul}>
      <h2 className="mb-2 font-display text-base font-bold text-brand-heading">{judul}</h2>
      {jumlah === 0 ? <p className="rounded-xl bg-muted px-3 py-4 text-sm text-muted-foreground">{kosong}</p> : <ul className="space-y-2">{children}</ul>}
    </section>
  );
}

function Baris({ id, nama, aktif, rincian, tambahan, children }: { id: string; nama: string; aktif: boolean; rincian: string; tambahan?: string | null; children?: ReactNode }) {
  return (
    <li className="flex flex-col gap-2 rounded-2xl border border-border/70 bg-surface-raised p-3 sm:flex-row sm:items-center">
      <CetakanLink id={id} className="min-w-0 flex-1 rounded-lg hover:underline">
        <span className={`block break-words font-semibold ${aktif ? "text-foreground" : "text-muted-foreground"}`}>
          {nama}
          {aktif ? null : <span className="ml-2 inline-block rounded-md bg-muted px-1.5 py-0.5 align-middle text-xs font-bold text-muted-foreground">Nonaktif</span>}
        </span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{rincian}</span>
        {tambahan ? <span className="mt-0.5 block text-xs text-foreground">{tambahan}</span> : null}
      </CetakanLink>
      {children}
    </li>
  );
}
