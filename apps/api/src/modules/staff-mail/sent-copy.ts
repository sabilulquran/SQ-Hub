import MailComposer from "nodemailer/lib/mail-composer";

import { maskEmailsIn, SENT_COPY_DETAIL_MAX } from "./deliveries.js";

/**
 * HUB-IMPL-028 §5b — salinan surel terkirim di folder Sent kotak surat pengirimnya.
 *
 * Kiriman lewat SMTP tidak pernah meninggalkan salinan di Sent; hanya aplikasi surel yang
 * menaruhnya di sana, lewat IMAP APPEND. Modul ini melakukan hal yang sama, supaya owner bisa
 * memantau dari webmail `akun@` apa saja yang dikirim SQ Hub (keputusan owner 22 Des 2026).
 *
 * Dua janji yang dijaga di sini:
 *
 * 1. **Tautan aktivasi tidak pernah ikut tersalin.** Tautan itu setara kata sandi: siapa pun yang
 *    bisa membuka webmail `akun@` akan bisa mengaktifkan akun pegawai lain sebelum pegawainya
 *    sendiri. Salinan karena itu disusun dari isi yang sudah disamarkan, lalu disaring lagi, lalu
 *    diperiksa sekali lagi dalam bentuk jadinya. Bila pemeriksaan terakhir masih menemukan sisa
 *    tautan, salinannya **tidak** disimpan (gagal tertutup).
 * 2. **Salinan tidak pernah menggagalkan kiriman.** `save` tidak pernah melempar; hasilnya dicatat
 *    terpisah di baris kirimannya.
 */

/** Kalimat pengganti tautan di salinan. Keputusan DRAFT, HUB-IMPL-028 §5b. */
export const REDACTED_LINK_TEXT = "[tautan aktivasi disembunyikan — tautan asli hanya dikirim ke penerima]";

/**
 * Tautan halaman aktivasi SQ Hub, dalam bentuk apa pun ia tertulis: polos, di dalam atribut HTML,
 * atau dengan garis miring yang dikodekan. Disaring tanpa memandang daftar rahasia, supaya
 * pemanggil yang lupa menyebut rahasianya pun tidak membocorkan tautan.
 */
const AKTIVASI_URL = /https?:(?:\/\/|%2F%2F)[^\s"'<>]*?(?:\/|%2F)aktivasi\b[^\s"'<>]*/gi;

export interface SentCopyInput {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string | undefined;
  /** Sama persis dengan yang dikirim, supaya salinan dan surel aslinya satu pesan yang sama. */
  messageId: string;
  date: Date;
  /** Nilai yang tidak boleh ada di salinan dalam bentuk apa pun: tautan, token. */
  secrets: string[];
}

export type SentCopyStatus = "saved" | "failed";

export interface SentCopyResult {
  status: SentCopyStatus;
  /** Untuk dibaca manusia di Riwayat kiriman surel; tidak pernah memuat isi surel. */
  detail: string;
}

export interface SentCopier {
  save(input: SentCopyInput): Promise<SentCopyResult>;
}

/** Bentuk-bentuk satu rahasia yang mungkin muncul di surel jadi. */
function variantsOf(secret: string): string[] {
  const variants = new Set<string>([secret]);
  variants.add(encodeURIComponent(secret));
  variants.add(encodeURI(secret));
  variants.add(secret.replace(/&/g, "&amp;"));
  variants.add(Buffer.from(secret, "utf8").toString("base64"));
  variants.add(Buffer.from(secret, "utf8").toString("base64url"));
  return [...variants].filter((value) => value.length > 0);
}

/**
 * Potongan rahasia yang cukup panjang untuk tetap berguna bagi orang yang menemukannya: setiap
 * jendela 12 aksara dari rahasia yang panjangnya 16 aksara ke atas. Token aktivasi 43 aksara,
 * jadi sisa token yang terpotong di tengah parameter pun tertangkap.
 *
 * Hanya untuk rahasia yang **seluruhnya acak** (token, `t=<token>`). Tautan utuh tidak dipotong:
 * potongannya memuat bagian umum seperti `sabilulquran`, yang selalu ada di alamat pengirim dan
 * Message-ID, sehingga setiap salinan akan ditolak. Tautan dijaga sebagai tautan utuh, oleh pola
 * `AKTIVASI_URL`, dan tokennya sendiri lewat potongan-potongan ini.
 */
const FRAGMENT = 12;
const OPAQUE = /^[A-Za-z0-9_\-=.~]+$/;
function isOpaque(secret: string): boolean {
  return secret.length >= 16 && OPAQUE.test(secret);
}
function fragmentsOf(secret: string): string[] {
  if (secret.length < 16) return [secret];
  const fragments: string[] = [];
  for (let start = 0; start + FRAGMENT <= secret.length; start += 1) {
    fragments.push(secret.slice(start, start + FRAGMENT));
  }
  return fragments;
}

function cleanSecrets(secrets: string[]): string[] {
  return [...new Set(secrets.map((secret) => secret.trim()).filter((secret) => secret.length >= 4))]
    // Yang panjang lebih dulu, supaya tautan utuh terganti sebagai satu kesatuan, bukan tokennya saja.
    .sort((a, b) => b.length - a.length);
}

/** Mengganti tautan aktivasi dan setiap rahasia yang disebut dengan kalimat pengganti. */
export function redactForSentCopy(content: string, secrets: string[]): string {
  let result = content.replace(AKTIVASI_URL, REDACTED_LINK_TEXT);
  for (const secret of cleanSecrets(secrets)) {
    for (const variant of variantsOf(secret)) {
      result = result.split(variant).join(REDACTED_LINK_TEXT);
    }
  }
  return result;
}

/** Menyusun pesan MIME salinan, dengan Message-ID dan tanggal surel aslinya. */
export async function composeSentCopy(input: SentCopyInput): Promise<Buffer> {
  const text = redactForSentCopy(input.text, input.secrets);
  const html = input.html === undefined ? undefined : redactForSentCopy(input.html, input.secrets);
  const composer = new MailComposer({
    from: input.from,
    to: input.to,
    subject: input.subject,
    text,
    ...(html === undefined ? {} : { html }),
    messageId: input.messageId,
    date: input.date,
  });
  return composer.compile().build();
}

export class SentCopyLeakError extends Error {
  constructor() {
    super("Salinan masih memuat tautan aktivasi; tidak disimpan.");
    this.name = "SentCopyLeakError";
  }
}

/**
 * Pemeriksaan terakhir atas pesan jadi, bukan atas bahannya: yang diperiksa adalah apa yang akan
 * tersimpan di server surat. Isinya didekodekan dulu (quoted-printable bisa memotong token dengan
 * `=` di ujung baris, base64 menyamarkannya sama sekali), lalu dicari setiap bentuk dan potongan
 * rahasianya, juga di header dan di pesan mentahnya.
 */
export async function assertNoSecretIn(raw: Buffer, secrets: string[]): Promise<void> {
  const { simpleParser } = await import("mailparser");
  const parsed = await simpleParser(raw);
  const unfolded = raw.toString("utf8").replace(/=\r?\n/g, "").replace(/\r?\n[ \t]+/g, " ");
  const haystacks = [
    unfolded,
    parsed.text ?? "",
    typeof parsed.html === "string" ? parsed.html : "",
    parsed.subject ?? "",
    ...[...parsed.headers.values()].map((value) => (typeof value === "string" ? value : JSON.stringify(value))),
  ];
  const decodedText = (parsed.text ?? "") + (typeof parsed.html === "string" ? parsed.html : "");
  if (AKTIVASI_URL.test(decodedText)) {
    AKTIVASI_URL.lastIndex = 0;
    throw new SentCopyLeakError();
  }
  AKTIVASI_URL.lastIndex = 0;
  for (const secret of cleanSecrets(secrets)) {
    const needles = new Set<string>();
    // Keacakannya dinilai dari rahasia aslinya, bukan dari bentuk terkodenya: tautan yang dikodekan
    // tidak lagi memuat `//`, tetapi tetap memuat `sabilulquran`.
    const opaque = isOpaque(secret);
    for (const variant of variantsOf(secret)) {
      if (!opaque) needles.add(variant);
      else for (const fragment of fragmentsOf(variant)) needles.add(fragment);
    }
    for (const needle of needles) {
      if (haystacks.some((haystack) => haystack.includes(needle))) throw new SentCopyLeakError();
    }
  }
}

function detailOf(text: string): string {
  return maskEmailsIn(text).slice(0, SENT_COPY_DETAIL_MAX);
}

/** Batas waktu keseluruhan satu penyimpanan, di atas batas waktu soket imapflow sendiri. */
const SAVE_TIMEOUT_MS = 45_000;

/**
 * Menyimpan salinan lewat IMAP APPEND. Satu sambungan per salinan: masuk, cari folder, simpan,
 * keluar. Foldernya dicari dari penanda special-use `\Sent` yang dilaporkan server sendiri, tidak
 * pernah dari namanya: di cPanel/Dovecot ia `INBOX.Sent`, di server lain bisa `Sent` atau nama
 * berbahasa lain, dan menebak salah berarti membuat folder baru yang tidak dibuka siapa pun.
 */
export class ImapSentCopier implements SentCopier {
  /**
   * Salinan disimpan satu per satu. Undangan massal mengirim banyak surel sekaligus, dan satu login
   * IMAP per surel secara bersamaan akan menabrak batas sambungan per pengguna di Dovecot cPanel.
   */
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly options: { host: string; port: number; user: string; password: string },
    private readonly timeoutMs = SAVE_TIMEOUT_MS,
  ) {}

  save(input: SentCopyInput): Promise<SentCopyResult> {
    const run = this.tail.then(() => this.saveNow(input));
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async saveNow(input: SentCopyInput): Promise<SentCopyResult> {
    let timer: NodeJS.Timeout | undefined;
    // Sambungan yang sedang dipakai, supaya batas waktu menutupnya: tanpa itu salinan bisa tetap
    // tersimpan sesudah barisnya tercatat gagal.
    const live: { close?: () => void } = {};
    const timeout = new Promise<SentCopyResult>((resolve) => {
      timer = setTimeout(() => {
        live.close?.();
        resolve({ status: "failed", detail: "Server surat tidak menjawab tepat waktu; salinan tidak tersimpan." });
      }, this.timeoutMs);
    });
    try {
      return await Promise.race([this.attempt(input, live), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async attempt(input: SentCopyInput, live: { close?: () => void } = {}): Promise<SentCopyResult> {
    let raw: Buffer;
    try {
      raw = await composeSentCopy(input);
      await assertNoSecretIn(raw, input.secrets);
    } catch (error) {
      if (error instanceof SentCopyLeakError) return { status: "failed", detail: error.message };
      return { status: "failed", detail: detailOf(`Salinan tidak bisa disusun: ${messageOf(error)}`) };
    }

    try {
      const { ImapFlow } = await import("imapflow");
      const secure = this.options.port === 993;
      const client = new ImapFlow({
        host: this.options.host,
        port: this.options.port,
        secure,
        // Sama seperti kotak surat Sekretariat: di luar 993 STARTTLS diwajibkan, supaya kata sandi
        // tidak pernah dikirim polos bila server tidak menawarkannya.
        ...(secure ? {} : { doSTARTTLS: true as const }),
        auth: { user: this.options.user, pass: this.options.password },
        logger: false,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 30_000,
      });
      // Galat soket yang datang sesudah `save` selesai tidak boleh menjatuhkan proses.
      client.on("error", () => undefined);
      live.close = () => client.close();
      await client.connect();
      try {
        const folders = await client.list();
        const sent = folders.find(
          (folder) => folder.specialUse === "\\Sent" && folder.specialUseSource === "extension",
        );
        if (!sent) {
          return {
            status: "failed",
            detail: "Server surat tidak menandai satu folder pun sebagai Sent (\\Sent); salinan tidak disimpan.",
          };
        }
        const appended = await client.append(sent.path, raw, ["\\Seen"], input.date);
        if (!appended) return { status: "failed", detail: detailOf(`Server surat menolak menyimpan ke ${sent.path}.`) };
        return { status: "saved", detail: detailOf(`Tersimpan di ${sent.path}.`) };
      } finally {
        await client.logout().catch(() => undefined);
      }
    } catch (error) {
      return { status: "failed", detail: detailOf(`Salinan tidak tersimpan: ${messageOf(error)}`) };
    }
  }
}

/** Pesan galat imapflow, dengan jawaban server bila ada; tidak pernah kredensial. */
function messageOf(error: unknown): string {
  const response = (error as { responseText?: unknown }).responseText;
  if (typeof response === "string" && response.trim()) return response.trim();
  const code = (error as { code?: unknown }).code;
  const message = error instanceof Error ? error.message : String(error);
  return typeof code === "string" && code.trim() ? `${code.trim()} ${message}` : message;
}

/** Penyimpan di memori, hanya untuk uji: menyimpan pesan jadinya supaya bisa diperiksa. */
export class MemorySentCopier implements SentCopier {
  readonly saved: Buffer[] = [];
  async save(input: SentCopyInput): Promise<SentCopyResult> {
    const raw = await composeSentCopy(input);
    try {
      await assertNoSecretIn(raw, input.secrets);
    } catch (error) {
      if (error instanceof SentCopyLeakError) return { status: "failed", detail: error.message };
      throw error;
    }
    this.saved.push(raw);
    return { status: "saved", detail: "Tersimpan di memori (uji)." };
  }
}
