import { useCallback, useEffect, useRef, useState } from "react";

import { BookOpen, ChevronLeft, ChevronRight, Info, Maximize, Minimize, Search, Volume2 } from "lucide-react";

import { AccountChangedNotice } from "@/components/AccountChangedNotice";
import { AccountMenu } from "@/components/AccountMenu";
import { AppLauncher } from "@/components/AppLauncher";
import { BrandLockup } from "@/components/BrandLockup";
import { AyatSheet } from "@/quran/AyatSheet";
import { Ketentuan, Privasi } from "@/quran/Legal";
import { Lompat } from "@/quran/Lompat";
import { JEDA_KETUK_MS, ketukGanda, useLayarPenuh, type Ketukan } from "@/quran/layar-penuh";
import { MushafHalaman } from "@/quran/MushafHalaman";
import {
  BilahPemutar,
  PanelMurattal,
  halamanAyat,
  useKendaliPerangkat,
  useMurattal,
  useTampilanPemutar,
} from "@/quran/PemutarAyat";
import { TentangMushaf } from "@/quran/TentangMushaf";
import {
  QuranRequestError,
  muatContext,
  muatEdisi,
  muatFont,
  muatPeluncur,
  muatSesi,
  muatSurah,
  type Edisi,
  type QuranContext,
  type SesiQuran,
  type Surah,
} from "@/quran/api";
import {
  HALAMAN_PERTAMA,
  HALAMAN_TERAKHIR,
  arahGeser,
  arahTombol,
  geser,
  hrefHalaman,
  resolveQuranRoute,
  routeTanpaMasuk,
  spread,
  type QuranRoute,
} from "@/quran/routes";

import type { WorkspaceApplication } from "@/types";
import { goToSignIn } from "@/gate";
import type { Rentang } from "@/quran/pemutar";

/** Al-Qur'an's own launcher tile when SQ Hub's list is unavailable or leaves it out (HUB-IMPL-022). */
const QURAN_LAUNCHER_APPLICATION: WorkspaceApplication = { key: "al-quran", name: "Al-Qur'an", canonicalUrl: "/" };
/** One empty list, so that "no surahs yet" is the same value on every render. */
const TANPA_SURAH: Surah[] = [];
/** Al-Qur'an lives on its own host, so Akun SQ is SQ Hub's page (sq-core-app-shell.md item 5). */
const HUB_ACCOUNT_URL = "https://hub.sabilulquran.or.id/account";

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
  // sq-core-app-shell.md: both are read apart from the access check, so the way back to SQ Hub
  // and the account menu stand on every screen — the refusal and "Memuat…" included.
  const [sesi, setSesi] = useState<SesiQuran | null>(null);
  const [peluncur, setPeluncur] = useState<WorkspaceApplication[] | null>(null);
  const [lompat, setLompat] = useState(false);
  const [ayat, setAyat] = useState<string | null>(null);
  const [panel, setPanel] = useState(false);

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
          // HUB-IMPL-025 §4.4: the silent check for GERBANG_PERLU_DIPERIKSA, the ordinary start otherwise.
          goToSignIn(kegagalan instanceof QuranRequestError ? kegagalan.code : null);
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
    const popstate = () => {
      const tujuan = resolveQuranRoute(window.location.pathname);
      setRoute(tujuan);
      // Back and forward turn the page too: every turn is an entry in the browser's history.
      if (tujuan.name === "mushaf") setHalaman(tujuan.halaman ?? HALAMAN_PERTAMA);
    };
    window.addEventListener("popstate", popstate);
    return () => {
      media.removeEventListener("change", ikuti);
      window.removeEventListener("popstate", popstate);
    };
  }, []);

  const tanpaMasuk = routeTanpaMasuk(route);
  useEffect(() => {
    if (tanpaMasuk) return;
    void muat();
    void muatSesi().then(setSesi);
    void muatPeluncur().then(setPeluncur);
  }, [muat, tanpaMasuk]);

  const keluar = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", headers: { Accept: "application/json" } });
      const body = response.ok ? ((await response.json()) as { logoutUrl?: string | null }) : {};
      window.location.assign(body.logoutUrl || "/");
    } catch {
      window.location.assign("/");
    }
  }, []);

  /** `ikut`: the recitation turned the page, not the reader. It leaves no trail of pages to go back
   *  through, and does not close the ayah being read. */
  const pindah = useCallback((tujuan: number, ikut = false) => {
    if (!ikut) setAyat(null);
    setHalaman(tujuan);
    if (ikut) window.history.replaceState(null, "", hrefHalaman(tujuan));
    else window.history.pushState(null, "", hrefHalaman(tujuan));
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

  /** Turn one spread. At either end of the mushaf nothing happens, and nothing enters the history. */
  const balik = useCallback((arah: 1 | -1) => {
    const tujuan = geser(halaman, arah, dua);
    if (spread(tujuan, dua)[0] !== spread(halaman, dua)[0]) pindah(tujuan);
  }, [halaman, dua, pindah]);

  const { penuh, tampak, petunjuk, tunjuk, sembunyi, alih, masuk: masukPenuh, keluar: keluarPenuh } = useLayarPenuh();
  const mushaf = route.name === "mushaf" && !!edisiAktif;

  const daftarSurah = state.status === "siap" ? state.surah : TANPA_SURAH;
  const murattal = useMurattal(edisiAktif, daftarSurah);
  const putaran = useTampilanPemutar(murattal);
  useKendaliPerangkat(murattal, putaran, daftarSurah);
  const ayatDibaca = putaran?.ayat ?? null;

  // The page follows the recitation, but only for a reader who is still on the page it left: one
  // who has turned to another page meanwhile is reading there, and is not pulled back.
  const halamanDibaca = useRef<number | null>(null);
  useEffect(() => {
    const kini = murattal && ayatDibaca !== null ? halamanAyat(murattal, ayatDibaca) : null;
    const lama = halamanDibaca.current;
    halamanDibaca.current = kini;
    if (!mushaf || kini === null || kini === lama) return;
    const tampil = spread(halaman, dua);
    if (!tampil.includes(kini) && (lama === null || tampil.includes(lama))) pindah(kini, true);
  }, [murattal, ayatDibaca, mushaf, halaman, dua, pindah]);

  useEffect(() => {
    if (ayat) murattal?.pemutar.siapkan();
  }, [ayat, murattal]);

  const putar = useCallback((rentang: Rentang) => {
    setAyat(null);
    setPanel(false);
    // Starting somewhere else is a new listen: go there, wherever the last one was.
    halamanDibaca.current = null;
    murattal?.pemutar.mulai(rentang);
    if (penuh) tunjuk();
  }, [murattal, penuh, tunjuk]);

  // In full screen a double tap belongs to the controls, and nearly every tap lands on an ayah. So
  // the ayah waits out the pause a second tap would need; outside full screen it opens at once.
  const ketukan = useRef<Ketukan | null>(null);
  const tunda = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(tunda.current), []);

  const pilihAyat = useCallback((kunci: string) => {
    const pilih = () => setAyat((kini) => (kini === kunci ? null : kunci));
    window.clearTimeout(tunda.current);
    if (penuh) tunda.current = window.setTimeout(pilih, JEDA_KETUK_MS);
    else pilih();
  }, [penuh]);

  const ketuk = useCallback((event: { clientX: number; clientY: number; timeStamp: number }) => {
    const kini = { x: event.clientX, y: event.clientY, saat: event.timeStamp };
    if (!ketukGanda(ketukan.current, kini)) {
      ketukan.current = kini;
      return;
    }
    ketukan.current = null;
    window.clearTimeout(tunda.current);
    alih();
  }, [alih]);

  /** A swipe or an arrow key turns the page and takes the controls away if they are still up. */
  const balikTanpaKendali = useCallback((arah: 1 | -1) => {
    window.clearTimeout(tunda.current);
    if (penuh) {
      sembunyi();
      // A button clicked earlier still has the focus, and an arrow key would make that focus visible.
      const fokus = document.activeElement;
      if (fokus instanceof HTMLElement && fokus.closest("[role=toolbar]")) fokus.blur();
    }
    balik(arah);
  }, [penuh, sembunyi, balik]);

  useEffect(() => {
    if (!mushaf || lompat || panel) return;
    const tekan = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [role=menu], [role=dialog]")) return;
      // Where the browser itself is full screen it handles Esc; this is for the one that is not.
      if (event.key === "Escape" && penuh) return keluarPenuh();
      const arah = arahTombol(event.key);
      if (!arah) return;
      event.preventDefault();
      balikTanpaKendali(arah);
    };
    window.addEventListener("keydown", tekan);
    return () => window.removeEventListener("keydown", tekan);
  }, [mushaf, lompat, panel, penuh, keluarPenuh, balikTanpaKendali]);

  const sentuh = useRef<{ x: number; y: number } | null>(null);

  if (route.name === "privasi") return <Privasi />;
  if (route.name === "ketentuan") return <Ketentuan />;

  // Every screen below carries the same header, so the launcher — the way back to SQ Hub — and
  // the account menu never disappear, not while access is being checked and not when it is
  // refused (sq-core-app-shell.md: "An app without the launcher" is in Not allowed).
  const kepala = <Kepala sesi={sesi} peluncur={peluncur} onKeluar={keluar} />;

  if (state.status === "memuat") return <Layar kepala={kepala}><Pesan judul="Memuat…" polos /></Layar>;
  if (state.status === "ditolak") {
    return (
      <Layar kepala={kepala}>
        <Pesan
          judul="Belum bisa dibuka"
          isi={`${akunKalimat(sesi)}${state.pesan}`}
          catatan="Akses aplikasi Al-Qur'an diberikan lewat Admin SQ. Hubungi Sekretariat bila Anda merasa seharusnya punya akses."
          polos
        />
      </Layar>
    );
  }
  if (state.status === "belum") {
    return (
      <Layar kepala={kepala}>
        <Pesan
          judul={PESAN_BELUM.judul}
          isi={PESAN_BELUM.isi}
          catatan={PESAN_BELUM.catatan}
          tautan={[...PESAN_BELUM.tautan]}
          polos
        />
      </Layar>
    );
  }
  if (state.status === "gagal") return <Layar kepala={kepala}><Pesan judul="Belum bisa dibuka" isi={state.pesan} polos /></Layar>;

  const { context, edisi, surah } = state;

  const bentangan = spread(halaman, dua);
  const diAwal = bentangan.includes(HALAMAN_PERTAMA);
  const diAkhir = bentangan.includes(HALAMAN_TERAKHIR);
  const layarPenuh = mushaf && penuh;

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
      {layarPenuh ? (
        <KendaliPenuh
          tampak={tampak}
          petunjuk={petunjuk}
          onSentuh={() => tunjuk()}
          nomor={bentangan.join("–")}
          onBalik={balik}
          diAwal={diAwal}
          diAkhir={diAkhir}
          onKeluar={keluarPenuh}
        />
      ) : (
        <Kepala
          sesi={sesi}
          peluncur={peluncur}
          onKeluar={keluar}
          nama={context.displayName}
          peran={context.pengelola ? "Pengelola Al-Qur'an" : "Pegawai"}
          tab={
            <>
              <Tab aktif={route.name === "mushaf"} href="/" ikon={BookOpen} label="Mushaf" />
              <Tab aktif={route.name === "tentang"} href="/tentang" ikon={Info} label="Tentang mushaf ini" />
            </>
          }
        />
      )}

      <main
        onClick={layarPenuh ? ketuk : undefined}
        className={
          layarPenuh
            ? "flex w-full min-h-0 flex-1 select-none flex-col p-1 sm:p-2"
            : mushaf
            ? "mx-auto flex w-full min-h-0 max-w-6xl flex-1 flex-col px-3 pb-3 pt-3 sm:px-6"
            : "mx-auto w-full max-w-6xl px-4 py-6 sm:px-6"
        }
      >
        <AccountChangedNotice prefix="sq_quran" aplikasi="Al-Qur'an SQ" nama={context.displayName} />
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
            {layarPenuh ? null : (
              <div className="mb-2 flex shrink-0 items-center gap-2">
                <Geser arah={1} onKlik={() => balik(1)} mati={diAkhir} />
                <button
                  type="button"
                  onClick={() => setLompat(true)}
                  className="inline-flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-surface-raised px-3 text-sm text-muted-foreground hover:bg-brand-primary-pale/40 sm:px-4"
                >
                  <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">Lompat ke surah, juz, hizb, atau halaman</span>
                  <span className="ml-auto hidden shrink-0 tabular-nums text-xs sm:inline">
                    {bentangan.join("–")} / {HALAMAN_TERAKHIR}
                  </span>
                </button>
                {murattal ? (
                  <button
                    type="button"
                    onClick={() => setPanel(true)}
                    aria-label="Putar murattal"
                    title="Putar murattal"
                    className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-border text-brand-primary-deep transition hover:bg-brand-primary-pale"
                  >
                    <Volume2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={masukPenuh}
                  aria-label="Layar penuh"
                  title="Layar penuh"
                  className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-border text-brand-primary-deep transition hover:bg-brand-primary-pale"
                >
                  <Maximize className="h-4 w-4" aria-hidden="true" />
                </button>
                <Geser arah={-1} onKlik={() => balik(-1)} mati={diAwal} />
              </div>
            )}

            {/* Arabic reads right to left, so the next page sits to the left: its button is on the
                left and a swipe to the right pulls it in. */}
            <div
              // `pan-y` keeps the sideways swipe ours: without it the browser takes a swipe to the
              // right as "back" and leaves the page instead of turning it.
              className="flex min-h-0 flex-1 touch-pan-y touch-pinch-zoom flex-col gap-3 lg:flex-row-reverse lg:gap-5"
              onTouchStart={(event) => {
                // Two fingers are a zoom, never a page turn.
                const jari = event.touches.length === 1 ? event.touches[0] : undefined;
                sentuh.current = jari ? { x: jari.clientX, y: jari.clientY } : null;
              }}
              onTouchEnd={(event) => {
                const mulai = sentuh.current;
                const akhir = event.changedTouches[0];
                sentuh.current = null;
                if (!mulai || !akhir) return;
                const arah = arahGeser(akhir.clientX - mulai.x, akhir.clientY - mulai.y);
                if (arah) balikTanpaKendali(arah);
              }}
            >
              {bentangan.map((nomor) => (
                // `min-h-0` is what lets the page shrink to the row instead of pushing it taller:
                // without it a flex child keeps its content height and the shell overflows again.
                <div key={nomor} className="flex min-h-0 flex-1 justify-center">
                  <MushafHalaman
                    edisi={edisi.edisi}
                    nomor={nomor}
                    surah={surah}
                    ayatTerpilih={ayat}
                    ayatDibaca={murattal && ayatDibaca !== null ? murattal.urutan.kunci(ayatDibaca) : null}
                    penuh={layarPenuh}
                    onPilihAyat={pilihAyat}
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
      {ayat ? (
        <AyatSheet
          ayat={ayat}
          surah={surah}
          onTutup={() => setAyat(null)}
          onPutar={
            murattal
              ? (terus) => {
                  const nomor = murattal.urutan.nomor(ayat);
                  putar({ dari: nomor, sampai: terus ? murattal.urutan.jumlah : nomor });
                }
              : undefined
          }
        />
      ) : null}
      {murattal && putaran && panel ? (
        <PanelMurattal
          murattal={murattal}
          setelan={putaran.setelan}
          surah={surah}
          halaman={bentangan}
          onTutup={() => setPanel(false)}
          onPutar={putar}
        />
      ) : null}
      {/* In full screen the bar keeps the same rule as the other controls: it lies over the page and
          leaves, and a double tap brings it back. A recitation that failed has to be seen. */}
      {murattal && putaran && ayatDibaca !== null && mushaf ? (
        <div
          onPointerMove={layarPenuh ? () => tunjuk() : undefined}
          onPointerDown={layarPenuh ? () => tunjuk() : undefined}
          className={
            layarPenuh
              ? `fixed inset-x-3 bottom-3 z-30 mx-auto max-w-xl rounded-2xl border border-border/70 bg-surface-raised shadow-[var(--shadow-overlay)] transition-opacity duration-300 has-[:focus-visible]:opacity-100 motion-reduce:transition-none ${
                  tampak || putaran.keadaan === "gagal" ? "" : "pointer-events-none opacity-0"
                }`
              : "shrink-0 border-t border-border/70 bg-surface-raised"
          }
        >
          <BilahPemutar
            murattal={murattal}
            tampilan={putaran}
            surah={surah}
            onKeAyat={() => pindah(halamanAyat(murattal, ayatDibaca))}
            onSetelan={() => setPanel(true)}
          />
        </div>
      ) : null}

      {/* QF-6 and the Tanzil terms want the attribution on the page the text is read on, so it
          stays — but on one compact line, because every pixel here is a pixel off the mushaf. Full
          screen drops it (owner, 23 Dec 2026): it is back on leaving, and always in "Tentang". */}
      {layarPenuh ? null : (
        <footer className="shrink-0 border-t border-border/70">
          <div className="mx-auto max-w-6xl truncate px-4 py-2 text-[0.7rem] text-muted-foreground sm:px-6">
            Quran fonts provided by Quran Foundation · Teks diperiksa silang dengan Tanzil Project ·{" "}
            <a className="underline" href="/privasi">Kebijakan Privasi</a> ·{" "}
            <a className="underline" href="/ketentuan">Ketentuan Penggunaan</a>
          </div>
        </footer>
      )}
    </div>
  );
}

/**
 * The one header of Al-Qur'an, on every screen. The mushaf is a full-screen reader, so the row is
 * slim — but the order on its right is the shell's own (sq-core-app-shell.md): launcher, then the
 * account menu. Al-Qur'an has no notifications, so that slot stays empty.
 *
 * `nama` and `peran` come from Al-Qur'an's context once it has one; before that, and when access
 * is refused, the name comes from the session, so the reader can always see which account they
 * are signed in as and leave it.
 */
export function Kepala({
  sesi,
  peluncur,
  onKeluar,
  nama,
  peran,
  tab,
}: {
  sesi: SesiQuran | null;
  peluncur: WorkspaceApplication[] | null;
  onKeluar: () => void | Promise<void>;
  nama?: string;
  peran?: string;
  tab?: React.ReactNode;
}) {
  const displayName = nama ?? sesi?.displayName;
  return (
    <header className="z-30 shrink-0 border-b border-border/70 bg-surface-raised/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2.5 sm:px-6">
        <BrandLockup appName="Al-Qur'an" />
        <div className="ml-auto flex items-center gap-1">
          {tab ? <nav className="flex items-center gap-1">{tab}</nav> : null}
          <AppLauncher
            applications={peluncur ?? []}
            current={peluncur?.find((aplikasi) => aplikasi.key === QURAN_LAUNCHER_APPLICATION.key) ?? QURAN_LAUNCHER_APPLICATION}
          />
          {displayName ? (
            <AccountMenu
              user={{ displayName, initials: inisial(displayName), contextLabel: "Al-Qur'an Yayasan Sabilul Qur'an" }}
              roleLabel={peran ?? "Akun SQ"}
              accountHref={HUB_ACCOUNT_URL}
              onLogout={onKeluar}
            />
          ) : null}
        </div>
      </div>
    </header>
  );
}

/** A message screen that keeps the header: the page scrolls, the header does not disappear. */
function Layar({ kepala, children }: { kepala: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      {kepala}
      <main className="mx-auto flex w-full max-w-xl flex-1 items-center px-5 py-10">
        <div className="w-full">{children}</div>
      </main>
    </div>
  );
}

/**
 * Which account was refused, and how to change it. Two accounts can live in one browser at once —
 * an SSO cookie for one, an application session for another — and a refusal that never says whose
 * it is reads as a broken application rather than a correct answer. Name and username only.
 */
function akunKalimat(sesi: SesiQuran | null): string {
  if (!sesi) return "";
  const akun = sesi.username ? `${sesi.displayName} (${sesi.username})` : sesi.displayName;
  return `Anda masuk sebagai ${akun}. `;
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

/** Each button stands on the side its page lies on, with the arrow on the outside. */
export function Geser({ arah, onKlik, mati }: { arah: 1 | -1; onKlik: () => void; mati: boolean }) {
  const label = arah === 1 ? "Berikutnya" : "Sebelumnya";
  return (
    <button
      type="button"
      onClick={onKlik}
      disabled={mati}
      aria-label={label}
      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border px-3 text-sm font-bold text-brand-primary-deep transition hover:bg-brand-primary-pale disabled:opacity-40 sm:px-4"
    >
      {arah === 1 ? <ChevronLeft className="h-4 w-4" aria-hidden="true" /> : null}
      <span className="hidden sm:inline">{label}</span>
      {arah === -1 ? <ChevronRight className="h-4 w-4" aria-hidden="true" /> : null}
    </button>
  );
}

/**
 * The only controls in full screen. They lie over the page and leave after a moment, so the mushaf
 * has the whole screen; a double tap or keyboard focus brings them back, turning a page does not.
 * While hidden they let taps through to the ayah underneath.
 */
export function KendaliPenuh({
  tampak,
  petunjuk = false,
  onSentuh,
  nomor,
  onBalik,
  diAwal,
  diAkhir,
  onKeluar,
}: {
  tampak: boolean;
  /** On the way in, say how to get the controls back: nothing on the bare page would. */
  petunjuk?: boolean;
  onSentuh?: () => void;
  nomor: string;
  onBalik: (arah: 1 | -1) => void;
  diAwal: boolean;
  diAkhir: boolean;
  onKeluar: () => void;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Kendali layar penuh"
      onPointerMove={onSentuh}
      onPointerDown={onSentuh}
      className={`fixed left-1/2 top-3 z-30 flex -translate-x-1/2 items-center gap-2 rounded-2xl border border-border/70 bg-surface-raised p-1.5 shadow-[var(--shadow-overlay)] transition-opacity duration-300 has-[:focus-visible]:opacity-100 motion-reduce:transition-none ${
        tampak ? "" : "pointer-events-none opacity-0"
      }`}
    >
      <Geser arah={1} onKlik={() => onBalik(1)} mati={diAkhir} />
      <span className="whitespace-nowrap px-1 text-sm tabular-nums text-muted-foreground">{nomor}</span>
      <Geser arah={-1} onKlik={() => onBalik(-1)} mati={diAwal} />
      <button
        type="button"
        onClick={onKeluar}
        className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-xl bg-brand-primary-pale px-3 text-sm font-bold text-brand-primary-deep sm:px-4"
      >
        <Minimize className="h-4 w-4" aria-hidden="true" />
        Keluar
      </button>
      {petunjuk ? (
        <p className="absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap rounded-full bg-brand-primary-deep px-3 py-1.5 text-xs font-medium text-white">
          Ketuk layar dua kali untuk memunculkan tombol ini
        </p>
      ) : null}
    </div>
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
