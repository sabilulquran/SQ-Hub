import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { readListQuery } from "@/components/useListQuery";
import { kirimAntreanFixture, kirimGerbangDetailFixture, kirimNomorFixture } from "@/dev/kirimFixture";
import { ACTIVITY_DEFAULTS, ACTIVITY_QUERY, AktivitasView, type AktivitasState } from "@/kirim/AktivitasPage";
import { ANTREAN_DEFAULTS, ANTREAN_QUERY, AntreanView, type AntreanFilter } from "@/kirim/AntreanPage";
import { ImporView, type ImporState } from "@/kirim/ImporPage";
import { JanganHubungiView, OPTOUT_DEFAULTS, OPTOUT_QUERY, type JanganHubungiState, type OptoutFilter } from "@/kirim/JanganHubungiPage";
import { KirimAppView } from "@/kirim/KirimApp";
import { KirimShell, ReasonDialog } from "@/kirim/KirimShell";
import { KIRIM_PAGE_SIZE, kirimHasMore, kirimPageClamp, kirimRangeText, type KirimDevice } from "@/kirim/api";
import { KunciDialogView, NomorLuarCard } from "@/kirim/NomorLuarCard";
import {
  DeactivateDialog, DeactivateWarning, dialogFromParam, dialogParam, EditDeviceDialog, gabungText, GantiHint, hapusNomorText, ModuleCard, NomorView, PairingContent, TambahDialog,
  type Dialog,
} from "@/kirim/NomorPage";
import { isKirimHost, resolveKirimRoute } from "@/kirim/routes";

const noop = () => undefined;
const filter: AntreanFilter = { device: "", status: "", page: 1 };
const ready = { status: "ready" as const, context: { displayName: "Kepala HCM" } };

describe("Kirim SQ host routing (KIRIM-IMPL-001 §2, §8)", () => {
  it("serves Kirim SQ only on the kirim. host, with Nomor and Antrean", () => {
    expect(isKirimHost("kirim.sabilulquran.or.id")).toBe(true);
    expect(isKirimHost("hub.sabilulquran.or.id")).toBe(false);
    expect(resolveKirimRoute("/")).toBe("nomor");
    expect(resolveKirimRoute("/nomor/")).toBe("nomor");
    expect(resolveKirimRoute("/antrean")).toBe("antrean");
    expect(resolveKirimRoute("/inbox/spmb")).toBe("not-found");
  });

  it("shows the Kirim SQ lockup and both sections in the shell", () => {
    const html = renderToStaticMarkup(<KirimAppView state={ready} route="nomor" preview={{ nomor: kirimNomorFixture }} onLogout={noop} />);
    expect(html).toContain(">Kirim SQ</p>");
    expect(html).toContain('href="/nomor"');
    expect(html).toContain('href="/antrean"');
    expect(html).toContain("Keluar");
  });

  it("explains a 403 without Application Access or without the kirim_admin role", () => {
    expect(renderToStaticMarkup(<KirimAppView state={{ status: "forbidden", code: "kirim_admin_required" }} route="nomor" />)).toContain(
      "Anda belum ditetapkan sebagai pengelola Kirim SQ",
    );
    expect(renderToStaticMarkup(<KirimAppView state={{ status: "forbidden", code: "kirim_access_denied" }} route="nomor" />)).toContain(
      "Anda belum punya akses aplikasi Kirim SQ",
    );
  });
});

describe("WhatsApp aplikasi screen (KIRIM-IMPL-003)", () => {
  it("renders loading, error, forbidden and empty states", () => {
    expect(renderToStaticMarkup(<NomorView state={{ status: "loading" }} onOpen={noop} onRetry={noop} />)).toContain('data-state="loading"');
    expect(renderToStaticMarkup(<NomorView state={{ status: "error" }} onOpen={noop} onRetry={noop} />)).toContain("Aplikasi belum dapat dimuat");
    expect(renderToStaticMarkup(<NomorView state={{ status: "forbidden" }} onOpen={noop} onRetry={noop} />)).toContain("Anda belum ditetapkan sebagai pengelola Kirim SQ");
    const empty = renderToStaticMarkup(
      <NomorView state={{ ...kirimNomorFixture, list: { modules: [], devices: [], peringatan: { terputus: [], webhook_habis: 0 } } } as typeof kirimNomorFixture} onOpen={noop} onRetry={noop} />,
    );
    expect(empty).toContain("Belum ada aplikasi yang memakai WhatsApp");
    expect(empty).not.toContain('role="status"');
  });

  it("shows one card per module: empty with + Tambah WhatsApp, owner of a shared number, and user of it", () => {
    const html = renderToStaticMarkup(<NomorView state={kirimNomorFixture} onOpen={noop} onRetry={noop} />);
    expect(html).toContain("Keuangan");
    expect(html).toContain("Belum memakai WhatsApp");
    expect(html).toContain("Tambah WhatsApp");
    expect(html).toContain("Dipakai juga oleh <strong>Karir SQ</strong>");
    expect(html).toContain("Memakai nomor milik HCIS");
    expect(html).toContain("Putuskan dari Karir SQ");
    expect(html).toContain("notifikasi, kode verifikasi");
    // Module cards only: a number no card shows is not listed (§13).
    expect(html).not.toContain("Nomor tanpa kartu aplikasi");
    expect(html).not.toContain("Nomor uji");
    expect(html).not.toContain("Tambah nomor");
  });

  it("offers a new number or an active one, with nothing technical to type", () => {
    const card = kirimNomorFixture.status === "ready" ? kirimNomorFixture.list.modules.find((item) => item.application_key === "keuangan")! : null!;
    const numbers = kirimNomorFixture.status === "ready" ? kirimNomorFixture.list.devices : [];
    const html = renderToStaticMarkup(<TambahDialog card={card} numbers={numbers} editing={false} busy={false} error={null} onClose={noop} onNewNumber={noop} onUseNumber={noop} />);
    expect(html).toContain("Sambungkan nomor baru");
    expect(html).toContain("Pakai nomor yang sudah aktif");
    expect(html).toContain("Buat nomor Keuangan");
    expect(html).not.toMatch(/<input[^>]*type="text"/);
  });

  it("shows each number with provider badge, colored status, masked number and queue", () => {
    const html = renderToStaticMarkup(<NomorView state={kirimNomorFixture} onOpen={noop} onRetry={noop} />);
    expect(html).toContain("Pemilik SPMB resmi");
    expect(html).toContain("Uji — tidak mengirim");
    expect(html).toContain("bg-danger-soft text-danger-ink");
    expect(html).toContain("Terputus");
    expect(html).toContain("+62 812-••••-7890");
    expect(html).toContain("12 antre · 1 gagal hari ini");
    expect(html).toContain("Nomor terputus:");
    expect(html).toContain("gagal dikirim ke aplikasi pemakai setelah 8 percobaan");
    // KIRIM-IMPL-003 §11.1: a number paired before gets Sambungkan ulang, not Pasang.
    expect(html).toContain("Sambungkan ulang");
    expect(html).toContain("Pakai <strong>Sambungkan ulang</strong> di kartunya");
    expect(html).toContain("Putuskan");
    expect(html).toContain("Nonaktifkan");
  });

  it("offers Pasang only for a number never paired, and Sambungkan ulang for terputus, menunggu_pairing and tersambung", () => {
    const base = kirimNomorFixture.status === "ready" ? kirimNomorFixture.list.modules.find((item) => item.application_key === "spmb-sq")! : null!;
    const render = (status: KirimDevice["status"]) =>
      renderToStaticMarkup(<ModuleCard card={{ ...base, nomor: { ...base.nomor!, status } }} onOpen={noop} />);
    expect(render("belum_dipasang")).toContain("Pasang");
    expect(render("belum_dipasang")).not.toContain("Sambungkan ulang");
    for (const status of ["terputus", "menunggu_pairing", "tersambung"] as const) {
      expect(render(status)).toContain("Sambungkan ulang");
      expect(render(status)).not.toContain("> Pasang");
    }
    expect(render("nonaktif")).not.toContain("Sambungkan ulang");
  });

  it("explains Sambungkan ulang keeps the number, asks a reason, warns when connected, and retries while the engine restarts", () => {
    const device = kirimNomorFixture.status === "ready" ? kirimNomorFixture.list.devices.find((item) => item.kode === "spmb")! : null!;
    const reconnect = (status: KirimDevice["status"], alasan = "") => ({ device: { ...device, status }, alasan, onAlasan: noop, perangkatBaru: false, onPerangkatBaru: noop });
    const choose = renderToStaticMarkup(<PairingContent view={{ step: "choose" }} phone="" onPhone={noop} onStart={noop} reconnect={reconnect("terputus")} />);
    expect(choose).toContain("Kode nomor, percakapan, kartu aplikasi, dan rute tetap sama");
    expect(choose).toContain("Tidak ada nomor baru yang dibuat");
    expect(choose).toContain("Pakai perangkat mesin baru");
    expect(choose).toMatch(/<button[^>]*disabled=""[^>]*>.*Pindai kode QR/);
    expect(choose).not.toContain("Sesi yang berjalan dilepas");
    const connected = renderToStaticMarkup(<PairingContent view={{ step: "choose" }} phone="" onPhone={noop} onStart={noop} reconnect={reconnect("tersambung", "QR gagal")} />);
    expect(connected).toContain("Sesi yang berjalan dilepas");
    expect(connected).not.toMatch(/<button[^>]*disabled=""[^>]*>.*Pindai kode QR/);
    const retry = renderToStaticMarkup(<PairingContent view={{ step: "retry", secondsLeft: 12, attempt: 1 }} phone="" onPhone={noop} onStart={noop} />);
    expect(retry).toContain("Mesin WhatsApp sedang dinyalakan ulang");
    expect(retry).toContain("12 detik (percobaan 1 dari 3)");
    expect(retry).toContain("Jangan Nonaktifkan nomor ini");
    const failed = renderToStaticMarkup(<PairingContent view={{ step: "error", message: "Mesin WhatsApp sedang tidak tersedia", retry: true }} phone="" onPhone={noop} onStart={noop} onRetry={noop} />);
    expect(failed).toContain("Coba lagi");
  });

  it("warns before Nonaktifkan with the cards and routes still on the number, and points to Sambungkan ulang", () => {
    const device = kirimNomorFixture.status === "ready" ? kirimNomorFixture.list.devices.find((item) => item.kode === "spmb")! : null!;
    const html = renderToStaticMarkup(
      <DeactivateWarning device={device} usage={{ kartu: ["SPMB SQ"], rute: [{ modul: "SPMB SQ", jenis: "kode" }] }} paham={false} onPaham={noop} onReconnect={noop} />,
    );
    expect(html).toContain("Kartu yang dikosongkan: <strong>SPMB SQ</strong>");
    expect(html).toContain("SPMB SQ (kode verifikasi)");
    expect(html).toContain("Sambungkan ulang</button> saja");
    expect(html).toContain("Jangan membuat nomor baru untuk WhatsApp yang sama");
    expect(html).toContain('type="checkbox"');
    // The tick box is the browser's only guard: Nonaktifkan stays disabled until it is ticked.
    const dialog = renderToStaticMarkup(<DeactivateDialog device={device} sharers={[]} busy={false} error={null} onClose={noop} onConfirm={noop} />);
    expect(dialog).toMatch(/<button[^>]*disabled=""[^>]*>Nonaktifkan<\/button>/);
  });

  it("offers the module's old number first and asks before a new number for an emptied card", () => {
    const card = kirimNomorFixture.status === "ready" ? kirimNomorFixture.list.modules.find((item) => item.application_key === "keuangan")! : null!;
    const html = renderToStaticMarkup(
      <TambahDialog
        card={{ ...card, nomor_lama: [{ kode: "keuangan", label: "Nomor Keuangan", status: "nonaktif", nomor_tersamar: "+62 812-••••-7890" }] }}
        numbers={[]}
        editing={false}
        busy={false}
        error={null}
        onClose={noop}
        onNewNumber={noop}
        onUseNumber={noop}
      />,
    );
    expect(html).toContain("Pakai nomor lama Keuangan");
    expect(html).toContain("Nomor Keuangan · +62 812-••••-7890 · Nonaktif");
    expect(html.indexOf("Pakai nomor lama Keuangan")).toBeLessThan(html.indexOf("Sambungkan nomor baru"));
    expect(html).toMatch(/<button[^>]*>.*Pakai nomor lama<\/button>/);
  });

  it("flags a number whose WhatsApp already has a number and offers Pakai nomor yang ada", () => {
    if (kirimNomorFixture.status !== "ready") throw new Error("fixture");
    const spmb = kirimNomorFixture.list.modules.find((item) => item.application_key === "spmb-sq")!;
    const held = { ...spmb, nomor: { ...spmb.nomor!, kode: "spmb-2", nomor_ganda: { kode: "spmb", label: "SPMB resmi" } } };
    const html = renderToStaticMarkup(<ModuleCard card={held} onOpen={noop} />);
    expect(html).toContain("WhatsApp di nomor ini sama dengan <strong>SPMB resmi</strong>");
    expect(html).toContain("Pakai nomor yang ada");
    const done = renderToStaticMarkup(<PairingContent view={{ step: "connected", nomor: "+62 812-••••-7890", sama: { kode: "spmb", label: "SPMB resmi" } }} phone="" onPhone={noop} onStart={noop} onDuplicate={noop} />);
    expect(done).toContain("WhatsApp ini sudah punya nomor di Kirim SQ: <strong>SPMB resmi</strong>");
    const warn = renderToStaticMarkup(
      <NomorView state={{ ...kirimNomorFixture, list: { ...kirimNomorFixture.list, peringatan: { terputus: [], webhook_habis: 0, nomor_ganda: ["spmb", "lepas"] } } }} onOpen={noop} onRetry={noop} />,
    );
    expect(warn).toContain("<strong>Nomor ganda:</strong> spmb tertaut");
  });

  it("lets a module change its WhatsApp number on the same Kirim number (§12)", () => {
    if (kirimNomorFixture.status !== "ready") throw new Error("fixture");
    const spmb = kirimNomorFixture.list.modules.find((item) => item.application_key === "spmb-sq")!;
    const card = renderToStaticMarkup(<ModuleCard card={spmb} onOpen={noop} />);
    expect(card).toContain("Ganti nomor WhatsApp");
    expect(renderToStaticMarkup(<ModuleCard card={{ ...spmb, nomor: { ...spmb.nomor!, status: "nonaktif" } }} onOpen={noop} />)).not.toContain("Ganti nomor WhatsApp");
    expect(renderToStaticMarkup(<ModuleCard card={{ ...spmb, nomor: { ...spmb.nomor!, status: "belum_dipasang" } }} onOpen={noop} />)).not.toContain("Ganti nomor WhatsApp");
    // A module using another module's number changes it with Ubah, not here.
    const karir = kirimNomorFixture.list.modules.find((item) => item.application_key === "karir-sq")!;
    expect(renderToStaticMarkup(<ModuleCard card={karir} onOpen={noop} />)).not.toContain("Ganti nomor WhatsApp");

    const device = kirimNomorFixture.list.devices.find((item) => item.kode === "spmb")!;
    const choose = renderToStaticMarkup(
      <PairingContent view={{ step: "choose" }} phone="" onPhone={noop} onStart={noop}
        reconnect={{ device: { ...device, status: "tersambung" }, alasan: "Ganti nomor WhatsApp", onAlasan: noop, perangkatBaru: false, onPerangkatBaru: noop, ganti: "SPMB SQ" }} />,
    );
    expect(choose).toContain("nomor WhatsApp yang baru");
    expect(choose).toContain("riwayat percakapan, rute, dan antrean yang sama");
    expect(choose).toContain("Pesan ke nomor lama tidak masuk lagi");
    expect(choose).not.toMatch(/<button[^>]*disabled=""[^>]*>.*Pindai kode QR/);
    const qr = renderToStaticMarkup(
      <PairingContent view={{ step: "qr", qr: null, secondsLeft: 100 }} phone="" onPhone={noop} onStart={noop}
        reconnect={{ device, alasan: "x", onAlasan: noop, perangkatBaru: false, onPerangkatBaru: noop, ganti: "SPMB SQ" }} />,
    );
    expect(qr).toContain("Di HP dengan nomor WhatsApp yang baru buka");
    const shared = renderToStaticMarkup(
      <PairingContent view={{ step: "choose" }} phone="" onPhone={noop} onStart={noop}
        reconnect={{ device, alasan: "x", onAlasan: noop, perangkatBaru: false, onPerangkatBaru: noop, ganti: "SPMB SQ", sharers: ["Keluarga"] }} />,
    );
    expect(shared).toContain("Keluarga ikut mengirim lewat nomor ini, jadi ikut pindah ke WhatsApp yang baru");

    // Putuskan / Nonaktifkan on a module's own number point to Ganti nomor instead.
    const warn = renderToStaticMarkup(<DeactivateWarning device={device} usage={{ kartu: ["SPMB SQ"], rute: [] }} paham={false} onPaham={noop} onGanti={noop} />);
    expect(warn).toContain("Ganti nomor WhatsApp</button> saja");
    expect(renderToStaticMarkup(<GantiHint />)).toBe("");
  });

  it("keeps a card on another module's number as it is, and offers its own number back from Ubah (§12, §13)", () => {
    if (kirimNomorFixture.status !== "ready") throw new Error("fixture");
    const hcis = kirimNomorFixture.list.devices.find((item) => item.kode === "hcis")!;
    const spmbDevice = { ...kirimNomorFixture.list.devices.find((item) => item.kode === "spmb")!, status: "nonaktif" as const };
    const spmbCard = {
      ...kirimNomorFixture.list.modules.find((item) => item.application_key === "spmb-sq")!,
      peran: "pemakai" as const, nomor: hcis, pemilik_nomor: "HCIS",
      nomor_lama: [{ kode: "spmb", label: spmbDevice.label, status: "nonaktif" as const, nomor_tersamar: spmbDevice.nomor_tersamar }],
    };
    const state = {
      ...kirimNomorFixture,
      list: {
        ...kirimNomorFixture.list,
        modules: kirimNomorFixture.list.modules.map((item) => (item.application_key === "spmb-sq" ? spmbCard : item)),
        devices: kirimNomorFixture.list.devices.map((item) => (item.kode === "spmb" ? spmbDevice : item)),
      },
    };
    const html = renderToStaticMarkup(<NomorView state={state} onOpen={noop} onRetry={noop} />);
    // The card shows the number it sends through; its own deactivated number gets no card and no warning.
    expect(html).toContain("Memakai nomor milik HCIS");
    expect(html).not.toContain("Nomor tanpa kartu aplikasi");
    expect(html).not.toContain("Pakai lagi");
    expect(html).not.toContain("SPMB resmi");
    const loose = renderToStaticMarkup(<NomorView state={{ ...state, list: { ...state.list, devices: state.list.devices.map((item) => (item.kode === "spmb" ? { ...item, status: "terputus" as const } : item)) } }} onOpen={noop} onRetry={noop} />);
    expect(loose).not.toContain("Nomor terputus:");

    const ubah = renderToStaticMarkup(
      <TambahDialog card={spmbCard} numbers={[kirimNomorFixture.list.devices.find((item) => item.kode === "uji")!]} editing busy={false} error={null}
        onClose={noop} onNewNumber={noop} onUseNumber={noop} />,
    );
    expect(ubah).toContain("Pakai nomor lama SPMB SQ");
    expect(ubah).toContain("SPMB SQ berhenti memakai HCIS");
    expect(ubah).toContain("Tetap memakai nomor aplikasi lain");
    // The number in use and another active one can both be picked.
    expect(ubah).toContain("HCIS · ");
    expect(ubah).toContain("Nomor uji · ");
    expect(ubah).not.toMatch(/name="nomor"[^>]*disabled/);
  });

  it("shows a QR with the linking instruction and a pairing code, and confirms the connection", () => {
    const qr = renderToStaticMarkup(<PairingContent view={{ step: "qr", qr: "data:image/png;base64,UVJD", secondsLeft: 118 }} phone="" onPhone={noop} onStart={noop} />);
    expect(qr).toContain('src="data:image/png;base64,UVJD"');
    expect(qr).toContain("WhatsApp → Perangkat tertaut → Tautkan perangkat");
    expect(qr).toContain("118 detik lagi");
    const code = renderToStaticMarkup(<PairingContent view={{ step: "kode", code: "ABCD-EFGH", secondsLeft: 60 }} phone="" onPhone={noop} onStart={noop} />);
    expect(code).toContain("ABCD-EFGH");
    const done = renderToStaticMarkup(<PairingContent view={{ step: "connected", nomor: "+62 812-••••-7890" }} phone="" onPhone={noop} onStart={noop} />);
    expect(done).toContain("Tersambung · +62 812-••••-7890");
  });
});

describe("Antrean screen (§8)", () => {
  it("renders loading, error, forbidden and empty states", () => {
    const view = (state: Parameters<typeof AntreanView>[0]["state"]) =>
      renderToStaticMarkup(<AntreanView state={state} filter={filter} busy={false} actionError={null} onFilter={noop} onRetry={noop} onCancel={noop} onReload={noop} />);
    expect(view({ status: "loading" })).toContain("Memuat antrean");
    expect(view({ status: "error" })).toContain("Antrean belum dapat dimuat");
    expect(view({ status: "forbidden" })).toContain("Anda belum ditetapkan sebagai pengelola Kirim SQ");
    if (kirimAntreanFixture.status !== "ready") throw new Error("fixture");
    expect(view({ ...kirimAntreanFixture, queue: { ...kirimAntreanFixture.queue, items: [] } })).toContain("Antrean kosong");
  });

  it("lists rows with Indonesian error labels and offers retry or cancel only where allowed", () => {
    const html = renderToStaticMarkup(
      <AntreanView state={kirimAntreanFixture} filter={filter} busy={false} actionError={null} onFilter={noop} onRetry={noop} onCancel={noop} onReload={noop} />,
    );
    expect(html).toContain("24 jam terakhir");
    expect(html).toContain("Mesin tidak tersedia");
    expect(html).toContain("Nomor minta tidak dihubungi");
    expect(html).toContain("spmb:lead-123:link:v1");
    expect(html).toContain("+62 812-••••-7890");
    // One retry (engine_unavailable) and none for optout; one cancel for the queued code.
    expect(html.match(/Coba ulang/g)).toHaveLength(1);
    expect(html.match(/Batalkan/g)).toHaveLength(1);
  });
});

describe("Edge defense (§10)", () => {
  it("never proxies the consumer API through the web entry point", async () => {
    const nginx = await readFile(fileURLToPath(new URL("../../nginx.conf", import.meta.url)), "utf8");
    expect(nginx).toMatch(/location \^~ \/api\/internal\/kirim\/ \{\s*return 404;\s*\}/);
    expect(nginx.indexOf("/api/internal/kirim/")).toBeLessThan(nginx.indexOf("location /api/ {"));
  });
});

describe("Privacy in the browser (§12 web)", () => {
  it("never puts QR data or pairing codes into the URL or browser storage", async () => {
    const root = fileURLToPath(new URL(".", import.meta.url));
    for (const name of await readdir(root)) {
      if (name.endsWith(".test.tsx")) continue;
      const source = await readFile(join(root, name), "utf8");
      expect(source).not.toMatch(/localStorage|sessionStorage|indexedDB/);
      expect(source).not.toMatch(/history\.(push|replace)State\([^)]*(qr|pairing|code)/i);
      expect(source).not.toMatch(/searchParams\.set\(\s*["'](qr|pairing|kode)/i);
    }
  });
});

describe("KIRIM-IMPL-002 §12 screens", () => {
  it("routes Jangan hubungi, Aktivitas and Impor riwayat, with four tabs in the shell", () => {
    expect(resolveKirimRoute("/jangan-hubungi")).toBe("jangan-hubungi");
    expect(resolveKirimRoute("/aktivitas/")).toBe("aktivitas");
    expect(resolveKirimRoute("/impor")).toBe("impor");
    const html = renderToStaticMarkup(<KirimAppView state={ready} route="impor" preview={{ impor: { status: "missing" } }} />);
    expect(html).toContain('href="/jangan-hubungi"');
    expect(html).toContain('href="/aktivitas"');
    expect(html).toMatch(/href="\/nomor"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/nomor"/);
    expect(html).toContain("Pilih nomor dari halaman Aplikasi");
  });

  it("gives phones one section picker with every destination instead of five tabs wider than 320 px", () => {
    const html = renderToStaticMarkup(<KirimAppView state={ready} route="impor" preview={{ impor: { status: "missing" } }} />);
    const picker = html.slice(html.indexOf("<select"), html.indexOf("</select>"));
    for (const href of ["/nomor", "/antrean", "/jangan-hubungi", "/aktivitas", "/dokumentasi-api"]) expect(picker).toContain(`value="${href}"`);
    // Impor riwayat belongs to Aplikasi, as on the tabs.
    expect(picker).toMatch(/<option value="\/nomor" selected="">Aplikasi<\/option>/);
    // The phone tabs no longer squeeze into one row: the tab row is hidden below 640 px.
    expect(html).toContain('class="hidden gap-1 sm:flex"');
  });

  it("lists opt-outs masked and lets the admin remove only its own", () => {
    const filterAll: OptoutFilter = { cakupan: "", sumber: "", page: 1 };
    const state: JanganHubungiState = {
      status: "ready",
      devices: ["spmb"],
      page: {
        page: 1,
        optouts: [
          { id: "a", nomor_tersamar: "+62 812-••••-7890", cakupan: "semua", nomor: null, modul: null, alasan: "Permintaan orang tua", sumber: "admin", dibuat: "2026-10-19T02:00:00Z", bisa_dihapus: true },
          { id: "b", nomor_tersamar: "+62 813-••••-1111", cakupan: "device", nomor: "spmb", modul: "spmb", alasan: "Dari SPMB", sumber: "consumer", dibuat: "2026-10-19T02:00:00Z", bisa_dihapus: false },
        ],
      },
    };
    const html = renderToStaticMarkup(<JanganHubungiView state={state} filter={filterAll} busy={false} error={null} onFilter={noop} onAdd={async () => true} onRemove={noop} onReload={noop} />);
    expect(html).toContain("+62 812-••••-7890");
    expect(html).toContain("Nomor spmb");
    expect(html).toContain("Dicabut oleh aplikasinya");
    expect(html.match(/>.*Hapus<\/button>/g)).toHaveLength(1);
    for (const status of ["loading", "error", "forbidden"] as const) {
      expect(renderToStaticMarkup(<JanganHubungiView state={{ status }} filter={filterAll} busy={false} error={null} onFilter={noop} onAdd={async () => true} onRemove={noop} onReload={noop} />)).toContain(`data-state="${status}"`);
    }
  });

  it("shows activity in Indonesian without bodies, and warns about duplicate conversations", () => {
    const state: AktivitasState = {
      status: "ready",
      page: { page: 1, aktivitas: [{ id: "1", aktor: { jenis: "service", ref: "spmb-api" }, petugas: "petugas:1a2b3c4d5e", aksi: "percakapan.baca", objek: { jenis: "percakapan", ref: "c0ffee00-0000-4000-8000-000000000000" }, hasil: "berhasil", metadata: {}, waktu: "2026-10-19T02:00:00Z" }] },
      summary: { harian: [{ hari: "2026-10-19", nomor: "spmb", modul: "spmb", otomatis: 3, petugas: 2, dari_hp: 1, masuk: 5, gagal: 0 }], akses_isi: [], percakapan_ganda: [{ nomor: "spmb", jumlah: 1 }] },
    };
    const html = renderToStaticMarkup(<AktivitasView state={state} filter={{ aksi: "", device: "", page: 1 }} onFilter={noop} onReload={noop} />);
    expect(html).toContain("Membuka isi percakapan");
    expect(html).toContain("petugas:1a2b3c4d5e");
    expect(html).toContain("percakapan ganda");
    expect(renderToStaticMarkup(<AktivitasView state={{ ...state, page: { page: 1, aktivitas: [] } }} filter={{ aksi: "", device: "", page: 1 }} onFilter={noop} onReload={noop} />)).toContain("Belum ada aktivitas");
  });

  // Audit 2026-12-03: Jangan hubungi and Aktivitas now get has_more from the server (like Antrean)
  // instead of guessing from a full page; every Kirim list names its range.
  it("pages Kirim lists by the server's has_more and names the range", () => {
    expect(KIRIM_PAGE_SIZE).toBe(50);
    expect(kirimHasMore({ has_more: false }, 50)).toBe(false);
    expect(kirimHasMore({ has_more: true }, 50)).toBe(true);
    // An older server without has_more: the old full-page guess.
    expect(kirimHasMore({}, 50)).toBe(true);
    expect(kirimHasMore({}, 12)).toBe(false);
    expect(kirimRangeText(1, 50)).toBe("Baris 1–50");
    expect(kirimRangeText(3, 4)).toBe("Baris 101–104");
    expect(kirimRangeText(2, 0)).toBeNull();
    expect(kirimPageClamp(5, 0)).toBe(1);
    expect(kirimPageClamp(1, 0)).toBeNull();
    expect(kirimPageClamp(2, 3)).toBeNull();

    const optout = { id: "a", nomor_tersamar: "+62 812-••••-7890", cakupan: "semua" as const, nomor: null, modul: null, alasan: "x", sumber: "admin" as const, dibuat: "2026-10-19T02:00:00Z", bisa_dihapus: true };
    const fullPage = Array.from({ length: 50 }, (_, index) => ({ ...optout, id: `o${index}` }));
    const view = (hasMore: boolean) => renderToStaticMarkup(
      <JanganHubungiView state={{ status: "ready", devices: [], page: { page: 2, has_more: hasMore, optouts: fullPage } }} filter={{ cakupan: "", sumber: "", page: 2 }} busy={false} error={null} onFilter={noop} onAdd={async () => true} onRemove={noop} onReload={noop} />,
    );
    // Exactly 50 rows and nothing after them: Berikutnya is off (the old guess left it on).
    expect(view(false)).toMatch(/disabled=""[^>]*>Berikutnya/);
    expect(view(true)).not.toMatch(/disabled=""[^>]*>Berikutnya/);
    expect(view(false)).toContain("Baris 51–100");
  });

  it("explains when the engine cannot import history yet and offers the export file path", () => {
    const state: ImporState = {
      status: "ready",
      kode: "spmb",
      imports: { impor_perangkat_tersedia: false, ringkasan: { antre: 0, berjalan: 0, selesai: 1, gagal: 0, dimasukkan: 12, ganda: 0, dilewati: 2 }, impor: [{ id: "x", jalur: "ekspor", status: "selesai", dimasukkan: 12, ganda: 0, dilewati: 2, galat: null, dibuat: "2026-10-19T02:00:00Z", selesai: "2026-10-19T02:00:01Z" }] },
    };
    const html = renderToStaticMarkup(<ImporView state={state} busy={false} error={null} notice={null} onReload={noop} onDeviceImport={noop} onPreview={async () => null} onImport={async () => true} />);
    expect(html).toContain("Impor riwayat · spmb");
    expect(html).toMatch(/disabled=""[^>]*>.*Impor dari WhatsApp/);
    expect(html).toContain("Belum tersedia");
    expect(html).toContain("Tanpa media");
    expect(html).toContain("12 masuk");
    expect(html).toMatch(/disabled=""[^>]*>.*Impor semua dari salinan awal/);
    // UX-FLOW-001: the export flow opens on its upload step; the preview step is not stacked below it.
    expect(html).toContain("Langkah impor berkas ekspor");
    expect(html).toContain("Lihat pratinjau");
    expect(html).not.toContain("Masukkan ke Kirim SQ");
    expect(html).not.toContain("Nama nomor yayasan di berkas ini");
  });

  it("offers Impor semua dari salinan awal and labels stored-copy rows (KIRIM-IMPL-002 §10.3)", () => {
    const state: ImporState = {
      status: "ready",
      kode: "spmb",
      imports: {
        impor_perangkat_tersedia: true,
        impor_salinan_tersedia: true,
        ringkasan: { antre: 2900, berjalan: 1, selesai: 40, gagal: 0, dimasukkan: 1200, ganda: 3, dilewati: 0 },
        impor: [{ id: "y", jalur: "salinan", status: "selesai", dimasukkan: 30, ganda: 0, dilewati: 0, galat: null, dibuat: "2026-11-05T15:00:00Z", selesai: "2026-11-05T15:00:01Z" }],
      },
    };
    const html = renderToStaticMarkup(<ImporView state={state} busy={false} error={null} notice={null} onReload={noop} onDeviceImport={noop} onStoredImport={noop} onPreview={async () => null} onImport={async () => true} />);
    expect(html).toContain("Dari salinan awal");
    expect(html).toContain("termasuk chat yang belum pernah aktif di Kirim SQ");
    expect(html).not.toMatch(/disabled=""[^>]*>.*Impor semua dari salinan awal/);
    expect(html).toContain("Salinan awal</span> · Selesai");
    expect(html).toContain("2901 berjalan");
  });

  it("links each active number to its history import", () => {
    expect(renderToStaticMarkup(<NomorView state={kirimNomorFixture} onOpen={noop} onRetry={noop} />)).toContain('href="/impor?nomor=spmb"');
  });
});

describe("Kirim SQ header launcher (HUB-IMPL-022)", () => {
  const applications = [
    { key: "aset-sq", name: "Aset SQ", canonicalUrl: "https://aset.sabilulquran.or.id" },
    { key: "hcis", name: "HCIS", canonicalUrl: "https://hcis.sabilulquran.or.id" },
    { key: "kirim-sq", name: "Kirim SQ", canonicalUrl: "https://kirim.sabilulquran.or.id" },
  ];

  function shell(launcherApplications: typeof applications | null) {
    return renderToStaticMarkup(
      <KirimShell active="nomor" displayName="Kepala HCM" onLogout={noop} launcherApplications={launcherApplications} launcherPreviewOpen>
        <p>isi</p>
      </KirimShell>,
    );
  }

  it("shows SQ Hub first, then the user's applications, with Kirim SQ marked Di sini", () => {
    const html = shell(applications);
    expect(html).toContain('href="https://hub.sabilulquran.or.id"');
    expect(html).toContain("Beranda semua aplikasi Anda");
    expect(html.indexOf("Beranda semua aplikasi Anda")).toBeLessThan(html.indexOf("Aset SQ"));
    expect(html.indexOf("Aset SQ")).toBeLessThan(html.indexOf(">HCIS<"));
    expect(html).toContain('href="https://hub.sabilulquran.or.id/apps"');
    expect(html).toContain("Lihat semua aplikasi");
    // Only Kirim SQ is the current page; SQ Hub is not.
    expect(html.match(/aria-current="page"/g)?.length).toBe(2); // nav tab + launcher tile
    const dialog = html.slice(html.indexOf('role="dialog"'));
    const currentTile = dialog.slice(dialog.indexOf('aria-current="page"'));
    expect(currentTile.slice(0, currentTile.indexOf("</a>"))).toMatch(/Kirim SQ.*Di sini/);
    expect(html.match(/Di sini/g)?.length).toBe(1);
  });

  it("puts the launcher between the theme toggle and the account controls", () => {
    const html = shell(applications);
    expect(html.indexOf("Buka peluncur aplikasi")).toBeLessThan(html.indexOf("Kepala HCM"));
    expect(html.indexOf("Buka peluncur aplikasi")).toBeLessThan(html.indexOf("Keluar"));
  });

  it("falls back to the Kirim SQ tile only when the list is unavailable", () => {
    const html = shell(null);
    expect(html).toContain("Beranda semua aplikasi Anda");
    expect(html).toContain("Di sini");
    expect(html).not.toContain("Belum ada aplikasi yang tersedia");
    expect(html).not.toContain("HCIS");
  });

  it("still shows Kirim SQ when the list leaves it out", () => {
    const html = shell(applications.filter((application) => application.key !== "kirim-sq"));
    expect(html).toContain("HCIS");
    expect(html.match(/Di sini/g)?.length).toBe(1);
    expect(html.indexOf("Kirim SQ</span>")).toBeLessThan(html.indexOf("Aset SQ"));
  });
});

// ADR-0011 amendment 2026-11-17: one generic "Aplikasi luar" card for applications outside Sabilul Qur'an
// Suite. Each number has its own key, like a JalurPesan device key; no application name anywhere.
// Owner 2026-11-17: not one combined card holding a list. One "+" tile to add a number, and then
// each outside number is a card of its own, shaped like an application card, with its key managed
// there. The face still never names an application.
describe("Kartu per nomor aplikasi luar (keputusan owner 2026-11-17)", () => {
  it("gives every outside number its own card beside the application cards, plus one tile to add", () => {
    const html = renderToStaticMarkup(<NomorView state={kirimNomorFixture} onOpen={noop} onRetry={noop} onAddNumber={noop} />);
    // One card per number, each naming that number, not a combined list.
    expect(html).toContain(">luar<");
    expect(html).toContain(">luar-2<");
    expect(html).toContain("Aplikasi luar 2");
    expect(html).toContain("+62 851-••••-2504");
    // The same facts an application card shows.
    expect(html).toContain("Jam kirim · laju");
    expect(html).toContain("Antrean");
    // The add tile, holding nothing but itself.
    expect(html).toContain("Tambah nomor");
    expect(html).toContain('href="/dokumentasi-api"');
    // Gone with the combined card.
    expect(html).not.toContain("Kelola nomor dan kunci");
    expect(html).not.toContain("2 nomor · 1 tersambung");
    // Still no application name, and never a key on the page itself.
    expect(html).not.toContain("Samijaya");
    expect(html).not.toContain("krm_Ab12Cd34EfGh56IjKl78MnOp90QrSt");
  });

  it("still shows the outside numbers when no application uses WhatsApp yet", () => {
    const list = kirimNomorFixture.status === "ready" ? kirimNomorFixture.list : null!;
    const html = renderToStaticMarkup(<NomorView state={{ ...kirimNomorFixture, list: { ...list, modules: [] } } as typeof kirimNomorFixture} onOpen={noop} onRetry={noop} onAddNumber={noop} />);
    expect(html).toContain(">luar<");
    expect(html).not.toContain("Belum ada aplikasi yang memakai WhatsApp");
  });

  it("manages the key in a pop-up belonging to that one number, hidden until asked for", () => {
    const nomor = kirimGerbangDetailFixture.nomor[0]!;
    const html = renderToStaticMarkup(
      <KunciDialogView state={{ status: "ready", nomor }} busy={false} error={null}
        onClose={noop} onRetry={noop} onRotateKey={noop} onRevokeKey={noop} />,
    );
    expect(html).toContain('role="dialog"');
    // The pop-up is about this number alone, not every number.
    expect(html).toContain("Kunci API Aplikasi luar");
    expect(html).not.toContain("Aplikasi luar 2");
    // The key is masked until Tampilkan; the prefix identifies it.
    expect(html).toContain("krm_Ab12Cd34••••");
    expect(html).not.toContain("krm_Ab12Cd34EfGh56IjKl78MnOp90QrSt");
    expect(html).toContain("Tampilkan");
    expect(html).toContain("Salin");
    expect(html).toContain("Putar ulang");
    expect(html).toContain("Cabut");
    expect(html).toContain("terakhir dipakai");
    expect(html).toContain("Dokumentasi API");
    expect(html).not.toContain("Nama aplikasi");
  });

  // Review 2026-11-17: the combined card hid every WhatsApp action for a number with no engine
  // behind it; a card of its own must do the same, or Sambungkan ulang waits on a QR that is
  // never drawn (the page's own canReconnect already refuses such a number).
  it("offers no WhatsApp action for a number that has no engine behind it", () => {
    const nomor = { ...kirimGerbangDetailFixture.nomor[0]!, provider: "log" as const, kunci: null };
    const html = renderToStaticMarkup(<NomorLuarCard nomor={nomor} onDevice={noop} onKeys={noop} />);
    expect(html).not.toContain("Sambungkan ulang");
    expect(html).not.toContain("Putuskan");
    expect(html).not.toContain(">Pasang<");
    expect(html).toContain("Belum ada mesin WhatsApp di balik nomor ini");
    // The key and the settings are still reachable; only the WhatsApp session is not.
    expect(html).toContain("Kunci API");
    expect(html).toContain("Ubah");
  });

  // Review 2026-11-17: the key is bound to the number but authenticated against the outside-
  // application consumer, so a number that changed hands would keep sending with a key no screen
  // could revoke. The owner field is therefore fixed for these numbers (the API refuses it too).
  it("does not offer to move an outside number to another application", () => {
    const consumers = [{ nama: "aplikasi-luar", client_id: "aplikasi-luar", webhook_url: null, kuota_harian: 0, aktif: true },
                       { nama: "hcis", client_id: "hcis-api", webhook_url: null, kuota_harian: 0, aktif: true }];
    const luar = renderToStaticMarkup(
      <EditDeviceDialog device={kirimGerbangDetailFixture.nomor[0]!} consumers={consumers} busy={false} error={null} onClose={noop} onSave={noop} />,
    );
    expect(luar).toContain("nomor aplikasi luar tetap milik pemakai ini");
    expect(luar).not.toContain('<option value="hcis"');
    // A module's number keeps the field.
    const modul = renderToStaticMarkup(
      <EditDeviceDialog device={{ ...kirimGerbangDetailFixture.nomor[0]!, kode: "hcis", pemilik: "hcis" }} consumers={consumers} busy={false} error={null} onClose={noop} onSave={noop} />,
    );
    expect(modul).toContain('<option value="hcis"');
  });

  // Owner 2026-11-23: a number with no live WhatsApp session behind it can be removed from its card.
  it("offers Hapus only when the outside number is not connected", () => {
    const connected = kirimGerbangDetailFixture.nomor[0]!; // tersambung
    const notConnected = kirimGerbangDetailFixture.nomor[1]!; // belum_dipasang
    expect(renderToStaticMarkup(<NomorLuarCard nomor={connected} onDevice={noop} onKeys={noop} />)).not.toContain("Hapus");
    expect(renderToStaticMarkup(<NomorLuarCard nomor={notConnected} onDevice={noop} onKeys={noop} />)).toContain("Hapus");
    expect(renderToStaticMarkup(<NomorLuarCard nomor={{ ...connected, status: "terputus" }} onDevice={noop} onKeys={noop} />)).toContain("Hapus");
    // A deactivated number can be cleaned up too.
    expect(renderToStaticMarkup(<NomorLuarCard nomor={{ ...connected, status: "nonaktif" }} onDevice={noop} onKeys={noop} />)).toContain("Hapus");
  });

  // Owner 2026-11-23: "perlakukan kaya kartu aplikasi" — an outside number that turns out to be a
  // WhatsApp already in Kirim can be joined to the existing one instead of becoming a stuck duplicate.
  it("offers Sambungkan ke nomor yang ada when the outside number duplicates one already in Kirim", () => {
    const nomor = { ...kirimGerbangDetailFixture.nomor[1]!, nomor_ganda: { kode: "luar", label: "Aplikasi luar" } };
    const html = renderToStaticMarkup(<NomorLuarCard nomor={nomor} onDevice={noop} onKeys={noop} />);
    expect(html).toContain("Sambungkan ke nomor yang ada");
    expect(html).toContain("Aplikasi luar");
  });

  // §17 (2026-11-24): after "Pakai Nomor HCIS" the outside application sends through HCIS's number with its key.
  it("shows an outside application on another application's number as a user of it, with its key and no WhatsApp actions", () => {
    const nomor = { ...kirimGerbangDetailFixture.nomor[0]!, kode: "hcis", label: "Nomor HCIS", pemilik: "hcis", peran: "pemakai" as const, nama_aplikasi: "Google App Script" };
    const html = renderToStaticMarkup(<NomorLuarCard nomor={nomor} onDevice={noop} onKeys={noop} />);
    expect(html).toContain("Google App Script");
    expect(html).toContain("memakai Nomor HCIS");
    expect(html).toContain("Kunci API");
    expect(html).toContain("Hapus");
    for (const action of ["Pasang", "Sambungkan ulang", "Putuskan", "Ubah"]) expect(html).not.toContain(`> ${action}</button>`);
    expect(hapusNomorText(nomor)).toMatchObject({ title: "Lepas Google App Script dari Nomor HCIS?" });
    expect(hapusNomorText(nomor).body).toContain("tetap berjalan untuk pemiliknya");
    expect(hapusNomorText(kirimGerbangDetailFixture.nomor[1]!).title).toMatch(/^Hapus /);
  });

  it("says what Pakai nomor yang ada does, the way the server does it", () => {
    if (kirimNomorFixture.status !== "ready") throw new Error("fixture must be ready");
    const gas: KirimDevice = { ...kirimNomorFixture.list.devices[0]!, kode: "luar", label: "Google App Script", pemilik: "aplikasi-luar", status: "tersambung" };
    const hcis: KirimDevice = { ...kirimNomorFixture.list.devices[0]!, kode: "hcis", label: "Nomor HCIS", pemilik: "hcis", status: "tersambung" };
    const list = {
      devices: [gas, hcis],
      modules: [{ ...kirimNomorFixture.list.modules[0]!, nama: "HCIS", peran: "pemilik" as const, nomor: hcis }],
      gerbang: { nama: "Aplikasi luar", keterangan: "", nomor: [{ ...gas, kunci: null }] },
    };
    const text = gabungText(gas, { kode: "hcis", label: "Nomor HCIS" }, list);
    expect(text).toContain("Sesi WhatsApp Nomor HCIS yang sedang tersambung tetap dipakai");
    expect(text).toContain("Nomor HCIS tetap milik HCIS");
    expect(text).toContain("kunci API yang sama");
    expect(text).not.toContain("Google App Script dihapus");
    // An older number without a session takes the duplicate's session and its held messages.
    const moved = gabungText(gas, { kode: "hcis", label: "Nomor HCIS" }, { ...list, devices: [gas, { ...hcis, status: "terputus" }] });
    expect(moved).toContain("Sesi WhatsApp Google App Script pindah ke Nomor HCIS");
    expect(moved).toContain("pesan masuk yang ditahan diambil lagi");
    // Same owner: the duplicate goes.
    const same = gabungText({ ...gas, kode: "luar-3" }, { kode: "luar", label: "Google App Script" }, { ...list, devices: [gas, { ...gas, kode: "luar-3" }] });
    expect(same).toContain("lalu Google App Script dihapus");
  });

  it("offers to make a key for a number that has none", () => {
    const nomor = kirimGerbangDetailFixture.nomor[1]!;
    const html = renderToStaticMarkup(
      <KunciDialogView state={{ status: "ready", nomor }} busy={false} error={null}
        onClose={noop} onRetry={noop} onRotateKey={noop} onRevokeKey={noop} />,
    );
    expect(html).toContain("Buat kunci");
    expect(html).toContain("belum ada");
    expect(html).not.toContain("Putar ulang");
  });
});

describe("Kirim SQ pop-ups and lists keep to the URL (audit rute 2026-12-02)", () => {
  if (kirimNomorFixture.status !== "ready") throw new Error("fixture must be ready");
  const list = kirimNomorFixture.list;
  const spmb = list.devices.find((item) => item.kode === "spmb")!;
  const keuangan = list.modules.find((item) => item.application_key === "keuangan")!;

  it("names every page dialog in ?tindakan= and rebuilds it from the loaded list, so Back closes it and a reload reopens it", () => {
    const dialogs: Dialog[] = [
      { kind: "deactivate", device: spmb },
      { kind: "disconnect", device: spmb },
      { kind: "pause", device: spmb },
      { kind: "resume", device: spmb },
      { kind: "edit", device: spmb },
      { kind: "pair", device: spmb },
      { kind: "sambung-ulang", device: spmb },
      { kind: "tambah", card: keuangan },
    ];
    for (const dialog of dialogs) {
      const value = dialogParam(dialog);
      expect(value).toMatch(/^[a-z-]+\.[a-z0-9-]+$/);
      expect(dialogFromParam(value, list)).toMatchObject({ kind: dialog.kind });
    }
    expect(dialogParam({ kind: "deactivate", device: spmb })).toBe("nonaktifkan.spmb");
    // Ganti nomor carries the owning module, rebuilt from the card that owns the number.
    const ganti = dialogFromParam("ganti-nomor.spmb", list);
    expect(ganti).toMatchObject({ kind: "ganti-nomor", modul: list.modules.find((card) => card.peran === "pemilik" && card.nomor?.kode === "spmb")!.nama });
    // Pakai nomor yang ada names both numbers.
    expect(dialogFromParam(dialogParam({ kind: "gabung", device: spmb, ke: { kode: "hcis", label: "x" } }), list)).toMatchObject({ kind: "gabung", ke: { kode: "hcis" } });
    // Outside numbers: Hapus and Kunci API resolve to the outside card's number.
    const luar = list.gerbang!.nomor[0]!;
    expect(dialogFromParam(`hapus.${luar.kode}`, list)).toMatchObject({ kind: "hapus-nomor", device: { kode: luar.kode } });
    expect(dialogFromParam(`kunci.${luar.kode}`, list)).toEqual({ kind: "kunci", kode: luar.kode });
    // Unknown actions and numbers that are gone open nothing.
    for (const value of [null, "", "rahasia.spmb", "nonaktifkan.tidak-ada", "tambah.tidak-ada", "kunci.spmb", "nonaktifkan"]) {
      expect(dialogFromParam(value, list)).toBeNull();
    }
  });

  it("never puts a QR, pairing code or phone number into ?tindakan=", () => {
    const values = (["pair", "sambung-ulang"] as const).map((kind) => dialogParam({ kind, device: spmb }));
    values.push(dialogParam({ kind: "ganti-nomor", device: spmb, modul: "SPMB SQ" }));
    for (const value of values) {
      expect(value).not.toMatch(/qr|data:|\d{6,}/i);
      expect(value.split(".")).toHaveLength(2);
    }
  });

  it("gives Kirim's own dialogs a focusable labelled panel over a closable backdrop", () => {
    const html = renderToStaticMarkup(<ReasonDialog title="Putuskan SPMB?" body="x" confirmLabel="Putuskan" busy={false} error={null} onConfirm={noop} onClose={noop} />);
    expect(html).toMatch(/^<div[^>]*role="presentation"/);
    expect(html).toMatch(/role="dialog" aria-modal="true" aria-label="Putuskan SPMB\?" tabindex="-1"/);
    const tambah = renderToStaticMarkup(<TambahDialog card={keuangan} numbers={[]} editing={false} busy={false} error={null} onClose={noop} onNewNumber={noop} onUseNumber={noop} />);
    expect(tambah).toMatch(/role="dialog" aria-modal="true" aria-label="Tambah WhatsApp untuk Keuangan" tabindex="-1"/);
  });

  it("reads Antrean, Jangan hubungi and Aktivitas page and filters from the URL, ignoring values the screen does not offer", () => {
    expect(readListQuery("?nomor=spmb&status=gagal&halaman=3", ANTREAN_DEFAULTS, ANTREAN_QUERY)).toEqual({ device: "spmb", status: "gagal", page: 3 });
    expect(readListQuery("?status=hilang&halaman=0", ANTREAN_DEFAULTS, ANTREAN_QUERY)).toEqual(ANTREAN_DEFAULTS);
    expect(readListQuery("?cakupan=device&sumber=admin&halaman=2", OPTOUT_DEFAULTS, OPTOUT_QUERY)).toEqual({ cakupan: "device", sumber: "admin", page: 2 });
    expect(readListQuery("?aksi=media.unduh&nomor=spmb", ACTIVITY_DEFAULTS, ACTIVITY_QUERY)).toEqual({ aksi: "media.unduh", device: "spmb", page: 1 });
    expect(readListQuery("?aksi=hapus.semua", ACTIVITY_DEFAULTS, ACTIVITY_QUERY).aksi).toBe("");
  });

  it("gives whole-page states their h1 and names the way back from Impor riwayat after the Aplikasi section", () => {
    expect(renderToStaticMarkup(<KirimAppView state={ready} route="not-found" />)).toMatch(/<h1[^>]*>Halaman tidak ditemukan<\/h1>/);
    expect(renderToStaticMarkup(<KirimAppView state={{ status: "loading" }} route="nomor" />)).toMatch(/<h1[^>]*>Memeriksa akses Kirim SQ<\/h1>/);
    const error = renderToStaticMarkup(<KirimAppView state={{ status: "error", message: "Akun SQ belum dapat dihubungi. Coba lagi beberapa saat." }} route="nomor" onRetry={noop} />);
    expect(error).toMatch(/<h1[^>]*>Kirim SQ belum dapat dibuka<\/h1>/);
    expect(error).toContain("Coba lagi");
    // A card inside a page keeps h2 under the page's own h1.
    expect(renderToStaticMarkup(<NomorView state={{ status: "loading" }} onOpen={noop} onRetry={noop} />)).not.toContain("<h1 class=\"mt-3");
    const impor = renderToStaticMarkup(<KirimAppView state={ready} route="impor" preview={{ impor: { status: "missing" } }} />);
    expect(impor).toContain("← Aplikasi");
    expect(impor).not.toContain("← Nomor");
  });
});

describe("Dokumentasi API (publik, dari panel Kirim)", () => {
  it("resolves /dokumentasi-api and renders the guide without a session", () => {
    expect(resolveKirimRoute("/dokumentasi-api")).toBe("dokumentasi-api");
    const html = renderToStaticMarkup(<KirimAppView state={{ status: "loading" }} route="dokumentasi-api" />);
    expect(html).toContain("Gerbang API Kirim");
    expect(html).not.toContain("Memeriksa akses Kirim SQ");
    expect(html).toContain("Dua langkah");
    expect(html).not.toContain("Pusat Admin");
    expect(html).not.toContain("Daftarkan aplikasi");
    expect(html).toContain("Bearer krm_");
    expect(html).toContain("$KIRIM/messages");
    expect(html).toContain("X-Kirim-Signature");
    expect(html).toContain("device_not_connected");
    expect(html).toContain("timingSafeEqual");
    expect(html).not.toContain("Keycloak");
    expect(html).not.toContain("SQ Core");
    expect(html).toContain('href="/dokumentasi-api"');
  });
});
