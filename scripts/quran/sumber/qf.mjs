/**
 * The `qf` content source (QURAN-IMPL-001 §3, §5.2): Quran Foundation Content Sync and the
 * per-page font CDN. Production uses this one; `fixture.mjs` is the other.
 *
 * Two conditions from §2.3 shape this file and are easy to break by accident:
 *   QF-2  a local copy may not go longer than seven days without a sync, so every call stores
 *         the sync token the next run needs;
 *   QF-3  nothing fetched here may be written inside the repository. Callers pass a destination
 *         under QURAN_CONTENT_ROOT, which lives outside git on Mi8.
 *
 * Two traps that cost an afternoon each and are now in code rather than in someone's memory:
 *   - the `resources` filter separates groups with `;`, which MUST arrive percent-encoded.
 *     An unencoded `;` is read as a parameter separator and only the first group syncs, with no
 *     error at all. URLSearchParams encodes it, so build the query with it, never by hand.
 *   - font files are `p1.woff2` … `p604.woff2`. `p001.woff2` answers 404.
 */
const OAUTH = { production: "https://oauth2.quran.foundation", prelive: "https://prelive-oauth2.quran.foundation" };
const API = { production: "https://apis.quran.foundation", prelive: "https://apis-prelive.quran.foundation" };
const FONT_CDN = "https://verses.quran.foundation/fonts/quran/hafs/v2/woff2";

export function bukaSumberQf({ clientId, clientSecret, lingkungan = "production", scopes, fetchImpl = fetch }) {
  if (!clientId || !clientSecret) throw new Error("QURAN_QF_CLIENT_ID dan QURAN_QF_CLIENT_SECRET wajib ada");
  const oauth = OAUTH[lingkungan];
  const api = API[lingkungan];
  if (!oauth || !api) throw new Error(`QURAN_QF_ENV tidak dikenal: ${lingkungan}`);
  const minta = scopes || "content.sync.read content.quran.read content.metadata.read";
  let token = null;
  let kedaluwarsa = 0;

  async function ambilToken() {
    if (token && Date.now() < kedaluwarsa - 60_000) return token;
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
    const res = await fetchImpl(`${oauth}/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${basic}` },
      body: new URLSearchParams({ grant_type: "client_credentials", scope: minta }),
    });
    if (!res.ok) {
      // Never echo the body: a failed token response can quote what was sent.
      throw new Error(`Token Quran Foundation ditolak (${res.status})`);
    }
    const data = await res.json();
    token = data.access_token;
    kedaluwarsa = Date.now() + (data.expires_in ?? 3600) * 1000;
    return token;
  }

  async function panggil(path) {
    const t = await ambilToken();
    const res = await fetchImpl(`${api}${path}`, { headers: { "x-auth-token": t, "x-client-id": clientId } });
    if (!res.ok) throw new Error(`Quran Foundation ${path} menjawab ${res.status}`);
    return res.json();
  }

  return {
    lingkungan,

    /** One Content Sync round. Pass the stored token for an incremental sync, null to bootstrap. */
    async sinkron(sumberDaya, syncToken = null) {
      const q = new URLSearchParams({ per_page: "100" });
      // URLSearchParams percent-encodes the `;` between groups. Do not hand-build this query.
      q.set("resources", sumberDaya.join(";"));
      if (syncToken) q.set("sync_token", syncToken);
      else q.set("bootstrap", "true");
      const jawab = await panggil(`/content/api/v4/resources/sync?${q}`);
      const s = jawab.sync ?? jawab;
      return { mutasi: s.mutations ?? [], adaLagi: Boolean(s.has_more), tokenBerikut: s.next_sync_token ?? null };
    },

    /** A resource's full current row list. */
    async snapshot(grup, id) {
      return panggil(`/content/api/v4/resources/snapshots/${grup}/${id}`);
    },

    /** One page's font. Returns bytes; the caller writes them outside the repository (QF-3). */
    async font(halaman) {
      if (!Number.isInteger(halaman) || halaman < 1 || halaman > 604) throw new Error(`Halaman font di luar 1..604: ${halaman}`);
      const res = await fetchImpl(`${FONT_CDN}/p${halaman}.woff2`);
      if (!res.ok) throw new Error(`Font halaman ${halaman} menjawab ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
  };
}
