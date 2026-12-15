import { useEffect } from "react";

import { BookOpen, Bookmark, ExternalLink, ListOrdered, Trophy } from "lucide-react";

import { BrandLockup } from "@/components/BrandLockup";

/** What R1 will hold, in the order it is built (QURAN-001 §13, QURAN-IMPL-001 §12). */
const SCOPE = [
  { icon: BookOpen, title: "Mushaf Madinah", body: "604 halaman, 15 baris, persis seperti mushaf cetak. Satu halaman di HP, dua halaman di layar lebar." },
  { icon: ListOrdered, title: "Tanda terakhir baca", body: "Ketuk ayat terakhir yang dibaca, lalu tandai. Dari situ halaman tilawah dihitung." },
  { icon: Bookmark, title: "Bookmark", body: "Satu ayat atau deretan ayat, dengan nama, warna, dan catatan pribadi." },
  { icon: Trophy, title: "Papan tilawah", body: "Seluruh yayasan dan tiap unit, pekanan, bulanan, dan sepanjang masa." },
];

/**
 * R0 landing page on `quran.sabilulquran.or.id` (QURAN-IMPL-001 potongan Q1).
 *
 * It claims the address and says plainly what the application is and what it is not yet.
 * No Qur'an text, no data, no sign-in, no API: the mushaf itself waits for the content
 * pipeline (Q2) and the licence gate's owner decision (§17 O-1).
 */
export function QuranBeranda() {
  useEffect(() => {
    document.title = "Al-Qur'an · Yayasan Sabilul Qur'an";
  }, []);

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border/70">
        <div className="mx-auto flex max-w-5xl items-center px-5 py-4 sm:px-8">
          <BrandLockup appName="Al-Qur'an" />
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
        <p className="inline-flex items-center gap-2 rounded-full bg-brand-primary-pale px-3 py-1 text-xs font-semibold text-brand-primary-deep">
          <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
          Sedang dibangun
        </p>
        <h1 className="mt-4 font-display text-3xl font-bold tracking-[-0.025em] text-brand-heading sm:text-4xl">
          Al-Qur&rsquo;an
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-7 text-muted-foreground">
          Membaca Al-Qur&rsquo;an dalam tampilan Mushaf Madinah, menandai bacaan terakhir, dan melihat papan
          tilawah seluruh yayasan dan unit. Dibuka dari HCIS dengan Akun SQ yang sama seperti aplikasi pegawai
          lain.
        </p>

        <h2 className="mt-12 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Yang akan ada di sini</h2>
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
            <h2 className="font-display text-lg font-semibold text-brand-heading">Mushafnya belum terbuka</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Isi mushaf belum dipasang. Teks, tata letak halaman, font, dan terjemah hanya dipasang dari
              penerbit aslinya setelah izin tiap sumber tercatat, jadi halaman ini sengaja belum menampilkan satu
              ayat pun.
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
            <h2 className="font-display text-lg font-semibold text-brand-heading">Keluarga</h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Alamat ini untuk pegawai lebih dulu. Keluarga bisa membaca dan menandai di tahap berikutnya, lewat
              Keluarga SQ, dan tidak pernah masuk papan tilawah.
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
          Yayasan Sabilul Qur&rsquo;an &middot; Al-Qur&rsquo;an (QURAN-001)
        </div>
      </footer>
    </div>
  );
}
