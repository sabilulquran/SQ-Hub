import type { Apresiasi, BarisAnggaran, BarisBody, DaftarIndikator, IndikatorRingkas, JenisNilai, PeriodeJenis, RiwayatIndikator, DaftarPersetujuan, DaftarTampilan, DaftarVersi, VersiDetail, KatalogDimensi, KegiatanRingkas, ProgramDetail, Tampilan, CetakanBody, CetakanDetail, CetakanKartu, JalanBody, Kategori, KartuDetail, KartuRingkas, KerjaContext, Notifikasi, Papan, RuangDetail, RuangRingkas, TindakanMassal, TugasSaya } from "@/kerja/api";

/**
 * Development preview only (`?preview=kerja` with VITE preview on): an in-memory `/api/kerja`
 * so the screens can be checked without Keycloak or a database. Synthetic people and rooms.
 */
const P = (n: number, nama: string) => ({ id: `hcis:employee:00000000-0000-4000-9000-00000000000${n}`, nama, aktif: true });
const KEPALA = P(1, "Kepala SMPIT");
const WAKA = P(2, "Wakasek Kurikulum");
const TU = P(3, "Operator TU");
const KABID = P(4, "Kepala Bidang Pendidikan");
const RUANG = "11111111-1111-4111-8111-111111111111";
const PAPAN = "22222222-2222-4222-8222-222222222222";
const K = (n: number) => `33333333-3333-4333-8333-00000000000${n}`;
const KOL = ["44444444-4444-4444-8444-000000000001", "44444444-4444-4444-8444-000000000002", "44444444-4444-4444-8444-000000000004", "44444444-4444-4444-8444-000000000003"];
// "Menunggu tanda tangan" does not say its category, so the board shows the chip next to the dot.
const KOLOM: Array<{ nama: string; kategori: Kategori }> = [
  { nama: "Akan dikerjakan", kategori: "akan" },
  { nama: "Sedang dikerjakan", kategori: "dikerjakan" },
  { nama: "Menunggu tanda tangan", kategori: "dikerjakan" },
  { nama: "Selesai", kategori: "selesai" },
];
const LABEL_PENTING = { id: "55555555-5555-4555-8555-000000000001", nama: "Penting", warna: "merah" as const };
const LABEL_AKADEMIK = { id: "55555555-5555-4555-8555-000000000002", nama: "Akademik", warna: "biru" as const };

// Dates hang off today in WIB, so the preview always shows a board (and a calendar) worth reading.
const HARI_INI = (() => {
  const wib = new Date(Date.now() + 7 * 3_600_000);
  return [wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate()] as const;
})();
const day = (offset: number, hour = 9) => new Date(Date.UTC(HARI_INI[0], HARI_INI[1], HARI_INI[2] + offset, hour - 7)).toISOString();

function card(n: number, judul: string, kolom: number, extra: Partial<KartuRingkas> = {}): KartuRingkas {
  return {
    id: K(n), ruangId: RUANG, ruangNama: "SMPIT Tahfizh Sabilul Qur'an", papanId: PAPAN, papanNama: "Papan kerja", kolomId: KOL[kolom]!,
    kolomNama: KOLOM[kolom]!.nama, judul, mulaiPada: null, tenggatPada: null, selesaiJenis: null, arsip: false,
    posisi: String(n * 1024), label: [], orang: [], ceklis: { selesai: 0, total: 0 }, komentar: 0, lampiran: 0, ...extra,
  };
}

let cards: KartuRingkas[] = [
  card(1, "Susun jadwal ujian akhir semester", 0, { tenggatPada: day(4), label: [LABEL_AKADEMIK], orang: [WAKA], ceklis: { selesai: 1, total: 3 }, komentar: 2 }),
  card(2, "Rekap kehadiran guru bulan Oktober", 0, { tenggatPada: day(-2), label: [LABEL_PENTING], orang: [TU], lampiran: 1 }),
  card(3, "Siapkan berkas akreditasi tahap dua", 1, { tenggatPada: day(0, 15), label: [LABEL_PENTING, LABEL_AKADEMIK], orang: [KEPALA, WAKA, TU], ceklis: { selesai: 4, total: 6 } }),
  card(4, "Rapat wali kelas", 3, { selesaiJenis: "tuntas", orang: [WAKA] }),
  card(5, "Surat keputusan panitia ujian", 2, { tenggatPada: day(6), orang: [KEPALA] }),
  // A card with a start and a deadline, so the calendar has a bar that spans days (§22.2).
  card(6, "Pekan penilaian tengah semester", 1, { mulaiPada: day(2, 7), tenggatPada: day(8, 16), label: [LABEL_AKADEMIK], orang: [KEPALA, WAKA] }),
  card(7, "Tinjau rencana anggaran unit", 0, { orang: [TU] }),
];

function board(): Papan {
  return {
    id: PAPAN, nama: "Papan kerja", ruang: { id: RUANG, nama: "SMPIT Tahfizh Sabilul Qur'an", status: "aktif", peranSaya: "pj", jenis: "tetap", pengumumanBaru: pengumumanBaru() },
    papanRuang: [{ id: PAPAN, nama: "Papan kerja" }], label: [LABEL_AKADEMIK, LABEL_PENTING],
    anggota: [{ ...KEPALA, peran: "pj" }, { ...WAKA, peran: "anggota" }, { ...TU, peran: "anggota" }, { ...KABID, peran: "peninjau" }],
    kategoriPerluTinjau: false,
    kolom: KOL.map((id, index) => ({ id, nama: KOLOM[index]!.nama, kategori: KOLOM[index]!.kategori, menandaiSelesai: KOLOM[index]!.kategori === "selesai", ditinjau: true, kartu: cards.filter((item) => item.kolomId === id) })),
  };
}

function detail(id: string): KartuDetail {
  const summary = cards.find((item) => item.id === id) ?? cards[0]!;
  return {
    id: summary.id, ruang: { id: RUANG, nama: summary.ruangNama, peranSaya: "pj", status: "aktif", jenis: "tetap" }, papan: { id: PAPAN, nama: "Papan kerja" },
    kegiatan: kegiatanKartu[summary.id] ?? null,
    kolom: { id: summary.kolomId, nama: summary.kolomNama }, judul: summary.judul,
    uraian: `<p>Jadwal disusun per jenjang. Mohon <span data-sebut="${TU.id}">@${TU.nama}</span> menyiapkan daftar ruang.</p><ul><li>Kelas 7</li><li>Kelas 8 dan 9</li></ul>`,
    mulaiPada: summary.mulaiPada, tenggatPada: summary.tenggatPada,
    selesai: summary.selesaiJenis ? { jenis: summary.selesaiJenis, pada: day(-1), oleh: WAKA } : null, arsip: false,
    dibuatOleh: KEPALA, dibuatPada: day(-5), label: summary.label, orang: summary.orang,
    apresiasi: apresiasi("kartu", summary.id, summary.orang.length > 0 ? summary.orang.map((orang) => orang.id) : [KEPALA.id]),
    ceklis: [{ id: "66666666-6666-4666-8666-000000000001", nama: "Persiapan", kemajuan: { selesai: 1, total: 3 }, butir: [
      { id: "77777777-7777-4777-8777-000000000001", nama: "Kumpulkan kalender akademik", tenggatPada: day(1), selesai: true, orang: [WAKA], lampiran: [] },
      { id: "77777777-7777-4777-8777-000000000002", nama: "Daftar ruang ujian", tenggatPada: day(2), selesai: false, orang: [TU], lampiran: [] },
      { id: "77777777-7777-4777-8777-000000000003", nama: "Kirim ke kepala sekolah", tenggatPada: null, selesai: false, orang: [], lampiran: [] },
    ] }],
    komentar: [{ id: "88888888-8888-4888-8888-000000000001", penulis: KEPALA, isi: "<p>Usahakan selesai sebelum rapat Senin.</p>", dihapus: false, dibuatPada: day(-1, 10), disuntingPada: null, milikSaya: true, untukPengaju: false,
      apresiasi: apresiasi("komentar", "88888888-8888-4888-8888-000000000001", [KEPALA.id]),
      balasan: [{ id: "88888888-8888-4888-8888-000000000002", penulis: WAKA, isi: "<p>Siap, draf pertama Jumat.</p>", dihapus: false, dibuatPada: day(-1, 11), disuntingPada: null, milikSaya: false, untukPengaju: false,
        apresiasi: apresiasi("komentar", "88888888-8888-4888-8888-000000000002", [WAKA.id]) }] }],
    lampiran: [{ id: "99999999-9999-4999-8999-000000000001", nama: "Kalender akademik 2026-2027.pdf", mime: "application/pdf", ukuran: 482_000, diunggahOleh: WAKA, diunggahPada: day(-2), diArsip: false, untukPengaju: false,
      apresiasi: apresiasi("lampiran", "99999999-9999-4999-8999-000000000001", [WAKA.id]) }],
    riwayat: [
      { aksi: "pindah_kolom", aktor: WAKA, pada: day(-1, 12), lama: { kolom: "Akan dikerjakan" }, baru: { kolom: summary.kolomNama } },
      { aksi: "tambah_orang", aktor: KEPALA, pada: day(-5), lama: null, baru: { orang: WAKA.nama } },
      { aksi: "dibuat", aktor: KEPALA, pada: day(-5), lama: null, baru: null },
    ],
  };
}

const context: KerjaContext = { displayName: KEPALA.nama, orang: { id: KEPALA.id, nama: KEPALA.nama }, directoryTersedia: true, waTersedia: false, pengelola: true, persetujuanMenunggu: 1 };
const rooms: RuangRingkas[] = [
  { id: RUANG, jenis: "tetap", nama: "SMPIT Tahfizh Sabilul Qur'an", status: "aktif", berakhirPada: null, akanBerakhir: false, peran: "pj", kartuTerbuka: 3, kartuLewatTenggat: 1 },
  { id: "11111111-1111-4111-8111-111111111112", jenis: "panitia", nama: "Panitia SPMB 2027", status: "aktif", berakhirPada: "2026-12-01", akanBerakhir: true, peran: "anggota", kartuTerbuka: 7, kartuLewatTenggat: 0 },
];
const notifications: Notifikasi[] = [
  { id: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001", jenis: "tenggat_h1hari", kartuId: K(3), judul: cards[2]!.judul, ruang: "SMPIT Tahfizh Sabilul Qur'an", dibuatPada: day(-1, 15), dibaca: false, tenggatPada: day(0, 15), mulaiPada: null },
  { id: "aaaaaaaa-aaaa-4aaa-8aaa-000000000002", jenis: "sebutan", kartuId: K(1), judul: cards[0]!.judul, ruang: "SMPIT Tahfizh Sabilul Qur'an", dibuatPada: day(-2), dibaca: true, tenggatPada: null, mulaiPada: null },
];

function tasks(): { items: TugasSaya[]; ruang: Array<{ id: string; nama: string }> } {
  const mine = cards.filter((item) => !item.selesaiJenis);
  return {
    ruang: rooms.map((room) => ({ id: room.id, nama: room.nama })),
    items: mine.map((item) => ({ ...item, ditugaskanKeSaya: true, butirSaya: [], tenggatEfektif: item.tenggatPada, lewatTenggat: item.tenggatPada !== null && Date.parse(item.tenggatPada) < Date.now() }))
      .sort((a, b) => Number(b.lewatTenggat) - Number(a.lewatTenggat) || (a.tenggatEfektif ?? "9").localeCompare(b.tenggatEfektif ?? "9")),
  };
}

function roomDetail(): RuangDetail {
  return { id: RUANG, jenis: "tetap", nama: "SMPIT Tahfizh Sabilul Qur'an", unit: { id: "hcis:org-node:x", nama: "SMPIT" }, status: "aktif", berakhirPada: null, peranSaya: "pj", papan: [{ id: PAPAN, nama: "Papan kerja" }], anggota: board().anggota, kuota: { terpakai: 182_000_000, batas: 1_073_741_824 } };
}

/** The preview's stand-in for `POST /massal`: same result shape, same "skip and count" rule. */
function massal(body: TindakanMassal): { diubah: number; dilewati: number } {
  let diubah = 0;
  let dilewati = 0;
  const target = body.tindakan === "pindahkan" ? KOL.indexOf(body.kolom_id) : -1;
  cards = cards.flatMap((item) => {
    if (!body.kartu.includes(item.id)) return [item];
    diubah += 1;
    if (body.tindakan === "arsipkan") return [];
    if (body.tindakan === "tutup") {
      if (!item.selesaiJenis) return [{ ...item, selesaiJenis: body.jenis }];
    } else if (body.tindakan === "pindahkan") {
      if (target >= 0) {
        const kategori = KOLOM[target]!.kategori;
        const selesaiJenis = kategori === "selesai" ? item.selesaiJenis ?? "tuntas" : kategori === "batal" ? item.selesaiJenis ?? "batal" : null;
        return [{ ...item, kolomId: body.kolom_id, kolomNama: KOLOM[target]!.nama, selesaiJenis }];
      }
    } else if (body.tindakan === "beri_label") {
      const add = [LABEL_AKADEMIK, LABEL_PENTING].filter((label) => body.label.includes(label.id) && !item.label.some((own) => own.id === label.id));
      if (add.length > 0) return [{ ...item, label: [...item.label, ...add] }];
    } else {
      const add = [KEPALA, WAKA, TU].filter((person) => body.orang.includes(person.id) && !item.orang.some((own) => own.id === person.id));
      if (add.length > 0) return [{ ...item, orang: [...item.orang, ...add] }];
    }
    // Nothing to change (already closed, unknown column, label or person already there): skipped.
    diubah -= 1;
    dilewati += 1;
    return [item];
  });
  dilewati += body.kartu.filter((id, index) => body.kartu.indexOf(id) === index).length - diubah - dilewati;
  return { diubah, dilewati };
}


// ── cetakan (KERJA-IMPL-002 §6) ─────────────────────────────────
const CET = (n: number) => `bbbbbbbb-bbbb-4bbb-8bbb-00000000000${n}`;
const bakuCard = (n: number, judul: string, extra: Partial<CetakanKartu> = {}): CetakanKartu => ({
  id: `cccccccc-cccc-4ccc-8ccc-00000000000${n}`, papan: { id: PAPAN, nama: "Papan kerja" }, kolom: { id: KOL[0]!, nama: KOLOM[0]!.nama, tersedia: true },
  judul, uraian: "", mulaiOffsetHari: null, tenggatOffsetHari: null, orang: [], penugasan: null, label: [], ceklis: [], ...extra,
});
let nextCetakan = 4;
// KERJA-IMPL-005 §3: the preview's Directory names for the role-rule picker.
const SEAT_TU = "hcis:org-position:dddddddd-dddd-4ddd-8ddd-000000000001";
const PERAN_ORGANISASI = {
  jabatan: [
    { id: "hcis:org-position:dddddddd-dddd-4ddd-8ddd-000000000002", nama: "Kepala SMPIT", unit: "SMPIT Tahfizh Sabilul Qur'an" },
    { id: SEAT_TU, nama: "Staf Tata Usaha", unit: "SMPIT Tahfizh Sabilul Qur'an" },
    { id: "hcis:org-position:dddddddd-dddd-4ddd-8ddd-000000000003", nama: "Wakil Kepala Bidang Kurikulum", unit: "SMPIT Tahfizh Sabilul Qur'an" },
  ],
  unit: [{ id: "hcis:org-node:dddddddd-dddd-4ddd-8ddd-000000000010", nama: "SMPIT Tahfizh Sabilul Qur'an" }],
};
let cetakan: CetakanDetail[] = [
  {
    id: CET(1), nama: "Persiapan ujian semester", jadwal: null, lahirHMinus: 0, aktif: true, terakhirJalanPada: day(-20), berikutnya: null,
    ruang: { id: RUANG, nama: "SMPIT Tahfizh Sabilul Qur'an", status: "aktif", peranSaya: "pj" }, dibuatOleh: KEPALA, dibuatPada: day(-40), batas: { kartu: 20, butir: 20 },
    kartu: [
      bakuCard(1, "Susun jadwal ujian", { tenggatOffsetHari: 0, orang: [{ ...WAKA, anggota: true }], label: [LABEL_AKADEMIK], uraian: "<p>Jadwal per jenjang, lalu kirim ke wali kelas.</p>",
        ceklis: [{ nama: "Persiapan", butir: [{ nama: "Kumpulkan kalender akademik", offsetHari: -2 }, { nama: "Daftar ruang ujian", offsetHari: null }] }] }),
      bakuCard(2, "Cetak naskah soal", { mulaiOffsetHari: 2, tenggatOffsetHari: 5, orang: [{ ...TU, anggota: true }] }),
      bakuCard(3, "Rapat pengawas", { tenggatOffsetHari: 7, kolom: { id: KOL[2]!, nama: KOLOM[2]!.nama, tersedia: true } }),
    ],
    jalan: [{ pada: day(-20), oleh: WAKA, periode: null, kartuDibuat: 3, tanggalAcuan: day(-14).slice(0, 10), subjek: null }],
  },
  {
    id: CET(2), nama: "Laporan bulanan unit", jadwal: { jenis: "bulanan", tanggal: 25, sejak: "2026-09-01" }, lahirHMinus: 5, aktif: true, terakhirJalanPada: day(10),
    berikutnya: { periode: "2026-12-25", lahirPada: "2026-12-20" },
    ruang: { id: RUANG, nama: "SMPIT Tahfizh Sabilul Qur'an", status: "aktif", peranSaya: "pj" }, dibuatOleh: KEPALA, dibuatPada: day(-70), batas: { kartu: 20, butir: 20 },
    kartu: [bakuCard(4, "Laporan bulanan unit", { tenggatOffsetHari: 0, orang: [{ ...TU, anggota: true }, { ...KABID, anggota: false }], label: [LABEL_PENTING] })],
    jalan: [
      { pada: day(10), oleh: { id: "system:cetakan", nama: "Sistem", aktif: true }, periode: "2026-11-25", kartuDibuat: 1, tanggalAcuan: "2026-11-25", subjek: null },
      { pada: day(-21), oleh: { id: "system:cetakan", nama: "Sistem", aktif: true }, periode: "2026-10-25", kartuDibuat: 1, tanggalAcuan: null, subjek: null },
    ],
  },
  {
    id: CET(3), nama: "Serah terima jabatan wali kelas", jadwal: null, lahirHMinus: 0, aktif: false, terakhirJalanPada: null, berikutnya: null,
    ruang: { id: RUANG, nama: "SMPIT Tahfizh Sabilul Qur'an", status: "aktif", peranSaya: "pj" }, dibuatOleh: KEPALA, dibuatPada: day(-90), batas: { kartu: 20, butir: 20 },
    kartu: [
      bakuCard(5, "Berita acara serah terima", { penugasan: { jenis: "SUBJECT_MANAGER", label: "Atasan langsung orang yang bersangkutan", nama: "Atasan langsung orang yang bersangkutan", tersedia: true } }),
      bakuCard(6, "Serah kunci dan inventaris kelas", { tenggatOffsetHari: 3, penugasan: { jenis: "POSITION", ref: SEAT_TU, label: "Pemegang jabatan", nama: "Staf Tata Usaha", tersedia: true } }),
    ],
    jalan: [],
  },
];

function cetakanList() {
  return {
    peranSaya: "pj" as const, batas: { kartu: 20, butir: 20 },
    items: [...cetakan].sort((a, b) => Number(b.aktif) - Number(a.aktif) || a.nama.localeCompare(b.nama)).map((item) => ({
      id: item.id, nama: item.nama, jadwal: item.jadwal, lahirHMinus: item.lahirHMinus, aktif: item.aktif, terakhirJalanPada: item.terakhirJalanPada, berikutnya: item.aktif ? item.berikutnya : null, jumlahKartu: item.kartu.length,
    })),
  };
}

/** The preview's stand-in for the cetakan writes: enough to walk every screen, not the server's rules. */
function cetakanFromBody(id: string, body: CetakanBody, before?: CetakanDetail): CetakanDetail {
  const people = [KEPALA, WAKA, TU];
  return {
    id, nama: body.nama, jadwal: body.jadwal ? { ...body.jadwal, sejak: "2026-12-04" } : null, lahirHMinus: body.lahir_h_minus, aktif: before?.aktif ?? true,
    terakhirJalanPada: before?.terakhirJalanPada ?? null, berikutnya: body.jadwal ? { periode: "2026-12-25", lahirPada: "2026-12-25" } : null,
    ruang: { id: RUANG, nama: "SMPIT Tahfizh Sabilul Qur'an", status: "aktif", peranSaya: "pj" }, dibuatOleh: before?.dibuatOleh ?? KEPALA, dibuatPada: before?.dibuatPada ?? new Date().toISOString(), batas: { kartu: 20, butir: 20 },
    kartu: body.kartu.map((item, index) => {
      const at = KOL.indexOf(item.kolom_id);
      return {
        id: `cccccccc-cccc-4ccc-8ccc-${String(Date.now() % 1_000_000).padStart(6, "0")}${String(index).padStart(6, "0")}`, papan: { id: PAPAN, nama: "Papan kerja" },
        kolom: { id: item.kolom_id, nama: KOLOM[at]?.nama ?? "Kolom", tersedia: true }, judul: item.judul, uraian: item.uraian, mulaiOffsetHari: item.mulai_offset_hari, tenggatOffsetHari: item.tenggat_offset_hari,
        orang: people.filter((person) => item.orang.includes(person.id)).map((person) => ({ ...person, anggota: true })),
        penugasan: item.penugasan
          ? { ...item.penugasan, label: { POSITION: "Pemegang jabatan", UNIT: "Pimpinan unit", SUBJECT_MANAGER: "Atasan langsung orang yang bersangkutan", SUBJECT: "Orang yang bersangkutan" }[item.penugasan.jenis],
            nama: "ref" in item.penugasan ? [...PERAN_ORGANISASI.jabatan, ...PERAN_ORGANISASI.unit].find((entry) => entry.id === (item.penugasan as { ref: string }).ref)?.nama ?? "Tidak dikenal" : "", tersedia: true }
          : null,
        label: [LABEL_AKADEMIK, LABEL_PENTING].filter((label) => item.label.includes(label.id)),
        ceklis: item.ceklis.map((list) => ({ nama: list.nama, butir: list.butir.map((butir) => ({ nama: butir.nama, offsetHari: butir.offset_hari })) })),
      };
    }),
    jalan: before?.jalan ?? [],
  };
}

function runCetakan(item: CetakanDetail, body: JalanBody): number {
  const today = body.tanggal_acuan ? new Date(`${body.tanggal_acuan}T05:00:00Z`) : new Date();
  const at = (offset: number | null, hour: number) => (offset === null ? null : new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + offset, hour - 7)).toISOString());
  for (const baku of item.kartu) {
    const n = cards.length + 1;
    const kolom = Math.max(0, KOL.indexOf(baku.kolom.id));
    cards = [...cards, {
      ...card(n, baku.judul, kolom, { mulaiPada: at(baku.mulaiOffsetHari, 8), tenggatPada: at(baku.tenggatOffsetHari, 16), label: baku.label, orang: baku.orang.filter((person) => person.anggota), ceklis: { selesai: 0, total: baku.ceklis.reduce((sum, list) => sum + list.butir.length, 0) } }),
      id: `33333333-3333-4333-8333-${String(100000000000 + cards.length + Math.floor(Math.random() * 1e9)).slice(-12)}`,
    }];
  }
  item.terakhirJalanPada = today.toISOString();
  const subjek = [KEPALA, WAKA, TU].find((person) => person.id === body.subjek) ?? null;
  item.jalan = [{ pada: new Date().toISOString(), oleh: KEPALA, periode: null, kartuDibuat: item.kartu.length, tanggalAcuan: today.toISOString().slice(0, 10), subjek }, ...item.jalan];
  return item.kartu.length;
}

// ── pengumuman and penanda terbaca (KERJA-IMPL-002 §19) ──────────
const UMUM = (n: number) => `cccccccc-cccc-4ccc-8ccc-0000000000${String(n).padStart(2, "0")}`;
let nextPengumuman = 4;
/** `pembaca` maps a reader to the first time they opened it. */
let pengumuman: Array<{ id: string; penulis: typeof KEPALA; isi: string; dibuatPada: string; pembaca: Record<string, string> }> = [
  { id: UMUM(3), penulis: WAKA, isi: "<p>Rapat koordinasi ujian akhir semester <strong>Senin pukul 13.00</strong> di ruang guru. Mohon wali kelas membawa daftar nilai harian.</p>", dibuatPada: day(0, 8), pembaca: { [WAKA.id]: day(0, 8), [TU.id]: day(0, 9) } },
  { id: UMUM(2), penulis: KEPALA, isi: "<p>Libur semester dimulai 20 Desember. Rapor dibagikan 19 Desember.</p><ul><li>Kelas 7: pukul 08.00</li><li>Kelas 8 dan 9: pukul 10.00</li></ul>", dibuatPada: day(-3, 14), pembaca: { [KEPALA.id]: day(-3, 14), [WAKA.id]: day(-3, 15), [TU.id]: day(-2, 8), [KABID.id]: day(-2, 10) } },
  { id: UMUM(1), penulis: KEPALA, isi: "<p>Selamat datang di ruang kerja SMPIT. Semua pekerjaan unit dicatat di papan ini.</p>", dibuatPada: day(-9, 9), pembaca: { [KEPALA.id]: day(-9, 9), [WAKA.id]: day(-9, 10) } },
];
const pengumumanBaru = () => pengumuman.filter((item) => !item.pembaca[KEPALA.id]).length;
const cardReaders: Record<string, Array<typeof KEPALA & { pada: string }>> = {};

// ── tampilan tersimpan (KERJA-IMPL-002 §21) ───────────────
let nextTampilan = 3;
const tampilan: Record<string, Tampilan[]> = {
  "": [
    { id: "cccccccc-cccc-4ccc-8ccc-000000000001", nama: "Lewat tenggat saja", penyaring: { status: "terbuka" }, tersedia: true },
    { id: "cccccccc-cccc-4ccc-8ccc-000000000002", nama: "Semua di SMPIT", penyaring: { ruang: RUANG, status: "semua" }, tersedia: true },
  ],
  [RUANG]: [
    { id: "cccccccc-cccc-4ccc-8ccc-000000000003", nama: "Yang penting", penyaring: { papan: PAPAN, label: LABEL_PENTING.id }, tersedia: true },
    { id: "cccccccc-cccc-4ccc-8ccc-000000000004", nama: "Milik wakasek", penyaring: { papan: PAPAN, orang: WAKA.id }, tersedia: true },
    { id: "cccccccc-cccc-4ccc-8ccc-000000000005", nama: "Label lama", penyaring: { papan: PAPAN, label: "55555555-5555-4555-8555-000000000009" }, tersedia: false },
  ],
};
const daftarTampilan = (basis: string): DaftarTampilan => ({ items: tampilan[basis] ?? [], batas: 20 });


// ── apresiasi (KERJA-IMPL-002 §20) ──────────────────────────────
/** Givers per object, and the people behind each object once it has been shown. */
const pemberiApresiasi: Record<string, string[]> = {
  "komentar:88888888-8888-4888-8888-000000000002": [TU.id],
  "lampiran:99999999-9999-4999-8999-000000000001": [TU.id, KABID.id],
  [`pengumuman:${UMUM(3)}`]: [TU.id],
  [`pengumuman:${UMUM(2)}`]: [WAKA.id, TU.id, KABID.id],
};
const pemilikApresiasi: Record<string, string[]> = {};
function apresiasi(jenis: string, id: string, pemilik: string[]): Apresiasi {
  const key = `${jenis}:${id}`;
  pemilikApresiasi[key] = pemilik;
  const ids = pemberiApresiasi[key] ?? [];
  const olehSaya = ids.includes(KEPALA.id);
  return {
    jumlah: ids.length, olehSaya, bisaSaya: olehSaya || pemilik.some((person) => person !== KEPALA.id),
    pemberi: ids.map((person) => [KEPALA, WAKA, TU, KABID].find((orang) => orang.id === person)!),
  };
}

let preferensi = { waPengingat: true, waPenugasan: true };

// KERJA-IMPL-006 tahap A: one program with two kegiatan, priced in DIM-001 r0 codes.
const PROGRAM = "dddddddd-dddd-4ddd-8ddd-000000000001";
const DIMENSI: KatalogDimensi = {
  katalog: "DIM-001 r0",
  sumberDana: [
    { kode: "UMUM", nama: "Dana umum yayasan", pembatasan: "tanpa", aktif: true }, { kode: "SPP", nama: "SPP murid", pembatasan: "tanpa", aktif: true },
    { kode: "BOS", nama: "Bantuan operasional pemerintah (BOS / BOP)", pembatasan: "dengan", aktif: true },
  ],
  pos: [
    { kode: "PDP-PROGRAM", nama: "Pendapatan kegiatan (kontribusi peserta, penjualan)", jenis: "pendapatan", akunEksternal: null, aktif: true },
    { kode: "HONOR", nama: "Honor dan insentif kegiatan", jenis: "belanja", akunEksternal: null, aktif: true },
    { kode: "KONSUMSI", nama: "Konsumsi", jenis: "belanja", akunEksternal: null, aktif: true },
    { kode: "CETAK", nama: "Cetak dan publikasi", jenis: "belanja", akunEksternal: null, aktif: true },
  ],
};
let nextId = 1;
const fakeId = () => `eeeeeeee-eeee-4eee-8eee-${String(nextId++).padStart(12, "0")}`;
type KegiatanFixture = { id: string; nama: string; baris: BarisAnggaran[] };
const programInfo = { nama: "Pesantren kilat Ramadan", status: "aktif" as ProgramDetail["status"], uraian: "Tiga hari pembinaan untuk kelas 7 sampai 9." };
const barisDari = (body: BarisBody, id = fakeId()): BarisAnggaran => {
  const pos = DIMENSI.pos.find((item) => item.kode === body.pos)!;
  const sumber = DIMENSI.sumberDana.find((item) => item.kode === body.sumber_dana)!;
  return { id, uraian: body.uraian, pos: body.pos, posNama: pos.nama, posAktif: true, sumberDana: body.sumber_dana, sumberDanaNama: sumber.nama, sumberDanaAktif: true,
    volume: body.volume, satuan: body.satuan, hargaSatuan: body.harga_satuan, jumlah: Math.round(body.volume * body.harga_satuan), bulan: body.bulan };
};
const tahunIni = HARI_INI[0];
let kegiatan: KegiatanFixture[] = [
  { id: fakeId(), nama: "Persiapan", baris: [barisDari({ uraian: "Spanduk dan buku panduan", pos: "CETAK", sumber_dana: "UMUM", volume: 1, satuan: "paket", harga_satuan: 450000, bulan: `${tahunIni}-12` })] },
  { id: fakeId(), nama: "Pelaksanaan", baris: [
    barisDari({ uraian: "Snack peserta", pos: "KONSUMSI", sumber_dana: "SPP", volume: 240, satuan: "kotak", harga_satuan: 12500, bulan: `${tahunIni}-12` }),
    barisDari({ uraian: "Honor pemateri tamu", pos: "HONOR", sumber_dana: "BOS", volume: 3, satuan: "sesi", harga_satuan: 500000, bulan: `${tahunIni}-12` }),
  ] },
];
const kegiatanKartu: Record<string, KegiatanRingkas | null> = {};
function programDetail(): ProgramDetail {
  const lines = kegiatan.flatMap((item) => item.baris);
  const sum = (items: BarisAnggaran[]) => items.reduce((total, line) => total + line.jumlah, 0);
  const kemajuan = (id: string) => {
    const linked = cards.filter((card) => kegiatanKartu[card.id]?.id === id);
    return { terbuka: linked.filter((card) => !card.selesaiJenis).length, tuntas: linked.filter((card) => card.selesaiJenis === "tuntas").length, batal: 0, ditunda: 0 };
  };
  const by = <K extends string>(key: (line: BarisAnggaran) => K) => [...new Set(lines.map(key))].sort();
  return {
    id: PROGRAM, kode: `PRG-${tahunIni}-001`, tahun: tahunIni, nama: programInfo.nama, uraian: programInfo.uraian, mulai: `${tahunIni}-12-01`, selesai: `${tahunIni}-12-20`,
    status: programInfo.status, unit: { id: "hcis:org-node:00000000-0000-4000-8000-000000000002", nama: "SMPIT Tahfizh Sabilul Qur'an" },
    ruang: { id: RUANG, nama: "SMPIT Tahfizh Sabilul Qur'an", peranSaya: "pj", status: "aktif" }, dapatKelola: true, dapatKerja: programInfo.status === "aktif", katalog: DIMENSI.katalog,
    kegiatan: kegiatan.map((item) => ({ id: item.id, nama: item.nama, uraian: "", mulai: null, selesai: null, total: sum(item.baris), kemajuan: kemajuan(item.id), baris: item.baris })),
    total: sum(lines),
    perPos: by((line) => line.pos).map((pos) => ({ pos, nama: DIMENSI.pos.find((item) => item.kode === pos)!.nama, jenis: DIMENSI.pos.find((item) => item.kode === pos)!.jenis, rencana: sum(lines.filter((line) => line.pos === pos)), realisasi: 0 })),
    perSumberDana: by((line) => line.sumberDana).map((kode) => {
      const sumber = DIMENSI.sumberDana.find((item) => item.kode === kode)!;
      return { kode, nama: sumber.nama, pembatasan: sumber.pembatasan, rencana: sum(lines.filter((line) => line.sumberDana === kode)) };
    }),
    realisasi: { tersambung: false, total: 0 },
  };
}
// KERJA-IMPL-006 tahap C: two indicators with values, so the compact table and its forms can be
// tried. The summary follows §5.2 in a shortened form (the API is the reference).
interface IndikatorFixture {
  id: string; nama: string; satuan: string; periodeJenis: PeriodeJenis; arah: "naik" | "turun"; aktif: boolean;
  nilai: RiwayatIndikator["items"];
}
const nilaiDari = (jenis: JenisNilai, periode: string, nilai: number, catatan = ""): RiwayatIndikator["items"][number] =>
  ({ id: fakeId(), jenis, periode, nilai, catatan, dicatatOleh: WAKA, dicatatPada: new Date().toISOString() });
const indikatorList: IndikatorFixture[] = [
  { id: "eeeeeeee-eeee-4eee-8eee-000000000001", nama: "Santri hafal 1 juz", satuan: "santri", periodeJenis: "semester", arah: "naik", aktif: true,
    nilai: [nilaiDari("baseline", `${tahunIni}-01-01`, 12), nilaiDari("target", `${tahunIni}-07-01`, 30), nilaiDari("aktual", `${tahunIni}-07-01`, 24, "Rekap musyrif")] },
  { id: "eeeeeeee-eeee-4eee-8eee-000000000002", nama: "Santri absen lebih dari 3 hari", satuan: "%", periodeJenis: "triwulan", arah: "turun", aktif: true,
    nilai: [nilaiDari("baseline", `${tahunIni}-01-01`, 9), nilaiDari("target", `${tahunIni}-10-01`, 4)] },
];
function ringkasFixture(item: IndikatorFixture): IndikatorRingkas {
  const terakhir = (jenis: JenisNilai, periode?: string) => [...item.nilai].reverse().find((row) => row.jenis === jenis && (periode === undefined || row.periode === periode));
  const baseline = terakhir("baseline");
  const aktual = [...item.nilai].filter((row) => row.jenis === "aktual").sort((a, b) => a.periode.localeCompare(b.periode)).at(-1);
  const target = aktual ? terakhir("target", aktual.periode) : [...item.nilai].filter((row) => row.jenis === "target").sort((a, b) => a.periode.localeCompare(b.periode)).at(-1);
  const titik = (row: typeof aktual) => (row ? { periode: row.periode, nilai: row.nilai } : null);
  const actualNow = aktual ? (terakhir("aktual", aktual.periode) ?? aktual) : undefined;
  const capaian = actualNow && target && baseline && target.nilai !== baseline.nilai
    ? Math.round(Math.min(999, Math.max(0, ((actualNow.nilai - baseline.nilai) / (target.nilai - baseline.nilai)) * 100)) * 10) / 10 : null;
  const tercapai = Boolean(actualNow && target && (item.arah === "naik" ? actualNow.nilai >= target.nilai : actualNow.nilai <= target.nilai));
  return { id: item.id, nama: item.nama, satuan: item.satuan, periodeJenis: item.periodeJenis, arah: item.arah, aktif: item.aktif, baseline: titik(baseline), target: titik(target), aktual: titik(actualNow), capaian, tercapai };
}
function indikatorRoute(path: string, method: string, body: Record<string, unknown>): Record<string, unknown> | null | undefined {
  if (path === `/program/${PROGRAM}/indikator` && method === "GET") {
    const daftar: DaftarIndikator = { dapatKerja: true, items: indikatorList.map(ringkasFixture) };
    return daftar as unknown as Record<string, unknown>;
  }
  if (path === `/program/${PROGRAM}/indikator` && method === "POST") {
    const id = fakeId();
    indikatorList.push({ id, nama: String(body.nama), satuan: String(body.satuan), periodeJenis: body.periode_jenis as PeriodeJenis, arah: body.arah as "naik" | "turun", aktif: true, nilai: [] });
    return { id };
  }
  const match = /^\/indikator\/([^/]+)(\/nilai)?$/.exec(path);
  if (!match) return undefined;
  const item = indikatorList.find((row) => row.id === match[1]);
  if (!item) return null;
  if (match[2] && method === "GET") return { id: item.id, nama: item.nama, satuan: item.satuan, terpotong: false, items: [...item.nilai].reverse() };
  if (match[2] && method === "POST") {
    item.nilai.push(nilaiDari(body.jenis as JenisNilai, String(body.periode), Number(body.nilai), typeof body.catatan === "string" ? body.catatan : ""));
    return { id: item.nilai.at(-1)!.id };
  }
  if (!match[2] && method === "PATCH") {
    if (typeof body.aktif === "boolean") item.aktif = body.aktif;
    return { id: item.id };
  }
  return undefined;
}

// KERJA-IMPL-006 tahap B: versions are snapshots of the worksheet; one of another room's program
// waits for this viewer's decision, so the approval screen can be tried too.
const VERSI_LAIN = "dddddddd-dddd-4ddd-8ddd-0000000000f1";
const versiList: VersiDetail[] = [];
function versiDari(detail: ProgramDetail, id: string, nomor: number, status: VersiDetail["status"], pengaju = KEPALA, penyetuju = KABID): VersiDetail {
  return {
    id, nomor, status, berlaku: false, total: detail.total, catatan: "",
    program: { id: detail.id, kode: detail.kode, nama: detail.nama, tahun: detail.tahun, status: detail.status }, unit: detail.unit,
    ruang: { id: detail.ruang.id, nama: detail.ruang.nama, anggota: pengaju.id === KEPALA.id },
    diajukanOleh: pengaju, diajukanPada: day(-2, 9), penyetuju: [penyetuju], dasar: { aturan: "unit_induk", unit: "Bidang Pendidikan" },
    diputusOleh: status === "disetujui" ? penyetuju : null, diputusPada: status === "disetujui" ? day(-1, 10) : null, alasan: null,
    dapatMemutus: false, dapatMenarik: false, katalog: detail.katalog,
    kegiatan: detail.kegiatan.map((item) => ({ id: item.id, nama: item.nama, total: item.total, baris: item.baris.map((line) => ({
      uraian: line.uraian, pos: line.pos, posNama: line.posNama, sumberDana: line.sumberDana, sumberDanaNama: line.sumberDanaNama, volume: line.volume, satuan: line.satuan, hargaSatuan: line.hargaSatuan, jumlah: line.jumlah, bulan: line.bulan,
    })) })),
    perPos: detail.perPos.map((row) => ({ pos: row.pos, nama: row.nama, jenis: row.jenis, rencana: row.rencana })),
    perSumberDana: detail.perSumberDana,
  };
}
function versiLain(): VersiDetail {
  const base = versiDari({ ...programDetail(), id: "dddddddd-dddd-4ddd-8ddd-000000000002", kode: `PRG-${tahunIni}-004`, nama: "Wisuda tahfizh PKBM", ruang: { id: RUANG, nama: "PKBM Sabilul Qur'an", peranSaya: "pj", status: "aktif" } }, VERSI_LAIN, 1, "diajukan", WAKA, KEPALA);
  return { ...base, ruang: { ...base.ruang, anggota: false }, dasar: { aturan: "unit_induk", unit: "SMPIT Tahfizh Sabilul Qur'an" }, catatan: "Mohon dicek honor pemateri.", dapatMemutus: true };
}
let keputusanLain: { status: VersiDetail["status"]; alasan: string | null; pada: string } | null = null;
function versiRoute(path: string, method: string, body: Record<string, unknown>): Record<string, unknown> | null | undefined {
  const tampil = (versi: VersiDetail): VersiDetail => {
    const berlaku = versiList.filter((item) => item.status === "disetujui").sort((a, b) => b.nomor - a.nomor)[0];
    return { ...versi, berlaku: berlaku?.id === versi.id, dapatMenarik: versi.status === "diajukan" && versi.ruang.anggota };
  };
  const lain = (): VersiDetail => {
    const base = versiLain();
    return keputusanLain ? { ...base, status: keputusanLain.status, alasan: keputusanLain.alasan, diputusOleh: KEPALA, diputusPada: keputusanLain.pada, dapatMemutus: false } : base;
  };
  if (path === `/program/${PROGRAM}/versi` && method === "GET") {
    const items = [...versiList].sort((a, b) => b.nomor - a.nomor).map(tampil);
    const berlaku = items.find((item) => item.berlaku);
    const answer: DaftarVersi = {
      berlaku: berlaku ? { id: berlaku.id, nomor: berlaku.nomor, total: berlaku.total } : null,
      dapatMengajukan: programInfo.status === "aktif" && !items.some((item) => item.status === "diajukan") && programDetail().total > 0,
      items: items.map((item) => ({ id: item.id, nomor: item.nomor, status: item.status, total: item.total, diajukanOleh: item.diajukanOleh, diajukanPada: item.diajukanPada, diputusOleh: item.diputusOleh, diputusPada: item.diputusPada, penyetuju: item.penyetuju })),
    };
    return answer as unknown as Record<string, unknown>;
  }
  if (path === `/program/${PROGRAM}/versi` && method === "POST") {
    const id = `dddddddd-dddd-4ddd-8ddd-0000000001${String(versiList.length + 1).padStart(2, "0")}`;
    versiList.push({ ...versiDari(programDetail(), id, versiList.length + 1, "diajukan"), catatan: typeof body.catatan === "string" ? body.catatan : "", diajukanPada: new Date().toISOString() });
    return { id, nomor: versiList.length, penyetuju: [KABID] };
  }
  if (path === "/persetujuan") {
    const item = lain();
    const ringkas = { id: item.id, nomor: item.nomor, status: item.status, total: item.total, program: { kode: item.program.kode, nama: item.program.nama }, ruang: item.ruang.nama, unit: item.unit.nama, diajukanOleh: item.diajukanOleh, diajukanPada: item.diajukanPada, diputusPada: item.diputusPada };
    const answer: DaftarPersetujuan = item.status === "diajukan" ? { menunggu: [ringkas], diputus: [] } : { menunggu: [], diputus: [ringkas] };
    return answer as unknown as Record<string, unknown>;
  }
  const match = /^\/anggaran-versi\/([0-9a-f-]{36})(?:\/(setujui|tolak|tarik))?$/.exec(path);
  if (!match) return undefined;
  if (match[1] === VERSI_LAIN) {
    if (match[2] === "setujui" || match[2] === "tolak") keputusanLain = { status: match[2] === "setujui" ? "disetujui" : "ditolak", alasan: typeof body.alasan === "string" ? body.alasan : null, pada: new Date().toISOString() };
    return lain() as unknown as Record<string, unknown>;
  }
  const versi = versiList.find((item) => item.id === match[1]);
  if (!versi) return null;
  if (match[2] === "tarik") Object.assign(versi, { status: "ditarik", diputusOleh: KEPALA, diputusPada: new Date().toISOString() });
  return tampil(versi) as unknown as Record<string, unknown>;
}

function programRoute(path: string, method: string, body: Record<string, unknown>): Record<string, unknown> | null | undefined {
  const versi = versiRoute(path, method, body);
  if (versi !== undefined) return versi;
  const indikator = indikatorRoute(path, method, body);
  if (indikator !== undefined) return indikator;
  const detailProgram = programDetail();
  if (path === "/dimensi") return DIMENSI as unknown as Record<string, unknown>;
  if (path === `/ruang/${RUANG}/program` && method === "GET") {
    return {
      ruang: { id: RUANG, nama: "SMPIT Tahfizh Sabilul Qur'an", jenis: "tetap", status: "aktif", peranSaya: "pj" }, tahun: [tahunIni], dapatMembuat: true,
      items: [{ id: PROGRAM, kode: detailProgram.kode, tahun: tahunIni, nama: detailProgram.nama, status: detailProgram.status, mulai: detailProgram.mulai, selesai: detailProgram.selesai,
        rencana: detailProgram.total, kegiatan: kegiatan.length, kemajuan: detailProgram.kegiatan.reduce((acc, item) => ({ terbuka: acc.terbuka + item.kemajuan.terbuka, tuntas: acc.tuntas + item.kemajuan.tuntas, batal: 0, ditunda: 0 }), { terbuka: 0, tuntas: 0, batal: 0, ditunda: 0 }),
        indikator: { total: indikatorList.filter((item) => item.aktif).length, tercapai: indikatorList.filter((item) => item.aktif && ringkasFixture(item).tercapai).length } }],
    };
  }
  if (path === `/ruang/${RUANG}/program` && method === "POST") return { id: PROGRAM, kode: detailProgram.kode };
  if (path === `/ruang/${RUANG}/kegiatan`) return { items: kegiatan.map((item) => ({ id: item.id, nama: item.nama, program: { id: PROGRAM, kode: detailProgram.kode, nama: detailProgram.nama } })) };
  if (path === `/program/${PROGRAM}` && method === "GET") return detailProgram as unknown as Record<string, unknown>;
  if (path === `/program/${PROGRAM}` && method === "PATCH") {
    Object.assign(programInfo, Object.fromEntries(Object.entries(body).filter(([key]) => ["nama", "status", "uraian"].includes(key))));
    return programDetail() as unknown as Record<string, unknown>;
  }
  if (path === `/program/${PROGRAM}/kegiatan` && method === "POST") {
    const made = { id: fakeId(), nama: String(body.nama), baris: [] };
    kegiatan = [...kegiatan, made];
    return { id: made.id };
  }
  const satuKegiatan = /^\/kegiatan\/([0-9a-f-]{36})(\/anggaran)?$/.exec(path);
  if (satuKegiatan) {
    const found = kegiatan.find((item) => item.id === satuKegiatan[1]);
    if (!found) return null;
    if (satuKegiatan[2] && method === "POST") {
      const line = barisDari(body as unknown as BarisBody);
      found.baris = [...found.baris, line];
      return { id: line.id, jumlah: line.jumlah };
    }
    if (method === "PATCH") { found.nama = String(body.nama ?? found.nama); return { id: found.id }; }
    if (method === "DELETE") { kegiatan = kegiatan.filter((item) => item !== found); return { ok: true, kartuDilepas: 0 }; }
  }
  const satuBaris = /^\/anggaran\/([0-9a-f-]{36})$/.exec(path);
  if (satuBaris) {
    const owner = kegiatan.find((item) => item.baris.some((line) => line.id === satuBaris[1]));
    if (!owner) return null;
    const line = owner.baris.find((item) => item.id === satuBaris[1])!;
    if (method === "DELETE") { owner.baris = owner.baris.filter((item) => item !== line); return { ok: true }; }
    if (method === "PATCH") {
      const next = barisDari({ uraian: line.uraian, pos: line.pos, sumber_dana: line.sumberDana, volume: line.volume, satuan: line.satuan, harga_satuan: line.hargaSatuan, bulan: line.bulan, ...(body as Partial<BarisBody>) }, line.id);
      owner.baris = owner.baris.map((item) => (item === line ? next : item));
      return { id: line.id, jumlah: next.jumlah };
    }
  }
  const tautan = /^\/kartu\/([0-9a-f-]{36})\/kegiatan$/.exec(path);
  if (tautan && method === "PUT") {
    const found = kegiatan.find((item) => item.id === body.kegiatan_id);
    kegiatanKartu[tautan[1]!] = found ? { id: found.id, nama: found.nama, program: { id: PROGRAM, kode: detailProgram.kode, nama: detailProgram.nama } } : null;
    return { kegiatan: kegiatanKartu[tautan[1]!] };
  }
  return undefined;
}

const pintuContoh = {
  id: "pintu-1", nama: "Permintaan desain", ruangNama: "Marketing, Komunikasi & Media",
  uraianBaku: "<p>Tuliskan keperluannya, untuk kapan, dan di mana akan dipakai.</p>",
  isian: [
    { id: "is-1", nama: "Ukuran", jenis: "pilihan" as const, wajib: true, pilihan: ["A3", "Banner 3x1 m", "Feed Instagram"] },
    { id: "is-2", nama: "Jumlah cetak", jenis: "angka" as const, wajib: false, pilihan: [] },
  ],
};

const permintaanContoh = {
  id: "00000000-0000-4000-9000-0000000000a1", judul: "Poster pembayaran SPP", uraian: "<p>Untuk pengumuman di papan depan.</p>",
  dimintaPada: "2026-12-22", tenggatPada: null, diarsipkan: false, bolehBatal: true,
  status: "diterima" as const,
  pintu: { id: "pintu-1", nama: "Permintaan desain", ruangNama: "Marketing, Komunikasi & Media" },
  selesai: null,
};

const permintaanPenuh = {
  ...permintaanContoh,
  penanggungJawab: [{ nama: "Rina Marketing" }],
  isian: [{ nama: "Ukuran", jenis: "pilihan" as const, nilai: ["A3"] }, { nama: "Jumlah cetak", jenis: "angka" as const, nilai: "25" }],
  komentar: [{ id: "k-1", penulisNama: "Rina Marketing", isi: "<p>Sudah kami terima, dikerjakan pekan ini.</p>", dibuatPada: "2026-12-14T03:00:00Z", indukId: null }],
  lampiran: [{ id: "l-1", nama: "contoh-poster.pdf", mime: "application/pdf", ukuran: 182000, diunggahPada: "2026-12-14T03:10:00Z", milikSaya: false }],
};

export function installKerjaPreview(): void {
  const original = window.fetch.bind(window);
  const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
  window.fetch = (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.origin);
    if (!url.pathname.startsWith("/api/kerja") && !url.pathname.startsWith("/api/admin/kerja")) return original(input, init);
    const path = url.pathname.replace(/^\/api(\/admin)?\/kerja/, "");
    const method = init?.method ?? "GET";
    if (path === "/context") return json(context);
    if (path === "/dimensi" || path.includes("/program") || path.includes("/kegiatan") || path.startsWith("/anggaran/") || path.startsWith("/anggaran-versi/") || path.startsWith("/indikator/") || path === "/persetujuan") {
      const answer = programRoute(path, method, JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      if (answer === null) return json({ error: "tidak_ditemukan", message: "Tidak ditemukan." }, 404);
      if (answer !== undefined) return json(answer, method === "POST" ? 201 : 200);
    }
    if (path === "/launcher") return json({ applications: [{ key: "kerja-sq", name: "Kerja", canonicalUrl: "/" }, { key: "hcis", name: "HCIS", canonicalUrl: "https://hcis.sabilulquran.or.id" }] });
    if (path === "/tugas-saya") return json(tasks());
    // KERJA-IMPL-003: the requester's side, so the screens can be tried without a door in the DB.
    if (path === "/permintaan/pintu") return json({ pintu: [pintuContoh] });
    if (path === "/permintaan" && method === "GET") return json({ permintaan: [permintaanContoh] });
    if (path.startsWith("/permintaan/") && !path.includes("/lampiran") && method === "GET") return json(permintaanPenuh);
    if (path === "/ruang/" + RUANG + "/pintu") return json({ pintu: [{ ...pintuContoh, aktif: true, permintaan: 1 }] });
    // §23: both scopes of search, so the screen can be tried with the sample data.
    if (path === "/cari/lingkup") return json({ lintas: true });
    // §8 "Preferensi saya": switches that live in the browser for the sample data.
    if (path === "/preferensi" && method === "GET") return json(preferensi);
    if (path === "/preferensi" && method === "PATCH") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { wa_pengingat?: boolean; wa_penugasan?: boolean };
      preferensi = { waPengingat: body.wa_pengingat ?? preferensi.waPengingat, waPenugasan: body.wa_penugasan ?? preferensi.waPenugasan };
      return json(preferensi);
    }
    const cariLintas = path === "/cari";
    if (cariLintas || path === `/ruang/${RUANG}/cari`) {
      const kata = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const cocok = cards.filter((card) => !card.arsip && (kata === "" || card.judul.toLowerCase().includes(kata)));
      return json({ items: cocok, berikutnya: null });
    }
    if (path.startsWith("/notifikasi")) return json({ belumDibaca: notifications.filter((item) => !item.dibaca).length, items: notifications });
    if (path === "/ruang" && method === "GET") return json(url.pathname.includes("/admin/") ? { items: [] } : { items: rooms.map((room) => (room.id === RUANG ? { ...room, pengumumanBaru: pengumumanBaru() } : room)) });
    if (path === `/ruang/${RUANG}/pengumuman` && method === "GET") {
      const members = board().anggota;
      return json({
        peranSaya: "pj", anggota: members.length, berikutnya: null,
        items: pengumuman.map((item) => ({ id: item.id, penulis: item.penulis, isi: item.isi, dibuatPada: item.dibuatPada, dibaca: Object.keys(item.pembaca).length, dibacaSaya: Boolean(item.pembaca[KEPALA.id]), apresiasi: apresiasi("pengumuman", item.id, [item.penulis.id]) })),
      });
    }
    if (path === `/ruang/${RUANG}/pengumuman` && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { isi: string };
      const now = new Date().toISOString();
      const made = { id: UMUM(nextPengumuman++), penulis: KEPALA, isi: body.isi, dibuatPada: now, pembaca: { [KEPALA.id]: now } };
      pengumuman = [made, ...pengumuman];
      return json({ id: made.id }, 201);
    }
    if (path === "/pengumuman/terbaca" && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { ids: string[] };
      let ditandai = 0;
      for (const item of pengumuman) {
        if (body.ids.includes(item.id) && !item.pembaca[KEPALA.id]) { item.pembaca[KEPALA.id] = new Date().toISOString(); ditandai += 1; }
      }
      return json({ ditandai });
    }
    const pembaca = /^\/pengumuman\/([0-9a-f-]{36})\/terbaca$/.exec(path);
    if (pembaca && method === "GET") {
      const found = pengumuman.find((item) => item.id === pembaca[1]);
      if (!found) return json({ error: "tidak_ditemukan", message: "Tidak ditemukan." }, 404);
      const members = board().anggota;
      return json({
        sudah: members.filter((member) => found.pembaca[member.id]).map((member) => ({ ...member, pada: found.pembaca[member.id]! })).sort((a, b) => a.pada.localeCompare(b.pada)),
        belum: members.filter((member) => !found.pembaca[member.id]),
      });
    }
    const beri = /^\/apresiasi\/(kartu|komentar|lampiran|pengumuman)\/([0-9a-f-]{36})$/.exec(path);
    if (beri && (method === "PUT" || method === "DELETE")) {
      const key = `${beri[1]}:${beri[2]}`;
      const tanpaSaya = (pemberiApresiasi[key] ?? []).filter((person) => person !== KEPALA.id);
      pemberiApresiasi[key] = method === "PUT" ? [...tanpaSaya, KEPALA.id] : tanpaSaya;
      return json(apresiasi(beri[1]!, beri[2]!, pemilikApresiasi[key] ?? [WAKA.id]));
    }
    const terbaca = /^\/kartu\/([0-9a-f-]{36})\/terbaca$/.exec(path);
    if (terbaca && method === "POST") {
      const list = (cardReaders[terbaca[1]!] ??= [{ ...WAKA, pada: day(-1, 11) }, { ...TU, pada: day(-1, 13) }]);
      if (!list.some((person) => person.id === KEPALA.id)) list.push({ ...KEPALA, pada: new Date().toISOString() });
      return json({ dibaca: list });
    }
    if (path === `/ruang/${RUANG}/cetakan` && method === "GET") return json(cetakanList());
    if (path === `/ruang/${RUANG}/cetakan` && method === "POST") {
      const made = cetakanFromBody(CET(nextCetakan++), JSON.parse(String(init?.body ?? "{}")) as CetakanBody);
      cetakan = [...cetakan, made];
      return json({ id: made.id }, 201);
    }
    if (path === `/ruang/${RUANG}/peran-organisasi` && method === "GET") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const cocok = (nama: string) => q === "" || nama.toLowerCase().includes(q);
      return json({ jabatan: PERAN_ORGANISASI.jabatan.filter((item) => cocok(item.nama) || cocok(item.unit)), unit: PERAN_ORGANISASI.unit.filter((item) => cocok(item.nama)) });
    }
    if (path === `/ruang/${RUANG}/cetakan/dari-kartu` && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { nama: string; kartu: string[] };
      const chosen = cards.filter((item) => body.kartu.includes(item.id));
      const made = cetakanFromBody(CET(nextCetakan++), { nama: body.nama, jadwal: null, lahir_h_minus: 0, kartu: chosen.map((item) => ({
        kolom_id: KOLOM[KOL.indexOf(item.kolomId)]?.kategori === "selesai" ? KOL[0]! : item.kolomId, judul: item.judul, uraian: "", mulai_offset_hari: null, tenggat_offset_hari: item.tenggatPada ? 0 : null,
        orang: item.orang.map((person) => person.id), penugasan: null, label: item.label.map((label) => label.id), ceklis: [],
      })) });
      cetakan = [...cetakan, made];
      return json({ id: made.id, kartu: chosen.length, dilewati: body.kartu.length - chosen.length }, 201);
    }
    const cetak = /^\/cetakan\/([0-9a-f-]{36})(\/aktif|\/jalankan)?$/.exec(path);
    if (cetak) {
      const found = cetakan.find((item) => item.id === cetak[1]);
      if (!found) return json({ error: "tidak_ditemukan", message: "Tidak ditemukan." }, 404);
      if (!cetak[2] && method === "GET") return json(found);
      if (!cetak[2] && method === "PUT") {
        cetakan = cetakan.map((item) => (item.id === found.id ? cetakanFromBody(found.id, JSON.parse(String(init?.body ?? "{}")) as CetakanBody, found) : item));
        return json({ id: found.id });
      }
      if (cetak[2] === "/aktif" && method === "POST") {
        found.aktif = (JSON.parse(String(init?.body ?? "{}")) as { aktif: boolean }).aktif;
        return json({ id: found.id });
      }
      if (cetak[2] === "/jalankan" && method === "POST") return json({ kartuDibuat: runCetakan(found, JSON.parse(String(init?.body ?? "{}")) as JalanBody) });
    }
    if (path === `/ruang/${RUANG}`) return json(roomDetail());
    if (path === `/papan/${PAPAN}`) return json(board());
    const pindah = /^\/kartu\/([0-9a-f-]{36})\/pindah$/.exec(path);
    if (pindah && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { kolom_id: string; indeks: number; selesai_jenis?: "tuntas" | "batal" | "ditunda" };
      const moving = cards.find((item) => item.id === pindah[1]);
      if (!moving) return json({ error: "tidak_ditemukan", message: "Tidak ditemukan." }, 404);
      const others = cards.filter((item) => item.id !== moving.id);
      const column = others.filter((item) => item.kolomId === body.kolom_id);
      const updated = { ...moving, kolomId: body.kolom_id, kolomNama: board().kolom.find((item) => item.id === body.kolom_id)?.nama ?? "", ...(body.selesai_jenis ? { selesaiJenis: body.selesai_jenis } : {}) };
      column.splice(Math.min(body.indeks, column.length), 0, updated);
      cards = [...others.filter((item) => item.kolomId !== body.kolom_id), ...column];
      return json({ id: moving.id });
    }
    if (path === "/massal" && method === "POST") return json(massal(JSON.parse(String(init?.body ?? "{}")) as TindakanMassal));
    const kartu = /^\/kartu\/([0-9a-f-]{36})$/.exec(path);
    if (kartu && method === "PATCH") {
      // §22.3: the calendar moves a card by writing its dates here, like the card panel does.
      const body = JSON.parse(String(init?.body ?? "{}")) as { judul?: string; mulai_pada?: string | null; tenggat_pada?: string | null };
      const lama = cards.find((item) => item.id === kartu[1]);
      // Mirror the server's `checkDates`, so the preview refuses exactly what production refuses.
      const mulaiBaru = body.mulai_pada !== undefined ? body.mulai_pada : lama?.mulaiPada ?? null;
      const tenggatBaru = body.tenggat_pada !== undefined ? body.tenggat_pada : lama?.tenggatPada ?? null;
      if (mulaiBaru && tenggatBaru && Date.parse(mulaiBaru) > Date.parse(tenggatBaru)) {
        return json({ error: "tanggal_tidak_sah", message: "Tanggal mulai tidak boleh sesudah tenggat." }, 400);
      }
      cards = cards.map((item) => (item.id === kartu[1]
        ? {
          ...item,
          ...(body.judul !== undefined ? { judul: body.judul } : {}),
          ...(body.mulai_pada !== undefined ? { mulaiPada: body.mulai_pada } : {}),
          ...(body.tenggat_pada !== undefined ? { tenggatPada: body.tenggat_pada } : {}),
        }
        : item));
      return json({ id: kartu[1] });
    }
    if (kartu) return json(detail(kartu[1]!));
    // tampilan tersimpan (§21): the viewer's own named filters.
    const daftar = /^(?:\/ruang\/([0-9a-f-]{36}))?\/tampilan$/.exec(path);
    if (daftar) {
      const basis = daftar[1] ?? "";
      if (method === "GET") return json(daftarTampilan(basis));
      if (method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { nama: string; penyaring: Record<string, string> };
        if ((tampilan[basis] ?? []).some((item) => item.nama.toLowerCase() === body.nama.trim().toLowerCase())) {
          return json({ error: "tampilan_nama_dipakai", message: "Nama itu sudah dipakai tampilan lain di sini." }, 409);
        }
        nextTampilan += 1;
        const baru = { id: `cccccccc-cccc-4ccc-8ccc-0000000000${String(nextTampilan).padStart(2, "0")}`, nama: body.nama.trim(), penyaring: body.penyaring as Tampilan["penyaring"], tersedia: true };
        tampilan[basis] = [...(tampilan[basis] ?? []), baru];
        return json(baru, 201);
      }
    }
    const urutan = /^(?:\/ruang\/([0-9a-f-]{36}))?\/tampilan\/urutan$/.exec(path);
    if (urutan && method === "PUT") {
      const basis = urutan[1] ?? "";
      const body = JSON.parse(String(init?.body ?? "{}")) as { ids: string[] };
      const before = tampilan[basis] ?? [];
      tampilan[basis] = body.ids.map((id) => before.find((item) => item.id === id)!).filter(Boolean);
      return json(daftarTampilan(basis));
    }
    const satu = /^\/tampilan\/([0-9a-f-]{36})$/.exec(path);
    if (satu && (method === "PATCH" || method === "DELETE")) {
      const basis = Object.keys(tampilan).find((key) => tampilan[key]!.some((item) => item.id === satu[1]))!;
      const found = tampilan[basis]!.find((item) => item.id === satu[1])!;
      if (method === "DELETE") {
        tampilan[basis] = tampilan[basis]!.filter((item) => item !== found);
        return json({ dihapus: true });
      }
      const body = JSON.parse(String(init?.body ?? "{}")) as { nama?: string; penyaring?: Record<string, string> };
      const diubah = { ...found, ...(body.nama ? { nama: body.nama.trim() } : {}), ...(body.penyaring ? { penyaring: body.penyaring as Tampilan["penyaring"], tersedia: true } : {}) };
      tampilan[basis] = tampilan[basis]!.map((item) => (item === found ? diubah : item));
      return json(diubah);
    }
    if (path === "/unit") return json({ items: [], directory: { stale: false } });
    return json({ error: "tidak_ditemukan", message: "Pratinjau tidak punya data ini." }, 404);
  };
}
