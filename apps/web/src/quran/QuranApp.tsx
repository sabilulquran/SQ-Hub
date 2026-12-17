import { useCallback, useEffect, useRef, useState } from "react";

import { BookOpen, ChevronLeft, ChevronRight, Info, Search } from "lucide-react";

import { AccountMenu } from "@/components/AccountMenu";
import { BrandLockup } from "@/components/BrandLockup";
import { AyatSheet } from "@/quran/AyatSheet";
import { Ketentuan, Privasi } from "@/quran/Legal";
import { Lompat } from "@/quran/Lompat";
import { MushafHalaman } from "@/quran/MushafHalaman";
import { TentangMushaf } from "@/quran/TentangMushaf";
import {
  QuranRequestError,
  muatContext,
  muatEdisi,
  muatFont,
  muatSurah,
  type Edisi,
  type QuranContext,
  type Surah,
} from "@/quran/api";
import {
  HALAMAN_PERTAMA,
  HALAMAN_TERAKHIR,
  geser,
  hrefHalaman,
  resolveQuranRoute,
  routeTanpaMasuk,
  spread,
  type QuranRoute,
} from "@/quran/routes";

function inisial(nama: string): string {
  return nama.split(/\s+/).filter(Boolean).slice(0, 2).map((bagian) => bagian[0]?.toUpperCase() ?? "").join("") || "?";
}

type State =
  | { status: "memuat" }
  | { status: "siap"; context: QuranContext; edisi: Edisi | null; surah: Surah[] }
  | { status: "ditolak"; code: string; pesan: string }
  // The module is not assembled on the server yet, so /context is not a route at all. That is a
  // state of the deployment, not a hiccup, and telling a reader to try again would be a lie.
  | { status: "belum" }
  | { status: "gagal"; pesan: string };

/**
 * What a failed first load means for the reader. Kept apart from the component so the decision
 * can be tested on its own: the difference between "try again" and "nothing you can do" is the
 * difference between a true sentence and a false one on the screen.
 */
export type Kegagalan = "masuk" | "ditolak" | "belum" | "basi" | "gagal";

export function klasifikasiKegagalan(kegagalan: unknown): Kegagalan {
  if (!(kegagalan instanceof QuranRequestError)) return "gagal";
  if (kegagalan.status === 401) return "masuk";
  if (kegagalan.status === 403) return "ditolak";
  // 404 on /context means the module is not assembled on this server at all. No amount of
  // retrying changes that, so the screen must not ask for one.
  if (kegagalan.status === 404) return "belum";
  if (kegagalan.code === "content_stale") return "basi";
  return "gagal";
}

export const PESAN_BELUM = {
  judul: "Sedang disiapkan",
  isi: "Mushaf Al-Qur'an sudah selesai dibangun, tetapi belum dibuka di server ini. Tidak ada yang perlu Anda lakukan — halaman ini akan menampilkan mushaf begitu dibuka.",
  catatan: "Sementara itu, Kebijakan Privasi dan Ketentuan Penggunaan sudah bisa dibaca.",
  tautan: [
    { label: "Kebijakan Privasi", href: "/privasi" },
    { label: "Ketentuan Penggunaan", href: "/ketentuan" },
  ],
} as const;

function galatMasuk(): string | null {
  const kategori = new URLSearchParams(window.location.search).get("authError");
  if (kategori === "identity_unavailable") return "Akun Sabilul Qur'an belum dapat dihubungi. Coba lagi beberapa saat.";
  if (kategori === "oidc_failed") return "Proses masuk melalui Akun Sabilul Qur'an belum dapat diselesaikan. Silakan coba lagi.";
  return null;
}

export function QuranApp() {
  const [route, setRoute] = useState<QuranRoute>(() => resolveQuranRoute(window.location.pathname));
  const [state, setState] = useState<State>(() => {
    const pesan = galatMasuk();
    return pesan ? { status: "gagal", pesan } : { status: "memuat" };
  });
  // §8.4 wants the mushaf to open where the reader left off. That position is the "tanda terakhir
  // baca" of Q5, which lives on the server; until it exists the page comes from the address alone,
  // so a link is the only thing that remembers. Nothing is written to this browser's storage: the
  // guardrail in security.test.ts forbids it outright, and a reading position is worth no
  // exception to a rule that exists to keep tokens out.
  const [halaman, setHalaman] = useState<number>(() => {
    const awal = resolveQuranRoute(window.location.pathname);
    return awal.name === "mushaf" && awal.halaman ? awal.halaman : HALAMAN_PERTAMA;
  });
  const [dua, setDua] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  const [lompat, setLompat] = useState(false);
  const [ayat, setAyat] = useState<string | null>(null);

  const muat = useCallback(async () => {
    setState({ status: "memuat" });
    try {
      const context = await muatContext();
      if (!context.edisi) {
        setState({ status: "siap", context, edisi: null, surah: [] });
        return;
      }
      const [edisi, surah] = await Promise.all([muatEdisi(), muatSurah()]);
      setState({ status: "siap", context, edisi, surah: surah.items });
    } catch (kegagalan) {
      switch (klasifikasiKegagalan(kegagalan)) {
        case "masuk":
          window.location.assign("/api/auth/oidc/start");
          return;
        case "ditolak":
          setState({
            status: "ditolak",
            code: (kegagalan as QuranRequestError).code,
            pesan: (kegagalan as QuranRequestError).message,
          });
          return;
        case "belum":
          setState({ status: "belum" });
          return;
        case "basi":
          setState({ status: "gagal", pesan: (kegagalan as QuranRequestError).message });
          return;
        default:
          setState({ status: "gagal", pesan: "Al-Qur'an belum dapat dibuka. Silakan coba lagi." });
      }
    }
  }, []);

  useEffect(() => {
    document.title = "Al-Qur'an · Yayasan Sabilul Qur'an";
    const media = window.matchMedia("(min-width: 1024px)");
    const ikuti = () => setDua(media.matches);
    media.addEventListener("change", ikuti);
    const popstate = () => setRoute(resolveQuranRoute(window.location.pathname));
    window.addEventListener("popstate", popstate);
    return () => {
      media.removeEventListener("change", ikuti);
      window.removeEventListener("popstate", popstate);
    };
  }, []);

  useEffect(() => {
    if (routeTanpaMasuk(route)) return;
    void muat();
  }, [muat, route]);

  const pindah = useCallback((tujuan: number) => {
    setAyat(null);
    setHalaman(tujuan);
    window.history.pushState(null, "", hrefHalaman(tujuan));
    window.scrollTo({ top: 0 });
  }, []);

  // §8.4: the pages either side are fetched ahead, so turning a page is instant on a slow link.
  const edisiAktif = state.status === "siap" ? state.edisi : null;
  useEffect(() => {
    if (!edisiAktif) return;
    for (const n of [halaman - 1, halaman + 1, halaman + 2]) {
      if (n >= HALAMAN_PERTAMA && n <= HALAMAN_TERAKHIR) void muatFont(edisiAktif.edisi, n).catch(() => undefined);
    }
  }, [edisiAktif, halaman]);

  const sentuh = useRef<number | null>(null);

  if (route.name === "privasi") return <Privasi />;
  if (route.name === "ketentuan") return <Ketentuan />;

  if (state.status === "memuat") return <Pesan judul="Memuat…" />;
  if (state.status === "ditolak") {
    return (
      <Pesan
        judul="Belum bisa dibuka"
        isi={state.pesan}
        catatan="Akses aplikasi Al-Qur'an diberikan lewat Admin SQ. Hubungi Sekretariat bila Anda merasa seharusnya punya akses."
      />
    );
  }
  if (state.status === "belum") {
    return (
      <Pesan
        judul={PESAN_BELUM.judul}
        isi={PESAN_BELUM.isi}
        catatan={PESAN_BELUM.catatan}
        tautan={[...PESAN_BELUM.tautan]}
      />
    );
  }
  if (state.status === "gagal") return <Pesan judul="Belum bisa dibuka" isi={state.pesan} />;

  const { context, edisi, surah } = state;

  const mushaf = route.name === "mushaf" && !!edisi;

  // One screen, wherever it is opened.
  //
  // The mushaf used to sit in an ordinary scrolling page, and a page of the mushaf is about half
  // again as tall as it is wide: the reader had to scroll down to finish a page and back up to
  // turn it, and the navigation was below the fold. Here the shell is exactly the viewport, the
  // header and the toolbar take what they need, and the spread is given the rest — so the page
  // sizes itself to the space that is free instead of overflowing it. Every other screen (Tentang
  // mushaf ini) still scrolls, because those are documents, not pages.
  return (
    <div className={`flex bg-background ${mushaf ? "h-dvh flex-col overflow-hidden" : "min-h-dvh flex-col"}`}>
      <header className="z-30 shrink-0 border-b border-border/70 bg-surface-raised/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2.5 sm:px-6">
          <BrandLockup appName="Al-Qur'an" />
          <nav className="ml-auto flex items-center gap-1">
            <Tab aktif={route.name === "mushaf"} href="/" ikon={BookOpen} label="Mushaf" />
            <Tab aktif={route.name === "tentang"} href="/tentang" ikon={Info} label="Tentang mushaf ini" />
          </nav>
          <AccountMenu
            user={{ displayName: context.displayName, initials: inisial(context.displayName), contextLabel: "Al-Qur'an Yayasan Sabilul Qur'an" }}
            roleLabel={context.pengelola ? "Pengelola Al-Qur'an" : "Pegawai"}
            accountHref="https://hub.sabilulquran.or.id/account"
          />
        </div>
      </header>

      <main
        className={
          mushaf
            ? "mx-auto flex w-full min-h-0 max-w-6xl flex-1 flex-col px-3 pb-3 pt-3 sm:px-6"
            : "mx-auto w-full max-w-6xl px-4 py-6 sm:px-6"
        }
      >
        {route.name === "tentang" ? (
          <TentangMushaf edisi={edisi} />
        ) : !edisi ? (
          <Pesan
            judul="Mushafnya belum terpasang"
            isi="Isi mushaf belum ada di server ini, atau belum bisa disegarkan. Halaman ini sengaja tidak menampilkan salinan yang tidak bisa dipastikan."
            polos
          />
        ) : (
          <>
            {/* Navigation lives in one row above the spread, not below it: anything under the
                pages is off the screen on a laptop, and the reader asked to see it. */}
            <div className="mb-2 flex shrink-0 items-center gap-2">
              <Geser
                arah={-1}
                label="Sebelumnya"
                ikon={ChevronRight}
                onKlik={() => pindah(geser(halaman, -1, dua))}
                mati={halaman <= HALAMAN_PERTAMA}
              />
              <button
                type="button"
                onClick={() => setLompat(true)}
                className="inline-flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-surface-raised px-3 text-sm text-muted-foreground hover:bg-brand-primary-pale/40 sm:px-4"
              >
                <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">Lompat ke surah, juz, hizb, atau halaman</span>
                <span className="ml-auto hidden shrink-0 tabular-nums text-xs sm:inline">
                  {spread(halaman, dua).join("–")} / {HALAMAN_TERAKHIR}
                </span>
              </button>
              <Geser
                arah={1}
                label="Berikutnya"
                ikon={ChevronLeft}
                onKlik={() => pindah(geser(halaman, 1, dua))}
                mati={halaman >= HALAMAN_TERAKHIR}
              />
            </div>

            {/* Arabic reads right to left, so the newer page sits to the left and "next" moves left. */}
            <div
              className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row-reverse lg:gap-5"
              onTouchStart={(event) => {
                sentuh.current = event.changedTouches[0]?.clientX ?? null;
              }}
              onTouchEnd={(event) => {
                const mulai = sentuh.current;
                const akhir = event.changedTouches[0]?.clientX;
                sentuh.current = null;
                if (mulai == null || akhir == null || Math.abs(akhir - mulai) < 60) return;
                pindah(geser(halaman, akhir < mulai ? 1 : -1, dua));
              }}
            >
              {spread(halaman, dua).map((nomor) => (
                // `min-h-0` is what lets the page shrink to the row instead of pushing it taller:
                // without it a flex child keeps its content height and the shell overflows again.
                <div key={nomor} className="flex min-h-0 flex-1 justify-center">
                  <MushafHalaman
                    edisi={edisi.edisi}
                    nomor={nomor}
                    surah={surah}
                    ayatTerpilih={ayat}
                    onPilihAyat={(kunci) => setAyat((kini) => (kini === kunci ? null : kunci))}
                  />
                </div>
              ))}
            </div>
          </>
        )}
      </main>

      {lompat && edisi ? (
        <Lompat
          surah={surah}
          navigasi={edisi.navigasi}
          onTutup={() => setLompat(false)}
          onLompat={(tujuan) => {
            setLompat(false);
            pindah(tujuan);
          }}
        />
      ) : null}
      {ayat ? <AyatSheet ayat={ayat} surah={surah} onTutup={() => setAyat(null)} /> : null}

      {/* QF-6 and the Tanzil terms want the attribution on the page the text is read on, so it
          stays — but on one compact line, because every pixel here is a pixel off the mushaf. */}
      <footer className="shrink-0 border-t border-border/70">
        <div className="mx-auto max-w-6xl truncate px-4 py-2 text-[0.7rem] text-muted-foreground sm:px-6">
          Quran fonts provided by Quran Foundation · Teks diperiksa silang dengan Tanzil Project ·{" "}
          <a className="underline" href="/privasi">Kebijakan Privasi</a> ·{" "}
          <a className="underline" href="/ketentuan">Ketentuan Penggunaan</a>
        </div>
      </footer>
    </div>
  );
}

function Tab({ aktif, href, ikon: Ikon, label }: { aktif: boolean; href: string; ikon: typeof BookOpen; label: string }) {
  return (
    <a
      href={href}
      aria-current={aktif ? "page" : undefined}
      className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-semibold transition ${
        aktif ? "bg-brand-primary-pale text-brand-primary-deep" : "text-muted-foreground hover:bg-surface-sunken"
      }`}
    >
      <Ikon className="h-4 w-4" aria-hidden="true" />
      <span className="hidden sm:inline">{label}</span>
    </a>
  );
}

function Geser({
  label,
  ikon: Ikon,
  onKlik,
  mati,
}: {
  arah: 1 | -1;
  label: string;
  ikon: typeof ChevronLeft;
  onKlik: () => void;
  mati: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onKlik}
      disabled={mati}
      aria-label={label}
      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-border px-3 text-sm font-bold text-brand-primary-deep transition hover:bg-brand-primary-pale disabled:opacity-40 sm:px-4"
    >
      <Ikon className="h-4 w-4" aria-hidden="true" />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

function Pesan({
  judul,
  isi,
  catatan,
  polos,
  tautan,
}: {
  judul: string;
  isi?: string;
  catatan?: string;
  polos?: boolean;
  tautan?: { label: string; href: string }[];
}) {
  const kotak = (
    <div className="rounded-2xl border border-border/70 bg-surface-raised p-6">
      <h1 className="font-display text-xl font-semibold text-brand-heading">{judul}</h1>
      {isi ? <p className="mt-2 text-sm leading-6 text-muted-foreground">{isi}</p> : null}
      {catatan ? <p className="mt-3 text-sm leading-6 text-muted-foreground">{catatan}</p> : null}
      {tautan?.length ? (
        <p className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {tautan.map((t) => (
            <a key={t.href} className="text-brand-heading underline underline-offset-4" href={t.href}>
              {t.label}
            </a>
          ))}
        </p>
      ) : null}
    </div>
  );
  if (polos) return kotak;
  return <div className="mx-auto flex min-h-screen max-w-xl items-center px-5">{kotak}</div>;
}
