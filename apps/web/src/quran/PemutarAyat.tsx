import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";

import { Pause, Play, Settings2, SkipBack, SkipForward, X } from "lucide-react";

import { DetailDialog } from "@/components/DetailDialog";
import { muatQari, type Edisi, type Surah } from "@/quran/api";
import { Pemutar, UrutanAyat, posisi, type Rentang, type Setelan, type Tampilan, type Ulang } from "@/quran/pemutar";

const TAMPILAN_MATI: Tampilan | null = null;
const tanpaLangganan = () => () => undefined;

export interface Murattal {
  pemutar: Pemutar;
  urutan: UrutanAyat;
  qari: { id: string; nama: string }[];
  ayatHalaman: string[];
  ayatJuz: string[];
}

/** The player for this edition, or null when it carries no recitation to play. */
export function useMurattal(edisi: Edisi | null, surah: Surah[]): Murattal | null {
  const murattal = useMemo(() => {
    const { ayat_halaman: ayatHalaman, ayat_juz: ayatJuz } = edisi?.navigasi ?? {};
    const awal = edisi?.audio?.[0];
    if (!edisi?.audio || !awal || !ayatHalaman?.length || !ayatJuz?.length || surah.length === 0) return null;
    const urutan = new UrutanAyat(surah);
    return { pemutar: new Pemutar(urutan, awal.id, muatQari), urutan, qari: edisi.audio, ayatHalaman, ayatJuz };
  }, [edisi, surah]);
  useEffect(() => () => murattal?.pemutar.berhenti(), [murattal]);
  return murattal;
}

export function useTampilanPemutar(murattal: Murattal | null): Tampilan | null {
  return useSyncExternalStore(
    murattal ? murattal.pemutar.langganan : tanpaLangganan,
    murattal ? murattal.pemutar.baca : () => TAMPILAN_MATI,
    murattal ? murattal.pemutar.baca : () => TAMPILAN_MATI,
  );
}

/** The page an ayah is printed on. */
export function halamanAyat(m: Pick<Murattal, "urutan" | "ayatHalaman">, nomor: number): number {
  return posisi(m.ayatHalaman.map((k) => m.urutan.nomor(k)), nomor) + 1;
}

function namaAyat(m: Murattal, surah: Surah[], nomor: number): string {
  const b = m.urutan.bagian(nomor);
  return `${surah[b.surah - 1]?.nama_latin ?? `Surah ${b.surah}`}: ${b.ayat}`;
}

/** The buttons of the lock screen and of a headset, where the device has them. */
export function useKendaliPerangkat(m: Murattal | null, tampilan: Tampilan | null, surah: Surah[]) {
  const ayat = tampilan?.ayat ?? null;
  const main = tampilan?.keadaan === "main" || tampilan?.keadaan === "memuat";
  const qari = m?.qari.find((q) => q.id === tampilan?.setelan.qari)?.nama;
  useEffect(() => {
    const sesi = "mediaSession" in navigator ? navigator.mediaSession : null;
    if (!sesi || !m || ayat === null) return;
    sesi.metadata = new MediaMetadata({ title: namaAyat(m, surah, ayat), artist: qari ?? "", album: "Al-Qur'an" });
    sesi.playbackState = main ? "playing" : "paused";
  }, [m, ayat, main, qari, surah]);
  const hidup = ayat !== null;
  useEffect(() => {
    const sesi = "mediaSession" in navigator ? navigator.mediaSession : null;
    if (!sesi || !m || !hidup) return;
    const tombol: [MediaSessionAction, () => void][] = [
      ["play", () => m.pemutar.lanjut()],
      ["pause", () => m.pemutar.jeda()],
      ["previoustrack", () => m.pemutar.lompat(-1)],
      ["nexttrack", () => m.pemutar.lompat(1)],
    ];
    for (const [aksi, jalankan] of tombol) sesi.setActionHandler(aksi, jalankan);
    return () => {
      for (const [aksi] of tombol) sesi.setActionHandler(aksi, null);
      sesi.metadata = null;
      sesi.playbackState = "none";
    };
  }, [m, hidup]);
}

const TOMBOL =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-brand-primary-deep transition hover:bg-brand-primary-pale focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** What is playing, and the few buttons a listener needs. The rest is behind "Setelan". */
export function BilahPemutar({
  murattal: m,
  tampilan,
  surah,
  onKeAyat,
  onSetelan,
}: {
  murattal: Murattal;
  tampilan: Tampilan;
  surah: Surah[];
  onKeAyat: () => void;
  onSetelan: () => void;
}) {
  if (tampilan.ayat === null) return null;
  const main = tampilan.keadaan === "main" || tampilan.keadaan === "memuat";
  const gagal = tampilan.keadaan === "gagal";
  const keterangan = gagal
    ? "Belum bisa diputar. Periksa internet Anda."
    : tampilan.keadaan === "memuat"
      ? "Memuat\u2026"
      : m.qari.find((q) => q.id === tampilan.setelan.qari)?.nama;
  return (
    <div role="group" aria-label="Pemutar murattal" className="mx-auto flex w-full max-w-3xl items-center gap-0.5 px-2 py-1 sm:gap-1 sm:px-4">
      <button
        type="button"
        onClick={onKeAyat}
        title="Buka halaman ayat ini"
        className="min-h-11 min-w-0 flex-1 rounded-xl px-2 text-left hover:bg-brand-primary-pale/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="block truncate text-sm font-semibold text-brand-heading">{namaAyat(m, surah, tampilan.ayat)}</span>
        <span role={gagal ? "alert" : undefined} className={`block truncate text-xs ${gagal ? "text-destructive" : "text-muted-foreground"}`}>
          {keterangan}
        </span>
      </button>
      <button type="button" className={TOMBOL} onClick={() => m.pemutar.lompat(-1)} aria-label="Ayat sebelumnya">
        <SkipBack className="size-5" aria-hidden="true" />
      </button>
      <button
        type="button"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-primary-deep text-white transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => (main ? m.pemutar.jeda() : m.pemutar.lanjut())}
        aria-label={main ? "Jeda" : gagal ? "Coba lagi" : "Lanjutkan"}
      >
        {main ? <Pause className="size-5" aria-hidden="true" /> : <Play className="size-5" aria-hidden="true" />}
      </button>
      <button type="button" className={TOMBOL} onClick={() => m.pemutar.lompat(1)} aria-label="Ayat berikutnya">
        <SkipForward className="size-5" aria-hidden="true" />
      </button>
      <button type="button" className={TOMBOL} onClick={onSetelan} aria-label="Setelan murattal">
        <Settings2 className="size-5" aria-hidden="true" />
      </button>
      <button type="button" className={TOMBOL} onClick={() => m.pemutar.berhenti()} aria-label="Hentikan murattal">
        <X className="size-5" aria-hidden="true" />
      </button>
    </div>
  );
}

type Bagian = "halaman" | "surah" | "juz" | "rentang";
const BAGIAN: { nilai: Bagian; label: string }[] = [
  { nilai: "halaman", label: "Halaman ini" },
  { nilai: "surah", label: "Surah" },
  { nilai: "juz", label: "Juz" },
  { nilai: "rentang", label: "Rentang ayat" },
];
const ULANG: { nilai: Ulang; label: string }[] = [
  { nilai: 1, label: "Sekali" },
  { nilai: 2, label: "2 kali" },
  { nilai: 3, label: "3 kali" },
  { nilai: 5, label: "5 kali" },
  { nilai: "terus", label: "Terus-menerus" },
];

/** What to play and how. Settings take effect at once; the part to play waits for the button. */
export function PanelMurattal({
  murattal: m,
  setelan,
  surah,
  halaman,
  onTutup,
  onPutar,
}: {
  murattal: Murattal;
  setelan: Setelan;
  surah: Surah[];
  /** The pages on the screen, in reading order. */
  halaman: number[];
  onTutup: () => void;
  onPutar: (rentang: Rentang) => void;
}) {
  const layar = useMemo(() => m.urutan.rentangBagian(m.ayatHalaman, halaman[0]!, halaman[halaman.length - 1]!), [m, halaman]);
  const [bagian, setBagian] = useState<Bagian>("halaman");
  const [nomorSurah, setNomorSurah] = useState(() => m.urutan.bagian(layar.dari).surah);
  const [juz, setJuz] = useState(() => posisi(m.ayatJuz.map((k) => m.urutan.nomor(k)), layar.dari) + 1);
  const [dari, setDari] = useState(() => m.urutan.bagian(layar.dari).ayat);
  const [sampai, setSampai] = useState(() => m.urutan.bagian(layar.dari).ayat);
  useEffect(() => m.pemutar.siapkan(setelan.qari), [m, setelan.qari]);

  const jumlahAyat = surah[nomorSurah - 1]?.jumlah_ayat ?? 1;
  const rentang = (): Rentang => {
    if (bagian === "halaman") return layar;
    if (bagian === "juz") return m.urutan.rentangBagian(m.ayatJuz, juz);
    const utuh = m.urutan.rentangSurah(nomorSurah);
    return bagian === "surah" ? utuh : { dari: utuh.dari + dari - 1, sampai: utuh.dari + sampai - 1 };
  };
  const atur = (s: Partial<Setelan>) => m.pemutar.atur(s);
  const ayatAyat = (awal: number) => Array.from({ length: jumlahAyat - awal + 1 }, (_, i) => ({ nilai: awal + i, label: `${awal + i}` }));

  return (
    <DetailDialog title="Putar murattal" onClose={onTutup}>
      <div className="flex flex-col gap-5">
        <fieldset>
          <legend className="text-sm font-semibold text-brand-heading">Yang diputar</legend>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {BAGIAN.map((b) => (
              <label
                key={b.nilai}
                className={`flex min-h-11 cursor-pointer items-center justify-center rounded-xl border px-3 text-center text-sm font-semibold transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring ${
                  bagian === b.nilai ? "border-brand-primary-deep bg-brand-primary-pale text-brand-primary-deep" : "border-border text-muted-foreground hover:bg-surface-sunken"
                }`}
              >
                <input type="radio" name="bagian" className="sr-only" checked={bagian === b.nilai} onChange={() => setBagian(b.nilai)} />
                {b.label}
              </label>
            ))}
          </div>
          {bagian === "halaman" ? null : (
            <div className="mt-3 grid grid-cols-2 gap-3">
              {bagian === "juz" ? (
                <Pilihan label="Juz" lebar nilai={juz} onUbah={setJuz} pilihan={m.ayatJuz.map((_, i) => ({ nilai: i + 1, label: `Juz ${i + 1}` }))} />
              ) : (
                <Pilihan
                  label="Surah"
                  lebar
                  nilai={nomorSurah}
                  onUbah={(n) => {
                    setNomorSurah(n);
                    setDari(1);
                    setSampai(1);
                  }}
                  pilihan={surah.map((s) => ({ nilai: s.nomor, label: `${s.nomor}. ${s.nama_latin}` }))}
                />
              )}
              {bagian === "rentang" ? (
                <>
                  <Pilihan
                    label="Dari ayat"
                    nilai={dari}
                    onUbah={(n) => {
                      setDari(n);
                      setSampai((s) => Math.max(s, n));
                    }}
                    pilihan={ayatAyat(1)}
                  />
                  <Pilihan label="Sampai ayat" nilai={sampai} onUbah={setSampai} pilihan={ayatAyat(dari)} />
                </>
              ) : null}
            </div>
          )}
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
          <Pilihan label="Qari" lebar nilai={setelan.qari} onUbah={(qari) => atur({ qari })} pilihan={m.qari.map((q) => ({ nilai: q.id, label: q.nama }))} />
          <Pilihan label="Ulangi tiap ayat" nilai={setelan.ulangAyat} onUbah={(ulangAyat) => atur({ ulangAyat })} pilihan={ULANG} />
          <Pilihan label="Ulangi seluruhnya" nilai={setelan.ulangRentang} onUbah={(ulangRentang) => atur({ ulangRentang })} pilihan={ULANG} />
          <Pilihan
            label="Jeda setelah tiap ayat"
            nilai={setelan.jeda}
            onUbah={(jeda) => atur({ jeda })}
            pilihan={[
              { nilai: 0, label: "Tanpa jeda" },
              { nilai: 1, label: "Sepanjang ayatnya, untuk menirukan" },
            ]}
          />
          <Pilihan
            label="Kecepatan"
            nilai={setelan.kecepatan}
            onUbah={(kecepatan) => atur({ kecepatan })}
            pilihan={[
              { nilai: 0.75, label: "Lebih pelan (0,75\u00d7)" },
              { nilai: 1, label: "Biasa" },
              { nilai: 1.25, label: "Lebih cepat (1,25\u00d7)" },
            ]}
          />
          <Pilihan
            label="Berhenti otomatis"
            nilai={setelan.tidur}
            onUbah={(tidur) => atur({ tidur })}
            pilihan={[{ nilai: 0, label: "Tidak" }, ...[15, 30, 60].map((n) => ({ nilai: n, label: `Setelah ${n} menit` }))]}
          />
        </div>

        {/* Always in reach: on a phone the settings above are longer than the screen. */}
        <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-col gap-2 border-t border-border bg-surface-raised px-4 py-3 sm:flex-row-reverse sm:items-center sm:justify-between md:-mx-6 md:-mb-5 md:px-6">
          <button
            type="button"
            onClick={() => onPutar(rentang())}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-primary-deep px-6 text-sm font-bold text-white transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Play className="size-4" aria-hidden="true" />
            Putar
          </button>
          <p className="text-xs leading-5 text-muted-foreground">
            Rekaman diputar langsung dari Quran Foundation dan memakai internet Anda.
          </p>
        </div>
      </div>
    </DetailDialog>
  );
}

function Pilihan<T extends string | number>({
  label,
  nilai,
  pilihan,
  onUbah,
  lebar = false,
}: {
  label: string;
  nilai: T;
  pilihan: { nilai: T; label: string }[];
  onUbah: (nilai: T) => void;
  lebar?: boolean;
}): ReactNode {
  return (
    <label className={`flex min-w-0 flex-col gap-1 text-sm font-semibold text-brand-heading ${lebar ? "col-span-full" : ""}`}>
      {label}
      <select
        value={String(nilai)}
        onChange={(event) => {
          const terpilih = pilihan.find((p) => String(p.nilai) === event.target.value);
          if (terpilih) onUbah(terpilih.nilai);
        }}
        className="min-h-11 w-full rounded-xl border border-border bg-surface-raised px-3 text-base font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
      >
        {pilihan.map((p) => (
          <option key={String(p.nilai)} value={String(p.nilai)}>
            {p.label}
          </option>
        ))}
      </select>
    </label>
  );
}
