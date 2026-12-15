import { useEffect } from "react";

import { CalendarCheck, ClipboardList, DoorOpen, ExternalLink, Users } from "lucide-react";

import { BrandLockup } from "@/components/BrandLockup";

/** The four units one register covers (KSW-001 §1.2, KSW-D-02). */
const UNITS = ["Taman Tahfizh", "SDIT Tahfizh", "SMPIT", "PKBM"];

/** What the application will hold, in the order it is built (KSW-001 §8). */
const SCOPE = [
  { icon: Users, title: "Induk murid", body: "Siapa murid aktif, di unit dan kelas mana, dan riwayat mutasinya." },
  { icon: CalendarCheck, title: "Kehadiran dan perizinan", body: "Daftar hadir per sesi, izin pulang, izin keluar, dan kunjungan wali." },
  { icon: DoorOpen, title: "Asrama", body: "Penempatan kamar dan ketertiban, untuk SMPIT dan PKBM yang berasrama." },
  { icon: ClipboardList, title: "Rapor terbit", body: "Hasil belajar yang sudah diterbitkan unit, untuk dibaca orang tua." },
];

/**
 * R0 landing page on `kesiswaan.sabilulquran.or.id` (KSW-IMPL-001).
 *
 * It claims the address and says plainly who the application is for and what it is not yet.
 * No data, no sign-in, no API: the staff doors open with M1.
 */
export function KesiswaanBeranda() {
  useEffect(() => {
    document.title = "Kesiswaan · Yayasan Sabilul Qur'an";
  }, []);

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border/70">
        <div className="mx-auto flex max-w-5xl items-center px-5 py-4 sm:px-8">
          <BrandLockup appName="Kesiswaan" />
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
        <p className="inline-flex items-center gap-2 rounded-full bg-brand-primary-pale px-3 py-1 text-xs font-semibold text-brand-primary-deep">
          <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
          Sedang dibangun
        </p>
        <h1 className="mt-4 font-display text-3xl font-bold tracking-[-0.025em] text-brand-heading sm:text-4xl">
          Kesiswaan Sabilul Qur&rsquo;an
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-7 text-muted-foreground">
          Satu tempat untuk urusan murid di luar kurikulum: induk murid, kehadiran, perizinan, asrama, dan rapor
          yang sudah terbit. Dipakai guru, wali kelas, tata usaha, dan pengasuh di keempat unit.
        </p>
        <ul className="mt-5 flex flex-wrap gap-2" aria-label="Unit yang dicakup">
          {UNITS.map((unit) => (
            <li key={unit} className="rounded-full border border-border/80 px-3 py-1 text-xs font-medium text-muted-foreground">
              {unit}
            </li>
          ))}
        </ul>

        <h2 className="mt-12 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Yang akan diurus di sini</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {SCOPE.map(({ icon: Icon, title, body }) => (
            <section
              key={title}
              className="rounded-2xl border border-border/75 bg-surface-raised p-5 shadow-[var(--shadow-raised)]"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-primary-pale text-brand-primary-deep">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-4 font-display text-lg font-semibold text-brand-heading">{title}</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{body}</p>
            </section>
          ))}
        </div>

        <div className="mt-10 grid gap-4 sm:grid-cols-2">
          <section className="rounded-2xl border border-border/75 bg-surface-raised p-5">
            <h2 className="font-display text-lg font-semibold text-brand-heading">Guru dan pengasuh</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Pengisian data belum dibuka. Saat dibuka, alamat ini yang dipakai, dengan Akun SQ yang sama seperti
              aplikasi pegawai lain.
            </p>
            <a
              className="mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border px-4 py-2.5 text-sm font-bold text-brand-primary-deep transition hover:bg-brand-primary-pale focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              href="https://hub.sabilulquran.or.id/"
            >
              Buka SQ Hub
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          </section>

          <section className="rounded-2xl border border-border/75 bg-surface-raised p-5">
            <h2 className="font-display text-lg font-semibold text-brand-heading">Orang tua</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Alamat ini untuk petugas, bukan untuk keluarga. Kehadiran, perizinan, dan rapor anak dibaca di
              Keluarga SQ.
            </p>
            <a
              className="mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)] transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              href="https://keluarga.sabilulquran.or.id/"
            >
              Buka Keluarga SQ
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          </section>
        </div>
      </main>

      <footer className="border-t border-border/70">
        <div className="mx-auto max-w-5xl px-5 py-6 text-xs text-muted-foreground sm:px-8">
          Yayasan Sabilul Qur&rsquo;an &middot; Kesiswaan SQ (KSW-001)
        </div>
      </footer>
    </div>
  );
}
