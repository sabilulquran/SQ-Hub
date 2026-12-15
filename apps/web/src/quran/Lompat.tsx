import { useMemo, useState } from "react";

import { Search, X } from "lucide-react";

import { cariSurah, type Surah } from "@/quran/api";
import { HALAMAN_TERAKHIR } from "@/quran/routes";

/**
 * §8.4: jump to a page, a surah, a juz or a hizb, and search surah names in Latin and in Arabic.
 * One dialog rather than four, because they answer the same question — "take me there".
 */
export interface LompatProps {
  surah: Surah[];
  /** From `/edition`: the page each juz and hizb begins on. Null while the edition says nothing. */
  navigasi: { juz: number[]; hizb: number[] } | null;
  onTutup: () => void;
  onLompat: (halaman: number) => void;
}

export function Lompat({ surah, navigasi, onTutup, onLompat }: LompatProps) {
  const [kata, setKata] = useState("");
  const hasil = useMemo(() => cariSurah(surah, kata).slice(0, 40), [surah, kata]);
  const angka = Number(kata.trim());
  const halamanLangsung = Number.isInteger(angka) && angka >= 1 && angka <= HALAMAN_TERAKHIR ? angka : null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 sm:p-8" role="dialog" aria-modal="true" aria-label="Lompat ke">
      <div className="flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-border/70 bg-surface-raised shadow-[var(--shadow-overlay)]">
        <div className="flex items-center gap-2 border-b border-border/70 px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            autoFocus
            value={kata}
            onChange={(event) => setKata(event.target.value)}
            placeholder="Nama surah, nomor surah, atau nomor halaman"
            className="min-h-11 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            aria-label="Cari surah atau halaman"
          />
          <button type="button" onClick={onTutup} className="rounded-lg p-2 text-muted-foreground hover:bg-surface-sunken" aria-label="Tutup">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="overflow-y-auto">
          {halamanLangsung ? (
            <button
              type="button"
              onClick={() => onLompat(halamanLangsung)}
              className="flex w-full items-center justify-between border-b border-border/60 px-4 py-3 text-left hover:bg-brand-primary-pale/50"
            >
              <span className="text-sm font-semibold text-brand-heading">Buka halaman {halamanLangsung}</span>
              <span className="text-xs text-muted-foreground">Halaman</span>
            </button>
          ) : null}

          {navigasi ? (
            <>
              <PilihanAngka label="Juz" halaman={navigasi.juz} onPilih={onLompat} />
              <PilihanAngka label="Hizb" halaman={navigasi.hizb} onPilih={onLompat} />
            </>
          ) : null}

          <ul>
            {hasil.map((s) => (
              <li key={s.nomor}>
                <button
                  type="button"
                  onClick={() => onLompat(s.halaman_awal)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-brand-primary-pale/50"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-xs font-semibold text-muted-foreground">
                      {s.nomor}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-brand-heading">{s.nama_latin}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {s.arti} · {s.jumlah_ayat} ayat · {s.tempat_turun === "makkiyah" ? "Makkiyah" : "Madaniyah"}
                      </span>
                    </span>
                  </span>
                  <span className="font-arabic shrink-0 text-base text-brand-primary-deep">{s.nama_arab}</span>
                </button>
              </li>
            ))}
            {hasil.length === 0 && !halamanLangsung ? (
              <li className="px-4 py-6 text-center text-sm text-muted-foreground">Tidak ada surah yang cocok.</li>
            ) : null}
          </ul>
        </div>
      </div>
    </div>
  );
}

function PilihanAngka({ label, halaman, onPilih }: { label: string; halaman: number[]; onPilih: (halaman: number) => void }) {
  const [buka, setBuka] = useState(false);
  const jumlah = halaman.length;
  return (
    <div className="border-b border-border/60">
      <button
        type="button"
        onClick={() => setBuka((v) => !v)}
        className="flex min-h-11 w-full items-center justify-between px-4 py-2.5 text-left text-sm font-semibold text-brand-heading hover:bg-surface-sunken"
        aria-expanded={buka}
      >
        {label}
        <span className="text-xs font-normal text-muted-foreground">1–{jumlah}</span>
      </button>
      {buka ? (
        <div className="grid grid-cols-6 gap-1 px-4 pb-3 sm:grid-cols-10">
          {halaman.map((tujuan, i) => (
            <button
              key={i + 1}
              type="button"
              onClick={() => onPilih(tujuan)}
              className="min-h-9 rounded-lg border border-border/70 text-sm hover:bg-brand-primary-pale"
            >
              {i + 1}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
