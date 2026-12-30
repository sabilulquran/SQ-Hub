import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { AksesDasarMasihMenyalaError, PgApplicationAccessRepository } from "../src/modules/application-access/repository.js";
import { ApplicationAccessService } from "../src/modules/application-access/service.js";
import { PgAksesDasarRepository } from "../src/modules/akses-dasar/repository.js";
import { PenyelarasAksesDasar } from "../src/modules/akses-dasar/service.js";
import type { Projection } from "../src/modules/organization-directory/repository.js";
import { changed } from "./organization-directory.fixture.js";

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required for integration tests");

const pool = new Pool({ connectionString: databaseUrl });
const akses = new ApplicationAccessService(new PgApplicationAccessRepository(pool));
const repository = new PgAksesDasarRepository(pool);
const ISSUER = "https://identity.example.test/realms/demo";
const orang = { aktif: "opaque-demo-subject", keluar: "opaque-demo-subject-2" };
const manusia = { kind: "human" as const, ref: "test:operator" };
const AKTOR_UJI = { kind: "human" as const, ref: "test:operator" };

let sekarang = new Date("2026-12-30T04:00:00.000Z");
const penyelaras = new PenyelarasAksesDasar({
  repository,
  akses,
  direktori: { read: () => bacaProyeksi() },
  issuerHub: ISSUER,
  kunci: () => pool.connect(),
  now: () => sekarang,
});

async function bacaProyeksi(): Promise<Projection | null> {
  const result = await pool.query<{ snapshot: Projection["snapshot"]; tombstones: Projection["tombstones"]; synchronized_at: Date }>(
    "SELECT snapshot, tombstones, synchronized_at FROM organization_directory_projection WHERE source = 'hcis'",
  );
  const row = result.rows[0];
  return row ? { snapshot: row.snapshot, tombstones: row.tombstones, synchronizedAt: row.synchronized_at.toISOString() } : null;
}

/** Dua orang: satu aktif dengan Akun SQ, satu yang statusnya sudah berakhir. */
async function pasangDirektori(options: { keduaAktif: boolean; disinkronPada?: Date } = { keduaAktif: false }) {
  const snapshot = changed((s) => {
    s.people = [
      { ...s.people[0]!, active: true, identityRefs: [{ issuer: ISSUER, subject: orang.aktif }] },
      {
        ...s.people[1]!,
        active: options.keduaAktif,
        identityRefs: [{ issuer: ISSUER, subject: orang.keluar }],
      },
    ];
  });
  await pool.query(
    `INSERT INTO organization_directory_projection (source, snapshot, tombstones, synchronized_at)
     VALUES ('hcis', $1, $2, $3)
     ON CONFLICT (source) DO UPDATE SET snapshot = EXCLUDED.snapshot, tombstones = EXCLUDED.tombstones, synchronized_at = EXCLUDED.synchronized_at`,
    [snapshot, { units: [], positions: [], people: [] }, options.disinkronPada ?? sekarang],
  );
}

async function daftarAkses(subject: string) {
  const result = await pool.query<{ kunci: string; status: string; sumber: string; reason: string | null; actorRef: string }>(
    `SELECT a.application_key AS "kunci", aa.status, aa.sumber, aa.reason, aa.actor_ref AS "actorRef"
       FROM application_access aa JOIN applications a ON a.id = aa.application_id
      WHERE aa.identity_subject = $1 ORDER BY a.application_key`,
    [subject],
  );
  return result.rows;
}

beforeEach(async () => {
  sekarang = new Date("2026-12-30T04:00:00.000Z");
  await pool.query(
    "TRUNCATE akses_dasar_putaran, platform_audit_events, platform_administrators, application_access, applications, organization_directory_projection, kirim_consumers CASCADE",
  );
  await pool.query("UPDATE akses_dasar_setelan SET mode = 'tulis', batas_pencabutan = 5, lanjutkan_sampai = NULL WHERE tunggal");
  for (const [kunci, nama] of [["hcis", "HCIS"], ["kerja-sq", "Kerja SQ"], ["al-quran", "Al-Qur'an"], ["aset-sq", "Aset SQ"], ["organ", "Portal Organ"]] as const) {
    await akses.upsertApplication({
      applicationKey: kunci, name: nama, canonicalUrl: `https://${kunci}.example.test`, status: "active", actor: manusia,
    });
  }
  await pool.query("UPDATE applications SET akses_dasar = true, cabut_saat_keluar = true WHERE application_key IN ('hcis','kerja-sq','al-quran')");
  await pool.query("UPDATE applications SET cabut_saat_keluar = false WHERE application_key = 'organ'");
});

afterAll(async () => {
  await pool.end();
});

describe("penyelaras akses dasar", () => {
  it("memberi tiga aplikasi dasar kepada pegawai aktif, dan mencabut akses pegawai yang keluar", async () => {
    await pasangDirektori();
    await akses.grant({ identity: { issuer: ISSUER, subject: orang.keluar }, applicationKey: "aset-sq", reason: "lama", actor: manusia });
    await akses.grant({ identity: { issuer: ISSUER, subject: orang.keluar }, applicationKey: "organ", reason: "anggota organ", actor: manusia });

    const putaran = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(putaran?.hasil).toBe("selesai");
    expect(putaran?.diberi).toBe(3);
    expect(putaran?.dicabut).toBe(1);

    expect(await daftarAkses(orang.aktif)).toEqual([
      expect.objectContaining({ kunci: "al-quran", status: "active", sumber: "otomatis" }),
      expect.objectContaining({ kunci: "hcis", status: "active", sumber: "otomatis" }),
      expect.objectContaining({ kunci: "kerja-sq", status: "active", sumber: "otomatis" }),
    ]);
    // Akses `organ` tetap, DRAFT C: keanggotaan organ diatur ORGAN-IMPL-002, bukan status pegawai.
    expect(await daftarAkses(orang.keluar)).toEqual([
      expect.objectContaining({ kunci: "aset-sq", status: "revoked", sumber: "otomatis" }),
      expect.objectContaining({ kunci: "organ", status: "active", sumber: "manual" }),
    ]);
  });

  it("mengulang putaran tidak menulis apa pun untuk kedua kalinya", async () => {
    await pasangDirektori();
    const pertama = await penyelaras.jalankan({ dipicuOleh: "uji" });
    const kedua = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(pertama?.diberi).toBe(3);
    expect(kedua?.diberi).toBe(0);
    expect(kedua?.dicabut).toBe(0);
  });

  it("mode laporan menghitung tanpa menulis satu baris akses pun", async () => {
    await pool.query("UPDATE akses_dasar_setelan SET mode = 'laporan' WHERE tunggal");
    await pasangDirektori();
    const putaran = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(putaran?.mode).toBe("laporan");
    expect(putaran?.diberi).toBe(0);
    expect(putaran?.rincian.akanDiberi).toBe(3);
    expect(await daftarAkses(orang.aktif)).toEqual([]);
  });

  it("saklar mati menghentikan putaran sebelum apa pun dibaca", async () => {
    await pool.query("UPDATE akses_dasar_setelan SET mode = 'mati' WHERE tunggal");
    await pasangDirektori();
    expect(await penyelaras.jalankan({ dipicuOleh: "uji" })).toBeNull();
    expect(await daftarAkses(orang.aktif)).toEqual([]);
  });

  it("tidak mengembalikan akses yang dicabut seorang administrator", async () => {
    await pasangDirektori();
    await penyelaras.jalankan({ dipicuOleh: "uji" });
    await akses.revoke({ identity: { issuer: ISSUER, subject: orang.aktif }, applicationKey: "kerja-sq", reason: "atas permintaan", actor: manusia });
    const putaran = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(putaran?.diberi).toBe(0);
    expect(await daftarAkses(orang.aktif)).toContainEqual(
      expect.objectContaining({ kunci: "kerja-sq", status: "revoked", sumber: "manual" }),
    );
  });

  it("menahan pencabutan ketika proyeksi direktori sudah basi", async () => {
    await pasangDirektori({ keduaAktif: false, disinkronPada: new Date(sekarang.getTime() - 3_600_000) });
    await akses.grant({ identity: { issuer: ISSUER, subject: orang.keluar }, applicationKey: "aset-sq", reason: "lama", actor: manusia });
    const putaran = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(putaran?.hasil).toBe("tertahan");
    expect(putaran?.sebab).toBe("direktori_basi");
    expect(putaran?.dicabut).toBe(0);
    // Pemberian tetap berjalan pada putaran yang menahan pencabutan.
    expect(putaran?.diberi).toBe(3);
  });

  it("menahan pencabutan ketika sinkron direktori gagal", async () => {
    await pasangDirektori();
    await akses.grant({ identity: { issuer: ISSUER, subject: orang.keluar }, applicationKey: "aset-sq", reason: "lama", actor: manusia });
    const putaran = await penyelaras.jalankan({ dipicuOleh: "uji", sinkron: { result: "FAILED" } });
    expect(putaran?.sebab).toBe("sinkron_gagal");
    expect(putaran?.dicabut).toBe(0);
  });

  it("menahan pencabutan ketika jumlah pegawai aktif menyusut tidak wajar", async () => {
    await pasangDirektori({ keduaAktif: true });
    await penyelaras.jalankan({ dipicuOleh: "uji" });
    await pool.query("UPDATE akses_dasar_putaran SET pegawai_aktif = 100");
    await pasangDirektori({ keduaAktif: false });
    const putaran = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(putaran?.sebab).toBe("penyusutan_tidak_wajar");
    expect(putaran?.dicabut).toBe(0);
  });

  it("berhenti sebelum mencabut siapa pun ketika melewati batas, lalu jalan setelah lanjutkan", async () => {
    await pool.query("UPDATE akses_dasar_setelan SET batas_pencabutan = 0 WHERE tunggal");
    await pasangDirektori();
    await akses.grant({ identity: { issuer: ISSUER, subject: orang.keluar }, applicationKey: "aset-sq", reason: "lama", actor: manusia });

    const tertahan = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(tertahan?.hasil).toBe("tertahan");
    expect(tertahan?.sebab).toBe("batas_pencabutan");
    expect(tertahan?.akanDicabut).toBe(1);
    expect(tertahan?.dicabut).toBe(0);

    await repository.simpanSetelan({ lanjutkanSampai: new Date(sekarang.getTime() + 60_000), actor: AKTOR_UJI, alasan: "uji" });
    const lanjut = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(lanjut?.dicabut).toBe(1);
    // Izinnya sekali pakai.
    expect((await repository.bacaSetelan()).lanjutkanSampai).toBeNull();
  });

  it("tidak pernah mencabut akses Platform Administrator", async () => {
    await pasangDirektori();
    await pool.query(
      `INSERT INTO platform_administrators (id, identity_issuer, identity_subject, status, actor_kind, actor_ref, granted_at)
       VALUES (gen_random_uuid(), $1, $2, 'active', 'human', 'test:operator', now())`,
      [ISSUER, orang.keluar],
    );
    await akses.grant({ identity: { issuer: ISSUER, subject: orang.keluar }, applicationKey: "aset-sq", reason: "lama", actor: manusia });
    const putaran = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(putaran?.dicabut).toBe(0);
    expect(putaran?.rincian.lewat).toMatchObject({ admin_platform: 1 });
  });

  it("mencatat setiap pemberian dan pencabutan di audit dengan aktor sistem", async () => {
    await pasangDirektori();
    await akses.grant({ identity: { issuer: ISSUER, subject: orang.keluar }, applicationKey: "aset-sq", reason: "lama", actor: manusia });
    await penyelaras.jalankan({ dipicuOleh: "uji" });
    const audit = await pool.query<{ action: string; actorKind: string; actorRef: string }>(
      `SELECT action, actor_kind AS "actorKind", actor_ref AS "actorRef" FROM platform_audit_events
        WHERE actor_kind = 'system' ORDER BY action`,
    );
    expect(audit.rows.filter((row) => row.action === "application_access.grant")).toHaveLength(3);
    expect(audit.rows.filter((row) => row.action === "application_access.revoke")).toHaveLength(1);
    expect(new Set(audit.rows.map((row) => row.actorRef))).toEqual(new Set(["system:akses-dasar"]));
  });

  it("melewati putaran ketika direktori belum pernah disinkron", async () => {
    const putaran = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(putaran?.hasil).toBe("dilewati");
    expect(putaran?.sebab).toBe("direktori_belum_ada");
  });

  it("memberi akses dasar saat Akun SQ pegawai diprovisikan, tanpa menunggu direktori", async () => {
    const identitas = { issuer: ISSUER, subject: "baru-sekali" };
    const hasil = await penyelaras.beriSaatProvisioning({
      identity: identitas, aktor: { kind: "service", ref: "hcis:invite" }, kunciHcis: "hcis",
    });
    expect(hasil.hcis).toBe("granted");
    expect(hasil.diberi.sort()).toEqual(["al-quran", "hcis", "kerja-sq"]);
    const ulang = await penyelaras.beriSaatProvisioning({
      identity: identitas, aktor: { kind: "service", ref: "hcis:invite" }, kunciHcis: "hcis",
    });
    expect(ulang.hcis).toBe("already_active");
    expect(ulang.diberi).toEqual([]);
  });

  it("provisioning dengan saklar mati tetap memberi hcis saja, seperti sebelum HUB-IMPL-030", async () => {
    await pool.query("UPDATE akses_dasar_setelan SET mode = 'mati' WHERE tunggal");
    const hasil = await penyelaras.beriSaatProvisioning({
      identity: { issuer: ISSUER, subject: "baru-dua" }, aktor: { kind: "service", ref: "hcis:invite" }, kunciHcis: "hcis",
    });
    expect(hasil.diberi).toEqual(["hcis"]);
  });

  it("provisioning tidak mengembalikan hcis yang dicabut seorang administrator", async () => {
    const identitas = { issuer: ISSUER, subject: "baru-tiga" };
    await akses.revoke({ identity: identitas, applicationKey: "hcis", reason: "ditutup", actor: manusia });
    const hasil = await penyelaras.beriSaatProvisioning({
      identity: identitas, aktor: { kind: "service", ref: "hcis:invite" }, kunciHcis: "hcis",
    });
    expect(hasil.hcis).toBe("revoked");
    expect(hasil.diberi.sort()).toEqual(["al-quran", "kerja-sq"]);
  });

  it("pengingat menyebut identitas yang aksesnya dicabut otomatis dan tidak punya akses aktif lain", async () => {
    await pasangDirektori();
    await akses.grant({ identity: { issuer: ISSUER, subject: orang.keluar }, applicationKey: "aset-sq", reason: "lama", actor: manusia });
    await penyelaras.jalankan({ dipicuOleh: "uji" });
    const pengingat = await repository.daftarPengingat();
    expect(pengingat).toHaveLength(1);
    expect(pengingat[0]?.identitas.subject).toBe(orang.keluar);
    expect(pengingat[0]?.aplikasi).toEqual(["aset-sq"]);
  });

  it("jalan pulih: setiap akses yang dibuka penyelaras dapat dikenali dan ditutup kembali", async () => {
    await pasangDirektori();
    await penyelaras.jalankan({ dipicuOleh: "uji" });
    const otomatis = await repository.aksesOtomatisAktif();
    expect(otomatis).toHaveLength(3);
    for (const baris of otomatis) {
      await akses.setAccessOtomatis({
        identity: baris.identitas, applicationKey: baris.kunci, status: "revoked",
        reason: "pemulihan", actor: { kind: "system", ref: "system:akses-dasar" },
      });
    }
    expect(await repository.aksesOtomatisAktif()).toEqual([]);
  });
});

describe("penanda registry", () => {
  it("menolak aplikasi dasar yang tidak ikut dicabut saat pegawai keluar", async () => {
    await expect(akses.setelPenandaDasar({
      applicationKey: "aset-sq", aksesDasar: true, cabutSaatKeluar: false, alasan: "coba", actor: manusia,
    })).rejects.toThrow();
  });

  it("mencatat perubahan penanda di audit, lengkap dengan nilai sebelumnya", async () => {
    await akses.setelPenandaDasar({
      applicationKey: "aset-sq", aksesDasar: true, cabutSaatKeluar: true, alasan: "keputusan owner", actor: manusia,
    });
    const audit = await pool.query<{ payload: Record<string, unknown> }>(
      "SELECT payload FROM platform_audit_events WHERE action = 'application.akses_dasar'",
    );
    expect(audit.rows[0]?.payload).toMatchObject({
      applicationKey: "aset-sq", aksesDasar: "true", aksesDasarSebelumnya: "false", reason: "keputusan owner",
    });
  });

  it("perubahan registry biasa tidak mengubah penanda akses dasar", async () => {
    await akses.upsertApplication({
      applicationKey: "hcis", name: "HCIS baru", canonicalUrl: "https://hcis.example.test", status: "active", actor: manusia,
    });
    const aplikasi = (await akses.listApplications()).find((entry) => entry.applicationKey === "hcis");
    expect(aplikasi?.aksesDasar).toBe(true);
  });

  // Temuan review: putaran yang ditahan karena datanya mencurigakan tidak boleh menjadikan angka
  // buruk itu patokan baru, karena putaran berikutnya dengan data cacat yang sama akan lolos.
  it("data pegawai yang menyusut tidak menjadi patokan baru pada putaran berikutnya", async () => {
    await pasangDirektori({ keduaAktif: true });
    const sehat = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(sehat?.pegawaiAktif).toBe(2);

    // Snapshot cacat: separuh pegawai hilang dari feed. Angka 1 harus tidak boleh menjadi
    // patokan baru, karena tanpa itu putaran berikutnya menghitung 1 >= 1*0,9 dan lolos.
    await pasangDirektori({ keduaAktif: true });
    await pool.query(
      "UPDATE organization_directory_projection SET snapshot = jsonb_set(snapshot, '{people}', (snapshot->'people') - 1) WHERE source = 'hcis'",
    );
    const pertama = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(pertama?.sebab).toBe("penyusutan_tidak_wajar");
    expect(pertama?.pegawaiAktif).toBe(1);

    const kedua = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(kedua?.sebab).toBe("penyusutan_tidak_wajar");
    expect(kedua?.dicabut).toBe(0);
  });

  it("izin lanjutkan tidak habis pada mode laporan, karena tidak ada akses yang berubah", async () => {
    await pool.query("UPDATE akses_dasar_setelan SET mode = 'laporan', batas_pencabutan = 0 WHERE tunggal");
    await pasangDirektori();
    await akses.grant({ identity: { issuer: ISSUER, subject: orang.keluar }, applicationKey: "aset-sq", reason: "lama", actor: manusia });
    await repository.simpanSetelan({ lanjutkanSampai: new Date(sekarang.getTime() + 60_000), actor: AKTOR_UJI, alasan: "uji" });

    await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect((await repository.bacaSetelan()).lanjutkanSampai).not.toBeNull();
  });

  it("perubahan saklar meninggalkan baris audit dengan nilai sebelumnya", async () => {
    await repository.simpanSetelan({ mode: "mati", actor: AKTOR_UJI, alasan: "uji mematikan" });
    const audit = await pool.query<{ action: string; actorRef: string; payload: Record<string, unknown> }>(
      "SELECT action, actor_ref AS \"actorRef\", payload FROM platform_audit_events WHERE action = 'akses_dasar.setelan' ORDER BY occurred_at DESC LIMIT 1",
    );
    expect(audit.rows[0]?.actorRef).toBe(AKTOR_UJI.ref);
    expect(audit.rows[0]?.payload).toMatchObject({ mode: "mati", modeSebelumnya: "tulis", alasan: "uji mematikan" });
  });

  // Temuan review: pemeriksaan akses mencocokkan issuer huruf demi huruf. Baris yang ditulis
  // dengan bentuk issuer dari feed HCIS bisa tercatat tetapi tidak pernah berlaku.
  it("akses yang diberikan benar-benar berlaku walau HCIS mengirim issuer bergaris miring", async () => {
    const snapshot = changed((s) => {
      s.people = [{ ...s.people[0]!, active: true, identityRefs: [{ issuer: `${ISSUER}/`, subject: orang.aktif }] }];
    });
    await pool.query(
      `INSERT INTO organization_directory_projection (source, snapshot, tombstones, synchronized_at)
       VALUES ('hcis', $1, $2, $3)
       ON CONFLICT (source) DO UPDATE SET snapshot = EXCLUDED.snapshot, tombstones = EXCLUDED.tombstones, synchronized_at = EXCLUDED.synchronized_at`,
      [snapshot, { units: [], positions: [], people: [] }, sekarang],
    );

    const putaran = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(putaran?.diberi).toBe(3);
    const keputusan = await akses.checkAccess({ issuer: ISSUER, subject: orang.aktif }, "kerja-sq");
    expect(keputusan.allowed).toBe(true);
  });
});

// HUB-IMPL-030 §3.4: aplikasi berhenti menjadi akses dasar, dan administrator menarik kembali
// yang sudah dibagikan penyelaras.
describe("menarik akses otomatis satu aplikasi", () => {
  const aktif = { issuer: ISSUER, subject: orang.aktif };
  const kedua = { issuer: ISSUER, subject: orang.keluar };

  async function siapkan() {
    await pasangDirektori({ keduaAktif: true });
    // Orang kedua memegang Kerja SQ karena seorang admin memberikannya, bukan karena penyelaras.
    await akses.grant({ identity: kedua, applicationKey: "kerja-sq", reason: "diminta pimpinan", actor: manusia });
    await penyelaras.jalankan({ dipicuOleh: "uji" });
  }

  it("ditolak selama penandanya masih menyala, tanpa mengubah satu baris pun", async () => {
    await siapkan();
    expect(await akses.hitungOtomatisAktif("kerja-sq")).toBe(1);
    await expect(akses.tarikOtomatis({ applicationKey: "kerja-sq", alasan: "coba", actor: manusia }))
      .rejects.toBeInstanceOf(AksesDasarMasihMenyalaError);
    expect(await akses.hitungOtomatisAktif("kerja-sq")).toBe(1);
    expect((await akses.checkAccess(aktif, "kerja-sq")).allowed).toBe(true);
  });

  it("menutup hanya baris otomatis aplikasi itu; akses tangan dan aplikasi lain tetap", async () => {
    await siapkan();
    await akses.setelPenandaDasar({ applicationKey: "kerja-sq", aksesDasar: false, cabutSaatKeluar: true, alasan: "belum waktunya", actor: manusia });
    expect(await akses.tarikOtomatis({ applicationKey: "kerja-sq", alasan: "belum waktunya", actor: manusia })).toBe(1);

    const milikAktif = await daftarAkses(orang.aktif);
    expect(milikAktif.find((baris) => baris.kunci === "kerja-sq")).toMatchObject({ status: "revoked", sumber: "otomatis", actorRef: "test:operator" });
    expect(milikAktif.filter((baris) => baris.status === "active").map((baris) => baris.kunci)).toEqual(["al-quran", "hcis"]);
    // Yang diberikan manusia adalah milik manusia itu: tidak ikut ditarik.
    expect((await daftarAkses(orang.keluar)).find((baris) => baris.kunci === "kerja-sq")).toMatchObject({ status: "active", sumber: "manual" });
    expect((await akses.checkAccess(aktif, "kerja-sq")).allowed).toBe(false);
    expect((await akses.checkAccess(kedua, "kerja-sq")).allowed).toBe(true);
    expect(await akses.hitungOtomatisAktif("kerja-sq")).toBe(0);

    const audit = await pool.query<{ action: string; payload: Record<string, unknown>; actorRef: string }>(
      `SELECT action, payload, actor_ref AS "actorRef" FROM platform_audit_events
        WHERE action IN ('application.akses_dasar_tarik', 'application_access.revoke')`,
    );
    expect(audit.rows.map((row) => row.action).sort()).toEqual(["application.akses_dasar_tarik", "application_access.revoke"]);
    expect(audit.rows.find((row) => row.action === "application.akses_dasar_tarik")?.payload)
      .toMatchObject({ applicationKey: "kerja-sq", ditarik: 1, reason: "belum waktunya" });
    expect(audit.rows.find((row) => row.action === "application_access.revoke")?.payload)
      .toMatchObject({ applicationKey: "kerja-sq", sumber: "otomatis", sebelumnya: "active" });
    expect(new Set(audit.rows.map((row) => row.actorRef))).toEqual(new Set(["test:operator"]));
  });

  it("putaran berikutnya tidak membagikannya lagi, dan mengulang penarikan tidak menulis apa pun", async () => {
    await siapkan();
    await akses.setelPenandaDasar({ applicationKey: "kerja-sq", aksesDasar: false, cabutSaatKeluar: true, alasan: "belum waktunya", actor: manusia });
    await akses.tarikOtomatis({ applicationKey: "kerja-sq", alasan: "belum waktunya", actor: manusia });

    const putaran = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(putaran?.diberi).toBe(0);
    expect((await akses.checkAccess(aktif, "kerja-sq")).allowed).toBe(false);
    expect(await akses.tarikOtomatis({ applicationKey: "kerja-sq", alasan: "ulang", actor: manusia })).toBe(0);
    // Orangnya tidak keluar, jadi ia tidak muncul di pengingat "akun masih hidup".
    expect(await repository.daftarPengingat()).toEqual([]);
  });

  it("tidak lengket: begitu aplikasinya dijadikan akses dasar lagi, penyelaras mengembalikannya", async () => {
    await siapkan();
    await akses.setelPenandaDasar({ applicationKey: "kerja-sq", aksesDasar: false, cabutSaatKeluar: true, alasan: "belum waktunya", actor: manusia });
    await akses.tarikOtomatis({ applicationKey: "kerja-sq", alasan: "belum waktunya", actor: manusia });
    await akses.setelPenandaDasar({ applicationKey: "kerja-sq", aksesDasar: true, cabutSaatKeluar: true, alasan: "Kerja dibuka", actor: manusia });

    const putaran = await penyelaras.jalankan({ dipicuOleh: "uji" });
    expect(putaran?.diberi).toBe(1);
    expect((await akses.checkAccess(aktif, "kerja-sq")).allowed).toBe(true);
  });

  it("aplikasi yang tidak dikenal ditolak", async () => {
    await expect(akses.hitungOtomatisAktif("tidak-ada")).rejects.toThrow();
    await expect(akses.tarikOtomatis({ applicationKey: "tidak-ada", alasan: "coba", actor: manusia })).rejects.toThrow();
  });
});
