import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import {
  JUMLAH_HALAMAN,
  QuranContent,
  bacaStatusSinkron,
  namaBerkasAudio,
  namaBerkasFont,
  namaBerkasHalaman,
  namaBerkasTerjemah,
  type QuranIndex,
} from "./content.js";
import { QuranError } from "./db.js";
import { QURAN_PREFIX } from "./routes.js";

/**
 * QURAN-IMPL-001 §8.1, slice Q3: the content routes. Every one of them sits behind the two gates
 * of §8.3 — the caller passes in the same `session` the rest of the module uses, so there is one
 * gate implementation, not two.
 *
 * §10 keeps a person's reading position out of the log. The page number is a path segment here,
 * which `safeLogUrl` cuts back to the route itself — a path says what someone is reading just as
 * plainly as a query string would. No content route reads a query string at all.
 */
export interface QuranContentRouteDeps {
  pool: Pool;
  content: QuranContent;
  session: (request: FastifyRequest) => Promise<unknown>;
  fail: (reply: FastifyReply, error: unknown) => FastifyReply;
}

const nomorHalaman = z.coerce.number().int().min(1).max(JUMLAH_HALAMAN);
const nomorSurah = z.coerce.number().int().min(1).max(114);
const namaQari = z.string().regex(/^[a-z]{1,30}$/);
const namaFont = z.string().regex(/^p([1-9]\d{0,2})\.woff2$/);

export function registerQuranContentRoutes(app: FastifyInstance, deps: QuranContentRouteDeps) {
  /** Gate, stale guard, live edition — in that order, for every content route. */
  async function siap(request: FastifyRequest): Promise<QuranIndex> {
    await deps.session(request);
    const index = await deps.content.muat();
    deps.content.periksaKedaluwarsa(await bacaStatusSinkron(deps.pool));
    return index;
  }

  /**
   * One sender for every file, so the caching rules are written once. The ETag is the SHA-256 the
   * pipeline already computed (§5.2 langkah 5): the strongest validator available, free.
   */
  function kirim(
    reply: FastifyReply,
    request: FastifyRequest,
    index: QuranIndex,
    relatif: string,
    tipe: string,
    abadi: boolean,
  ) {
    const berkas = deps.content.berkas(index, relatif);
    const etag = `"${berkas.sha256}"`;
    // `private`: these files sit behind a session (QF-5), so no shared cache may keep them.
    reply.header("Cache-Control", abadi ? "private, max-age=31536000, immutable" : "private, max-age=0, must-revalidate");
    reply.header("ETag", etag);
    reply.header("X-Quran-Edisi", index.edisi);
    if (request.headers["if-none-match"]?.split(",").some((v) => v.trim() === etag)) {
      return reply.status(304).send();
    }
    reply.header("Content-Type", tipe);
    reply.header("Content-Length", String(berkas.ukuran));
    // Streamed, never read into a buffer: §11 forbids holding content in memory.
    return reply.send(deps.content.aliran(berkas.jalur));
  }

  app.get(`${QURAN_PREFIX}/edition`, async (request, reply) => {
    try {
      const index = await siap(request);
      const m = index.manifest;
      reply.header("Cache-Control", "private, max-age=0, must-revalidate");
      reply.header("ETag", `"${m.edisi}-${m.dibangun_pada}"`);
      return reply.send({
        edisi: m.edisi,
        mushaf: m.mushaf,
        jumlah: m.jumlah,
        dibangun_pada: m.dibangun_pada,
        disinkron_pada: m.sumber.qf_sync_pada,
        navigasi: m.navigasi ?? null,
        quranenc: m.sumber.quranenc ?? null,
        audio: m.audio ?? null,
        atribusi: m.atribusi,
        berkas: Object.keys(m.berkas).length,
      });
    } catch (error) {
      return deps.fail(reply, error);
    }
  });

  app.get(`${QURAN_PREFIX}/surahs`, async (request, reply) => {
    try {
      const index = await siap(request);
      return kirim(reply, request, index, "surahs.json", "application/json; charset=utf-8", false);
    } catch (error) {
      return deps.fail(reply, error);
    }
  });

  app.get(`${QURAN_PREFIX}/pages/:nomor`, async (request, reply) => {
    try {
      const index = await siap(request);
      const nomor = nomorHalaman.parse((request.params as { nomor: string }).nomor);
      return kirim(reply, request, index, namaBerkasHalaman(nomor), "application/json; charset=utf-8", false);
    } catch (error) {
      return deps.fail(reply, error);
    }
  });

  app.get(`${QURAN_PREFIX}/surahs/:nomor/translation`, async (request, reply) => {
    try {
      const index = await siap(request);
      const nomor = nomorSurah.parse((request.params as { nomor: string }).nomor);
      const relatif = namaBerkasTerjemah(nomor);
      if (!index.manifest.berkas[relatif]) {
        // Honest rather than empty: the translation pipeline is slice Q2c, and a reader who sees
        // "not installed yet" is better served than one who sees a surah with no words in it.
        throw new QuranError(404, "terjemah_belum_dipasang", "Terjemah belum dipasang pada edisi ini.");
      }
      return kirim(reply, request, index, relatif, "application/json; charset=utf-8", false);
    } catch (error) {
      return deps.fail(reply, error);
    }
  });

  /**
   * Where each ayah begins in one reciter's recordings. The recordings are not served here: the
   * browser plays them straight from Quran Foundation, whose terms forbid re-hosting them (§2.7).
   */
  app.get(`${QURAN_PREFIX}/audio/:qari`, async (request, reply) => {
    try {
      const index = await siap(request);
      const qari = namaQari.parse((request.params as { qari: string }).qari);
      return kirim(reply, request, index, namaBerkasAudio(qari), "application/json; charset=utf-8", false);
    } catch (error) {
      return deps.fail(reply, error);
    }
  });

  /**
   * §8.1 `/package`. It lists what an offline copy needs and how to verify it; it is not a 101 MB
   * body. Streaming the whole edition through Hub would do exactly what §11 forbids, and a client
   * that fetches the listed files itself can resume, show progress, and check each checksum.
   * Recorded as assumption QURAN-A-08.
   */
  app.get(`${QURAN_PREFIX}/package`, async (request, reply) => {
    try {
      const index = await siap(request);
      const m = index.manifest;
      const etag = `"paket-${m.edisi}-${m.dibangun_pada}"`;
      reply.header("Cache-Control", "private, max-age=0, must-revalidate");
      reply.header("ETag", etag);
      if (request.headers["if-none-match"]?.split(",").some((v) => v.trim() === etag)) {
        return reply.status(304).send();
      }
      const berkas = Object.entries(m.berkas).map(([nama, catatan]) => ({
        nama,
        sha256: catatan.sha256,
        ukuran: catatan.ukuran,
        url: nama.startsWith("fonts/")
          ? `/api/quran/v1/content/${m.edisi}/${nama}`
          : `/api/quran/v1/paket/${m.edisi}/${nama}`,
      }));
      return reply.send({
        edisi: m.edisi,
        dibangun_pada: m.dibangun_pada,
        total_ukuran: berkas.reduce((n, b) => n + b.ukuran, 0),
        jumlah_berkas: berkas.length,
        berkas,
      });
    } catch (error) {
      return deps.fail(reply, error);
    }
  });

  /**
   * §8.1 fonts, one woff2 per page, behind the session (QF-5). The edition is in the path, so the
   * bytes at a URL never change and the response may be `immutable`; a client holding an older
   * edition's URL is told to reload rather than quietly served a different mushaf's glyphs.
   */
  app.get(`${QURAN_PREFIX}/content/:versi/fonts/v2/:berkas`, async (request, reply) => {
    try {
      const index = await siap(request);
      const params = request.params as { versi: string; berkas: string };
      if (params.versi !== index.edisi) {
        throw new QuranError(409, "edisi_berbeda", "Edisi mushaf sudah berganti; muat ulang halaman.");
      }
      const halaman = nomorHalaman.parse(namaFont.parse(params.berkas).slice(1, -6));
      return kirim(reply, request, index, namaBerkasFont(halaman), "font/woff2", true);
    } catch (error) {
      return deps.fail(reply, error);
    }
  });

  /**
   * The JSON half of `/package`: one shape for an offline client to follow. The path after the
   * edition is a manifest key, looked up and never joined onto the root, so a name the edition
   * does not list is a 404 — traversal has nothing to walk through.
   */
  app.get(`${QURAN_PREFIX}/paket/:versi/*`, async (request, reply) => {
    try {
      const index = await siap(request);
      const params = request.params as { versi: string; "*": string };
      if (params.versi !== index.edisi) {
        throw new QuranError(409, "edisi_berbeda", "Edisi mushaf sudah berganti; muat ulang halaman.");
      }
      const relatif = params["*"];
      if (relatif.startsWith("fonts/")) {
        throw new QuranError(404, "tidak_ditemukan", "Font diambil lewat jalur fonts berversi.");
      }
      return kirim(reply, request, index, relatif, "application/json; charset=utf-8", false);
    } catch (error) {
      return deps.fail(reply, error);
    }
  });
}
