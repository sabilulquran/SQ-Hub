import type { StaffMailConfig } from "./config.js";
import {
  maskEmail,
  type MailDelivery,
  type MailDeliveryStore,
  type MailKind,
  type MailStatus,
  type MailTransport,
} from "./deliveries.js";
import type { StaffMailSender } from "./sender.js";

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
  constructor(
    private readonly config: StaffMailConfig,
    private readonly sender: StaffMailSender | null,
    private readonly store: MailDeliveryStore,
  ) {}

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
    const result = await this.sender.send({
      to: request.email,
      subject: "Buat kata sandi Akun SQ Anda",
      text: activationMailText(request),
    });
    await this.store.record({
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
    });
    if (result.status !== "sent") {
      // Barisnya sudah ditulis, jadi buktinya tersimpan; yang tidak boleh adalah pemanggilnya
      // mengira surelnya berangkat. Itu persis kebutaan yang membuat kasus 17-18 Desember tidak
      // terlihat: layar mengatakan "terkirim" sementara tidak ada yang sampai.
      throw new StaffMailSendError(result.errorCode);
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
  async sendTest(
    requestedByRef: string,
  ): Promise<{ to: string; status: MailStatus; serverReply: string | null; at: string }> {
    if (this.config.mode === "keycloak" || !this.sender) {
      throw new StaffMailUnavailableError("AKUN_MAIL_MODE masih keycloak; tidak ada pengirim sendiri untuk diuji.");
    }
    const to = this.config.from;
    const result = await this.sender.send({
      to,
      subject: "Uji kirim Akun SQ",
      text: [
        "Ini surel uji dari SQ Hub.",
        "",
        "Bila Anda menerimanya, jalur SMTP Akun SQ bekerja dan balasan server suratnya tersimpan di",
        "Admin SQ. Tidak ada tindakan yang perlu dilakukan.",
      ].join("\n"),
    });
    await this.store.record({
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
    });
    // Jam server, bukan jam peramban: yang dicari HC adalah kapan surelnya benar-benar diserahkan.
    return {
      to: maskEmail(to),
      status: result.status,
      serverReply: result.serverReply,
      at: new Date().toISOString(),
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

export function activationMailText(request: ActivationMailRequest): string {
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
