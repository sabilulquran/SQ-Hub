import type { StaffMailConfig } from "./config.js";
import {
  maskEmail,
  type MailDelivery,
  type MailDeliveryStore,
  type MailKind,
  type MailStatus,
  type MailTransport,
} from "./deliveries.js";
import { newEnvelope, type StaffMailEnvelope, type StaffMailMessage, type StaffMailSender } from "./sender.js";
import { REDACTED_LINK_TEXT, type SentCopier, type SentCopyResult } from "./sent-copy.js";

/**
 * HUB-IMPL-028 — surel Akun SQ dan catatan kirimannya.
 *
 * Satu tempat yang tahu dari mana surel aktivasi berangkat, dan satu-satunya tempat yang menulis
 * `staff_mail_deliveries`. Pemanggilnya tidak perlu tahu modenya: ia menyerahkan tautan yang sudah
 * jadi, dan mendapat jawaban apakah SQ Hub sudah mengirimnya sendiri (`sent: true`) atau Keycloak
 * yang harus diminta (`sent: false`).
 */

export interface ActivationMailRequest {
  identity: { issuer: string; subject: string };
  employeeRef: string | null;
  email: string;
  /** Hanya dipakai menyusun isi surel; tidak pernah dicatat. */
  linkUrl: string;
  expiresInHours: number;
  requestedByRef: string;
  /**
   * ORGAN-IMPL-002 §3.5: an Organ Yayasan member signs in to the Portal Organ with their e-mail
   * as username, not with a NIP. Left out = an employee.
   */
  organ?: { username: string };
}

export interface MailHandoffRecord {
  identity: { issuer: string; subject: string };
  employeeRef: string | null;
  email: string | null;
  kind: MailKind;
  /** Apakah Keycloak menerima permintaannya. Itu saja yang bisa diketahui pada jalur ini. */
  accepted: boolean;
  requestedByRef: string;
}

export class StaffMailService {
  /** Salinan Sent yang sedang disimpan; ditunggu oleh uji, tidak oleh kirimannya. */
  private readonly copying = new Set<Promise<SentCopyResult>>();

  constructor(
    private readonly config: StaffMailConfig,
    private readonly sender: StaffMailSender | null,
    private readonly store: MailDeliveryStore,
    /** HUB-IMPL-028 §5b. Null: tidak ada salinan di folder Sent (Keycloak, log, atau dimatikan). */
    private readonly copier: SentCopier | null = null,
  ) {}

  /** Menunggu setiap salinan Sent yang masih berjalan. Untuk uji dan penutupan proses. */
  async settled(): Promise<void> {
    await Promise.all([...this.copying]);
  }

  /**
   * Menyimpan salinan surel yang sudah diterima server surat ke folder Sent, lalu mencatat
   * hasilnya di baris kirimannya. Tidak pernah melempar: salinan yang gagal tidak boleh
   * menggagalkan, apalagi mengulang, kiriman yang sudah berangkat.
   */
  private keepCopy(
    deliveryId: string,
    copy: StaffMailMessage,
    envelope: StaffMailEnvelope,
    secrets: string[],
  ): Promise<SentCopyResult> {
    const copier = this.copier;
    const from = this.sender?.from ?? "";
    const job = (async (): Promise<SentCopyResult> => {
      let outcome: SentCopyResult;
      try {
        outcome = copier
          ? await copier.save({ from, ...copy, ...envelope, secrets })
          : { status: "failed", detail: "Tidak ada penyimpan salinan." };
      } catch {
        outcome = { status: "failed", detail: "Salinan tidak tersimpan karena galat tak terduga." };
      }
      try {
        await this.store.recordSentCopy(deliveryId, outcome);
      } catch {
        // Barisnya tetap `pending`, dan itu jujur: hasilnya memang tidak tercatat.
      }
      return outcome;
    })();
    this.copying.add(job);
    void job.finally(() => this.copying.delete(job));
    return job;
  }

  /** Benar bila SQ Hub yang mengirim surel aktivasi, jadi tautannya adalah tautan SQ Hub. */
  get ownsActivationMail(): boolean {
    return this.config.mode !== "keycloak";
  }

  get transport(): MailTransport {
    return this.config.mode === "keycloak" ? "keycloak" : this.config.mode;
  }

  /**
   * Mengirim surel aktivasi dan mencatat hasilnya. Mengembalikan `false` bila modenya `keycloak`,
   * sehingga pemanggilnya tahu ia masih harus meminta Keycloak.
   */
  async sendActivationLink(request: ActivationMailRequest): Promise<boolean> {
    if (!this.sender) return false;
    const envelope = newEnvelope(this.sender.from);
    const subject = "Buat kata sandi Akun SQ Anda";
    const result = await this.sender.send(
      { to: request.email, subject, text: activationMailText(request) },
      envelope,
    );
    const copying = result.status === "sent" && this.copier !== null;
    const deliveryId = await this.store.record({
      identityIssuer: request.identity.issuer,
      identitySubject: request.identity.subject,
      employeeRef: request.employeeRef,
      kind: "activation",
      toMasked: maskEmail(request.email),
      transport: this.transport,
      status: result.status,
      serverReply: result.serverReply,
      errorCode: result.errorCode,
      requestedByRef: request.requestedByRef,
      sentCopy: copying ? "pending" : null,
    });
    if (result.status !== "sent") {
      // Barisnya sudah ditulis, jadi buktinya tersimpan; yang tidak boleh adalah pemanggilnya
      // mengira surelnya berangkat. Itu persis kebutaan yang membuat kasus 17-18 Desember tidak
      // terlihat: layar mengatakan "terkirim" sementara tidak ada yang sampai.
      throw new StaffMailSendError(result.errorCode);
    }
    if (copying) {
      // Salinan disusun dari teks yang tautannya sudah diganti, bukan dari surel aslinya; penyimpan
      // salinan menyaringnya lagi dan memeriksa pesan jadinya. Tidak ditunggu: HCIS menunggu
      // jawaban permintaan ini, dan IMAP yang lambat tidak boleh membuatnya mengira kirimannya
      // gagal lalu mengirim ulang.
      void this.keepCopy(
        deliveryId,
        { to: request.email, subject, text: activationMailText({ ...request, linkUrl: REDACTED_LINK_TEXT }) },
        envelope,
        secretsOfLink(request.linkUrl),
      );
    }
    return true;
  }

  /**
   * Jejak untuk jalur yang tetap lewat Keycloak. Isinya jujur tentang batasnya: yang diketahui
   * hanya apakah Keycloak menerima permintaan itu, bukan apa kata server surat.
   */
  async recordKeycloakHandoff(input: MailHandoffRecord): Promise<void> {
    const status: MailStatus = input.accepted ? "handed_to_keycloak" : "failed";
    await this.store.record({
      identityIssuer: input.identity.issuer,
      identitySubject: input.identity.subject,
      employeeRef: input.employeeRef,
      kind: input.kind,
      toMasked: input.email ? maskEmail(input.email) : "•••",
      transport: "keycloak",
      status,
      serverReply: input.accepted
        ? "Diserahkan ke Akun SQ (Keycloak); balasan server surat tidak tersimpan di sana."
        : "Akun SQ (Keycloak) menolak permintaan pengiriman.",
      errorCode: null,
      requestedByRef: input.requestedByRef,
    });
  }

  /**
   * Surel uji, hanya ke alamat pengirimnya sendiri. Alamat bebas akan menjadikan Admin SQ pengirim
   * surel ke mana saja, dan alamat pegawai tidak boleh dipakai menguji apa pun (HUB-IMPL-028 §7).
   */
  async sendTest(requestedByRef: string): Promise<{
    to: string;
    status: MailStatus;
    serverReply: string | null;
    at: string;
    sentCopy: SentCopyResult | null;
  }> {
    if (this.config.mode === "keycloak" || !this.sender) {
      throw new StaffMailUnavailableError("AKUN_MAIL_MODE masih keycloak; tidak ada pengirim sendiri untuk diuji.");
    }
    const to = this.config.from;
    const envelope = newEnvelope(this.sender.from);
    const message: StaffMailMessage = {
      to,
      subject: "Uji kirim Akun SQ",
      text: [
        "Ini surel uji dari SQ Hub.",
        "",
        "Bila Anda menerimanya, jalur SMTP Akun SQ bekerja dan balasan server suratnya tersimpan di",
        "Admin SQ. Salinannya juga disimpan di folder Sent kotak surat ini.",
        "Tidak ada tindakan yang perlu dilakukan.",
      ].join("\n"),
    };
    const result = await this.sender.send(message, envelope);
    const copying = result.status === "sent" && this.copier !== null;
    const deliveryId = await this.store.record({
      identityIssuer: "sq-hub:test",
      identitySubject: "sq-hub:test",
      employeeRef: null,
      kind: "test",
      toMasked: maskEmail(to),
      transport: this.transport,
      status: result.status,
      serverReply: result.serverReply,
      errorCode: result.errorCode,
      requestedByRef,
      sentCopy: copying ? "pending" : null,
    });
    // Surel uji ditunggu sampai salinannya selesai: tombol ini justru dipakai untuk memeriksa
    // jalurnya, termasuk apakah salinan di folder Sent ikut tersimpan.
    const sentCopy = copying ? await this.keepCopy(deliveryId, message, envelope, []) : null;
    // Jam server, bukan jam peramban: yang dicari HC adalah kapan surelnya benar-benar diserahkan.
    return {
      to: maskEmail(to),
      status: result.status,
      serverReply: result.serverReply,
      at: new Date().toISOString(),
      sentCopy,
    };
  }

  recent(identity: { issuer: string; subject: string }, limit?: number): Promise<MailDelivery[]> {
    return this.store.recent(identity, limit);
  }

  lastOfKind(identity: { issuer: string; subject: string }, kind: MailKind) {
    return this.store.lastOfKind(identity, kind);
  }

  recentForMany(identity: { issuer: string; subjects: string[] }, perSubject?: number) {
    return this.store.recentForMany(identity, perSubject);
  }
}

/** Server surat menolak atau tidak bisa dihubungi; catatannya sudah ditulis sebelum ini dilempar. */
export class StaffMailSendError extends Error {
  readonly code = "MAIL_SEND_FAILED";
  constructor(readonly serverCode: string | null) {
    super("Server surat tidak menerima surel ini.");
    this.name = "StaffMailSendError";
  }
}

export class StaffMailUnavailableError extends Error {
  readonly code = "MAIL_SENDER_UNAVAILABLE";
  constructor(message: string) {
    super(message);
    this.name = "StaffMailUnavailableError";
  }
}

/**
 * Semua bentuk tautan aktivasi yang tidak boleh sampai ke salinan: tautannya utuh, fragmennya,
 * dan tokennya sendiri. Penyimpan salinan juga mencari bentuk terkode dan potongannya.
 */
export function secretsOfLink(linkUrl: string): string[] {
  const secrets = [linkUrl];
  const hash = linkUrl.indexOf("#");
  if (hash >= 0) secrets.push(linkUrl.slice(hash + 1));
  const token = /[#?&]t=([^&#\s]+)/.exec(linkUrl)?.[1];
  if (token) secrets.push(token, decodeURIComponentSafe(token));
  return secrets;
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function activationMailText(request: ActivationMailRequest): string {
  if (request.organ) {
    return [
      "Assalamu'alaikum.",
      "",
      "Akun SQ Anda untuk Portal Organ Yayasan Sabilul Qur'an sudah disiapkan. Buka tautan ini untuk membuat kata sandinya:",
      request.linkUrl,
      "",
      `Tautan berlaku ${request.expiresInHours} jam dan hanya bisa dipakai satu kali.`,
      "",
      `Sesudah itu masuk ke Portal Organ dengan ${request.organ.username} dan kata sandi baru itu.`,
      "Saat masuk pertama, Anda diminta memasang aplikasi autentikator di HP.",
      "",
      "Tautan ini khusus untuk Anda. Jangan diteruskan kepada siapa pun.",
      "Bila Anda tidak merasa meminta ini, abaikan surel ini.",
    ].join("\n");
  }
  return [
    "Assalamu'alaikum.",
    "",
    "Akun SQ Anda sudah disiapkan. Buka tautan ini untuk membuat kata sandinya:",
    request.linkUrl,
    "",
    `Tautan berlaku ${request.expiresInHours} jam dan hanya bisa dipakai satu kali.`,
    "",
    "Sesudah itu Anda masuk ke aplikasi yayasan dengan NIP Anda dan kata sandi baru itu.",
    "",
    "Tautan ini khusus untuk Anda. Jangan diteruskan kepada siapa pun.",
    "Bila Anda tidak merasa meminta ini, abaikan surel ini dan beri tahu bagian SDM.",
  ].join("\n");
}
