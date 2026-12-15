import { randomUUID } from "node:crypto";

import { createPool } from "../db/pool.js";
import { listQuranAdmins } from "../modules/quran/access.js";
import { withTransaction, writeAudit } from "../modules/quran/db.js";

/**
 * QURAN-IMPL-001 §8.3 and §15: operator CLI for the Al-Qur'an administrator list. Every change
 * writes quran_audit with the reason given. There is no self-service path to this role.
 *
 *   npm run quran:admin -- grant --issuer <url> --sub <sub> --reason <text>
 *   npm run quran:admin -- revoke --issuer <url> --sub <sub> --reason <text>
 *   npm run quran:admin -- list
 */

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const pool = createPool(databaseUrl);
const args = process.argv.slice(2);

function value(name: string, required = true): string | undefined {
  const index = args.indexOf(name);
  const found = index >= 0 ? args[index + 1] : undefined;
  if (required && (!found || found.startsWith("--"))) throw new Error(`Missing ${name}`);
  return found;
}

function operator(): string {
  return value("--actor", false) ?? `operator:${process.env.USER ?? process.env.USERNAME ?? "cli"}`;
}

async function main() {
  const [area] = args;

  if (area === "grant" || area === "revoke") {
    const issuer = value("--issuer")!.replace(/\/$/, "");
    const subject = value("--sub")!;
    const reason = value("--reason")!;
    await withTransaction(pool, async (client) => {
      if (area === "grant") {
        await client.query(
          `INSERT INTO quran_admins (id, identity_issuer, identity_subject, granted_by, alasan) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (identity_issuer, identity_subject) WHERE revoked_at IS NULL DO NOTHING`,
          [randomUUID(), issuer, subject, operator(), reason],
        );
      } else {
        await client.query(
          "UPDATE quran_admins SET revoked_at = now() WHERE identity_issuer = $1 AND identity_subject = $2 AND revoked_at IS NULL",
          [issuer, subject],
        );
      }
      await writeAudit(client, {
        aktor: operator(),
        aksi: area === "grant" ? "admin.tambah" : "admin.cabut",
        objekJenis: "quran_admin",
        objekRef: `${issuer}#${subject}`,
        alasan: reason,
      });
    });
    console.log(`${area === "grant" ? "granted" : "revoked"} quran_admin`);
    return;
  }

  if (area === "list") {
    console.log(JSON.stringify(await listQuranAdmins(pool), null, 2));
    return;
  }

  throw new Error("Unknown command; see the header of src/cli/quran-admin.ts");
}

try {
  await main();
} finally {
  await pool.end();
}
