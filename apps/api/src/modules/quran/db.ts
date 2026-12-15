import type { Pool, PoolClient } from "pg";

export type Db = Pool | PoolClient;

/** QURAN-IMPL-001: a stable error the routes turn into a status code and a sentence. */
export class QuranError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function notFound(): never {
  throw new QuranError(404, "tidak_ditemukan", "Tidak ditemukan.");
}

export function forbidden(message = "Anda belum berhak melakukan ini."): never {
  throw new QuranError(403, "peran_tidak_cukup", message);
}

export function invalid(message: string, code = "tidak_sah"): never {
  throw new QuranError(400, code, message);
}

export async function withTransaction<T>(pool: Pool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * QURAN-IMPL-001 §10: administrator actions, content swaps and machine reads. What a person
 * read is deliberately absent — an ayah key, a page number or a reading time in here would make
 * the audit trail a reading record, which §10 forbids as plainly as it forbids it in the log.
 */
export async function writeAudit(
  db: Db,
  entry: { aktor: string; aksi: string; objekJenis: string; objekRef: string; alasan?: string; metadata?: Record<string, unknown> },
): Promise<void> {
  await db.query(
    `INSERT INTO quran_audit (aktor, aksi, objek_jenis, objek_ref, alasan, metadata) VALUES ($1, $2, $3, $4, $5, $6)`,
    [entry.aktor, entry.aksi, entry.objekJenis, entry.objekRef, entry.alasan ?? "", JSON.stringify(entry.metadata ?? {})],
  );
}
