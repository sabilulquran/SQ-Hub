# SQ Suite roadmap and decision register

**Status:** DISCOVERY / DRAFT — not an implementation specification

**Updated:** 2026-12-15 (Learning & Development section rewritten after the owner chose extraction, ADR-0018; section added the same day as LND-001; Microsoft benchmark follow-up section added 2026-12-14; terms and status rows aligned to ADR-0014 on 2026-11-16)

**Terms (ADR-0014):** SQ Suite is the whole ecosystem; SQ Hub is its landing page and launcher. "The platform" or "Hub" below means the SQ Hub platform, the shared services in the `SQ-Hub` repository (the SQ Hub landing page and launcher, Akun SQ, Admin SQ, Direktori Organisasi). Kirim SQ, Kerja SQ, Rapat SQ, Sekretariat SQ, Al-Qur'an and the rest are applications; "module" is only a part inside one application. Where a row says an application "runs in the Hub process", that is a placement under ADR-0014 D6, with the code in a folder of the `SQ-Hub` repository. The current status of every application is kept in [`struktur-sq-suite.md`](struktur-sq-suite.md) (STRUKTUR-001 §5); the rows below record decisions and next work, and STRUKTUR-001 wins if they differ. Document names such as `*-module-design.md` are file names and stay.

This document reconciles the phase roadmap with accepted repository decisions and
records the product-owner decisions given for the proposed Staff Lifecycle
phase. It does not authorize feature implementation, deployment, or changes to
production systems. Accepted product, domain, ADR, and specification documents
remain authoritative if this register conflicts with them.

## Roadmap status

| Phase | Current status | Next work |
| --- | --- | --- |
| Foundation — Akun SQ and platform basics | **CLOSED** | None for the accepted baseline. Akun SQ is the native Hub account experience under HUB-IMPL-019; the earlier Account Console label is historical. |
| Identity Lifecycle — staff enter, change, and leave | **Specification ACCEPTED; delivery in progress** | Complete HCIS producer/Hub consumer review, least-privilege Keycloak production proof, and controlled synthetic production UAT before release. |
| Organization Directory — HCIS organization projection | **CLOSED for v1; production accepted** | Operate the accepted sync/read path. SLA deployment and history retention remain operational TBDs; they do not reopen v1 acceptance. |
| Application Platform — onboard more SQ applications | **Foundation exists; expansion is demand-led** | Scope one real consumer at a time, and place each new application in STRUKTUR-001 first (§9). Do not build generic integrations without an identified application and owner. |
| Governance view — the Laporan face (Ringkasan Yayasan contract) | **Implemented** — ADR-0009 and HUB-IMPL-021 ACCEPTED 2026-10-17; the summary contract, organ membership, and the Ringkasan page are in the repository | The organs' entry point moved to Portal Organ (ADR-0012, row below); HUB-IMPL-021 §1–§4 are reused by it. Under ADR-0014 this contract is the **Laporan** face every application that holds foundation data must provide. Applications that have it and those that still lack it are listed in STRUKTUR-001 §5.2 (column "Wajah Laporan"). |
| Portal Organ — entry point for Pembina, Pengurus, Pengawas at `organ.sabilulquran.or.id` | **R1 implemented and switched on** — ADR-0012 and ORGAN-IMPL-001 ACCEPTED 2026-11-12; `PORTAL_ORGAN_ENABLED` on in production as checked 2026-11-16 (STRUKTUR-001 §10) | Runs in the Hub process (ADR-0014 D6 reason 2: it only shows data owned by others). R1 is the dashboard, the detail page, and the employee list; R2 (decisions) and R3 (monthly report) have not started. Organ members never operate an application; they see each application's Laporan face here. |
| Kirim SQ — shared WhatsApp sending path | **Running in production** (STRUKTUR-001 §5.2; `KIRIM_ENABLED` on as checked 2026-11-16) — ADR-0011 **ACCEPTED** (Product Owner, 2026-10-17); KIRIM-IMPL-001, -002, -003 ACCEPTED and KIRIM-IMPL-004 built | Kirim SQ is an application that other applications call for WhatsApp. It runs in the Hub process (ADR-0014 D6 reason 1; code folder `kirim` in `apps/api`), with no new process on Mi8 and no Baileys in the Hub process. The engine is replaceable per device (`log` default, `jalurpesan` for the trial with 2 numbers `hcis` and `spmb`, later its own JalurPesan instance or Meta Cloud API). Consumer apps never call JalurPesan directly; they use their own `WhatsAppSender` port with `log` + `kirim` adapters. Inbox and reply are built once in Kirim SQ and opened from a WhatsApp menu in each application (amended 2026-10-19: the inbox lives in the application that owns the number); conversations are kept indefinitely; `kirim_admin` is the Kepala HCM. Admin at `kirim.sabilulquran.or.id` through Application Access. KIRIM-IMPL-001 (R1) ACCEPTED by the PO on 2026-10-17; R1 was implemented with `KIRIM_ENABLED=false` by default and has since been switched on. This replaces the earlier plan for a Baileys gateway inside the Hub process. |
| Rapat SQ — meetings, minutes, and decision register | **DISCOVERY** — RAPAT-001 design drafted 2026-10-19 (revision 1); no ADR, no specification, no implementation | Owner decisions of 2026-10-19: the application is built, transcription is **Whisper only** (no paid speech-to-text), and no paid Google subscription is bought for it. Three findings shaped this: the foundation is on consumer Google AI Plus/Pro, not Workspace, so Meet transcripts are unavailable; Meet's built-in transcripts do not support Indonesian, so buying Workspace would not help either; and the Meet Media API is still Developer Preview. Google Meet is therefore demoted to a plain video-call tool whose link is pasted in by hand — no Meet or Calendar API integration at all, which makes the application simpler than first drafted. Transcription is a replaceable source (manual typing, Whisper on the minute-taker's laptop, later Whisper on an 8 GB server) following the Kirim SQ engine pattern; joining bots stay rejected. Staged as R1 framework (agenda, attendance, ratified minutes, decision register — no AI, no audio, no privacy decision needed), R2 laptop transcripts, R3 server transcription. Still open: the summarizing language model is a **separate** decision from the Whisper decision and is deliberately unresolved — unlike Whisper, which matches the market's best at 1.5B parameters, an open-weight 9B summarizer is not frontier-class, so choosing free has a real quality cost here. Candidates include Sahabat-AI (Indonesian, with Javanese and Sundanese, runnable under Ollama) against a paid API. Next: interview the Sekretariat for real meeting numbers, then run one test on a real recording that answers both questions at once — Whisper accuracy, and local versus API minute drafts — before R2 is built. R1 needs no language model at all, so it is not blocked. Google for Nonprofits is worth pursuing for organization accounts and service accounts, but this application must not depend on it. See `docs/product/rapat-sq-module-design.md`. |
| Kerja SQ — work coordination across units and committees | **R1 running in production** (STRUKTUR-001 §5.2; `KERJA_ENABLED` on as checked 2026-11-16) — KERJA-IMPL-001 ACCEPTED 2026-11-10 (design drafted 2026-10-19, revision 6); R2 and R3 remain DISCOVERY | Owner decisions of 2026-10-19: the application is built, it must integrate with the existing SQ Suite applications rather than stand alone, and rooms come in two kinds — permanent rooms that follow an SQ Hub organ/unit, and ad-hoc committee rooms with a mandatory end date. The application fills the gap Rapat SQ deliberately leaves open (`rapat-sq-module-design.md` §3 keeps that application a decision register, not a task manager): decisions stay owned by Rapat SQ, their execution moves here, and each remains useful without the other. Placed inside the Hub process (code folder `kerja`) on the ADR-0011 pattern, which ADR-0014 D6 records as a compromise (reason 3), with one caveat recorded in the design: unlike Kirim SQ and Rapat SQ, this application's row count and attachments grow continuously, so the attachment storage target and a memory gate must be settled **before** R1 is specified, and it is the first candidate for extraction into its own process at the next host move. Room membership is proposed from Organization Directory and never copied automatically, honouring the explicit-access decision in this register; chat, shared document editing, attendance, and a second organizational-unit master are all explicitly out of scope. Staged as R1 board (no integration beyond Akun SQ, Application Access, and Directory), R2 announcements plus appreciation plus recurring cards plus Kirim SQ reminders, R3 check-in plus links to Rapat SQ and Aset SQ built one named consumer at a time. Build-versus-adopt was settled explicitly in revision 1 after surveying six open-source kanban tools (Appendix B): Planka moved SSO to a paid tier under a non-OSI licence, Focalboard is frozen, Wekan and Taiga exceed Mi8's memory, Kanboard is in maintenance mode, and only Vikunja is a live candidate — yet adopting any of them means a second process on Mi8, a second identity store, no Application Access, no Directory, and no link to Rapat SQ or Aset SQ, so the integration surface that is the actual product would still have to be written. Decision: build, and re-compare Vikunja before R2 if R1 measures heavier than expected or the host gains headroom. The survey still paid for itself: search, card ordering, recurring cards, and per-card change history came from it and were absent in revision 0. Design also benchmarked against the Cicle application (Appendix A). Owner decisions of 2026-10-20 settled three of the blocking questions: the application launches to **every unit at once** rather than piloting with one committee, `kerja_admin` is the **Kepala HCM** (the same person as `kirim_admin`), and **Google Drive is rejected as the served attachment store**. Drive stays the database backup destination, but it cannot serve attachments: every SQ Suite copy there is rclone-`crypt` encrypted including file and folder names, authentication is a user OAuth token that rclone rewrites on every run rather than a service account (the foundation has no Workspace), all Mi8 Drive producers share one uplink lock, and there is no signed-link equivalent. The Karir SQ pattern — documents on Mi8 disk, encrypted copy to Drive — does not transfer either, because Kerja SQ attachments arrive daily from all staff rather than occasionally. Revision 3 on 2026-10-20 then settled where attachments live, and corrected revision 2 in doing so. The owner supplied the real structure and launch scope, recorded in §1.3: director down to deputy-head level, four school units (TTSQ, SDITTSQ, SMPIT, PKBM, the last two under a Mudir Pesantren layer the first two do not have), five operational units, and a Biro Qur'an — about twenty people and 13 permanent rooms, not the hundreds revision 2 had assumed. At that size third-party object storage buys a lightness that is not yet needed, so attachments follow the **Karir SQ pattern instead**: files on the Mi8 disk with an encrypted `rclone` copy to the yayasan Drive as backup, no new vendor and no new account, bounded by a per-file size cap (25 MB proposed), a per-room quota, and moving files older than a year to the Drive copy only. Rough growth is ~4 GB a year against 28 GB free, with the existing 10 GiB disk warning as the backstop. Drive still never serves files to users — that analysis in §7.4 stands — and R2 is parked behind three named triggers. The scale also deflates the simultaneous-launch risk: §13.1 records that socialisation is in fact staged (directors and unit heads first, with the owner as the single reference point, deputies later), so the pilot layer returns through the rollout order. Revision 4 closed the last gap the same day: **26 users and 13 permanent rooms**. Besides the thirteen leaders, the first wave takes two deputy-equivalents directly under the Mudir, four SDIT deputy heads, three deputy heads shared between SMPIT and PKBM, one administrative officer per school, and one admin at Taman Tahfizh, which has no deputy head. Two details feed the design: a person can sit in two rooms at once (the shared deputies), which the membership model already allows and which makes the cross-room "my tasks" screen matter more than any board for them; and administrative officers are in from the start, because they are the ones who actually attach the files. **Discovery is complete and nothing blocks the specification.** Next: `KERJA-IMPL-001` for R1 only; no ADR appears necessary since the application follows the accepted ADR-0011 pattern. No code before the spec. Owner decision of 2026-11-03 (revision 5): the Marketing, Komunikasi & Media division runs content requests, its content calendar and publication approval in Kerja SQ rather than in an application of its own, so R2 adds request doors into another room (the requester sees only their own card) and a calendar view of the same board. Owner decision of 2026-11-10 (revision 6): KERJA-IMPL-001 is accepted with every recommendation in its §16 — no at-rest encryption of attachments on Mi8 (the Karir SQ pattern), only `kerja_admin` creates rooms in R1, organ reviewers wait for the Ringkasan Yayasan figures in R3, SMPIT and PKBM get two rooms, history and audit are kept indefinitely in R1, and the read-only `peninjau` role ships in R1 — with the default per-room attachment quota lowered from 2 GB to **1 GB** so that 13 rooms cannot promise most of Mi8's free disk, the user-facing name shortened to **"Kerja"**, and WhatsApp reminders kept as the first R2 item. Repository implementation of R1 is authorised; the schema lands as migration `0019_kerja_r1.sql`. See `docs/product/kerja-sq-module-design.md`. |
| Sosial & Dakwah — fundraising, OTA scholarships, dakwah activities, aid distribution, public homepage | **DISCOVERY** — SOS-001 design drafted 2026-11-09 (revision 0); no ADR, no specification, no implementation | A business domain with its own app (`sq-sosial`), following the SPMB pattern: one address, `sosialdakwah.sabilulquran.or.id`, serves the public homepage and the `/staf` space. The subdomain does not exist in DNS yet and must be created through the Mi8 tunnel by the holder of the foundation's Cloudflare account. The application unblocks two interim paths already written into other designs: the limited Tim Sosial role in SPMB (SPMB-001 §6.7) and the reasoned staff entry for OTA SPP discounts in Keuangan (KEU-001 §6.5). Money never moves inside this application: Keuangan's cashier confirms incoming donations and pays out disbursements and freelance claims, while donations carry an immutable purpose (akad × programme) that becomes a restricted Sumber Dana in Keuangan. Staged R0 static homepage (no new process), R1 donors and donations, R2 OTA, R3 activities and freelance claims (replacing the daily spreadsheet), R4 aid distribution; the R1–R3 order is an open question. Defaults recorded as DRAFT pending the division head: 0% operational share, no zakat without a LAZ/UPZ basis, pooled OTA fund, no donor login. Next: interview the Kepala Divisi Sosial, measure Mi8 capacity, confirm tax and stamp duty; no code except R0 before then. See `docs/product/sosial-dakwah-module-design.md`. |
| Sekretariat SQ — letter register and numbering, email + physical-mail inbox with disposition, SK register, legal-document archive | **R1 built, not yet switched on** (STRUKTUR-001 §5.2) — SEK-001 design (revision 5, 2026-11-12); SEK-IMPL-001 **ACCEPTED** 2026-11-13 and implemented in the repository (migration `0021_sekretariat_r1.sql`, `SEKRETARIAT_ENABLED=false` by default); no ADR of its own. R2 and R3 remain DISCOVERY | The foundation has no Sekretariat work unit, but the functions exist and are scattered: outgoing letters are numbered by each unit on its own, incoming mail is unregistered, SKs have no register, and legal documents (akta, SK Kemenkumham, permits, MoUs) have no expiry reminders. Placed inside the Hub process (code folder `sekretariat`) on the ADR-0011 pattern, like Kirim SQ and Kerja SQ, which ADR-0014 D6 records as a compromise (reason 3): no new process on Mi8, address `sekretariat.sabilulquran.or.id` (NXDOMAIN on 2026-11-11; the address answered on 2026-11-16 per STRUKTUR-001 §10), files on Mi8 disk with the encrypted rclone Drive backup. Numbers are allocated only at issuance and never recycled. Owner decisions of 2026-11-12 (revisions 2–3): there is **no separate HCIS numbering** — all letter numbering is centralized in one book — and that book is **moved into Sekretariat**. The book was born as HCIS DOC-003 (`outgoing-letter-register.md`, ACCEPTED 2026-11-11, foundation-wide issuers, gap-free allocation), whose D-01 anticipated exactly this move; its mechanics (per-person per-issuer grants, gap-free counters, never-reused numbers, Asia/Jakarta) are inherited, and its data migrates once at the R1 cutover. Owner decision of 2026-11-12 (revision 4): the numbering rules follow **Pedoman Tata Naskah Dinas YSQ v0.11 (draft), Pasal 8 and 13–14** — and only its numbering, no other chapter: pattern `[kode jenis].[nomor urut]/[kode penerbit]/[bulan Romawi]/[tahun]` (e.g. `01.001/PENG.YSQ/I/2026`), 21 two-digit document types, three-digit sequence starting 001, a fixed issuer-code catalog (organs, Direktorat, bidang, divisions, school units, PAN./TIM./SATGAS.[alias]), sequences per type per issuer resetting only on 1 January, numbers assigned after review with no backdating, voided numbers kept and never reused; already-allocated DOC-003 numbers keep their old format at migration — one-way, dated, verified by row counts and highest counters, never two active books, the HCIS `/app/letters` screens retiring after verification. HCIS becomes an API **consumer**: its issued letters (DOC-001/002, surat tugas) allocate from the Sekretariat book with a dedicated service identity, fail-closed with no local fallback sequence; DOC-003 D-01/D-10 and hr-documents D-04 are superseded, the HCIS side handled by its own specification scheduled with the cutover. Unit issuers map to Organization Directory; committee issuers are created manually by the admin since ORG-012 committees are not in Directory (DRAFT). Transaction documents (SPMB and Sosial receipts, Keuangan vouchers) are not letters and keep their applications' own numbers (DRAFT assumption). Other boundaries: Rapat SQ keeps meeting decisions (SKs link to them), asset ownership documents stay in Aset SQ. Owner decision of 2026-11-12 (revision 1): the application is also the foundation's **email inbox** — a replaceable `MailFetcher` adapter (the Kirim SQ engine pattern) reads `sekretariat@sabilulquran.or.id` over read-only IMAP from the domain's existing mail hosting (cPanel/Jagoan, already used by Karir SQ), registering messages into per-owner inboxes without deleting anything in the mailbox; and access is **layered**: the admin has full access including every inbox, while each unit has only designated people, limited to that unit's inbox, its letter-number register, and its online archive. One address first; per-unit addresses and sending from the application are open questions (SEK-001 §13 nos. 8–9). Staged R1 register and numbering plus the inbox (email + scanned physical mail) with in-app disposition and layered access, R2 SK register plus legal archive with expiry reminders plus Kerja SQ cards plus public QR verification page, R3 letters rendered from templates. Roles are held by named people, not a new unit: `sekretariat_admin` is the Kepala HCM, unit recorders are the administrative officers already in the Kerja SQ first wave. Owner decisions of 2026-11-12 (revision 5) closed every open question in SEK-001 §13 by accepting the recorded suggestions: admin = Kepala HCM, retroactive registration only for documents still referenced, UI name "Sekretariat", expiry reminders to the Direktur and the relevant unit head at H-90/30/7, one mailbox `sekretariat@sabilulquran.or.id` first (per-unit addresses only if volume demands), and R1 reads and registers email without sending (sending from the application assessed at R2). **Discovery is complete.** `SEK-IMPL-001` (R1: buku nomor + DOC-003 migration/cutover, letter PDF archive, email inbox over read-only IMAP, layered access) was **ACCEPTED by the Product Owner on 2026-11-13** with all six §16 proposals locked as proposed; repository implementation is authorized, production steps follow the owner's 2026-10-27 release rules. The HCIS consumer spec and DOC-003 export script are written in the HCIS repo before the cutover step. Volume counts enrich the spec but do not block it; the cPanel mailbox and the DNS record are needed before R1 goes live. No code before the spec is ACCEPTED. See `docs/product/sekretariat-module-design.md`. |
| Al-Qur'an — Mushaf Madinah reader, last-read marks, bookmarks, foundation and unit tilawah scoreboards | **DISCOVERY complete** — QURAN-001 design and ADR-0013 **ACCEPTED** (Product Owner, 2026-11-13); no implementation specification yet | Owner decisions of 2026-11-13: an application of its own on the Kirim SQ pattern, named just **"Al-Qur'an"**, opened from HCIS (web now, the HCIS mobile app later) and from Keluarga SQ. Placed inside the Hub process (code folder `quran`; ADR-0014 D6 reason 3, a compromise) at `quran.sabilulquran.or.id`, no new process on Mi8. The screen is the **Mushaf Madinah** page (1421 H, 604 pages, 15 lines) rendered from per-page KFGQPC fonts and the published line layout, not scanned images. Reading is counted when the reader taps an ayah and chooses "Tandai terakhir baca"; automatic page counting and a manual entry are fallbacks for a forgotten mark. Bookmarks cover one ayah or a run of ayahs. Groups are **premade** — the whole foundation and each unit, derived at read time from Organization Directory — and the per-person scoreboard (weekly, monthly, all-time) is visible to every staff member. Reading is not used in performance evaluation; the monthly scoreboard snapshot feeds **HCIS REWARD-001** through a read-only internal endpoint. Families read and mark through a separate `sq-keluarga` client (R4) and are never ranked. Content comes verbatim from Tanzil, QUL/KFGQPC and QuranEnc (Kemenag translation); the HafalanKu app was inspected as feature reference only. Next: licence gate (QURAN-001 §5.2), then `QURAN-IMPL-001` for R1. See `docs/product/quran-module-design.md`. |
| Kesiswaan SQ — the foundation's pupils: register, classes, mutations, attendance, leave, boarding, published reports | **M1 LIVE** — KSW-001 design drafted 2026-12-15, revision 2 on 2026-12-17 (boarding or full day chosen per pupil, who looks after whom, daily pastoral records); M1 released to Mi8 on 2026-12-17 as `kesiswaan-189b46e5-20261217` against KSW-IMPL-002 in repo `kesiswaan-sq`: pupil register, classes, rooms, carer assignment, bulk actions with Undo, staff sign-in through `sq-staff`, own process on 3308/3208 and own database. M2 attendance next | Fills the one gap no application owns: nobody in SQ Suite knows who today's active pupils are, or in which unit and class. Three applications already patch it themselves — Keluarga SQ's Kartu Siswa keeps a CSV-uploaded `students` list its own specification calls temporary (KEL-IMPL-005 §1–2), Keluarga SQ's Informasi derives its `unit:<u>` audience from that same list (K0-I1 no. 2), Keuangan R5 takes SPP pupils from SPMB `Terdaftar` rows plus a legacy import (KEU-001 §6.8), and Sosial has no source at all for the attendance summary its OTA donor reports promise (SOS-001 §6 no. 6). Owner decisions of 2026-12-14/15 settled the shape: reports **must** reach parents through Keluarga SQ's existing `POST /internal/events` contract rather than a new one; **one application for all four units** (TTSQ, SDIT, SMPIT, PKBM) with **one pupil register**, the boarding features lighting up per pupil, because SMPIT and PKBM run boarding and full day side by side (owner, 2026-12-17, KSW-D-14), so the face is thin at TTSQ and SDIT and thick at the pesantren; the name is **Kesiswaan SQ** at `kesiswaan.`, replacing the working name "Sekolah" that ADR-0014 D9 left open and withdrawing two interim names — "Kesantrian", which reads as pesantren-only, and "Murid SQ", because the subdomain is the staff door: teachers and musyrif are the ones who sign in to it to enter the data, so `murid.` would read as the pupils' own application the way `keluarga.` is the families'. "Kesiswaan" also names this scope exactly — pupil affairs outside the curriculum — and the pesantren units keep saying "santri" on screen under the Kartu Siswa umbrella rule (owner, 2026-11-03); and **tahfizh is out of scope** — halaqah, setoran, examinations and hafalan reports stay with the vendor application the foundation already uses, so the child card in Keluarga SQ no longer promises "hafalan terakhir" (KEL-001 §6 is corrected by KSW-001). Its own program and database on the ADR-0014 D6 default, because the data is children's data and attendance rows grow every school day; no D6 reason justifies lodging it in the Hub process. Reuses proven patterns rather than inventing: HCIS ATT-001 (attendance is fact, not a discipline decision; one canonical record per subject per date; explicit `source`; before/after audit), ATT-013 blocks for several sessions a day, ADR-0016 templated checklists for intake and promotion, and the KEL-IMPL-005 importer rules (`dryRun` → apply, link only when NIK **and** name match). Handover from SPMB is at **Konfirmasi terdaftar**, not at the acceptance announcement, and NIS is issued here, not carried from SPMB. Kartu Siswa itself **stays in Keluarga SQ** — moving the `/cek/<kode>` page would kill the QR on cards already in pupils' hands — only its pupil source moves and the CSV import is switched off. Staged M1 pupil register, rooms, and who looks after whom (the only stage that clears the debt in three other applications), M2 attendance plus leave as one flow since leave is the reason for an absence, M3 pastoral records and violations (per pupil, never counts per room; no character labels), M4 reports and calendar. Defaults recorded as `DRAFT` pending the owner: phones for teachers and musyrif with no fingerprint device for pupils, boarding as an attribute of the pupil rather than a separate register, violations recorded per incident with derived points and no narrative shown to parents, and formal academic marking left in the units' official system. **KSW-IMPL-002 written and M1's first release built** (2026-12-17, repository `sabilulquran/kesiswaan-sq`): pupil register with status derived from mutations, classes and rooms with capacity, assignment of carers effective on a date, bulk placement with a 15-minute undo, scope computed from assignments, and the Directory sync. Owner decision KSW-D-19 of the same day splits the work by matter rather than by child — **school matters for every pupil go to the wali kelas, boarding matters for boarders go to the musyrif of their room** — so a boarding pupil has two carers whose parts do not overlap and who may read each other's notes. Not released: the release gate (§12 of the specification, including a fresh Mi8 measurement) has not been run. Next: two owner answers that move only M4 and the vendor seam (e-Rapor Dapodik or Excel; which tahfizh vendor and whether it can push a summary), then R2 — the old-pupil import, mass promotion, the SPMB handover, and the active-pupil API that clears the debt in Keluarga SQ, Keuangan and Sosial. See `docs/product/kesiswaan-sq-module-design.md`. |
| Portal Pelamar and Portal Keluarga — external identities and journeys (formerly "SQ Account / SQ Portal") | **Running, early stage** — Recruitment (ADR-0008 ACCEPTED) and families (ADR-0010 ACCEPTED, 2026-10-17); Karir SQ, SPMB SQ and Keluarga SQ are live per STRUKTUR-001 §5.2 | ADR-0014 D3 names the portals: applicants enter through Portal Pelamar (`karir.`), parents and guardians through Portal Keluarga (`keluarga.`). Their specifications and release records live in the `karir-sq`, `spmb-sq`, and `keluarga-sq` repositories. Open discovery items for recruitment are listed in the section below. |

## Identity Lifecycle decisions

These product decisions were supplied by the Product Owner in this project
conversation and incorporated into accepted HUB-IMPL-013. They are not evidence of production UAT.

| Topic | Decision |
| --- | --- |
| Staff eligibility | Verify that the employee exists in HCIS before provisioning an Akun SQ identity. Use an HCIS-owned contract; Hub must not query HCIS tables directly. |
| Staff changes | HCIS remains authority for employment and organization facts. **Revised 30 December 2026 (owner: "Ya, semua pegawai"):** employment status now drives a named set of basic applications. Each `applications` row carries an `akses_dasar` flag set by a Platform Administrator in Admin SQ; active employees with an Akun SQ identity receive those applications automatically, and identities linked to employees who stop being active lose them. See [HUB-IMPL-030](../specs/HUB-IMPL-030-akses-dasar-pegawai-aktif.md) for the guardrails (hold-back limits, stale/empty/shrinking directory data, sticky manual revocation, Platform Administrators never revoked, report-only mode first). Everything outside that flagged set still changes only by an explicit decision in SQ Hub, and domain permissions stay with each domain app. |
| Operator | An authorized SQ Admin may perform the lifecycle action without a second administrator's approval. Preserve the existing fresh-session, reason, same-origin, and audit safeguards in the accepted Admin Center boundary. |
| Offboarding | Revoke all active SQ Hub Application Access grants, revoke active Platform Administrator membership, and disable the global Akun SQ identity. This does not mutate HCIS employee state or domain permissions. |
| Re-enable | An SQ Admin may re-enable the global identity. Record actor, reason, and outcome. |
| Partial failure | Report each step and its result; keep the operation in partial-failure state; allow safe retry of failed steps. The authorized Admin performs the retry. If unresolved, escalate to the Head of HCM, who owns coordination and closure. Do not call the operation complete until all required steps are verified. |
| Initial password | Send Keycloak's `VERIFY_EMAIL` and `UPDATE_PASSWORD` action email so mailbox ownership is established before first password use. Set the link lifetime explicitly to 12 hours. A send failure leaves the identity with required actions pending and offers a safe retry; Hub never creates or reveals a password. |
| Emergency ownership | Head of HCM owns lifecycle escalation. Technical changes are carried out by an authorized operator through the approved interface/runbook and are audited. |

The proposal's existing safeguard against an administrator offboarding their
own active identity is retained. The exact least-privilege Keycloak policy for
the dedicated identity-management service principal remains an engineering and
security acceptance gate before any live integration; it is not delegated to a
broad administrator credential.

### Remaining release gates for HUB-IMPL-013

1. Review and deploy HCIS-ID-001 producer plus the Hub consumer under a controlled production change.
2. Prove the dedicated service identity's fine-grained Keycloak permissions using allowed and forbidden API probes.
3. Rehearse partial-failure recovery and Head of HCM escalation with isolated synthetic cases.
4. Complete controlled production UAT and quality gates before declaring release acceptance.

These gates are technical contract and security work; they do not change the
product decisions above.

## Organization Directory

HUB-IMPL-018 v1 is accepted and production runtime/consumer evidence is recorded
in `docs/operations/HUB-IMPL-018-production-acceptance-2026-09-25.md`. HCIS
remains the workforce organization authority; SQ Hub is the projection and
distribution layer. Do not create an Organizational Unit master in Hub or
switch HCIS ownership based on historical HUB-IMPL-014 proposal branches.

The v1 contract already defines a five-minute reconciliation cadence and a
15-minute stale boundary. Availability SLO and synchronization-attempt/history
retention remain TBD in the source documents. They should be decided with the
service owner when an operational SLO or audit-retention requirement is needed;
they are not prerequisites for the accepted Identity Lifecycle scope.

## Application Platform

The shared baseline already includes application registry, Application Access,
OIDC/SSO, launcher, Admin Center, and the accepted Organization Directory read
contract. There is no global implementation task for “all apps.” For each
future consumer, scope only the named app's owner, identity/access contract,
logout/session behavior, Directory data needs, and production acceptance.

## Governance view (the Laporan face)

On 2026-10-17 the Product Owner noted that members of the Yayasan organs
(Pembina, Pengurus, Pengawas) have no landing page of their own: the only
governance page is HCIS `/board`, while Aset SQ, Karir SQ, Keuangan, and SPMB
also need oversight. The Product Owner asked for a design of a Hub landing page
for them.

The design is ADR-0009 and HUB-IMPL-021, both ACCEPTED on 2026-10-17: Hub shows one
summary card per application, each application owns its figures, governance
role, and privacy rules, and Hub fetches summaries as the user through token
exchange. Hub stores no domain data.

Product Owner decisions of 2026-10-17:

| Topic | Decision |
| --- | --- |
| Membership authority | SQ Admin records organ membership and terms in Admin Center. |
| Accounts | Organ members are added manually. Salaried Pengurus may already be staff; both cases are designed in HUB-IMPL-021. |
| Landing | Every member lands on Ringkasan Yayasan, including members who are also staff. |
| Pengawas | Same summaries as Pembina and Pengurus. |
| Token exchange | Approved in principle; applying it on Mi8VPS needs owner approval at rollout. |
| Salaried Pengurus | HCIS Employees when paid through HCIS payroll; they keep their staff Akun SQ. |
| Two-step verification | Required for every organ member. |
| HCIS board access | HCIS adds a board-view role for `EMPLOYEE` accounts; `FOUNDATION_BOARD` stays for members who are not staff. |
| End of term | For a member who is not staff, the same action revokes access and disables the Akun SQ. |
| Later employment | A member who becomes an Employee keeps the same Akun SQ. |

No open questions remain. The Product Owner accepted ADR-0009 and HUB-IMPL-021 on 2026-10-17.

Since 2026-11-12 (ADR-0012) the "Landing" decision above is replaced: organ members enter through Portal Organ at `organ.sabilulquran.or.id`, not the Ringkasan Yayasan page on the Hub host. The rest of the table stands. Under ADR-0014 the per-application summary is that application's Laporan face.

## External portals (formerly "SQ Account / SQ Portal")

External identities and personal journeys were outside Foundation v1. The first
two journeys have since been named and decided: recruitment (ADR-0008, Portal
Pelamar) and families (ADR-0010, Portal Keluarga); ADR-0014 D3 defines the
portals. For any further external journey, resolve at minimum the questions
below before design. (An earlier version of this section cited an
`ecosystem-experience-model.md` as exploration material; no such file exists
in this repository.)


- initial audience/journey and product/domain name;
- staff versus external identity boundary and realm/migration strategy;
- self-registration, verified identifiers, recovery, anti-abuse, and MFA;
- account linking and duplicate-person resolution;
- personas and relationships, including child/guardian consent and privacy;
- who may approve an external-to-staff transition;
- external authorization and API/data ownership per domain;
- platform-admin scope/break-glass and any migration of legacy HCIS admin roles.

Until such a discovery is accepted, these questions are not implementation
requirements and must not be answered by code defaults.

### Recruitment decisions (2026-10-16)

These product decisions were supplied by the Product Owner in a project
conversation. They name the first external journey; they do not approve
implementation or any production change.

| Topic | Decision |
| --- | --- |
| Initial journey | Recruitment: candidates apply and follow their selection process. |
| Application placement | Recruitment is its own SQ Suite application, outside HCIS. HCIS stays the authority for employment; a hired candidate becomes an Employee only through an HCIS-owned contract. This supersedes the HCIS capability-map placement of REC-001 as an HCIS workspace. |
| Identity boundary | Candidates use Akun SQ in a separate external Keycloak realm, not the staff realm. See ADR-0008 (PROPOSED). |
| Product name | Karir SQ (internal name). On the Akun SQ sign-in pages only the foundation logo is shown; the service appears as a short description under the title, e.g. "Masuk dengan Akun Sabilul Qur'an Anda untuk membuka layanan Karir Sabilul Qur'an." User-facing text spells out "Sabilul Qur'an" and never abbreviates it to "SQ" (owner, 2026-10-21). |
| Staffing requests | A staffing request is approved by the unit head, then by the Yayasan, before a vacancy opens. |
| SIRE migration | Applicants and their data move from the SIRE spreadsheet. Existing applicants sign in without creating a new account. |
| Candidate sign-in | Candidates sign in with NIK and kata sandi. A former applicant who tries to register is told the NIK is already registered, signs in, and creates a kata sandi through password reset with a WhatsApp or email code. NIK stays out of tokens, URLs and logs. |

Decisions of 2026-10-17: the domain owner is the Head of HCM; candidate data is
retained without automatic deletion; the career portal is
`karir.sabilulquran.or.id`; candidate sign-in uses the same Akun SQ theme as
staff. Product details (screening questions, multiple applications, scoring)
live in the Karir SQ design document (`module-design.md` in sabilulquran/karir-sq).

Still open for the Recruitment discovery: anti-abuse, recovery, MFA for
candidates, and who approves the candidate-to-staff transition.

## Benchmark Microsoft — rencana lanjutan

Riset pembanding Microsoft Dynamics 365 dan Microsoft Cloud for Nonprofit, 10 December
2026, recorded in [`benchmark-microsoft-2026-12.md`](benchmark-microsoft-2026-12.md).
Owner decision of 14 December 2026: work the four priorities first (HCIS, Kerja SQ,
Keluarga SQ, SPMB SQ); the rest is parked there so it can be picked up later with its
documentation intact.

Of the eleven high-priority rows, four have landed (onboarding/exit checklists, the
programme → activity → budget-line structure, approved budget versions, and the
indicator framework), two are half done (the shared dimension vocabulary is fixed in
ADR-0017 but has no engine; planned budgets exist but actuals do not), two are closed
by owner decision (Microsoft Entra ID rejected; staff email moved to the Google path,
waiting on Google for Education), and the remaining three — bank reconciliation,
the spending and student-receivable flow, and the fundraising pattern — all wait on
applications that do not exist yet: **Keuangan** and **Sosial & Dakwah**. The suggested
order when their time comes is in §1.3 of that document.

## Learning & Development pegawai (LND-001)

Design drafted 2026-12-15, recorded in [`learning-development-sq-suite.md`](learning-development-sq-suite.md).
DRAFT / DISCOVERY; no implementation specification, and the next one is written in the
`hcisysq` repository, not here.

The session that produced it set out to design an LMS application for SQ Suite and found
that the LMS already exists and is largely built: it is the `training` module inside HCIS
(TRAIN-001), whose Paket 1 landed 2026-11-02, R3 evaluation 2026-11-17, and R4 online
modules 2026-11-17 behind a switch that is off until media capacity is provided. The
Microsoft benchmark reached the same reading independently and rates that row **Rendah:
sudah dibangun**.

**Decision (LND-D-01, ADR-0018): the domain leaves HCIS and becomes its own application —
`DRAFT` name **SQ Learning Center**, its own program, database, repository and address.** The owner asked
on 2026-12-15 for the fundamentals to be laid out again, was shown three options with their
measured costs, and chose extraction. This supersedes the Product Owner decision of 2026-10-20
nomor 1 and LND-D-01 as first published the same day, which had re-tested that decision and
upheld it. ADR-0018 records the placement, the name, six contracts, and the extraction plan,
following the ADR-0015 precedent for a capability leaving HCIS.

Three things were measured before deciding, and they shape the plan more than the argument did.
**The 18 `training_*` tables in production are empty** (one row in `training_instruments`), so
there is nothing to migrate — the schema is written fresh and the HCIS tables are dropped. **The
coupling is narrow:** only `app.ts` imports the module; of the three files that read its tables,
two are in `modules/meetings/`, which is leaving HCIS anyway under ADR-0015, leaving one HR
report. **Capacity measured on the host:** MemAvailable ±1,37 GB, `/data` 14 G free, swap 1,96
of 2,3 GB in use, and running Node processes at 26–85 MB RSS rather than the 200–350 MB the
capacity plan estimates — a new pair fits, at the price of latency on a host already swapping.
Those three figures fill gaps `sq-core-capacity-and-migration-plan.md` §2.3 records as unmeasured
and belong in that document.

The empty tables also fix the timing. Stage L1 is what creates the first real programmes, so
**extraction becomes stage E and comes before L1** (LND-D-01b): today it is a schema rewrite,
after L1 it is a data migration with a cutover. The accepted costs are stated plainly in
ADR-0018: the scheduling-conflict guarantee drops from a database constraint to a network
contract, busy facts end up spread across three applications, six contracts exist where none
did — two of them real work, K2 supervisor-of-record and K3 kesibukan — and L1 is delayed by
the whole of stage E. **LND-D-12:** one kesibukan contract shape implemented by HCIS, Kerja SQ
and SQ Learning Center, fail-closed, rather than six bespoke endpoints. **LND-D-04 stands:** learning for
students or guardians is not an extension of this application, and **LND-D-13** reserves the
name "Belajar SQ" for it.

So the work is not "build an LMS" but the gap between what is built and what the foundation's
L&D actually needs, now built in the new application. The ordering is governed by one number
from MOBILE-001 §1 — 97 active staff, 81 accounts, **5 that have ever signed in** — so stage L1
must be useful with no employee signing in at all. **E** extraction, which adds no visible
screen and is finished when no HCIS file imports `modules/training/` and no HCIS query names a
`training_*` table; **L1** mandatory-training catalogue (who must take what, targeted
at everyone, a unit, or a position), bulk assignment from those rules, an HC compliance board,
an optional annual training-hours target, and printable per-employee hour recaps; **L2** unit
scope for supervisors, unit-head assignment, WhatsApp reminders through Kirim SQ, self-enrolment;
**L3** the job competency matrix (LND-D-05 gives TRAIN-001 the ownership EMP-008 §2 left
orphaned between PERF-001 and TRAIN-001), competency proposals into EMP-008 that HC confirms,
the day-30/45/60 follow-up plan with an arrears list, and an onboarding checklist task that
closes itself from the training record (reusing ADR-0016, not a new flow); **L4** switching the
online modules on, with system-issued certificates and recertification. L4 is held by things
code cannot buy: disk capacity, a video backup policy separate from the daily database backup,
and the unanswered Cloudflare Tunnel video question. Third-party video hosting stays rejected
(owner, 2026-10-20).

Three owner questions are open and none of them blocks L1, since each has a recorded DRAFT
default: who may declare a training mandatory (default: Kepala HCM on a unit head's proposal);
whether YSQ must report teacher training hours to any outside body (default: no — a 15 December
2026 search found no official source requiring it of private schools, and the clear route is the
teacher's own account on Ruang GTK/PMM, so what gets built is a printable recap, not an export);
and whether an annual training-hours target exists (default: no figure in L1; the column is
provided and left empty so `training.md` D-16 is not violated).

## Decision sources

- `docs/architecture/adr/0014-sq-suite-ecosystem-structure.md` and
  `docs/product/struktur-sq-suite.md` (STRUKTUR-001) — terms, portals, the list
  of applications and their status.
- `docs/architecture/adr/0012-portal-organ-yayasan.md` and
  `docs/specs/ORGAN-IMPL-001-portal-organ.md` — Portal Organ.
- `docs/operations/project-status-2026-09-23.md` — Foundation closure.
- `docs/operations/HUB-IMPL-018-production-acceptance-2026-09-25.md` — Directory
  runtime and production acceptance.
- `docs/specs/HUB-IMPL-019-native-akun-sq-experience.md` — native Akun SQ
  account boundary.
- `docs/product/admin-center-foundation.md` — platform administration and Go 5C
  boundary.
- `docs/architecture/adr/0007-hcis-authored-organization-directory.md` — HCIS
  ownership of workforce organization.
- `docs/architecture/adr/0011-kirim-sq-shared-whatsapp-capability.md` — Kirim SQ
  as a shared WhatsApp capability with a replaceable engine (ACCEPTED).
- `docs/product/kirim-sq-module-design.md` — KIRIM-001 design.
- `docs/product/rapat-sq-module-design.md` — RAPAT-001 design
  (DRAFT/DISCOVERY; owner decisions in §2, open questions in §11).
- `docs/product/foundation-prd.md` — Directory operational TBDs and Foundation
  boundaries.
- `docs/product/kartu-nfc-design.md` — KARTU-001 plan for NFC employee and
  student cards (direction ACCEPTED by the owner 2026-12-23; details DRAFT).
- `docs/product/benchmark-microsoft-2026-12.md` — Microsoft Dynamics 365 and
  Microsoft Cloud for Nonprofit benchmark, with what has landed and what is parked.
