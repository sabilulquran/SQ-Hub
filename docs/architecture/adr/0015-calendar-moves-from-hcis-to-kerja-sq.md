# ADR-0015: Kalender dan Pengagendaan Kegiatan Pindah dari HCIS ke Kerja SQ

**Status:** ACCEPTED by the Product Owner on 2026-12-04, **amended the same day** with D9 (connector audit and HCIS cleanup), at the owner's request. The owner was shown the coupling found in CAL-001 and the cheaper alternative (Kerja SQ displays, HCIS keeps ownership) and chose the full move. Items marked `DRAFT` are agent defaults awaiting confirmation, not owner decisions.
**Date:** 2026-12-04
**Specification:** KERJA-001 (`docs/product/kerja-sq-module-design.md`) §9 R4 and §14 nomor 17. The move needs its own `KERJA-IMPL-004`; this ADR does not authorize implementation.
**Related:** ADR-0001 (platform boundary), ADR-0007 (Organization Directory), ADR-0011 (module inside the Hub process), ADR-0014 D6 (where an application runs); HCIS CAL-001 (`docs/domain/meeting-calendar.md`), TRAIN-001, TRIP-001, LEAVE-001/002, ATT-015, ORG-012

## Context

On 2026-12-04 the Product Owner decided that the calendar and the scheduling of activities move out of HCIS into Kerja SQ, after R3.

The capability is not a plan. HCIS **CAL-001** was accepted on 2026-11-02 and Paket 1 has been running since that day: migration `0117_meeting_calendar.sql`, `apps/api/src/modules/meetings/` (about 2,260 lines across `domain.ts`, `routes.ts`, `runner.ts`, `service.ts`, `whatsapp.ts`), the `/app/calendar` screens, and the contract in `docs/api/meeting-calendar.openapi.yaml`.

What it does is wider than a calendar. CAL-001 §6 is an availability rule: it refuses a meeting invitation when any participant is already committed. It reads **six** sources, five of which belong to other HCIS specifications:

| Source | Table or view | Effect |
| --- | --- | --- |
| Other meetings | `meetings`, `meeting_participants` | BLOCK `MEETING_OVERLAP` |
| Training (TRAIN-001) | view `training_employee_busy` | BLOCK `IN_TRAINING` |
| Leave (LEAVE-001) | `leave_requests` | BLOCK when `approved`, WARN when `in_review` |
| Business trips (TRIP-001) | `business_trip_requests` | BLOCK when `APPROVED`/`ISSUED`, WARN when `IN_REVIEW` |
| Field assignment (ATT-015) | `attendance_work_arrangement_requests` | WARN `ON_FIELD_ASSIGNMENT` |
| Working calendar (LEAVE-002) | `leave_calendar_*` | WARN `NON_WORKING_DAY` |

TRAIN-001 reads back the other way: it checks `meeting_participants` when scheduling a training session.

Correctness today rests on three things that live inside one PostgreSQL database and one transaction (CAL-001 §6.1):

1. every involved `employees` row is locked `FOR UPDATE`, ordered by `id`, before availability is computed;
2. `meeting_participants` carries `EXCLUDE USING gist (employee_id WITH =, busy WITH &&) WHERE (blocks_time)`, so the database itself refuses a second overlapping booking;
3. meetings and training sessions take the same `employees` locks, so the two features cannot both succeed for one person at one time.

Acceptance criterion CAL-001-F states the guarantee plainly: two simultaneous invitations for the same participant at the same hour, exactly one succeeds, proven against a real PostgreSQL.

Kerja SQ runs in the SQ Hub process against the SQ Hub database (ADR-0011, ADR-0014 D6). HCIS is a separate application with its own database. None of the three mechanisms above survives a move across that boundary: there is no cross-database `FOR UPDATE`, and an exclusion constraint cannot see rows it does not store. The five CAL-001 tables also carry foreign keys into `employees(id)` and `accounts(id)`, which Kerja SQ does not have and must not create — KERJA-001 §7.3 forbids a people table, and ADR-0007 makes the Organization Directory the only read model for people.

This is the whole of the problem: the capability is cheap to move and its correctness is not.

## Decision

### D1 Kerja SQ becomes the owner

Kerja SQ owns meetings and scheduled activities: the entity, its participants, its history, its reminders, and its screens. HCIS stops owning them. This supersedes the CAL-001 statement that meetings belong to HCIS, and it narrows ADR-0014 D4 for HCIS by one face.

The move happens as **R4**, after R3. It is not part of R2, R2.1, or R3.

### D2 The availability rule moves with it, and HCIS keeps the facts it owns

Kerja SQ computes availability. HCIS keeps leave, trips, field assignments, training, and the working calendar; it does not give up any of them, and Kerja SQ never writes to them.

### D3 Availability crosses the boundary by reservation, not by reading a copy

`DRAFT` — this is the agent's design, not an owner decision.

A cached or pushed projection of "who is busy" is rejected: it is stale by construction, and a stale answer here means two meetings booked for one person, which is the single thing CAL-001 exists to prevent.

Instead HCIS exposes an internal, service-identity contract that does the lock, the check and a short hold inside one HCIS transaction:

- `POST /internal/v1/availability/reserve` — body: interval, employee ids, an idempotency key, and the caller's reservation id. HCIS locks those `employees` rows in id order, evaluates leave, trips, field assignment, training and the working calendar, and either returns the BLOCK/WARN details of CAL-001 §6 or records a hold that expires in 120 seconds (`DRAFT`).
- `POST /internal/v1/availability/reserve/:id/commit` and `.../release` — Kerja SQ commits the hold after its own write succeeds, or releases it.
- An expired hold stops blocking by itself, so a Kerja SQ crash cannot wedge somebody's calendar.

Kerja SQ keeps its own exclusion constraint for meeting-versus-meeting overlap, which is wholly inside its tables and loses nothing. The hold covers only the five HCIS-owned sources.

TRAIN-001's reverse check becomes a read of the same contract in the other direction: HCIS asks Kerja SQ `GET /internal/v1/kerja/kesibukan?employee=…&from=…&to=…` before scheduling a session. Both directions need a dedicated service identity (AGENTS.md §5); neither reuses a human credential.

### D4 Identity references change shape

The five tables move with `employee_id uuid REFERENCES employees(id)` replaced by `hcis:employee:<uuid>` text references resolved through the Organization Directory, as every other `kerja_` table already does. `created_by_account_id` and `cancelled_by_account_id` become actor strings in the same form Kerja SQ uses for `dibuat_oleh`.

Tables are renamed to the module prefix: `kerja_agenda`, `kerja_agenda_peserta`, `kerja_agenda_riwayat`, `kerja_agenda_pengingat`, `kerja_agenda_kiriman` (`DRAFT`: names).

### D5 What does not move

- **Leave, trips, field assignment, training, working calendar** stay in HCIS (D2).
- **Kepanitiaan (ORG-012)** stays in HCIS. Its only tie to the calendar is the "Undang seluruh panitia" button that fills the participant list; in Kerja SQ that becomes a read of the ORG-012 contract. Kerja SQ rooms (`kerja_ruang`) are not kepanitiaan and the two are not merged by this ADR.
- **The employee's own leave and trips shown on `/me/calendar`** stay HCIS data; Kerja SQ displays them through the same read contract and stores none of them.
- **WhatsApp delivery** already goes through Kirim SQ (ADR-0011) and is unaffected.

### D6 Rapat SQ

KERJA-001 §10.3 gives Rapat SQ the decisions taken in a meeting and Kerja SQ their execution. This ADR adds the meeting's **scheduling** to Kerja SQ. If Rapat SQ is later built, it reads the agenda from Kerja SQ; it does not take ownership back without a superseding ADR.

### D7 Migration is a cutover, not a dual write

AGENTS.md §6 forbids dual-write masters, and it applies here. One release: HCIS meetings become read-only, data is copied, Kerja SQ takes over, HCIS screens redirect. Reminders in flight (`meeting_reminders` with `fired_at IS NULL`) move with their rows so nobody loses a reminder or gets two.

Rollback: HCIS tables are kept, not dropped, for 14 days after cutover, matching the legacy-credential retention pattern in AGENTS.md §5. Dropping them is a separate migration after the owner accepts the cutover.

### D8 This ADR does not authorize implementation

`KERJA-IMPL-004` must be written and accepted first. Because the contract in D3 grants one application a lock inside another's database transaction, that specification goes through one round of independent review before merge, like R2.1.

### D9 HCIS is cleaned up afterwards, and only after every connector is checked

Added 2026-12-04 at the owner's request: once the agenda runs in Kerja SQ, what is left behind in HCIS is removed rather than kept dormant. The order matters, because an audit of the HCIS tree on 2026-12-04 found that the meetings module is **not** self-contained.

**Step 1 — the connector audit, before anything is removed.** The audit below is the state on 2026-12-04 and is re-run at cutover, because HCIS keeps changing.

| Connector | What it touches | What it needs |
| --- | --- | --- |
| `auth/activation-invitation.ts`, `auth/admin-account-activation-routes.ts` | import `modules/meetings/whatsapp.js` | **Account activation sends WhatsApp through the meetings module.** Deleting that module breaks signing in, not the calendar |
| `reminders/engine.ts` (NOTIF-003) | imports `meetings/whatsapp.js` and `retryDelayMs` from `meetings/domain.js`; runs behind the same `MEETING_RUNNER_ENABLED` switch | The whole reminder engine stops with the meetings module |
| `committees/routes.ts` (ORG-012) | imports `normalizeWhatsAppNumber`; serves `/me/committees/meeting-groups` | Endpoint moves or is retired with its screen |
| `training/routes.ts`, `training/domain.ts` (TRAIN-001) | reads `meeting_participants`; `BlockReason` includes `MEETING_OVERLAP` | Becomes a read of the Kerja SQ contract (D3). It already guards with `to_regclass`, so it degrades rather than crashes |
| `attendance/work-arrangement-routes.ts` (ATT-015 D-08) | reads `meeting_participants` for warnings | Same contract |
| `app.ts` | `registerMeetingRoutes`, `registerMeetingRunner` | Removed last |
| `apps/web/src/layouts/AppShell.tsx` | menu **Kalender** → `/app/calendar` | Redirects to Kerja SQ, then goes |

**Step 2 — extract the shared pieces first.** `meetings/whatsapp.ts` is HCIS's WhatsApp adapter, not a calendar file; it only lives there for historical reasons. It moves to a module of its own, with `retryDelayMs`, and `MEETING_RUNNER_ENABLED` is renamed to something the reminder engine can own. This lands **before** cutover and is independently useful.

**Step 3 — remove, in this order**: web screens and the menu; routes and runner in `app.ts`; the module's remaining files; the OpenAPI contract. `/app/calendar` redirects to Kerja SQ for one release before it answers 404.

**Step 4 — drop the five tables**, not before 14 days after cutover and not before the owner accepts it (D7). Backup first, per the owner's release rules.

**Step 5 — documents**: CAL-001 marked superseded, the HCIS capability map, TRAIN-001 §7.3, `feature-parity.yaml`, and STRUKTUR-001 §5 if the face list changes.

A step that the audit shows is still referenced does not proceed. The cleanup is finished when no HCIS file imports `modules/meetings/` and no HCIS query names a `meeting_*` table.

## Consequences

**What gets better.** One calendar instead of two. Agenda sits beside the cards and deadlines it produces, so an activity and its follow-up live in one place. Kerja SQ gains a scheduling face it was going to need for R3's check-ins anyway.

**What gets worse, and it is not small.** A guarantee that a database constraint enforces today becomes a guarantee that a network contract enforces. CAL-001-F — two simultaneous invitations, exactly one succeeds — has to be proven again across two services, and the failure mode when the contract is unreachable has to be chosen deliberately: Kerja SQ fails closed and refuses to book (`DRAFT`), matching the fail-closed rule in AGENTS.md §5, rather than booking and reconciling later.

**New runtime coupling.** Creating a meeting in Kerja SQ now depends on HCIS being up. Today it does not. This is the cost the owner accepted.

**Mi8.** No new process; Kerja SQ already runs inside the Hub (ADR-0011). The added memory is the agenda tables and the reservation bookkeeping, measured against the R2 baseline before the flag is turned on, like every other Kerja SQ gate.

**The cleanup is part of the work, not a tidy-up afterwards.** D9 makes it a planned step with its own order. The audit already paid for itself: it found that account activation and the NOTIF-003 reminder engine both reach into the meetings module for WhatsApp, so a cleanup done by instinct would have broken signing in.

**Documents to update at cutover.** CAL-001 marked superseded, STRUKTUR-001 §5 if the face list changes, TRAIN-001 §7.3 for the reversed read, and the HCIS capability map.

## Alternatives considered

**Kerja SQ displays, HCIS keeps ownership.** Kerja SQ's R2 calendar also draws meetings read from HCIS. The owner sees one calendar; the availability rule stays where its six sources are; no data migrates and no guarantee weakens. This was the recommendation put to the owner on 2026-12-04 and was not chosen.

**Move to Rapat SQ instead.** Consistent with KERJA-001 §10.3, but Rapat SQ does not exist and is not scheduled, so the calendar would stay in HCIS indefinitely.

**Push a busy projection to the Hub, like the Organization Directory.** Cheapest to build and the one that looks most like what the platform already does. Rejected: the Organization Directory tolerates staleness because a slightly old unit name harms nobody, while a slightly old busy list double-books a person. ADR-0007's last-known-good projection is the wrong shape for a correctness check.
