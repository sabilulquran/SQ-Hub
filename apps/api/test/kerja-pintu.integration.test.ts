import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { statusPengaju } from "../src/modules/kerja/pintu.js";

/**
 * KERJA-IMPL-003 §12. The checks that do not need a database live here; the ones that exercise
 * the routes live in kerja.integration.test.ts beside the rest of the module's harness.
 */

describe("KERJA-IMPL-003 §6.2 — status untuk pengaju", () => {
  const base = { kolom_id: "k1", masuk_kolom_id: "k1", kategori: "akan", selesai_jenis: null as string | null };

  it("kartu yang masih di kolom masuk berstatus diajukan", () => {
    expect(statusPengaju(base)).toBe("diajukan");
  });

  it("mengikuti kategori kolom setelah kartu dipindahkan", () => {
    expect(statusPengaju({ ...base, kolom_id: "k2", kategori: "akan" })).toBe("diterima");
    expect(statusPengaju({ ...base, kolom_id: "k2", kategori: "dikerjakan" })).toBe("dikerjakan");
    expect(statusPengaju({ ...base, kolom_id: "k2", kategori: "selesai" })).toBe("selesai");
    expect(statusPengaju({ ...base, kolom_id: "k2", kategori: "batal" })).toBe("selesai");
  });

  /**
   * The plainest way to reject a request — open the card, close it with a reason, leave it where
   * it is — keeps the card in the intake column. Without the order in §6.2 the requester would
   * read "diajukan" beside a filled `selesai`: told their request is still waiting and already
   * rejected, in one response.
   */
  it("kartu yang ditutup tanpa dipindahkan berstatus selesai, bukan diajukan", () => {
    expect(statusPengaju({ ...base, selesai_jenis: "batal" })).toBe("selesai");
    expect(statusPengaju({ ...base, selesai_jenis: "tuntas" })).toBe("selesai");
  });

  /** D-13, keputusan owner 14 Desember 2026. */
  it("kartu ditunda berstatus ditunda, bukan diterima dan bukan selesai", () => {
    expect(statusPengaju({ ...base, selesai_jenis: "ditunda" })).toBe("ditunda");
    expect(statusPengaju({ ...base, kolom_id: "k2", kategori: "dikerjakan", selesai_jenis: "ditunda" })).toBe("ditunda");
  });

  it("kartu yang dikembalikan ke kolom masuk berstatus diajukan lagi", () => {
    expect(statusPengaju({ ...base, kolom_id: "k1", kategori: "dikerjakan" })).toBe("diajukan");
  });
});

/**
 * §10 nomor 3. D-1's whole argument is that the requester response is built by its own SELECT,
 * never by filtering a member response. The cheapest way to keep that true after the author
 * forgets is to read the file: an import from the member card serialisers is the pull that would
 * undo it, and it costs nothing to catch on the day it is written.
 */
describe("KERJA-IMPL-003 §10 nomor 3 — pintu.ts berdiri sendiri", () => {
  // Comments in that file name these very symbols to explain why they are absent, so the check
  // reads the code with the prose stripped out.
  const source = readFileSync(fileURLToPath(new URL("../src/modules/kerja/pintu.ts", import.meta.url)), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

  it("tidak mengimpor serialisasi kartu anggota", () => {
    expect(source).not.toMatch(/from "\.\/papan\.js"/);
    expect(source).not.toMatch(/from "\.\/kartu\.js"/);
  });

  it("tidak memakai pemeriksa akses ruang", () => {
    expect(source).not.toContain("requireRoom");
    expect(source).not.toContain("requireVia");
  });

  /** personRef returns {id, nama, aktif}; the requester must never receive a person_id (§6.1). */
  it("tidak memakai personRef", () => {
    expect(source).not.toContain("personRef");
  });

  it("memakai jalur penyucian pengaju, bukan jalur tampilan biasa", () => {
    expect(source).toContain("sanitizeForPengaju");
    expect(source).not.toContain("sanitizeForDisplay");
  });
});
