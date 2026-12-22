import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * The app shell, checked instead of only written down.
 *
 * `docs/design/sq-core-app-shell.md` (ACCEPTED 2026-10-16) puts the app launcher and the account
 * menu in the header of every application, in that order, and lists "An app without the launcher,
 * which is the way back to SQ Hub" under Not allowed. Until this test existed the rule was read by
 * whoever remembered it: Al-Qur'an shipped with no launcher at all, so from inside it there was no
 * way back to the other applications, and nobody found out until the owner opened it on a phone.
 *
 * Since 22 December 2026 it also carries the owner's navigation rule: a sidebar on a laptop and a
 * bottom bar on a phone, "biar ngga kaya website biasa". That rule was written down on 16 October
 * and followed by four of the five frames; Portal Organ went eight months with two plain tabs
 * because nothing checked.
 *
 * What is checked here is the frame of an application — the file that draws the header with the
 * application's own brand lockup. Anything that frame is missing is named in the failure, with the
 * file, so a new application learns the rule the first time its test run goes red. These are shape
 * checks over the source, not a rendered screen: they catch a frame that never built the thing,
 * which is the failure that actually happens, not one that builds it and hides it.
 *
 * Applications in other repositories (Kesiswaan SQ, HCIS) follow the same rule; this test can only
 * reach the ones in this repository, and each repository carries its own copy.
 */

const sourceRoot = fileURLToPath(new URL(".", import.meta.url));

/**
 * Frames that are allowed to stand without a launcher or an account menu, each with the reason.
 * A new entry is a decision, not a convenience: it says why this screen is not an application
 * inside the Portal Pegawai. The keys are paths relative to `apps/web/src`, with "/" separators.
 */
const PENGECUALIAN: Record<string, string> = {
  "kesiswaan/KesiswaanBeranda.tsx":
    "Halaman depan publik Kesiswaan SQ (KSW-IMPL-001 R0): tidak ada sesi, tidak ada API, dan " +
    "tidak ada akun yang bisa ditampilkan. Aplikasi Kesiswaan SQ yang sebenarnya hidup di " +
    "repo sendiri sejak M1 dan terikat aturan yang sama di sana.",
  "organ-portal/OrganShell.tsx":
    "Portal Organ adalah portal lain (STRUKTUR-001 §2), bukan aplikasi di Portal Pegawai. " +
    "Anggota organ belum tentu pegawai, jadi daftar peluncur SQ Hub tidak berlaku bagi mereka; " +
    "rangkanya tetap menampilkan nama yang sedang masuk dan tombol Keluar (ORGAN-IMPL-001).",
};

/**
 * Frames that are allowed to stand without a sidebar and a bottom bar (rule 3, owner 22 Dec 2026).
 * Separate from PENGECUALIAN on purpose: Portal Organ is excused the launcher, because organ
 * members are not staff, but it is NOT excused the navigation — and keeping one list would have
 * excused it from both.
 */
const PENGECUALIAN_NAVIGASI: Record<string, string> = {
  "kesiswaan/KesiswaanBeranda.tsx":
    "Halaman depan publik Kesiswaan SQ (KSW-IMPL-001 R0): tidak ada sesi dan tidak ada tujuan " +
    "untuk dinavigasi. Pengunjungnya bukan pegawai, jadi sidebar hanya mengambil ruang.",
  "quran/QuranApp.tsx":
    "Pembaca mushaf Al-Qur'an (QURAN-IMPL-001): layar tunggal yang isinya adalah halamannya. " +
    "Tujuannya hanya mushaf dan Tentang, keduanya sudah jadi tab di header; sidebar 248 px " +
    "berarti mengambil seperempat layar dari mushafnya untuk dua tautan.",
};

async function berkasSumber(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await berkasSumber(path)));
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith(".tsx")) continue;
    if (/\.(?:test|spec)\.[^.]+$/.test(entry.name)) continue;
    files.push(path);
  }
  return files;
}

/**
 * A frame draws the header of an application: a `<header>` carrying the application's own brand
 * mark. A card header inside a dialog, or a section header on a page, has neither.
 */
function adalahRangka(source: string): boolean {
  return /<header[\s>]/.test(source) && /BrandLockup|ysq-mark/.test(source);
}

async function rangkaAplikasi(): Promise<Array<{ nama: string; source: string }>> {
  const files = await berkasSumber(sourceRoot);
  const frames: Array<{ nama: string; source: string }> = [];
  for (const file of files) {
    const source = await readFile(file, "utf8");
    if (!adalahRangka(source)) continue;
    frames.push({ nama: relative(sourceRoot, file).split(sep).join("/"), source });
  }
  return frames;
}

/**
 * A sidebar: the shared component, or an `<aside>` that shows from 768 px. Four frames drew their
 * own before `ShellNav.tsx` existed, so both shapes count.
 *
 * Every one of these looks for the element as it is *rendered*, `<ShellSidebar`, never the bare
 * name: the first version of this check matched the import line, so a frame that imported the
 * component and rendered nothing passed. Importing is not navigating.
 */
function punyaSidebar(source: string): boolean {
  return /<ShellSidebar[\s/>]/.test(source) || (/<aside[\s>]/.test(source) && /md:block/.test(source));
}

/** A bottom bar: a shared component, or a `<nav>` that is fixed and hidden from 768 px. */
function punyaNavigasiBawah(source: string): boolean {
  if (/<(?:ShellBottomNav|MobileNavigation)[\s/>]/.test(source)) return true;
  return /<nav[\s>]/.test(source) && /md:hidden/.test(source) && /fixed/.test(source);
}

describe("rangka aplikasi SQ Suite (docs/design/sq-core-app-shell.md)", () => {
  it("menemukan rangka setiap aplikasi web di repo ini", async () => {
    const frames = await rangkaAplikasi();
    // A guard that finds nothing guards nothing. SQ Hub, Kerja, Kirim, Sekretariat and Al-Qur'an
    // are the frames that exist today; the number only has to stay plausible.
    expect(frames.length).toBeGreaterThanOrEqual(5);
  });

  it("memasang peluncur dan menu akun di setiap rangka", async () => {
    const kurang = (await rangkaAplikasi())
      .filter((frame) => !(frame.nama in PENGECUALIAN))
      .map((frame) => ({
        nama: frame.nama,
        hilang: [
          // As rendered, not as imported: see punyaSidebar above for why that distinction matters.
          /<AppLauncher[\s/>]/.test(frame.source) ? null : "AppLauncher (peluncur aplikasi, jalan kembali ke SQ Hub)",
          /<AccountMenu[\s/>]/.test(frame.source) ? null : "AccountMenu (avatar, nama, peran, Keluar)",
        ].filter((item): item is string => item !== null),
      }))
      .filter((frame) => frame.hilang.length > 0)
      .map((frame) => `${frame.nama}: kurang ${frame.hilang.join(" dan ")}`);

    expect(
      kurang,
      "Setiap rangka aplikasi wajib memasang peluncur dan menu akun di baris kanan header, " +
        "berurutan Notifikasi → Peluncur → Menu akun (docs/design/sq-core-app-shell.md). " +
        "Bila sebuah layar memang sah tanpa keduanya, tambahkan ke PENGECUALIAN di berkas uji ini " +
        "beserta alasannya.",
    ).toEqual([]);
  });

  it("tidak menyimpan pengecualian yang sudah tidak ada", async () => {
    const frames = new Set((await rangkaAplikasi()).map((frame) => frame.nama));
    for (const [nama, alasan] of Object.entries(PENGECUALIAN)) {
      expect(frames, `Pengecualian "${nama}" tidak lagi menunjuk rangka mana pun; hapus dari daftar.`).toContain(nama);
      expect(alasan.length, `Pengecualian "${nama}" harus menyebut alasannya.`).toBeGreaterThan(40);
    }
  });

  it("menaruh peluncur sebelum menu akun, seperti urutan yang ditetapkan", async () => {
    const salah = (await rangkaAplikasi())
      .filter((frame) => !(frame.nama in PENGECUALIAN))
      .filter((frame) => {
        // The first mention of each in the rendered header: the launcher is drawn before the menu.
        const peluncur = frame.source.indexOf("<AppLauncher");
        const akun = frame.source.indexOf("<AccountMenu");
        return peluncur >= 0 && akun >= 0 && peluncur > akun;
      })
      .map((frame) => frame.nama);

    expect(salah, "Urutan baris kanan header: Notifikasi → Peluncur → Menu akun.").toEqual([]);
  });
  it("memasang sidebar dan navigasi bawah di setiap rangka", async () => {
    const kurang = (await rangkaAplikasi())
      .filter((frame) => !(frame.nama in PENGECUALIAN_NAVIGASI))
      .map((frame) => ({
        nama: frame.nama,
        hilang: [
          punyaSidebar(frame.source) ? null : "sidebar desktop (248 px, rel ikon 56 px dari 768 px)",
          punyaNavigasiBawah(frame.source) ? null : "navigasi bawah di ponsel (paling banyak lima slot)",
        ].filter((item): item is string => item !== null),
      }))
      .filter((frame) => frame.hilang.length > 0)
      .map((frame) => `${frame.nama}: kurang ${frame.hilang.join(" dan ")}`);

    expect(
      kurang,
      "Keputusan owner 22 Des 2026: setiap aplikasi staf punya sidebar di desktop dan navigasi " +
        "bawah di ponsel (docs/design/sq-core-app-shell.md, Wajib untuk aplikasi baru nomor 3). " +
        "Komponen bersamanya ada di components/ShellNav.tsx. Bila sebuah layar memang sah tanpa " +
        "keduanya — portal publik tanpa sesi, atau layar yang memang tunggal — tambahkan ke " +
        "PENGECUALIAN_NAVIGASI di berkas uji ini beserta alasannya.",
    ).toEqual([]);
  });

  it("memberi navigasi bawah jalan ke tujuan yang tidak muat", async () => {
    // The rule of five: a bar that holds more than four destinations needs "Lainnya", or nothing
    // reaches the rest on a phone. A frame that delegates to a shared component inherits it.
    //
    // What this can see is a hand-rolled bar with no overflow anywhere in the file, which is the
    // failure that happens. It cannot tell a rendered "Lainnya" from one in a comment, and it
    // cannot count the slots — the count is decided at runtime from the destinations passed in.
    // ShellBottomNav holds that count (SLOTS = 5) in one place, which is the better guard.
    const kurang = (await rangkaAplikasi())
      .filter((frame) => !(frame.nama in PENGECUALIAN_NAVIGASI))
      .filter((frame) => !/<(?:ShellBottomNav|MobileNavigation)[\s/>]/.test(frame.source))
      .filter((frame) => punyaNavigasiBawah(frame.source) && !frame.source.includes("Lainnya"))
      .map((frame) => frame.nama);

    expect(
      kurang,
      "Bilah bawah punya paling banyak lima slot, dan yang kelima \"Lainnya\" membuka lembar " +
        "berisi tujuan selebihnya. Rangka yang menggambar bilahnya sendiri harus menyediakannya.",
    ).toEqual([]);
  });

  it("tidak menyimpan pengecualian navigasi yang sudah tidak ada", async () => {
    const frames = new Set((await rangkaAplikasi()).map((frame) => frame.nama));
    for (const [nama, alasan] of Object.entries(PENGECUALIAN_NAVIGASI)) {
      expect(frames, `Pengecualian navigasi "${nama}" tidak lagi menunjuk rangka mana pun; hapus dari daftar.`).toContain(nama);
      expect(alasan.length, `Pengecualian navigasi "${nama}" harus menyebut alasannya.`).toBeGreaterThan(40);
    }
  });
});
