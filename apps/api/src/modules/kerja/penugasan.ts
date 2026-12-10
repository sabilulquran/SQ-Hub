import { z } from "zod";

import type { Peran } from "./access.js";
import type { AssignmentKind, OrgFacts } from "./checklist-engine.js";
import type { DirectoryView } from "./directory.js";

/**
 * KERJA-IMPL-005 §3 (ADR-0016 D3): role rules on a baku card. PERSON stays in
 * `kerja_cetakan_kartu_orang`; the other four kinds live in `penugasan_jenis`/`penugasan_ref`.
 */
export const PERAN_JENIS = ["POSITION", "UNIT", "SUBJECT_MANAGER", "SUBJECT"] as const satisfies readonly AssignmentKind[];
export type PeranJenis = (typeof PERAN_JENIS)[number];

export const penugasanSchema = z.discriminatedUnion("jenis", [
  z.object({ jenis: z.literal("POSITION"), ref: z.string().regex(/^hcis:org-position:[0-9a-f-]{36}$/) }).strict(),
  z.object({ jenis: z.literal("UNIT"), ref: z.string().regex(/^hcis:org-node:[0-9a-f-]{36}$/) }).strict(),
  z.object({ jenis: z.literal("SUBJECT_MANAGER") }).strict(),
  z.object({ jenis: z.literal("SUBJECT") }).strict(),
]);
export type Penugasan = z.infer<typeof penugasanSchema>;

export const PERAN_LABEL: Record<PeranJenis, string> = {
  POSITION: "Pemegang jabatan",
  UNIT: "Pimpinan unit",
  SUBJECT_MANAGER: "Atasan langsung orang yang bersangkutan",
  SUBJECT: "Orang yang bersangkutan",
};

/** Why a card went to the owner (or the yatim list), as the history and the screen show it. */
export const ALASAN_LABEL: Record<string, string> = {
  PERSON_INACTIVE: "orangnya tidak aktif",
  POSITION_VACANT: "jabatannya kosong",
  UNIT_WITHOUT_LEADER: "unitnya tidak punya pimpinan",
  NO_MANAGER: "atasannya tidak tercatat",
  NO_SUBJECT: "tidak ada orang yang bersangkutan",
  NOT_ELIGIBLE: "orangnya bukan anggota ruang",
  RULE_INVALID: "aturan penugasannya tidak sah",
};

export function storedPenugasan(jenis: string | null, ref: string | null): Penugasan | null {
  if (!jenis) return null;
  const parsed = penugasanSchema.safeParse(jenis === "POSITION" || jenis === "UNIT" ? { jenis, ref } : { jenis });
  return parsed.success ? parsed.data : null;
}

/**
 * Organization facts from the Directory (ADR-0016 D3, A-03–A-05). Kerja SQ has no people table
 * (KERJA-001 §7.3) and never reads HCIS: seats, units and the parent-seat chain are all it uses.
 * Eligibility is room membership with a working role (pj, anggota), as for any card assignee.
 */
export function kerjaOrgFacts(view: DirectoryView, members: Map<string, Peran>): OrgFacts {
  const holders = new Map<string, string[]>();
  for (const person of view.people.values()) {
    if (!person.aktif) continue;
    for (const seat of person.posisiIds) {
      const list = holders.get(seat) ?? [];
      list.push(person.id);
      holders.set(seat, list);
    }
  }
  const incumbentsOf = (positionId: string): string[] => (view.positions.get(positionId)?.aktif ? [...(holders.get(positionId) ?? [])].sort() : []);
  return {
    isActive: (personId) => view.people.get(personId)?.aktif === true,
    incumbentsOf,
    // A unit's leading seat: an active seat of that unit whose parent seat is outside it (or none).
    leadersOf: (unitId) => [...view.positions.values()]
      .filter((seat) => seat.aktif && seat.unitId === unitId && (!seat.indukId || view.positions.get(seat.indukId)?.unitId !== unitId))
      .flatMap((seat) => incumbentsOf(seat.id)),
    // A-05: the holder of the parent of the person's primary seat, climbing past vacant seats.
    managerOf: (personId) => {
      const person = view.people.get(personId);
      const start = person?.posisiUtamaId ?? [...(person?.posisiIds ?? [])].sort()[0] ?? null;
      const seen = new Set<string>();
      let current = start ? view.positions.get(start)?.indukId ?? null : null;
      while (current && !seen.has(current)) {
        seen.add(current);
        const found = incumbentsOf(current).filter((id) => id !== personId);
        if (found.length > 0) return found[0]!;
        current = view.positions.get(current)?.indukId ?? null;
      }
      return null;
    },
    isEligible: (personId) => {
      const role = members.get(personId);
      return role === "pj" || role === "anggota";
    },
  };
}

/** The name shown next to a role rule in the editor; `tersedia` false when its seat or unit is gone. */
export function describePenugasan(view: DirectoryView | null, penugasan: Penugasan) {
  if (penugasan.jenis === "POSITION") {
    const seat = view?.positions.get(penugasan.ref);
    return { ...penugasan, label: PERAN_LABEL.POSITION, nama: seat?.nama ?? "Jabatan tidak dikenal", tersedia: seat?.aktif === true };
  }
  if (penugasan.jenis === "UNIT") {
    const unit = view?.units.get(penugasan.ref);
    return { ...penugasan, label: PERAN_LABEL.UNIT, nama: unit?.nama ?? "Unit tidak dikenal", tersedia: unit?.aktif === true };
  }
  return { ...penugasan, label: PERAN_LABEL[penugasan.jenis], nama: PERAN_LABEL[penugasan.jenis], tersedia: true };
}
