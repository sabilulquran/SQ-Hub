# KEU-IMPL-001 — Keuangan R1: penagihan

**Status:** DRAFT (2026-12-10). **Tidak** mengizinkan implementasi: KEU-001 §14 menahan kode sampai wawancara bagian keuangan (KEU-001 §15) selesai. Bagian bertanda `MENUNGGU WAWANCARA (Wn)` diisi dari jawabannya (§18). Bawaan lain yang belum diputuskan owner bertanda `DRAFT` (§19).
**Produk:** Keuangan, aplikasi SQ Suite sendiri di `keuangan.sabilulquran.or.id` (ADR-0014 D6 bawaan: program dan database sendiri). Repo usulan `sabilulquran/sq-keuangan` belum dibuat; spesifikasi ini tinggal di SQ-Hub sampai repo itu ada, lalu dipindah.
**Owner produk:** Kepala Keuangan (KEU-001 §7). Orangnya `MENUNGGU WAWANCARA (W4)`.
**Tanggal:** 2026-12-10
**Depends on:**
- [KEU-001](../product/keuangan-module-design.md) revisi 1, terutama §4–§6.4, §7–§9, §11–§13
- [ADR-0017](../architecture/adr/0017-shared-dimension-vocabulary.md) dan [DIM-001](../domain/dimensi-bersama.md) (dimensi Unit, Sumber Dana, Program, Pos)
- ADR-0006 (stack), ADR-0007 + [HUB-IMPL-018](HUB-IMPL-018-organization-directory-foundation.md) (Organization Directory), ADR-0010 (realm `sq-keluarga`), ADR-0014 (letak dan wajah aplikasi), HUB-IMPL-002 / HUB-IMPL-022 (Application Access, peluncur)
- SPMB-001 revisi 9 (`spmb-sq`): §5 Kursi, §7 serah terima, §7.1 standar tagihan dan kuitansi, §7.2 jalur manual Petugas Keuangan; SPMB-IMPL-001 sebagai preseden aplikasi terpisah di Mi8
- Keluarga SQ KEL-001 (K1, menu Tagihan)
- HCIS ADR-0003 amandemen 2026-12-10 (A4, jembatan potong gaji)

## 1. Tujuan dan batas rilis

R1 menggantikan pencatatan manual Petugas Keuangan di SPMB (SPMB-001 §7.2) dengan tagihan resmi, pembayaran, kuitansi, dan status pelunasan yang dikirim otomatis ke SPMB. Keluarga SQ mendapat API untuk menu Tagihan (K1).

R1 berisi:

1. **Akun Tagihan** (satu per anak per unit) dan **Jenis Tagihan** (katalog, tidak di-hardcode).
2. **Tagihan uang masuk** yang terbit otomatis dari serah terima SPMB (§7.1), termasuk penggantian saat SPMB mengirim versi baru.
3. **Penyesuaian:** beasiswa dan potongan dari SPMB, serta koreksi, dispensasi, dan pembebasan oleh staf.
4. **Pembayaran** tunai, transfer, potong gaji, dan lainnya; konfirmasi bukti transfer yang diunggah keluarga; alokasi; **kuitansi resmi** PDF.
5. **Kesepakatan cicilan dan potong gaji**, dan **perpanjangan tenggat**.
6. **Status pelunasan** ke SPMB (§7.2) sebagai sumber penilaian Kursi.
7. **API untuk Keluarga SQ** (§7.3): tagihan, riwayat bayar, kuitansi, unggah bukti transfer.
8. **Laporan:** piutang dan tunggakan, penerimaan harian bertanda dimensi (CSV), dan daftar potongan potong gaji per periode untuk HC (CSV).
9. **Ruang staf** dengan antrean kerja (§11).

Di luar R1:

| Hal | Rilis | Yang disiapkan R1 |
| --- | --- | --- |
| Buku kas, saldo, transfer, rekonsiliasi | R2 | Setiap pembayaran menyimpan **tempat terima** (§5) supaya R2 bisa menjadikannya penerimaan kas |
| Pengembalian dana ke keluarga | R3 | Tagihan berbayar milik pendaftaran Gugur/Ditarik masuk daftar **Menunggu pengembalian dana**; tidak ada pembayaran keluar |
| SPP rutin, generate bulanan, piutang lama murid | R5 | Jenis Tagihan sudah mengenal pola `bulanan` dan `tahunan` |
| Potong gaji otomatis lewat HCIS | R5 | CSV daftar potongan untuk HC (§7.4) |
| WhatsApp | Setelah kapasitas Mi8 cukup (KEU-001 §13 nomor 6) | Port `WhatsAppSender` dengan adapter `log` |
| Wajah Laporan untuk Portal Organ (ADR-0014 D4, KEU-001 §6.7) | R2 `DRAFT` | Angka tagihan terbit, terbayar, dan tunggakan per unit sudah bisa dihitung |
| Biaya pendaftaran SPMB | Tetap di SPMB (KEU-001 §13 nomor 9) | — |
| Payment gateway, VA, API bank, e-meterai | Tidak direncanakan | — |

## 2. Keputusan teknis

| Topik | Keputusan | Alasan |
| --- | --- | --- |
| Stack | ADR-0006, sama dengan SPMB-IMPL-001 §2: npm workspaces `apps/api` (Fastify 5, `pg`, Zod, migration SQL biasa) dan `apps/web` (React 19, Vite, TanStack Router, Tailwind 4), TypeScript, Vitest, ESLint | Sama dengan aplikasi lain |
| Login staf | Pola BFF: `openid-client`, Authorization Code + PKCE S256, cookie sesi HttpOnly opaque, client `keuangan-sq` di realm `sq-staff` | Token tidak pernah di browser |
| Keluarga | **Tidak ada login keluarga di Keuangan.** Keluarga melihat tagihan di Keluarga SQ, yang memanggil API internal Keuangan (§7.3) | Pola satu UI portal + BFF (KEL-001); ADR-0010 |
| Hostname | `keuangan.sabilulquran.or.id`: ruang staf di `/`, API di `/api`, API internal di `/internal/*` hanya dari loopback | DNS sudah ada (421 pada pemeriksaan STRUKTUR-001 2026-11-16) |
| Database | `sqcore_keuangan` di PostgreSQL 18 bersama, C.UTF-8 | Sama dengan aplikasi lain |
| Uang | `bigint` rupiah bulat; nominal pokok `CHECK (> 0)`; tidak ada saldo yang disimpan sebagai angka yang bisa diedit | KEU-001 §4 |
| Port Mi8 | web **3208**, API **3308** (loopback). 3201–3207 dan 3301–3307 terpakai per 2026-12-10; dicek ulang saat rilis | Lanjutan pola 320x/330x |
| PDF | Dibuat di proses API saat dokumen terbit, disimpan dengan sha256, tidak pernah dibuat ulang untuk versi yang sama. **Tanpa** browser headless | Memori Mi8 (KEU-001 §12.1) |
| Pekerja latar | Outbox ke SPMB dan pembersihan tautan sementara berjalan di dalam proses API, bukan proses terpisah | Satu proses saja (KEU-001 §12.1) |
| Berkas | Bukti transfer dan PDF di `/srv/keuangan/shared/files`, di luar web root, nama acak, ikut backup | KEU-001 §9 |
| WhatsApp | Port `WhatsAppSender`, adapter `log` saja di R1 | KEU-001 §13 nomor 6 |

## 3. Arsitektur, deployment, dan konfigurasi

```text
Staf ──► keuangan.sabilulquran.or.id ──► Tunnel ──► edge 3180 ──► web 3208 / API 3308
            └──► login…/realms/sq-staff (client keuangan-sq)          │
                                                                       ├─► SQ Hub Directory (unit)
SPMB API ──── serah terima ──────────────► 127.0.0.1:3308/internal/v1/serah-terima
Keuangan API ── status pelunasan (outbox) ► 127.0.0.1:3305/internal/v1/keuangan/pelunasan/{id}
Keluarga SQ API ── tagihan, kuitansi, bukti ► 127.0.0.1:3308/internal/v1/keluarga/*
```

- **Edge:** `directory-proxy.mjs` mendapat rute host `keuangan.sabilulquran.or.id` → 3208/3308, dan memblokir `/internal/*` dari luar.
- **Supervisor, rilis, backup:** OPS-MI8-SUP-001, OPS-MI8-REL-001 (`release-mi8.sh` dengan lock), dan `sq-core-backup.sh` yang ditambah dump `sqcore_keuangan` serta arsip direktori berkas.
- **Memori:** `NODE_OPTIONS=--max-old-space-size=192`, pool `pg` paling banyak 4 koneksi. Gate §13.

Konfigurasi (env API):

| Variabel | Isi |
| --- | --- |
| `KEUANGAN_DATABASE_URL` | Koneksi `sqcore_keuangan`, pool maks 4 |
| `KEUANGAN_PUBLIC_ORIGIN` | `https://keuangan.sabilulquran.or.id` |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `SESSION_SECRET` | Client `keuangan-sq` |
| `SERVICE_CLIENT_ID`, `SERVICE_CLIENT_SECRET` | Client `keuangan-api` (client credentials) |
| `INTERNAL_ALLOWED_CLIENTS` | `spmb-api`, `keluarga-api`, masing-masing dengan daftar rute yang boleh |
| `FAMILY_CONTEXT_VERIFY_KEY` | Kunci publik konteks keluarga bertanda tangan dari Keluarga SQ (§7.3) |
| `DIRECTORY_BASE_URL`, `SPMB_INTERNAL_BASE_URL` | Loopback |
| `SPMB_SYNC_ENABLED` | Sakelar kirim status pelunasan; bawaan `false` sampai §17 langkah 7 |
| `HANDOFF_ENABLED` | Sakelar terima serah terima; bawaan `false` |
| `FILES_DIR`, `WA_ADAPTER=log` | |

## 4. Client, realm, dan akses

| Client | Realm | Jenis | Untuk | Batasan |
| --- | --- | --- | --- | --- |
| `keuangan-sq` | `sq-staff` | Confidential, standard flow, PKCE S256 | Staf | Redirect tepat `https://keuangan.sabilulquran.or.id/api/auth/callback`; akses lewat Application Access `keuangan` |
| `keuangan-api` | `sq-staff` | Client credentials | Membaca Directory, memanggil API internal SPMB | Audience hanya yang diperlukan |

API internal Keuangan menerima token `spmb-api` hanya untuk `/internal/v1/serah-terima`, dan token `keluarga-api` hanya untuk `/internal/v1/keluarga/*` dan `/internal/v1/verifikasi/*`. Klien di luar daftar ditolak 403.

- **Application Access:** entri `keuangan` di registry SQ Hub dan peluncur (HUB-IMPL-002, HUB-IMPL-022). Aksen kategori **pay** Desain C (`#8A6300` / `#F0CD5E`) `DRAFT` (KEU-001 §10).
- **MFA:** semua peran R1 melihat data keuangan keluarga lain, jadi wajib MFA (`staff-authentication-policy.md`). Sesi tanpa MFA ditolak saat login.
- Client dibuat lewat skrip `reconcile-*.sh` yang idempoten, pola SPMB.

## 5. Data

Semua tabel uang **append-only**: baris yang sudah berlaku tidak diubah nominalnya dan tidak dihapus; pembatalan adalah kolom status beserta alasan dan pelaku.

| Tabel | Kolom utama | Catatan |
| --- | --- | --- |
| `billing_types` (Jenis Tagihan) | `code` unik, `name`, `pattern` (`sekali`, `bulanan`, `tahunan`, `manual`), `unit_scope` (null = semua), `default_amount`, `sumber_dana`, `pos`, `active` | Nilai awal R1: `UANG-MASUK` → Sumber Dana `UANG-MASUK`, Pos `PDP-PENDIDIKAN` |
| `billing_accounts` (Akun Tagihan) | `child_ref` (ID anak Keluarga SQ), `family_ref` (keluarga pembayar), `unit` (`hcis:org-node:<uuid>`), `unit_name_snapshot`, `status` (`aktif`, `nonaktif`), `created_from` | Unik (`child_ref`, `unit`) |
| `invoices` (Tagihan) | `number` (§9), `billing_account_id`, `school_year` (`2728`), `source_kind` (`spmb`), `source_ref` (ID pendaftaran SPMB), `source_version`, `status` (`diterbitkan`, `batal`), `issued_at`, `due_date` (tenggat awal), `replaces_id`, `cancel_reason` | Status `draf` disiapkan untuk R5, tidak dipakai R1 |
| `invoice_lines` | `invoice_id`, `sequence`, `billing_type_id`, `label`, `amount`, `source_item_ref`, `unit`, `sumber_dana`, `program`, `pos` | Tidak berubah setelah terbit |
| `invoice_documents` | `invoice_id`, `revision`, `pdf_key`, `pdf_sha256`, `created_at` | Satu revisi PDF per perubahan penyesuaian (§9) |
| `adjustments` (Penyesuaian) | `invoice_line_id`, `kind` (`potongan`, `beasiswa`, `dispensasi`, `pembebasan`, `koreksi`), `amount` (bertanda), `reason`, `source_kind` (`spmb`, `staf`), `source_ref`, `bearer` (`yayasan`, `dana_terikat`), `bearer_sumber_dana`, `requested_by`, `approved_by`, `status`, `reverses_id` | Empat kolom dimensi disalin dari baris (§10) |
| `agreements` (Kesepakatan) | `invoice_id`, `kind` (`cicilan`, `potong_gaji`), `status` (`disetujui`, `dibatalkan`, `selesai`), `employee_ref` (ID pegawai HCIS, potong gaji saja), `consent_file_key`, `requested_by`, `approved_by`, `cancel_reason` | Paling banyak satu `disetujui` per tagihan |
| `agreement_installments` | `agreement_id`, `sequence`, `due_date`, `amount`, `payroll_period` (`YYYY-MM`, potong gaji saja) | Jumlahnya sama dengan sisa saat disetujui |
| `due_extensions` (Perpanjangan tenggat) | `invoice_id`, `new_due_date`, `reason`, `requested_by`, `approved_by`, `status` (`menunggu`, `berlaku`, `dicabut`, `ditolak`), `revoke_reason` | §6.6 |
| `payments` | `family_ref`, `method` (`tunai`, `transfer`, `potong_gaji`, `lainnya`), `amount`, `received_at`, `receiving_point` (tempat terima), `transfer_ref`, `payroll_period`, `submission_id`, `status` (`berlaku`, `dibatalkan`), `cancel_reason`, `recorded_by`, `idempotency_key` unik | Kelebihan bayar = `amount` − Σ alokasi berlaku |
| `payment_allocations` | `payment_id`, `invoice_line_id`, `amount`, `status`, empat kolom dimensi | §6.5 |
| `receiving_points` (Tempat terima) | `code`, `kind` (`rekening`, `loket`), `label`, `bank_name`, `account_masked`, `unit`, `active` | Nomor rekening lengkap tidak disimpan di R1. Daftarnya `MENUNGGU WAWANCARA (W3)` |
| `payment_submissions` (Bukti transfer keluarga) | `family_ref`, `invoice_ids`, `claimed_amount`, `transfer_date`, `sender_bank`, `proof_key`, `status` (`menunggu`, `dikonfirmasi`, `ditolak`), `reject_reason`, `payment_id` | §6.4 |
| `receipts` (Kuitansi) | `number`, `payment_id` unik, `issued_at`, `pdf_key`, `pdf_sha256`, `verify_code`, `status` (`berlaku`, `dibatalkan`) | Satu pembayaran satu kuitansi |
| `number_counters` | `doc_kind`, `school_year`, `last_value` | Dikunci baris dalam transaksi terbit; tanpa lompatan |
| `spmb_handoffs` | `registration_id`, `version`, `payload` (diperkecil, §12), `received_at`, `result` | Unik (`registration_id`, `version`) |
| `spmb_status_outbox` | `registration_id`, `version`, `payload`, `idempotency_key`, `status`, `attempts`, `next_attempt_at`, `last_error_code` | §7.2 |
| `refund_queue` | `invoice_id`, `reason_event` (`gugur`, `ditarik`, `mengundurkan_diri`), `amount_paid`, `created_at` | Hanya daftar; diproses R3 |
| `dim_sumber_dana`, `dim_pos` | Salinan DIM-001 revisi 0 (kode, nama, atribut, aktif) | Baca-saja di R1; Keuangan menjadi penulis tunggal mulai R2 (ADR-0017 D8) |
| `staff_roles` | `staff_sub`, `role`, `unit` (null = semua), `valid_from`, `valid_until`, `granted_by` | §8 |
| `audit_events`, `message_deliveries`, `rate_limits` | Pola SPMB-IMPL-001 §5 | Tanpa nominal di `metadata` audit (§12) |

## 6. Aturan penagihan

### 6.1 Tagihan

- Tagihan R1 hanya lahir dari serah terima SPMB dan langsung **Diterbitkan** (KEU-001 §6.1 butir 3). Jatuh tempo = batas daftar ulang dari SPMB.
- Satu baris per komponen biaya `entry` program, termasuk komponen per jenis kelamin. Jenis Tagihan semua baris `UANG-MASUK`; labelnya dari SPMB.
- Nominal baris tidak berubah setelah terbit. Perubahan dari SPMB ditangani dengan **penggantian** (§7.1); perubahan oleh staf lewat Penyesuaian.
- **Batal** hanya bila tidak ada alokasi berlaku. Tagihan yang sudah dibayar tidak dibatalkan, tetapi diganti dengan alokasi dipindahkan (§7.1).

### 6.2 Penyesuaian

- Beasiswa dan potongan dari SPMB masuk sebagai Penyesuaian bernilai negatif dengan rujukan keputusan SPMB, tanpa persetujuan tambahan (sudah diputuskan SPMB dan Tim Beasiswa). Penyesuaian ditempatkan pada baris uang masuk utama, yaitu baris `entry` terbesar `DRAFT`.
- **Koreksi** oleh Petugas Penagihan, beralasan. **Dispensasi** dan **pembebasan** oleh Petugas Penagihan, berlaku setelah disetujui Kepala Keuangan yang bukan pengajunya `DRAFT`.
- Total baris setelah penyesuaian tidak boleh negatif.
- Penyesuaian tidak diubah. Untuk membatalkannya, dibuat penyesuaian lawan yang merujuknya (`reverses_id`).
- **Penanggung:** `yayasan` (pengurang pendapatan) atau `dana_terikat` dengan Sumber Dana penanggungnya, mis. `OTA` (KEU-001 §13 nomor 14) `DRAFT`, `MENUNGGU WAWANCARA (W8)`. Serah terima SPMB menandai beasiswa OTA sebagai `dana_terikat`/`OTA`.

### 6.3 Kesepakatan cicilan dan potong gaji

- Satu kesepakatan berlaku per tagihan. Jadwal angsuran: tanggal naik, angsuran pertama tidak sebelum hari ini, jumlah = sisa saat disetujui.
- **Cicilan** disetujui Petugas Penagihan bila angsuran terakhir paling lambat hari pertama tahun ajaran dan jumlah angsuran paling banyak 6. Di luar itu, Kepala Keuangan `DRAFT`, `MENUNGGU WAWANCARA (W7)`.
- **Potong gaji** hanya untuk pendaftaran yang serah terimanya menandai orang tua pegawai dengan pilihan potong gaji, atau yang ditandai staf dengan `employee_ref` dari HCIS. Wajib mengunggah **persetujuan tertulis pegawai** atas potongan upahnya (PP 36/2021 tentang Pengupahan; bentuknya dipastikan HC). Selalu disetujui Kepala Keuangan `DRAFT`, dan penyetujunya tidak boleh pegawai yang dipotong (bila Kepala Keuangan sendiri yang dipotong, perlu pemegang `keu_lead` lain; bila tidak ada, `TBD`). Angsuran per periode gaji `YYYY-MM`. Batas jumlah potongan terhadap upah belum ada aturannya di HCIS, yang hanya menolak netto negatif: `TBD`, diputuskan sebelum R5 (amandemen ADR-0003 HCIS A4). R1 tidak menegakkan batas apa pun.
- Kesepakatan potong gaji yang disetujui membuat kursi Pasti di SPMB (keputusan PO 2026-10-26).
- Kesepakatan bisa dibatalkan beralasan oleh penyetujunya atau Kepala Keuangan. Kesepakatan menjadi `selesai` saat tagihan lunas.

### 6.4 Pembayaran dan konfirmasi transfer

- Kasir mencatat pembayaran: cara, nominal yang benar-benar diterima, tanggal terima, **tempat terima**, dan rujukan (berita transfer atau nomor bukti). Setiap pencatatan membawa `Idempotency-Key`; mengulang dengan kunci yang sama tidak menggandakan.
- **Bukti transfer** dari keluarga (lewat Keluarga SQ, §7.3) masuk antrean. Kasir mencocokkannya dengan mutasi rekening, lalu mengonfirmasi (membuat pembayaran sebesar nominal yang terlihat di mutasi, bukan yang diklaim) atau menolak beralasan. Cara mencocokkan mutasi dan pemakaian kode unik `MENUNGGU WAWANCARA (W6)`; bawaan `DRAFT`: nomor tagihan di berita transfer, tanpa mengubah nominal.
- **Potong gaji:** Kepala Keuangan mencatatnya setelah periode payroll HCIS **PAYMENT_CONFIRMED** dan HC menyerahkan daftar `CHILD_EDU` yang benar-benar dipotong. Nominalnya sama dengan angka di daftar itu, dengan `payroll_period` dan rujukan kesepakatan. Tidak boleh untuk tagihan tanpa kesepakatan potong gaji.
- Kasir tidak bisa mengonfirmasi pembayaran keluarga yang ditautkan Keluarga SQ ke akun staf dirinya sendiri (pola SPMB-001 §6.5).

### 6.5 Alokasi

- Satu pembayaran bisa menutup beberapa baris tagihan dalam satu keluarga pembayar. Urutan bawaan: jatuh tempo paling awal, lalu urutan baris. Kasir melihat pratinjau dan boleh mengubahnya sebelum menyimpan.
- Alokasi tidak melebihi sisa baris. Bagian pembayaran yang tidak teralokasi menjadi **kelebihan bayar** keluarga: Kasir mengalokasikannya ke tagihan berikutnya, atau ia masuk antrean pengembalian dana (R3) `DRAFT`.
- Alokasi membawa empat kolom dimensi dari barisnya (§10).

### 6.6 Perpanjangan tenggat

- Tanggal baru harus lebih lambat dari tenggat efektif sekarang; alasan wajib.
- Sampai **30 hari** dari tenggat awal: berlaku saat dicatat Petugas Penagihan. Lebih dari 30 hari: `menunggu`, lalu berlaku setelah disetujui Kepala Keuangan yang bukan pencatatnya (keputusan PO 2026-10-26).
- Bisa dicabut beralasan. Tenggat efektif kembali ke nilai sebelumnya.

### 6.7 Status pelunasan dan tenggat efektif

Dihitung, tidak disimpan sebagai angka yang bisa diedit. Rumusnya sama dengan jalur manual SPMB-001 §7.2, sehingga peralihan tidak mengubah penilaian Kursi:

```text
total tagihan    = Σ baris + Σ penyesuaian berlaku
dibayar          = Σ alokasi berlaku
sisa             = total tagihan − dibayar
status pelunasan = Lunas                       bila sisa ≤ 0
                 = Menunggak                   bila ada kesepakatan berlaku dan angsuran yang sudah jatuh tempo belum tertutup oleh dibayar
                 = Dicicil sesuai kesepakatan  bila ada kesepakatan berlaku
                 = Dibayar sebagian            bila dibayar > 0
                 = Belum lunas                 selain itu
tenggat efektif  = jatuh tempo angsuran paling awal yang belum tertutup     bila ada kesepakatan berlaku
                 = tanggal perpanjangan berlaku yang terakhir            bila ada perpanjangan
                 = jatuh tempo tagihan                                   selain itu
```

"Sudah jatuh tempo" dihitung per tanggal Asia/Jakarta. Status berubah menjadi Menunggak oleh pekerja harian pukul 00.15 WIB, yang juga mengirim versi baru ke SPMB.

### 6.8 Pembatalan dan koreksi

- Pembayaran dibatalkan beralasan; alokasinya ikut batal, dan kuitansinya berstatus dibatalkan (PDF tetap; halaman verifikasi menampilkan status). Kasir boleh membatalkan pembayaran yang ia catat pada hari yang sama; selebihnya Kepala Keuangan `DRAFT`.
- Setiap perubahan yang mengubah angka §6.7 menaikkan versi status pelunasan dan mengantrekan pengiriman ke SPMB (§7.2). Kursi yang sudah Pasti tidak turun karena pembatalan (SPMB-001 §5 Kursi).

## 7. Integrasi

Semua integrasi mengikuti KEU-001 §6: pemilik data yang menulis, peristiwa membawa snapshot dan nomor versi, penerima mengabaikan versi lama, dan kunci idempotensi stabil per peristiwa bisnis.

### 7.1 Serah terima SPMB → Keuangan

`POST /internal/v1/serah-terima` (token `spmb-api`). Dibangun SPMB pada rilis R4-nya, bersamaan dengan Keuangan R1 (SPMB-001 §11).

```json
{
  "registrationId": "…", "version": 3, "event": "diterima",
  "schoolYear": "2728", "occurredAt": "2027-02-01T03:00:00Z",
  "child": { "ref": "…", "nameSnapshot": "…", "gender": "female" },
  "family": { "ref": "…" },
  "unit": "hcis:org-node:…",
  "program": { "code": "sdit-1-fullday", "label": "SDIT Tahfizh kelas 1", "mode": "fullday" },
  "feeItems": [ { "ref": "…", "label": "Uang masuk", "amount": 10250000 },
                { "ref": "…", "label": "Kerudung putri", "amount": 150000 } ],
  "discounts": [ { "kind": "beasiswa", "label": "Saudara kandung", "amount": 1000000,
                   "decisionRef": "…", "bearer": "yayasan" } ],
  "employee": { "isEmployee": true, "employeeRef": "…", "wantsPayrollDeduction": true },
  "reregistrationDeadline": "2027-02-15", "schoolYearStart": "2027-07-13"
}
```

`event`: `diterima`, `koreksi` (beasiswa atau rincian berubah), `pindah_program`, `gugur`, `ditarik`, `mengundurkan_diri`. Komponen per jenis kelamin sudah dipilih SPMB. Pendaftar OTA baru dikirim setelah keputusan akhir (KEU-001 §6.2.5).

| Keadaan | Perilaku | Jawaban |
| --- | --- | --- |
| Versi baru, `diterima` | Buat Akun Tagihan bila belum ada, terbitkan tagihan dan penyesuaian | 201, nomor tagihan |
| Versi baru, `koreksi`/`pindah_program`, belum ada alokasi | Batalkan tagihan lama, terbitkan pengganti (`replaces_id`) | 200 |
| Versi baru, `koreksi`/`pindah_program`, sudah ada alokasi | Terbitkan pengganti, pindahkan alokasi ke baris pengganti dalam satu transaksi; kuitansi lama tetap sah. Bila alokasi melebihi total pengganti, selisihnya menjadi kelebihan bayar | 200 |
| Versi baru, `gugur`/`ditarik`/`mengundurkan_diri` | Tagihan tanpa alokasi dibatalkan; yang sudah dibayar masuk `refund_queue` | 200 |
| Versi sama, isi sama | Tidak ada perubahan | 200 |
| Versi sama, isi beda | Ditolak | 409 `HANDOFF_VERSION_CONFLICT` |
| Versi lebih lama | Diabaikan | 200 `ignored` |
| Kode Unit tidak ada di Directory | Ditolak, tidak dipetakan diam-diam (ADR-0017 D4) | 422 `UNKNOWN_UNIT` |

### 7.2 Status pelunasan Keuangan → SPMB

`PUT {SPMB}/internal/v1/keuangan/pelunasan/{registrationId}` dengan token `keuangan-api` dan `Idempotency-Key: keu:pendaftaran-<id>:pelunasan:v<n>`.

```json
{
  "version": 8, "invoiceNumber": "INV/KEU/2728/000123",
  "total": 9400000, "paid": 5000000, "remaining": 4400000,
  "status": "dibayar_sebagian", "originalDueDate": "2027-02-15", "effectiveDueDate": "2027-03-01",
  "agreement": { "kind": "cicilan", "approvedAt": "…",
                 "installments": [ { "dueDate": "2027-03-01", "amount": 2200000, "covered": false } ] },
  "extensions": [ { "newDueDate": "2027-03-01", "status": "berlaku", "approvedByRole": "keu_lead" } ],
  "excessPaid": 0, "occurredAt": "…"
}
```

- Alasan perpanjangan dan kesepakatan **tidak** dikirim; panitia cukup melihat jenis, tanggal, dan peran penyetuju (KEU-001 §6.2.4). Tidak ada nama atau data anak; SPMB sudah memilikinya.
- Dikirim lewat outbox dalam transaksi yang sama dengan perubahan. Ulang dengan jeda 1, 5, 15, 60 menit, lalu tiap jam. Gagal lebih dari 24 jam muncul di antrean **Gagal kirim ke SPMB**.
- Versi naik monoton per pendaftaran, dan dilanjutkan dari versi terakhir jalur manual SPMB saat peralihan (§14).

### 7.3 API untuk Keluarga SQ (K1)

Token `keluarga-api` ditambah **konteks keluarga bertanda tangan** dari Keluarga SQ (pola SPMB ↔ Keluarga, KEL-IMPL-001). `family_ref` hanya diambil dari konteks itu, tidak dari parameter.

| Endpoint | Isi |
| --- | --- |
| `GET /internal/v1/keluarga/tagihan` | Tagihan per anak: nomor, unit, baris dan penyesuaian (label, tanpa alasan internal), total, dibayar, sisa, status, tenggat efektif, jadwal angsuran |
| `GET /internal/v1/keluarga/pembayaran` | Riwayat pembayaran dan kuitansi |
| `GET /internal/v1/keluarga/dokumen/{id}` | Tautan sementara (5 menit) PDF tagihan atau kuitansi milik keluarga itu |
| `POST /internal/v1/keluarga/bukti-transfer` | Unggah bukti (PDF, JPEG, PNG, ≤5 MiB, diperiksa dari isi berkas), tagihan yang dibayar, nominal, tanggal, bank pengirim |
| `GET /internal/v1/keluarga/perlu-tindakan` | Butir jatuh tempo ≤ 7 hari, menunggak, dan bukti ditolak |
| `GET /internal/v1/verifikasi/{kode}` | Untuk halaman `keluarga.sabilulquran.or.id/v/<kode>`: nomor, tanggal, jumlah, status, nama tersamar |

Keluarga SQ memetakan kode verifikasi ke aplikasi penerbit (SPMB atau Keuangan); bentuk penanda penerbitnya disepakati di spesifikasi K1.

### 7.4 HCIS: jembatan potong gaji

R1 tidak memanggil HCIS. Kasir atau Kepala Keuangan mengunduh **daftar potongan per periode** (CSV): periode, ID pegawai HCIS, nama pegawai, nama anak, nomor tagihan, nominal angsuran periode itu. HC memakainya untuk mengetik `CHILD_EDU`. Setiap unduhan dicatat sebagai akses sensitif. Otomatisasinya di R5 (amandemen ADR-0003 HCIS A4).

### 7.5 Organization Directory

Unit dibaca dari kontrak baca HUB-IMPL-018 dengan last-known-good. Keuangan menyimpan ID unit dan snapshot nama; tidak ada tabel unit sendiri.

### 7.6 WhatsApp

Adapter `log` mencatat pesan yang akan dikirim (tagihan terbit, pengingat H-3 dan H-1, pembayaran dikonfirmasi, kesepakatan disetujui) tanpa mengirimnya. Kunci idempotensi `keu:tagihan-<id>:<peristiwa>:v<n>`.

## 8. Peran

| Peran | Kode | Bisa | Tidak bisa |
| --- | --- | --- | --- |
| Kepala Keuangan | `keu_lead` | Semua aksi peran lain di semua unit, ditambah menyetujui dispensasi, pembebasan, cicilan di atas batas, potong gaji, perpanjangan di atas 30 hari, pembatalan pembayaran lewat hari; memberi peran | Menyetujui pengajuannya sendiri atau potong gaji atas upahnya sendiri |
| Kasir | `keu_cashier` | Mencatat dan mengonfirmasi pembayaran, alokasi, membatalkan pembayaran hari yang sama, mengunduh CSV potong gaji | Mengubah tagihan, penyesuaian, kesepakatan, atau perpanjangan |
| Petugas Penagihan | `keu_billing` | Koreksi, pengajuan dispensasi/pembebasan, kesepakatan cicilan sampai batas, perpanjangan sampai 30 hari, mengajukan potong gaji | Mengonfirmasi pembayaran |
| Pengamat | `keu_observer` | Membaca daftar dan laporan | Mengubah apa pun |

- Setiap peran punya lingkup unit (null = semua) dan masa berlaku.
- Satu orang tidak boleh memegang Kasir dan Petugas Penagihan pada unit yang sama `DRAFT`; pemegang peran sebenarnya `MENUNGGU WAWANCARA (W4)`. Penyetuju dibandingkan per orang (`issuer + sub`), bukan per akun.
- Kepala Keuangan pertama diberikan operator lewat CLI saat rilis; selanjutnya lewat Pengaturan → Peran.

## 9. Dokumen resmi dan penomoran

Mengikuti standar SPMB-001 §7.1.

| Dokumen | Nomor | Kapan terbit |
| --- | --- | --- |
| Tagihan | `INV/KEU/<tahun ajaran>/<urut 6 digit>`, tahun ajaran dari serah terima | Saat tagihan terbit |
| Kuitansi | `KWT/KEU/<tahun ajaran>/<urut 6 digit>`, tahun ajaran berjalan saat terbit (1 Juli–30 Juni) | Saat pembayaran dicatat atau dikonfirmasi |

- Urutan tanpa lompatan per jenis per tahun ajaran, dijamin `number_counters` yang dikunci dalam transaksi terbit. Pembatalan tidak mengembalikan nomor.
- **Tagihan PDF** dibuat saat terbit (revisi 1). Penyesuaian sesudahnya membuat revisi PDF baru dengan nomor yang sama dan cap "Revisi n"; revisi lama tetap tersimpan `DRAFT`.
- **Kuitansi PDF** memuat jumlah dalam angka dan terbilang, cara bayar, tempat terima, sisa tagihan setelah pembayaran itu, nama kasir, dan QR verifikasi.
- **Tagihan PDF** mencantumkan rekening resmi dan instruksi bayar dari tempat terima yang aktif untuk unit itu, `MENUNGGU WAWANCARA (W3)`.
- Format nomor dan kelanjutan nomor kuitansi lama `MENUNGGU WAWANCARA (W5)`.
- **Meterai:** kuitansi di atas Rp5.000.000 memuat catatan bahwa kuitansi cetak diberi meterai fisik atas permintaan keluarga (KEU-001 §13 nomor 5) `DRAFT`, `MENUNGGU WAWANCARA (W8)`.

## 10. Dimensi (ADR-0017)

ADR-0017 D4 belum mempunyai baris untuk penagihan. Aturan R1 berikut ditambahkan ke tabel D4 saat spesifikasi ini ACCEPTED:

| Jenis baris | Unit | Sumber Dana | Program | Pos |
| --- | --- | --- | --- | --- |
| Baris tagihan | `wajib` (unit Akun Tagihan) | `tetap` (dari Jenis Tagihan) | `kosong` | `tetap` (dari Jenis Tagihan) |
| Penyesuaian | `tetap` (baris) | `tetap` (baris); penanggung `dana_terikat` menambah Sumber Dana penanggung `wajib` di kolom tersendiri | `kosong` | `tetap` (baris) |
| Alokasi pembayaran | `tetap` (baris) | `tetap` (baris) | `kosong` | `tetap` (baris) |

- Program `kosong` karena pendapatan pendidikan bukan pemakaian uang untuk program kerja.
- Katalog Sumber Dana dan Pos dimuat migration pertama dari DIM-001 revisi 0, baca-saja di R1 (ADR-0017 D8). Kode nonaktif ditolak untuk baris baru; kode tak dikenal ditolak 422.
- **Ekspor penerimaan harian** (CSV): satu baris per alokasi, dengan kunci `unit`, `sumberDana`, `program`, `pos`, `akunEksternal` (kosong sampai ADR-0017 A-02), dan versi katalog (ADR-0017 D6). Bentuk akhirnya `MENUNGGU WAWANCARA (W8)`, jadi ekspor R1 ditandai sementara.

## 11. Layar

Mengikuti Desain C, app shell SQ Suite, dan [cek antarmuka](../design/sq-core-design-system-c.md#cek-antarmuka). Detail satu item tampil sebagai pop-up, dan formulir tampil sebagai sheet layar penuh di ponsel.

| Menu | Isi |
| --- | --- |
| **Ringkasan** | Antrean kerja: serah terima baru, bukti transfer menunggu, menunggu persetujuan, menunggak, gagal kirim ke SPMB, menunggu pengembalian dana. Angka tagihan terbit, terbayar, dan tunggakan per unit |
| **Penagihan → Tagihan** | Daftar dengan saringan unit, status, tahun ajaran; detail berisi baris, penyesuaian, kesepakatan, perpanjangan, alokasi, revisi PDF, riwayat |
| **Penagihan → Pembayaran** | Catat pembayaran dengan **pratinjau alokasi** sebelum simpan; antrean bukti transfer; daftar pembayaran |
| **Penagihan → Piutang & tunggakan** | Per unit dan umur piutang (belum jatuh tempo, 1–30, 31–60, >60 hari), ekspor CSV |
| **Penagihan → Kuitansi** | Daftar dan unduhan, pembatalan beralasan |
| **Laporan** | Penerimaan harian bertanda dimensi; daftar potongan potong gaji per periode |
| **Pengaturan** | Jenis Tagihan, Tempat terima, Peran |

Aksi uang yang tidak bisa dibatalkan (catat pembayaran, setujui, batalkan) selalu didahului pratinjau nominal. Teks antarmuka tidak menyingkat Sabilul Qur'an menjadi "SQ".

## 12. Keamanan, privasi, audit

- `/internal/*` hanya dari loopback dan klien yang terdaftar (§4); edge memblokirnya dari luar.
- Payload serah terima disimpan tanpa data yang tidak dipakai Keuangan: tidak ada NIK, KK, nilai seleksi, atau data ekonomi.
- Nomor rekening hanya tersamar. Nominal, nama, dan rincian potongan tidak masuk log, pesan galat, atau `metadata` audit.
- Bukti transfer dan PDF privat, dengan tautan sementara 5 menit. Unggahan diperiksa jenis berkasnya dari isi, maksimal 5 MiB.
- Audit: terbit dan batal tagihan, penyesuaian, kesepakatan, perpanjangan, persetujuan dan penolakan, pembayaran, alokasi, pembatalan, kuitansi, unduhan CSV, perubahan peran, dan setiap serah terima atau status yang dikirim atau diterima beserta versinya.
- Data keuangan disimpan selamanya (KEU-001 §9).

## 13. Gate Mi8

Mengikuti aturan rilis owner: dry-run, backup database sebelum migration, gate kandidat lolos, rollback otomatis bila verifikasi gagal, lock rilis, dan tidak pada jam 19 UTC. Tambahan dari KEU-001 §12.1:

1. Sebelum cutover: `MemAvailable` ≥ 900 MiB dan swap tersisa ≥ 250 MiB. Bila tidak terpenuhi, rilis ditunda dan dilaporkan.
2. API berjalan dengan `--max-old-space-size=192` dan pool maks 4; diperiksa dari `/proc/<pid>/cmdline` dan konfigurasi.
3. 24 jam setelah rilis: RSS + swap proses API Keuangan ≤ 150 MiB, dan tidak ada proses SQ Suite yang dimulai ulang supervisor karena kehabisan memori.
4. Port 3208/3308 bebas saat rilis.

## 14. Migrasi dan peralihan dari jalur manual SPMB

1. **Ekspor** catatan jalur manual SPMB-001 §7.2 per pendaftaran: total, pembayaran, kesepakatan, perpanjangan, dan versi terakhir.
2. **Dry-run impor** di Keuangan: buat tagihan dari serah terima terbaru, lalu pembayaran, kesepakatan, dan perpanjangan dengan rujukan catatan SPMB. Laporan pencocokan per pendaftaran: total, dibayar, status, dan tenggat efektif di SPMB vs Keuangan harus sama. Selisih apa pun menghentikan peralihan.
3. **Impor** dengan backup sebelumnya. Pembayaran hasil impor tidak menerbitkan kuitansi baru; nomor kuitansi lama disimpan sebagai rujukan.
4. Versi status pelunasan dilanjutkan dari versi terakhir SPMB + 1.
5. SPMB menyalakan adapter API dan mematikan jalur manual; Keuangan menyalakan `HANDOFF_ENABLED` dan `SPMB_SYNC_ENABLED`.

Piutang lama murid yang sudah bersekolah tidak dimigrasikan di R1 (KEU-001 §11, R5). Sumbernya `MENUNGGU WAWANCARA (W1, W2)`.

## 15. Uji

- **Unit:** rumus §6.7 untuk setiap status dan tenggat efektif, termasuk batas tanggal WIB; alokasi dan kelebihan bayar; aturan persetujuan §6.2, §6.3, §6.6; aturan dimensi §10 (tetap, kosong, kode nonaktif, kode tak dikenal).
- **Database:** penomoran tanpa lompatan dengan transaksi bersamaan; idempotensi pembayaran; append-only (UPDATE nominal dan DELETE ditolak); satu kesepakatan berlaku per tagihan.
- **Kontrak:** fixture serah terima untuk setiap baris tabel §7.1; urutan versi acak; outbox mengulang tanpa menggandakan; SPMB menolak versi lama.
- **Otorisasi:** setiap peran × setiap aksi; penyetuju ≠ pengaju; Kasir tidak mengonfirmasi keluarganya sendiri; klien internal hanya ke rutenya; `family_ref` dari konteks bertanda tangan saja.
- **Peralihan:** dry-run §14 pada data sintetis menghasilkan angka yang sama dengan rumus SPMB-001 §7.2.
- **Antarmuka:** tangkapan desktop dan ponsel untuk tiap menu §11; pratinjau nominal sebelum aksi uang.

## 16. Kriteria penerimaan R1

1. Serah terima `diterima` dari SPMB menerbitkan satu tagihan bernomor beserta PDF, dengan baris dan penyesuaian yang sama dengan rincian SPMB.
2. Serah terima `koreksi` atau `pindah_program` mengganti tagihan; alokasi yang sudah ada ikut pindah dan kuitansi lama tetap sah.
3. Serah terima `gugur` membatalkan tagihan yang belum dibayar dan memasukkan yang sudah dibayar ke daftar Menunggu pengembalian dana.
4. Kasir mencatat pembayaran tunai dan transfer, melihat pratinjau alokasi, dan kuitansi PDF terbit dengan nomor urut tanpa lompatan.
5. Bukti transfer dari Keluarga SQ muncul di antrean dan bisa dikonfirmasi atau ditolak beralasan.
6. Kesepakatan cicilan dan potong gaji mengikuti aturan persetujuan §6.3; perpanjangan di atas 30 hari menunggu Kepala Keuangan.
7. Setiap perubahan angka mengirim versi baru ke SPMB dalam satu menit saat SPMB hidup, dan SPMB menilai Kursi dari situ.
8. Status pelunasan dan tenggat efektif Keuangan sama dengan rumus jalur manual SPMB untuk data yang sama.
9. Keluarga SQ bisa menampilkan tagihan, riwayat bayar, dan kuitansi satu keluarga, dan tidak bisa membaca keluarga lain.
10. CSV penerimaan membawa empat kunci dimensi ADR-0017; CSV potong gaji bisa diunduh per periode.
11. Peralihan dari jalur manual SPMB lolos dry-run tanpa selisih.
12. Gate Mi8 §13 lolos.

## 17. Langkah production

1. Repo `sabilulquran/sq-keuangan` dibuat; spesifikasi ini dipindah ke sana dan ditautkan dari SQ-Hub.
2. Client Keycloak `keuangan-sq` dan `keuangan-api` lewat skrip reconcile; entri Application Access dan peluncur `keuangan`.
3. Database `sqcore_keuangan` dan pemiliknya; backup harian ditambah.
4. Rute edge `keuangan.` → 3208/3308 dengan `/internal/*` diblokir.
5. Rilis lewat `release-mi8.sh` dengan gate §13; sakelar integrasi masih mati.
6. Kepala Keuangan pertama lewat CLI; peran lain lewat layar.
7. Peralihan §14 bersama rilis SPMB R4: dry-run, backup, impor, lalu sakelar dinyalakan di kedua aplikasi.
8. STRUKTUR-001 §5 diperbarui dan rilis dilaporkan.

## 18. Menunggu wawancara

Pertanyaan W1–W8 ada di KEU-001 §15. Bila jawabannya belum ada, bawaan di kolom terakhir dipakai dan tetap `DRAFT`.

| # | Yang ditunggu | Bagian | Bawaan sementara |
| --- | --- | --- | --- |
| W1 | Spreadsheet yang dipakai sekarang | §14 | Tidak ada impor selain jalur manual SPMB |
| W2 | Letak catatan SPP murid lama | §14, R5 | Tidak dimigrasikan di R1 |
| W3 | Rekening resmi dan loket tunai | §5 `receiving_points`, §9 | Satu rekening yayasan dan satu loket per unit sekolah, diisi Kepala Keuangan saat rilis |
| W4 | Pemegang peran §7 | §8 | Pemisahan Kasir dan Petugas Penagihan per unit |
| W5 | Format dan kelanjutan nomor kuitansi | §9 | Nomor baru `KWT/KEU/...` mulai 000001 |
| W6 | Cara mencocokkan mutasi; kode unik | §6.4 | Nomor tagihan di berita transfer, nominal tidak diubah |
| W7 | Praktik cicilan dan potong gaji | §6.3 | Paling banyak 6 angsuran, selesai sebelum tahun ajaran mulai |
| W8 | Akuntan, meterai, perlakuan OTA | §6.2, §9, §10 | Meterai fisik atas permintaan; OTA sebagai `dana_terikat`; ekspor sementara |

### Hasil wawancara

Belum ada.

## 19. Asumsi DRAFT

| ID | Bawaan | Alasan |
| --- | --- | --- |
| A-01 | Penyesuaian dari SPMB ditempatkan pada baris `entry` terbesar | SPMB menghitung beasiswa terhadap uang masuk, bukan terhadap kerudung atau seragam |
| A-02 | Dispensasi dan pembebasan butuh Kepala Keuangan; koreksi tidak | Dispensasi dan pembebasan menghapus piutang, sedangkan koreksi membetulkan salah catat |
| A-03 | Cicilan oleh Petugas Penagihan paling banyak 6 angsuran dan selesai sebelum tahun ajaran mulai | KAK: sisa dibayar sebelum kegiatan belajar dimulai |
| A-04 | Potong gaji selalu disetujui Kepala Keuangan dan wajib persetujuan tertulis pegawai | Mengubah gaji orang; potongan upah butuh persetujuan pekerja |
| A-05 | Kelebihan bayar disimpan sebagai sisa pembayaran yang belum teralokasi | Uang yang sudah diterima harus tercatat; pengembaliannya baru ada di R3 |
| A-06 | Pembatalan pembayaran lewat hari oleh Kepala Keuangan | Mencegah kasir menghapus jejak penerimaan |
| A-07 | Revisi PDF tagihan dengan nomor sama saat ada penyesuaian | Tidak menghabiskan nomor tagihan untuk perubahan kecil |
| A-08 | Kuitansi bernomor per tahun ajaran berjalan | Sama dengan pola tahun pada SPMB-001 §7.1 |
| A-09 | Wajah Laporan untuk Portal Organ dijadwalkan R2 | Angka saldo kas baru ada di R2 |
| A-10 | Aksen kategori `pay` Desain C | Kategori `pay` memang untuk urusan uang; biru dan oranye sudah dipakai SPMB dan Karir |

## 20. Dampak pada dokumen lain

| Dokumen | Perubahan | Kapan |
| --- | --- | --- |
| ADR-0017 D4 | Tiga baris penagihan §10 | Saat spesifikasi ini ACCEPTED |
| SPMB-001 dan spesifikasi R4 SPMB | Adapter serah terima §7.1 dan penerima status §7.2; jalur manual dimatikan | Bersama Keuangan R1 |
| Keluarga SQ (spesifikasi K1) | Pemanggil API §7.3, penanda penerbit kode verifikasi | Sebelum K1 |
| `docs/specs/README.md` | Indeks ID | Sekarang |
| STRUKTUR-001 §5 | Status Keuangan | Saat rilis |
| HCIS | Tidak ada di R1; jembatan potong gaji memakai CSV | R5 (amandemen ADR-0003 A4) |

## Riwayat

| Tanggal | Perubahan |
| --- | --- |
| 2026-12-10 | DRAFT pertama, ditulis bersama KEU-001 revisi 1, SPMB-001 revisi 9 (`spmb-sq` PR #117), dan amandemen ADR-0003 HCIS (`hcisysq` PR #457) |
