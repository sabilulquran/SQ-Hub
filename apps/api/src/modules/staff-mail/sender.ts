import { randomUUID } from "node:crypto";

import { createTransport, type Transporter } from "nodemailer";

import type { StaffMailConfig } from "./config.js";
import { maskEmailsIn } from "./deliveries.js";

/**
 * HUB-IMPL-028 §1. Satu-satunya alasan modul ini ada: menyimpan **balasan server surat**, bukan
 * hanya kodenya. Keycloak tidak menyimpannya, jadi ketika surel tidak sampai kita tidak punya
 * apa-apa untuk dibaca. Karena itu `response` dibawa keluar dari sini pada jalur berhasil maupun
 * gagal; satu-satunya yang diubah adalah alamat surel di dalamnya, yang ikut disamarkan.
 *
 * Bentuknya mengikuti `apps/api/src/modules/email/sender.ts` di Karir SQ, dengan satu perbedaan:
 * di sana balasan servernya dibuang dan hanya `responseCode` yang disimpan.
 */

export interface StaffMailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string | undefined;
}

/** Identitas surel yang benar-benar berangkat, supaya salinannya di Sent adalah pesan yang sama. */
export interface StaffMailEnvelope {
  messageId: string;
  date: Date;
}

export interface StaffMailResult {
  /** `sent` berarti server surat menerimanya, bukan berarti pegawai menerimanya. */
  status: "sent" | "rejected" | "failed";
  /** Balasan server surat apa adanya, dipotong di penyimpanan. Null bila tidak ada sama sekali. */
  serverReply: string | null;
  /** Kode ringkas untuk disaring: "250", "550", "ETIMEDOUT", "EAUTH". */
  errorCode: string | null;
}

export interface StaffMailSender {
  readonly mode: "log" | "smtp";
  readonly from: string;
  /**
   * `envelope` dibuat pemanggilnya, supaya Message-ID dan tanggal yang sama bisa dipakai lagi
   * untuk salinan di folder Sent (HUB-IMPL-028 §5b).
   */
  send(message: StaffMailMessage, envelope: StaffMailEnvelope): Promise<StaffMailResult>;
}

/** Message-ID dengan domain pengirimnya sendiri, seperti yang dibuat aplikasi surel. */
export function newEnvelope(from: string, now = new Date()): StaffMailEnvelope {
  const at = from.lastIndexOf("@");
  const domain = at > 0 && at < from.length - 1 ? from.slice(at + 1) : "sq-hub.invalid";
  // Header Date hanya sampai detik; dibulatkan di sini supaya surel asli, header salinan, dan tanggal
  // simpan IMAP-nya menyebut saat yang persis sama.
  return { messageId: `<${randomUUID()}@${domain}>`, date: new Date(Math.floor(now.getTime() / 1000) * 1000) };
}

/** Tidak ada yang berangkat. Dipakai pengembangan dan uji; pesannya disimpan di memori. */
export class LogStaffMailSender implements StaffMailSender {
  readonly mode = "log" as const;
  readonly sent: Array<StaffMailMessage & StaffMailEnvelope> = [];

  constructor(readonly from = "akun@sq-hub.invalid") {}

  async send(message: StaffMailMessage, envelope: StaffMailEnvelope): Promise<StaffMailResult> {
    this.sent.push({ ...message, ...envelope });
    return { status: "sent", serverReply: "mode log: tidak ada surel yang dikirim", errorCode: null };
  }
}

function replyOf(value: unknown): string | null {
  const reply = (value as { response?: unknown }).response;
  if (typeof reply !== "string" || !reply.trim()) return null;
  // Alamat di dalam balasan ikut disamarkan, kalau tidak penyamaran di `to_masked` tidak ada artinya.
  return maskEmailsIn(reply.trim());
}

export class SmtpStaffMailSender implements StaffMailSender {
  readonly mode = "smtp" as const;
  readonly from: string;
  private readonly transport: Transporter;

  constructor(private readonly config: Extract<StaffMailConfig, { mode: "smtp" }>) {
    this.from = config.from;
    this.transport = createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: { user: config.user, pass: config.password },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async send(message: StaffMailMessage, envelope: StaffMailEnvelope): Promise<StaffMailResult> {
    try {
      const info = await this.transport.sendMail({
        from: this.config.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...(message.html === undefined ? {} : { html: message.html }),
        messageId: envelope.messageId,
        date: envelope.date,
      });
      return { status: "sent", serverReply: replyOf(info), errorCode: codeOf(info) };
    } catch (error) {
      // 5xx adalah penolakan tetap (alamat salah, kotak surat menolak); selain itu sementara.
      const responseCode = (error as { responseCode?: unknown }).responseCode;
      const permanent = typeof responseCode === "number" && responseCode >= 500;
      return {
        status: permanent ? "rejected" : "failed",
        serverReply: replyOf(error),
        errorCode: codeOf(error),
      };
    }
  }
}

/** `responseCode` bila ada, kalau tidak `code` milik Node (ETIMEDOUT, ECONNREFUSED, EAUTH). */
function codeOf(value: unknown): string | null {
  const responseCode = (value as { responseCode?: unknown }).responseCode;
  if (typeof responseCode === "number") return String(responseCode);
  const code = (value as { code?: unknown }).code;
  return typeof code === "string" && code.trim() ? code.trim() : null;
}

export function createStaffMailSender(config: StaffMailConfig): StaffMailSender | null {
  if (config.mode === "keycloak") return null;
  if (config.mode === "log") return new LogStaffMailSender(config.from);
  return new SmtpStaffMailSender(config);
}
