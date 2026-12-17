# ADR-0018: Pelatihan dan Pengembangan Pegawai Pindah dari HCIS ke Aplikasinya Sendiri

**Status:** ACCEPTED by the Product Owner on 2026-12-15. The owner was shown the full weighing of three options — keep it a module in HCIS, give the module its own address while the process stays shared, or extract it into its own application — together with the measured cost of each, and chose extraction. Items marked `DRAFT` are agent defaults awaiting confirmation, not owner decisions.
**Date:** 2026-12-15
**Specification:** LND-001 ([`docs/product/learning-development-sq-suite.md`](../../product/learning-development-sq-suite.md)) §3 and §8. The move needs its own implementation specification in the new repository; this ADR does not authorize implementation.
**Supersedes:** the Product Owner decision of 2026-10-20 nomor 1 (`hcisysq/docs/domain/training-lms-discovery.md` §3), which placed TRAIN-001 inside HCIS, and LND-D-01 as published on 2026-12-15, which re-tested that decision and upheld it.
**Related:** ADR-0001 (platform boundary), ADR-0002 (`ObjectStorage` port), ADR-0007 (Organization Directory), ADR-0014 D4/D6/D9 (faces, placement, names), **ADR-0015** (the calendar leaving HCIS — the precedent this ADR follows), ADR-0016 (templated checklists); HCIS TRAIN-001, CAL-001, EMP-008, EMP-014, ORG-004, PERF-001, RPT.

## Context

LND-001 was written on 2026-12-15 and reached the opposite conclusion: L&D stays a module in HCIS. The owner asked for the fundamentals to be laid out again — stay in HCIS, or an application of its own with its own subdomain — and after the weighing chose the application. This ADR records that decision and, more importantly, what it costs and in what order it is paid.

Three facts were measured for the weighing, and they shape the plan more than the argument did.

### 1. The module is real code

| | |
| --- | --- |
| Tables | **18** (`training_programs` … `training_quiz_extra_attempts`) |
| API source | ±4.675 lines across `domain.ts`, `evaluation-domain.ts`, `evaluation-routes.ts`, `online-domain.ts`, `online-routes.ts`, `routes.ts`, `shared.ts` |
| Web | 2 pages (`AdminTrainingPage`, `EmployeeTrainingPage`), 6 components, 2 component test files |
| Migrations | `0118_training_records.sql`, `0119_training_permissions.sql`, `0155_training_evaluation.sql`, `0158_training_online_modules.sql` |
| Contracts | `training.openapi.yaml`, `training-evaluation.openapi.yaml`, `training-online.openapi.yaml` |

### 2. The module has no data

Measured against the production database `sqcore_hcis` on 2026-12-15:

> All 18 tables hold **0 rows**, except `training_instruments` with **1**.

This is the single most important fact in this ADR. TRAIN-001 was built in November and never used. There is nothing to migrate, no cutover window to survive, no reconciliation, and no retention period to wait out. The schema is created fresh in the new database and the HCIS tables are dropped; the one seeded instrument is re-seeded, not moved.

It also fixes the timing. Stage L1 of LND-001 is what will create the first real programmes and the first training records. **Extraction is cheap today and expensive the day after L1 goes live.** If the move is going to happen, it happens first.

### 3. The coupling is narrow, and part of it is leaving anyway

A connector audit of the HCIS repository, in the manner ADR-0015 D9 made standard, found every place outside the module that touches it:

| HCIS file | How it touches training | What happens |
| --- | --- | --- |
| `app.ts` | `registerTrainingRoutes` | Removed last |
| `modules/meetings/domain.ts`, `modules/meetings/service.ts` | read the view `training_employee_busy` for CAL-001 time blocking | **This consumer is leaving HCIS anyway** under ADR-0015; it becomes a Kerja SQ → SQ Learning Center contract call, not an HCIS one |
| `modules/reports/routes.ts` (RPT) | HR report joins `training_records` to `employees` for yearly training hours per employee | Moves to the new application's own report (D6) |
| `apps/web/src/router.tsx`, 2 pages, 6 components, employee detail popup | screens | Removed after the new application serves them |

In the other direction the module reads, from inside HCIS: `employees` 22 times, `organizational_units` 4, `accounts` 3, plus `meeting_participants`, `leave_requests`, and `business_trip_requests` once each for the scheduling conflict check.

### 4. What this costs, stated plainly

The scheduling conflict guarantee of TRAIN-001 D-04 works today because a training session and a meeting lock the same `employees` rows `FOR UPDATE` in one transaction in one database (ADR-0015 §Context butir 3). Across a database boundary that mechanism does not exist. This is the same cost ADR-0015 recorded when the calendar left, and the owner accepted it there knowingly. It is accepted again here.

What is new is that after ADR-0015 and this ADR, the facts about whether a person is free live in **three** applications: HCIS (cuti, perjalanan dinas, penugasan lapangan, kalender kerja), Kerja SQ (agenda), and the new application (sesi pelatihan). Point-to-point contracts would mean six endpoints of three different shapes. D5 refuses that.

## Decision

### D1 Pelatihan dan pengembangan pegawai becomes an application of its own

The domain leaves HCIS: programmes, sessions, participants, attendance, evaluation, training records and hours, materials and online modules, and — as LND-001 §12 LND-D-05 already assigned it — the job competency matrix. HCIS stops owning them. This narrows ADR-0014 D4 for HCIS by one face and removes TRAIN from the HCIS module list in STRUKTUR-001 §5.3.

What does **not** leave HCIS: the employee master, education and qualifications (EMP-007), the competencies a person **holds** (EMP-008), performance (PERF-001), onboarding and exit checklists (EMP-014), leave, trips, field assignment, and the working calendar.

### D2 Name: **SQ Learning Center** (`DRAFT`)

Decided by the owner on 2026-12-17, after rejecting three proposals from this ADR — "Diklat SQ"
as dated, "Tumbuh SQ" as weak, "SQ Learning Center" after asking for and seeing the Arabic candidates. The
owner's reasons, in their words: plain, professional, easily recognised, and flexible enough to
hold several kinds of learning and staff-development programme. Subtitle: *Sabilul Qur'an Learning
& Development Center*. Address `learn.sabilulquran.or.id`, repository `sq-learning-center`,
database `sqcore_learning`.

ADR-0014 D9 makes names the owner's, so this decision stands. It departs from the house pattern in
two ways, and both are recorded here as accepted consequences rather than left for a later session
to "correct".

**1. It is the first application named `SQ <X>` rather than `<Nama> SQ`.** Today that prefix form
belongs only to ecosystem and platform things — SQ Suite, SQ Hub, and the retired SQ Core — while
every application takes the suffix: Aset SQ, Kirim SQ, Kerja SQ, Kesiswaan SQ. A reader who knows
the convention will first read "SQ Learning Center" as a platform service of the Hub rather than
an application that owns its own data. D9 already carries exceptions kept by decision (**HCIS**,
**Portal Organ**, **Al-Qur'an**); this becomes the fourth, and the first one in the prefix form.
D9 should be amended to say so, so the convention is not read as broken by accident.

**2. It is the first application named in English.** Every other application name is Indonesian.
This does not change what staff see inside the application: the menu and screens stay
**"Pelatihan"** (LND-A-04), because 74 of the 81 staff with accounts have never signed in to
anything and the launcher tile is the first word they meet.

**One boundary to watch.** "Learning" is the general word, and this application is staff-only. The
reservation in LND-D-13 still stands: a future student or guardian LMS is a separate application
under STRUKTUR-001 §9 and takes its own name. LND-001 §3.5 and STRUKTUR-001 §5.3 both state the
boundary in text; with a general name, that text is now the only thing holding it.

Candidates this ADR proposed and the owner rejected, kept for the record:

| Candidate | Outcome |
| --- | --- |
| **Diklat SQ** | Rejected 2026-12-15: dated, Badan Diklat vocabulary; also names the event, not the purpose |
| **Tumbuh SQ** | Rejected 2026-12-15: weak |
| **SQ Learning Center** | Rejected 2026-12-17. *Itqan* (إتقان), mastery, from the hadith on work and as-Suyuti's *Al-Itqan fi 'Ulum al-Qur'an*; runner-up **Tarbiyah SQ** |
| Ta'lim · Daurah · Tadrib · Tanmiyah · Tatwir · Kafa'ah · Iqra' · Mahir · Nahdhah · Madrasah · Ma'had SQ | Considered and set aside; see the 2026-12-17 revision of this file in git history for the objection to each |
| **Belajar SQ** | Not proposed: reserved for a student LMS (LND-D-13) |

### D3 Placement: its own program and its own database

The ADR-0014 D6 default, for two reasons that each suffice: it holds personal data about employees (scores, certificates, evaluation responses), and it holds video. None of the three D6 exceptions applies — it is not a capability other applications call, it owns domain data and rules, and it is not small.

| Hal | Usulan | Status |
| --- | --- | --- |
| Alamat | `learn.sabilulquran.or.id` | `DRAFT`; DNS belum ada, ditambahkan pemilik akun Cloudflare yayasan |
| Repo | `sabilulquran/sq-learning-center` | `DRAFT` |
| Database | `sqcore_learning` (pola nama lama ADR-0014 D7) | `DRAFT` |
| Stack | ADR-0006: Fastify, React/Vite/Tailwind, PostgreSQL, migrasi SQL | Sama dengan aplikasi lain |
| Login staf | Client di realm `sq-staff` lewat Application Access Admin SQ | Pola aplikasi lain |

**Measured capacity, 2026-12-15, on the production host.** MemTotal ±3,8 GB; MemFree 82 MB; **MemAvailable ±1,37 GB**; swap 1,96 GB of 2,3 GB in use; `/data` 49 G with **14 G free**. Measured RSS of the Node processes already running is 26–85 MB each, not the 200–350 MB the capacity plan estimates for a web+API pair — that table marks itself an assumption, not a measurement. A new pair fits in available memory. The caveat is the swap: the host's working set already exceeds RAM, so a new process costs latency rather than a failure to start, and RSS understates the true footprint while 1,96 GB sits in swap. These three figures fill gaps that `docs/operations/sq-core-capacity-and-migration-plan.md` §2.3 records as unmeasured, and belong in that document.

### D4 Identity references change shape

Following ADR-0015 D4. `employee_id uuid REFERENCES employees(id)` becomes a `hcis:employee:<uuid>` text reference resolved through the Organization Directory; `organizational_units` references become `hcis:org-node:<uuid>`; `created_by_account_id` and similar become actor strings. The new application **never creates a people table** (ADR-0007).

Because the tables are empty (Context 2), this is a schema written once in the new repository, not a migration.

### D5 One kesibukan contract, implemented by every owner of busy facts

Not three bespoke APIs. The shape that ADR-0015 D3 introduced for Kerja SQ becomes the shape all three use:

```
GET /internal/v1/<app>/kesibukan?employee=hcis:employee:<uuid>&from=…&to=…
```

implemented by **HCIS** (cuti, perjalanan dinas, penugasan lapangan, kalender kerja), **Kerja SQ** (agenda), and **SQ Learning Center** (sesi pelatihan, replacing the view `training_employee_busy`). Whoever is scheduling asks the other two. Each direction uses a dedicated service identity (AGENTS.md §5); none reuses a human credential.

**Failure behaviour is fail-closed** (`DRAFT`, matching ADR-0015 D3 and the fail-closed rule in AGENTS.md §5): when a source cannot be reached, scheduling is refused rather than booked and reconciled later. The guarantee that a database constraint enforces today becomes a guarantee a network contract enforces, and it has to be proven again across services, as CAL-001-F was.

### D6 Contracts the new application needs

| # | Contract | Direction | Needed by | Note |
| --- | --- | --- | --- | --- |
| K1 | Pegawai, jabatan, unit | Directory → SQ Learning Center | E | Organization Directory already publishes this (ADR-0007); no new work expected |
| K2 | Atasan langsung | Directory → SQ Learning Center | L2 | **Not fully published today.** The EMP-014 handover already flagged that unit-leader positions differ between Hub and HCIS. This is real work, not a lookup |
| K3 | Kesibukan, both directions | mutual | E | D5 |
| K4 | Usulan kompetensi | SQ Learning Center → HCIS EMP-008 | L3 | Proposal only; HC confirms in HCIS. Never a direct write (LND-D-06) |
| K5 | Penyelesaian tugas checklist | SQ Learning Center → HCIS EMP-014 | L3 | Same shape as the Aset SQ clearance signal that closes "Kembalikan aset" |
| K6 | Riwayat pelatihan pegawai | SQ Learning Center → HCIS | E | So the HCIS employee profile keeps showing training. Read-only summary; the record itself never returns to HCIS |

K1, K3 and K6 are prerequisites of the extraction itself. K2, K4 and K5 arrive with the stage that needs them.

### D7 Wajah Laporan is mandatory

An application that holds foundation data must provide the Laporan face (ADR-0014 D4 rule 1, ADR-0009). Aggregates only — completion of mandatory training per unit, training hours per unit — never an individual's scores. Its row enters the STRUKTUR-001 §4 matrix: Portal Pegawai (Kelola by HC, Layanan mandiri for every employee), Portal Organ (Laporan). Not Portal Keluarga, not Portal Pelamar, not Publik.

### D8 Order: extraction is stage E, and it comes before L1

LND-001 staged the work L1–L4. A stage **E** is inserted before all of them.

| Stage | Isi |
| --- | --- |
| **E — Ekstraksi** | New repository, database, address, Keycloak client, Application Access entry, release script, backup entry; schema written fresh (D4); the module's behaviour moved as-is with no new features; K1, K3, K6; HCIS cleanup (D9) |
| L1–L4 | As in LND-001 §8, unchanged in content, now built in the new application |

E adds no feature a user can see. That is the point: it is paid once, while the price is zero rows.

### D9 Cleanup in HCIS is a planned step, in this order

The ADR-0015 D9 lesson — that an audit done by instinct broke account activation — applies here. The audit in Context 3 is the plan:

1. **Web first:** the two pages, six components, the router entry, the employee-detail popup, and the menu. `/app/training` redirects to the new application for one release, then answers 404.
2. **The RPT report** (`modules/reports/routes.ts`) moves to the new application's own report. It is the only HCIS reader that is not leaving anyway.
3. **The view `training_employee_busy`** is retired together with its CAL-001 consumer. If this ADR lands before ADR-0015's KERJA-IMPL-004, the meetings module reads K3 instead; if after, the consumer is already gone. Either order works, and neither is a prerequisite of the other.
4. **Routes in `app.ts`**, then the module's remaining files, then the three OpenAPI contracts.
5. **Drop the 18 tables.** Because they are empty, the 14-day wait ADR-0015 D7 required does not apply; a backup before the drop still does, per the owner's release rules.
6. **Documents:** TRAIN-001 and its three specifications marked superseded and pointing to the new repository, the HCIS capability map, `feature-parity.yaml`, STRUKTUR-001 §5.2 and §5.3, LND-001.

A step the audit shows is still referenced does not proceed. The cleanup is finished when no HCIS file imports `modules/training/` and no HCIS query names a `training_*` table or view.

### D10 What this does not decide

Learning for students or guardians. This ADR gives the staff domain its own application; it does not give that application a second audience. If that need appears it is decided on its own under STRUKTUR-001 §9, in the realm that owns those people, reusing the patterns — the instrument engine, the watch-credit rule — rather than the tables. LND-D-04 stands.

## Consequences

**What gets better.** The video workload leaves the application that also holds payroll: disk growth, the backup policy for large files, and the serving process are the new application's problem and can be sized for it, which is what made R4 awkward inside HCIS. HCIS loses 18 tables and ±4.675 lines. The domain gets its own address, its own release cadence, and a door that can later be widened without touching HCIS. And it is paid at the only moment it is nearly free.

**What gets worse, and it is not small.** The scheduling conflict guarantee moves from a database constraint to a network contract, and the busy facts are now spread across three applications instead of one. Creating a training session depends on HCIS and Kerja SQ being up; today it depends on nothing. Six contracts exist where none did, and two of them (K2 atasan langsung, K3 kesibukan) are genuine work rather than wiring. Stage L1 — the first thing in this whole programme that a human being benefits from — is delayed by the whole of stage E.

**One more process on a host already swapping.** 1,96 GB of 2,3 GB swap is in use. The new pair fits in MemAvailable, but it adds pressure to a host that is already over its RAM. The capacity measurements in D3 belong in the capacity plan, and the server move stays the real answer.

**The empty tables are the reason this is affordable, and that window closes.** If extraction slips past L1, it stops being a schema rewrite and becomes a data migration with a cutover, under the owner's release rules, for live employee records.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| **Keep it a module in HCIS** (LND-D-01 as published) | The analysis that recommended it is in LND-001 §3 and its facts are not disputed: one user group, one realm, training history that is employment data, five live links into HCIS. The owner chose extraction over it on 2026-12-15 after seeing the measured cost of both |
| **Keep the module, give it its own address** — `learn.` served by the existing HCIS processes, as `adms.` already is, and as Kirim SQ, Kerja SQ and Sekretariat SQ are served by the Hub processes (ADR-0011) | The cheapest option and the established pattern of this ecosystem: an address of its own, no new process, no contracts, no weakened guarantee. It gives the domain a front door but not an independent release, an independent backup policy, or a path to a second audience. Put to the owner on 2026-12-15 as the recommendation; not chosen |
| **Extract later, after L1 proves the domain is used** | Defensible on product grounds and the opposite of affordable on engineering grounds: L1 is exactly what fills the 18 empty tables. Extraction after L1 is a data migration; extraction now is not |
| **Run it inside the SQ Hub process** (ADR-0014 D6 reason 3, the Kerja SQ compromise) | Rejected by D6 itself: it holds personal data about employees, and video on the Hub process would put large-file serving next to Akun SQ and Admin SQ |
| **Push a busy projection to the Hub**, like the Organization Directory | Rejected for the same reason ADR-0015 rejected it: the Directory tolerates staleness because an old unit name harms nobody, while an old busy list double-books a person |
