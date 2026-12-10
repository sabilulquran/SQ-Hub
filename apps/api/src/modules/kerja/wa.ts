import type { Pool } from "pg";

import type { KirimService, SendMessageInput } from "../kirim/service.js";

/**
 * KERJA-IMPL-002 §7: WhatsApp is a second way out beside the in-app notification, never a
 * replacement. Kerja SQ holds no WhatsApp credential, picks no sending number, and reads no reply
 * (§7.1); it hands Kirim SQ a recipient and a line of text and forgets about it.
 */
export interface WaPesan {
  /** The recipient's number, as the Directory gives it. Never stored in a `kerja_` table (§10 nomor 4). */
  to: string;
  text: string;
  /** Carried to Kirim SQ for tracing only; it names the card or pengumuman, not its contents. */
  ref: string;
}

export interface WhatsAppSender {
  /** Never throws: a WhatsApp that is down is one lost message, not a failed reminder (§7.3). */
  kirim(pesan: WaPesan[]): Promise<{ terkirim: number; galat: string | null }>;
}

/** The default, and what development and `KERJA_WA_ENABLED=false` use: it writes, it does not send. */
export function logSender(log: (line: string, fields: Record<string, unknown>) => void): WhatsAppSender {
  return {
    async kirim(pesan) {
      // The number is a personal datum and the text is the message: neither belongs in a log line.
      for (const item of pesan) log("kerja.wa.log", { ref: item.ref, panjang: item.text.length });
      return { terkirim: pesan.length, galat: null };
    },
  };
}

/**
 * The real way out: Kirim SQ in this same process, as the `kerja` consumer of its own application
 * card (KIRIM-IMPL-003 §5), so the sending number and its credentials stay Kirim SQ's business.
 */
export type KirimUntukKerja = Pick<KirimService, "requireConsumer" | "acceptMessage">;

export function kirimSender(kirim: KirimUntukKerja, clientId: string): WhatsAppSender {
  return {
    async kirim(pesan) {
      if (pesan.length === 0) return { terkirim: 0, galat: null };
      let consumer;
      try {
        consumer = await kirim.requireConsumer(clientId);
      } catch (failure) {
        // One failure for the whole run, not one per card: §7.3 keeps the log from flooding.
        return { terkirim: 0, galat: pesanGalat(failure) };
      }
      let terkirim = 0;
      let galat: string | null = null;
      for (const item of pesan) {
        const input: SendMessageInput = { jenis: "notifikasi", to: item.to, text: item.text, prioritas: "normal", ref: item.ref };
        try {
          // The ref is stable per event, so a worker that runs twice does not send twice.
          await kirim.acceptMessage(consumer, `kerja:${item.ref}`, input);
          terkirim += 1;
        } catch (failure) {
          galat ??= pesanGalat(failure);
        }
      }
      return { terkirim, galat };
    },
  };
}

function pesanGalat(failure: unknown): string {
  return failure instanceof Error ? failure.message : "Kirim SQ tidak dapat dihubungi.";
}

/**
 * §7.1: the recipient's number comes from Organization Directory at send time. Kerja SQ never
 * stores a number of its own (§10 nomor 4) — HCIS owns the fact and publishes it through the
 * Directory contract (AGENTS.md §6), so a person who changes number changes it in one place.
 */
export interface NomorWa {
  nomor(personId: string): string | null;
  /** False while no source of numbers exists at all, so a screen can say so instead of lying. */
  tersedia(): boolean;
}

/** No Directory yet, or it carries no number at all: nothing to look up, nothing to send. */
export function nomorBelumAda(): NomorWa {
  return { nomor: () => null, tersedia: () => false };
}

/** What `nomorDariDirectory` needs of a Directory view; the whole view satisfies it. */
export interface BukuNomorSumber {
  people: Map<string, { aktif: boolean; nomorWa: string | null }>;
}

/**
 * §7.1: Indonesian mobile numbers in E.164. The Directory contract does not enforce this, on
 * purpose: a bad value there would reject the whole snapshot and stop the Directory for every
 * application. Here it costs one person their message, which is the right size of failure.
 */
const E164_ID = /^\+62\d{9,12}$/;

/**
 * §7.1: the Directory as the address book. Only an active person has an address: HCIS clears the
 * number of someone who has left, and this is the second lock for the window where a snapshot
 * marks them inactive but still carries it. A stale projection is a different problem and this
 * does not solve it — it can only be as current as the last successful sync.
 *
 * `tersedia()` is false while not one person has a usable number, which is what the screens read
 * to say "WhatsApp belum aktif" instead of offering a switch that changes nothing.
 */
export function nomorDariDirectory(view: BukuNomorSumber): NomorWa {
  const buku = new Map<string, string>();
  for (const [id, person] of view.people) {
    const nomor = person.nomorWa?.trim();
    if (person.aktif && nomor && E164_ID.test(nomor)) buku.set(id, nomor);
  }
  return { nomor: (personId) => buku.get(personId) ?? null, tersedia: () => buku.size > 0 };
}

/** §7.2: WIB, because a deadline is read by a person, not by a machine. */
export function waktuWib(iso: string): string {
  const formatted = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(iso));
  return `${formatted} WIB`;
}

/** One line, collapsed: a pengumuman is rich text, and WhatsApp is not. */
export function satuBaris(teks: string, batas: number): string {
  const rapi = teks.replace(/\s+/gu, " ").trim();
  return rapi.length <= batas ? rapi : `${rapi.slice(0, batas - 1).trimEnd()}…`;
}

export function tautanKartu(origin: string, kartuId: string): string {
  return `${origin}/kartu/${kartuId}`;
}

export function tautanRuang(origin: string, ruangId: string): string {
  return `${origin}/ruang/${ruangId}/pengumuman`;
}

/**
 * §7.2 is the whole list of what may leave: a card's title, its deadline, who assigned it, a
 * pengumuman's first line, and a link. Never the card's body, a comment, an attachment's name, or
 * anything from another card (D-18).
 */
export function teksPengingat(origin: string, kartu: { id: string; judul: string; tenggatPada: string }, jenis: "h1hari" | "h1jam"): string {
  const kapan = jenis === "h1hari" ? "besok" : "satu jam lagi";
  return `Pengingat Kerja SQ: "${satuBaris(kartu.judul, 120)}" jatuh tempo ${kapan}, ${waktuWib(kartu.tenggatPada)}.\n${tautanKartu(origin, kartu.id)}`;
}

export function teksPenugasan(origin: string, kartu: { id: string; judul: string; ruangNama: string }, penugas: string): string {
  return `${satuBaris(penugas, 80)} menugaskan Anda di ${satuBaris(kartu.ruangNama, 80)}: "${satuBaris(kartu.judul, 120)}".\n${tautanKartu(origin, kartu.id)}`;
}

export function teksPengumuman(origin: string, pengumuman: { ruangId: string; ruangNama: string; isi: string }): string {
  // §7.2 allows the FIRST line, so the split comes before the collapse: `satuBaris` turns every
  // newline into a space, and truncating after that would carry later paragraphs into the message.
  const barisPertama = satuBaris(pengumuman.isi.split(/\r?\n/)[0] ?? "", 200);
  return `Pengumuman ${satuBaris(pengumuman.ruangNama, 80)}: ${barisPertama}\n${tautanRuang(origin, pengumuman.ruangId)}`;
}

/** §4.2: the two switches live on the person, not on the card. Absent means both are on. */
export interface Preferensi {
  waPengingat: boolean;
  waPenugasan: boolean;
}

export const PREFERENSI_BAKU: Preferensi = { waPengingat: true, waPenugasan: true };

export async function bacaPreferensi(pool: Pool, people: string[]): Promise<Map<string, Preferensi>> {
  const unik = [...new Set(people)];
  const out = new Map<string, Preferensi>(unik.map((id) => [id, PREFERENSI_BAKU]));
  if (unik.length === 0) return out;
  const rows = await pool.query<{ person_id: string; wa_pengingat: boolean; wa_penugasan: boolean }>(
    "SELECT person_id, wa_pengingat, wa_penugasan FROM kerja_preferensi WHERE person_id = ANY($1::text[])",
    [unik],
  );
  for (const row of rows.rows) out.set(row.person_id, { waPengingat: row.wa_pengingat, waPenugasan: row.wa_penugasan });
  return out;
}

export interface WaTujuan {
  personId: string;
  text: string;
  ref: string;
  /** Which switch of §4.2 this message obeys. */
  sakelar: "waPengingat" | "waPenugasan";
}

/**
 * §7.3: one place decides who actually gets a message, and it never throws. A reminder that is
 * already written in-app stays written; a WhatsApp that cannot leave is one lost message, and R2
 * has no retry queue on purpose — a queue is a new process, which ADR-0011 forbids.
 */
export class KerjaWaKeluar {
  constructor(
    private readonly pool: Pool,
    private readonly sender: WhatsAppSender,
    private readonly nomor: () => Promise<NomorWa>,
    private readonly log: (line: string, fields: Record<string, unknown>) => void,
  ) {}

  /** §7.3: a room of many people is many messages; this caps one call, it does not queue. */
  static readonly PER_KIRIM = 500;

  /** For a caller whose own lookups failed before it could build a message (§7.3). */
  catat(fields: Record<string, unknown>): void {
    this.log("kerja.wa.gagal", fields);
  }

  async kirim(tujuan: WaTujuan[]): Promise<number> {
    if (tujuan.length === 0) return 0;
    try {
      const preferensi = await bacaPreferensi(this.pool, tujuan.map((item) => item.personId));
      const buku = await this.nomor();
      const pesan: WaPesan[] = [];
      for (const item of tujuan) {
        if (!(preferensi.get(item.personId) ?? PREFERENSI_BAKU)[item.sakelar]) continue;
        const to = buku.nomor(item.personId);
        if (!to) continue;
        pesan.push({ to, text: item.text, ref: item.ref });
      }
      if (pesan.length > KerjaWaKeluar.PER_KIRIM) {
        this.log("kerja.wa.terlalu_banyak", { diminta: pesan.length, batas: KerjaWaKeluar.PER_KIRIM });
        pesan.length = KerjaWaKeluar.PER_KIRIM;
      }
      const hasil = await this.sender.kirim(pesan);
      // One line for the whole run, named by count, so a Kirim SQ that is down does not flood it.
      if (hasil.galat) this.log("kerja.wa.gagal", { diminta: pesan.length, terkirim: hasil.terkirim, sebab: hasil.galat });
      return hasil.terkirim;
    } catch (failure) {
      this.log("kerja.wa.gagal", { diminta: tujuan.length, terkirim: 0, sebab: pesanGalat(failure) });
      return 0;
    }
  }
}
