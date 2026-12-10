# ADR-0016: Checklist Bertemplat — Satu Bentuk Data, Dua Aplikasi

**Status:** ACCEPTED 2026-12-10. The implementing agent took this decision under the owner's standing instruction of 2026-10-26/27 to decide architecture without waiting and report afterwards. Items marked `DRAFT` (§Asumsi) are defaults the owner has not confirmed.
**Date:** 2026-12-10
**Specifications:** HCIS **EMP-014** (`hcisysq` `docs/domain/onboarding-exit-checklist.md`) · Kerja SQ **KERJA-IMPL-005** (`docs/specs/KERJA-IMPL-005-paket-tugas-berperan.md`)
**Related:** ADR-0007 (Organization Directory), ADR-0011 (Kirim SQ), ADR-0014 D6 (where an application runs), KERJA-IMPL-002 §6 (cetakan), KIRIM-IMPL-003, HCIS EMP-005/006/010 (employment actions), HCIS ASSET-001 and Aset SQ ASQ-004 (person custody read)
**Benchmark:** Task management in Dynamics 365 Human Resources — task library → checklist template per situation → tasks instantiated when an event happens, due dates relative to a reference date. Only the data pattern is copied; no Microsoft product or integration is added.

## Context

Two gaps from the 2026-12-10 benchmark turned out to need the same machine:

- **HCIS**: onboarding and exit clearance. Nothing tells HC, IT, the new employee's manager and the employee what must happen around a start date or a last day.
- **Kerja SQ**: packaged tasks for recurring activities, so a committee does not retype fifteen cards every term.

What the two repositories already have decides the shape:

| Fact | Where |
| --- | --- |
| No shared package in either repository; `SQ-Hub` AGENTS.md §7 forbids one "before a real consumer **and** an accepted distribution strategy". There is no internal npm registry, submodule, or vendoring convention. | both `package.json` workspaces are `apps/*` only |
| Two databases, two Mi8 release paths (HCIS bundle, Hub bundle), two CI pipelines. | OPS-MI8-REL-001, `ci.yml`, `pr-validation.yml` |
| HCIS holds sensitive personal data and must run its own program and database; Kerja SQ runs in the Hub process only as a recorded compromise for small, non-sensitive data. | ADR-0014 D6 |
| Kerja SQ R2 already has the template half: `kerja_cetakan` with up to 20 cards, day offsets from a "tanggal jalan", default assignees, a run table with an idempotency key. Merged (#264, #265), not yet released. | KERJA-IMPL-002 §6, migration `0032_kerja_cetakan.sql` |
| HCIS employment actions (HIRE, TERMINATION, TRANSFER, PROMOTION, DEMOTION) are recorded in one transaction with no hook or outbox; production rollout mode is `OFF`. | HCIS EMP-005 Package 1 |
| HCIS already sends WhatsApp through Kirim SQ (`meetings/whatsapp.ts`, KIRIM-IMPL-003 loopback, allowlist guard). Kerja SQ does not, and the Organization Directory carries no phone numbers (HUB-IMPL-018). | ADR-0015 D9, KERJA-IMPL-002 §7 |
| Both applications already name people and seats with the Organization Directory identifiers `hcis:employee:<uuid>`, `hcis:org-position:<uuid>`, `hcis:org-node:<uuid>`. | HCIS `organization-directory/producer.ts`, Kerja `kerja_*` tables |

## Decision

### D1 Same data shape in two places — not a shared package, not a service

Each application keeps its own tables, code and release. What must be equal is the **shape of the data and the rules**, not the code:

- One pure rules file (assignment resolution, relative due date, due state) is kept **byte-identical** in both repositories: HCIS `apps/api/src/modules/checklists/engine.ts`, Kerja SQ `apps/api/src/modules/kerja/checklist-engine.ts`.
- One vector file, `checklist-conformance.v1.json`, is copied into both repositories and run by both test suites. A change to the rules changes both copies and the vectors in the same week.

Rejected:

- **Shared package.** No distribution path exists, and building one (registry, versioning, two lockfiles, two Mi8 bundles) costs more than the 150 lines it would share.
- **Kerja SQ as the engine, HCIS calling it.** It would put onboarding and exit records of named employees into the Hub database, which ADR-0014 D6 keeps for non-sensitive data, and recording an employment action in HCIS would start depending on the Hub being up.
- **HCIS as the engine, Kerja SQ calling it.** Kerja SQ's paket tugas would stop working whenever HCIS is down, for data HCIS does not own.

### D2 The shape

| Concept | Fields every implementation carries | HCIS (EMP-014) | Kerja SQ (KERJA-IMPL-005) |
| --- | --- | --- | --- |
| **Pustaka tugas** — reusable task | title, description, estimated minutes, link, usual assignment rule | `checklist_library_tasks` | Not a table. The room's own cards play this role through "Jadikan paket tugas" (KERJA-IMPL-002 §6.4) |
| **Template** — ordered tasks for one situation | name, purpose/trigger, ordered items | `checklist_templates` | `kerja_cetakan` (`jadwal` NULL = paket tugas) |
| **Template item** | sequence, title, description, estimate, link, `offset_days`, `assignment_kind`, `assignment_ref` | `checklist_template_tasks` (+ `library_task_id` provenance) | `kerja_cetakan_kartu` (+ `penugasan_jenis`, `penugasan_ref`) |
| **Run** — one event | template, subject, anchor date, owner, status | `checklist_runs` (one per employment action and template) | `kerja_cetakan_jalan` (+ `tanggal_acuan`, `subjek`) |
| **Instantiated task** — the live copy | sequence, copied content, resolved assignee, fallback reason, due date, status, history | `checklist_run_tasks` + `checklist_task_events` | `kerja_kartu` + `kerja_riwayat`. The card **is** the task; no parallel task table, which would be a second task path in Kerja SQ |

A template item is **copied** into the run when the run starts, and a library task is copied into a template when it is added (the Dynamics pattern). Editing a template never rewrites tasks already running.

### D3 Assignment

`assignment_kind` takes the same five values in both databases:

| Value | `assignment_ref` | Resolves to |
| --- | --- | --- |
| `PERSON` | `hcis:employee:<uuid>` | that person |
| `POSITION` | `hcis:org-position:<uuid>` | whoever holds the seat on the anchor date |
| `UNIT` | `hcis:org-node:<uuid>` | the person holding the unit's leading seat |
| `SUBJECT_MANAGER` | — | the direct manager of the person the checklist is about |
| `SUBJECT` | — | the person the checklist is about |

A task always resolves to **one accountable person**. When the rule names nobody usable (vacant seat, no manager, person no longer active, not a member of the Kerja SQ room), the task falls to the **checklist owner** and the reason is stored (`POSITION_VACANT`, `NO_MANAGER`, …). It never hangs without an owner:

- HCIS: the owner is the HC officer who recorded the employment action. If that account has no employee record, the task waits on the HC worklist, which is the owner of last resort.
- Kerja SQ: the owner of a run started with the button is the person who pressed it. A scheduled run has no person, so a task that falls back is born without an assignee and lands on the room's "yatim" list, which belongs to the room's penanggung jawab (KERJA-IMPL-001 §5.6, widened by KERJA-IMPL-005 §5 to include cards born without anyone).

Organization facts come from each application's own source: HCIS reads its tables (ORG-004 seats and the `LEADER` binding, `employees.direct_manager_employee_id`), Kerja SQ reads the Organization Directory (positions, parent positions, primary seat). No new registry of people is created.

### D4 Relative due dates

Every item stores `offset_days` from an anchor date, never a fixed date. The real date is computed when the run starts and stored on the task. Anchors:

- HCIS onboarding: the employment action's effective date (first working day).
- HCIS exit: the termination's last day.
- HCIS handover: the transfer, promotion or demotion's effective date.
- Kerja SQ: the `tanggal acuan` chosen when the paket is run (the activity date); defaults to today, as before.

### D5 Order, not a dependency graph

Items carry a sequence. Neither application builds dependencies between tasks.

### D6 Notifications go through Kirim SQ, where a phone number exists

- **HCIS** sends WhatsApp through its existing Kirim SQ adapter for a task **due today** and a task **overdue**, with a direct link to the task. It reaches every active employee with a phone number in HCIS, whether or not they have an HCIS account, because only five of 97 employees have one today. An account holder also gets the in-app notification.
- **Kerja SQ** keeps its in-app H−1 reminders (KERJA-IMPL-001 §6.4) for cards born from a paket. Kerja SQ WhatsApp stays where KERJA-IMPL-002 §7 put it; it is not built here, because the Organization Directory has no phone numbers.

### D7 Triggers

- **HCIS**: the recorded employment action is the only trigger. HIRE starts onboarding, TERMINATION starts exit clearance, TRANSFER/PROMOTION/DEMOTION start handover. A REVERSAL cancels the open tasks of the run it undoes. There is no "start a checklist by hand" in HCIS: that would be a second path beside the employment action. While the employment rollout is `OFF`, nothing starts.
- **Kerja SQ**: the existing "Jalankan" button and schedule, now with a chosen anchor date and an optional subject person.

### D8 Exit clearance reads other applications only where a contract exists

- Assets: the exit task "Aset dikembalikan" checks Aset SQ through the existing ASQ-004 person-custody read. `CLEAR` closes the task; `OUTSTANDING` keeps it open with the count. With the integration off, it is a manual task.
- Akun SQ: no contract lets HCIS end an Akun SQ identity, and building one touches authentication. The task stays manual and points HC to Admin SQ's offboarding.

## Asumsi (DRAFT, not owner decisions)

| ID | Default taken | Why |
| --- | --- | --- |
| A-01 | Offsets count **calendar days**, not working days | Working calendars differ per unit; calendar days are predictable and match KERJA-IMPL-002 §6.2 |
| A-02 | Seeded template contents (EMP-014 §6) | No document lists them; drafted for a foundation running schools |
| A-03 | `UNIT` means the unit's leader, not "anyone in the unit". HCIS reads the ORG-004 `LEADER` binding; Kerja SQ infers the leading seat from the seat tree, because the Directory does not publish it yet, so the two can differ until it does (KERJA-IMPL-005 §3) | One accountable person per task (D3); a group inbox has no one to remind |
| A-04 | Several incumbents of one seat: the smallest identifier wins | Deterministic in both applications |
| A-05 | HCIS manager = `employees.direct_manager_employee_id`, then the parent seat; Kerja SQ = the parent seat (climbing past vacant seats) | Each uses its own source; the meaning "atasan langsung" is the same |
| A-06 | WhatsApp on the due date at 07:00 WIB, then once overdue at H+1 and every 7 days while open; the owner is told once at H+1 | Enough to be seen, not enough to be muted |
| A-07 | HIRE without a staff type uses the staf (kependidikan) onboarding | Most hires without a type are staff |
| A-08 | A changed anchor (reversed and re-recorded action) cancels the old run and starts a new one; dates are never silently recomputed | Same rule as ORG snapshot-on-submit: running work is not rewritten |

## Consequences

**Better.** One vocabulary across HCIS and Kerja SQ; the same identifiers; a task never sits without someone to chase; nobody waits for HCIS accounts to be opened before a WhatsApp reaches them.

**Worse.** Two implementations can drift. The byte-identical rules file and the shared vectors are the guard, and they only work if a change lands in both repositories. The two applications' data models are equal in shape, not in table names: HCIS names are English, Kerja SQ names are Indonesian, as each repository already does.

**Not done here.** A shared package; Kerja SQ WhatsApp; ending Akun SQ identities from HCIS; dependency graphs; attachments on library tasks (a link only); starting HCIS checklists outside employment actions.
