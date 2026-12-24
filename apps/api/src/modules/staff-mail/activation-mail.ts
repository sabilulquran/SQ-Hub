import type { LifecycleAuditWriter } from "../staff-lifecycle/audit.js";
import type { StaffActivationStore } from "../staff-activation/store.js";
import type { MailDelivery, MailKind } from "./deliveries.js";
import type { StaffMailService } from "./service.js";

/**
 * HUB-IMPL-028 §2 — jembatan antara daur hidup identitas dan surel aktivasi.
 *
 * Staff lifecycle tidak perlu tahu tabel tautan maupun SMTP: ia bertanya "sudah saya kirimkan?"
 * dan mendapat ya atau tidak. Tidak, berarti modenya masih `keycloak` dan pemanggilnya tetap
 * meminta Keycloak seperti sebelum HUB-IMPL-028.
 */
export interface ActivationMailPort {
  /** True bila SQ Hub sudah mengirim surel aktivasinya sendiri (dan mencatat hasilnya). */
  sendActivationMail(input: {
    identity: { issuer: string; subject: string };
    /**
     * Username Akun SQ, yang bagi pegawai adalah NIP-nya. Disimpan pada baris tautan karena
     * `complete()` mencocokkannya dengan `identity.username` sebelum kata sandi ditulis; rujukan
     * pegawai HCIS tidak boleh dipakai di sini, karena pencocokannya akan selalu gagal.
     */
    username: string;
    employeeRef: string | null;
    email: string;
    requestedByRef: string;
  }): Promise<boolean>;
  /** Jejak untuk jalur yang tetap lewat Keycloak; `accepted` false bila Keycloak menolak. */
  recordKeycloakHandoff(input: {
    identity: { issuer: string; subject: string };
    employeeRef: string | null;
    email: string | null;
    accepted: boolean;
    requestedByRef: string;
    /** Bawaannya tautan aktivasi; verifikasi alamat surel memakai 'email_verification'. */
    kind?: MailKind;
  }): Promise<void>;
}

/** Bacaan catatan kiriman untuk layar Admin SQ; satu identitas, satu subject. */
export interface MailDeliveryReader {
  recent(subject: string, limit?: number): Promise<MailDelivery[]>;
  recentForMany(subjects: string[], perSubject?: number): Promise<Map<string, MailDelivery[]>>;
  sendTest(
    requestedByRef: string,
  ): Promise<{ to: string; status: string; serverReply: string | null; at: string }>;
  readonly mode: string;
}

export class SqHubActivationMail implements ActivationMailPort, MailDeliveryReader {
  constructor(
    private readonly mail: StaffMailService,
    private readonly links: Pick<StaffActivationStore, "issueLink" | "recordContact" | "contactsFor" | "revokeLive">,
    private readonly audit: LifecycleAuditWriter,
    private readonly linkOrigin: string,
    private readonly ttlHours: number,
    /** Satu-satunya issuer yang dipakai SQ Hub; layar admin hanya memegang subject. */
    private readonly issuer: string,
  ) {}

  get mode(): string {
    return this.mail.transport;
  }

  recent(subject: string, limit?: number): Promise<MailDelivery[]> {
    return this.mail.recent({ issuer: this.issuer, subject }, limit);
  }

  recentForMany(subjects: string[], perSubject?: number): Promise<Map<string, MailDelivery[]>> {
    return this.mail.recentForMany({ issuer: this.issuer, subjects }, perSubject);
  }

  sendTest(requestedByRef: string) {
    return this.mail.sendTest(requestedByRef);
  }

  async sendActivationMail(input: {
    identity: { issuer: string; subject: string };
    username: string;
    employeeRef: string | null;
    email: string;
    requestedByRef: string;
  }): Promise<boolean> {
    if (!this.mail.ownsActivationMail) return false;

    // Alamatnya dicatat sebelum tautannya berangkat, supaya menukarkan tautan tinggal
    // membubuhkan waktunya -- sama seperti nomor WhatsApp pada HUB-IMPL-027. Alamat yang sudah
    // terbukti tidak diturunkan lagi menjadi belum terbukti hanya karena dikirimi tautan: yang
    // membatalkan bukti adalah alamatnya berganti, bukan surel yang dikirim ke alamat yang sama.
    const email = input.email.trim().toLowerCase();
    const known = (await this.links.contactsFor(input.identity)).find((item) => item.channel === "email");
    if (!known || known.value !== email) {
      await this.links.recordContact({
        identity: input.identity,
        channel: "email",
        value: email,
        verifiedAt: null,
        method: "activation_link_issued",
      });
    }

    // ACT-PAR-001: menerbitkannya hanya mencabut tautan **surel** lama orang ini. Pasangan
    // WhatsApp-nya dibiarkan hidup, karena keduanya memang dikirim bersamaan; "satu tautan
    // terpakai, tautan lain kedaluwarsa" kini ditegakkan saat salah satunya dipakai (`consume`),
    // bukan dengan melarang pasangannya ada.
    const link = await this.links.issueLink({
      identity: input.identity,
      employeeNumber: input.username,
      channel: "email",
      contactHint: null,
      issuedByRef: input.requestedByRef,
      issuedByClient: "sq-hub",
      ttlMinutes: this.ttlHours * 60,
    });

    // Menerbitkan tautan kredensial adalah peralihan keadaan yang harus punya jejak audit, sama
    // seperti tautan WhatsApp pada HUB-IMPL-027. Yang dicatat hanya tautan yang mana, salurannya,
    // dan sampai kapan; tidak pernah tokennya, tidak pernah alamatnya.
    await this.audit.write({
      actor: { kind: "service", ref: input.requestedByRef },
      action: "staff_identity.activation_link_issued",
      identity: input.identity,
      outcome: "succeeded",
      payload: { linkId: link.id, channel: "email", expiresAt: link.expiresAt.toISOString() },
    });

    try {
      // `sendActivationLink` menjawab `false` ketika tidak ada pengirim yang terpasang -- dan itu
      // terjadi **sesudah** barisnya tertulis. Tanpa penanganan di bawah, tautan hidup yang tidak
      // dipegang siapa pun tertinggal, dan panel HC membacanya sebagai "akun ini tidak punya
      // alamat surel": kebalikan dari yang sebenarnya terjadi.
      const terkirim = await this.mail.sendActivationLink({
        identity: input.identity,
        employeeRef: input.employeeRef,
        email: input.email,
        linkUrl: `${this.linkOrigin}/aktivasi#t=${link.token}`,
        expiresInHours: this.ttlHours,
        requestedByRef: input.requestedByRef,
      });
      if (!terkirim) {
        await this.links.revokeLive(input.identity, "send_failed", link.id);
        throw new Error("activation mail was not sent: no sender configured");
      }
      return true;
    } catch (error) {
      // Tautan yang tidak jadi berangkat tidak boleh tetap hidup: tidak ada yang memegangnya, dan
      // selama ia hidup tautan berikutnya hanya menggantikan tautan hantu. Catatan kirimannya
      // sudah ditulis sebelum ini, jadi buktinya tidak ikut hilang.
      //
      // ACT-PAR-001: tautan ini saja. Mencabut semuanya akan ikut membunuh tautan WhatsApp yang
      // baru saja berhasil dikirim, sehingga kegagalan surel justru meniadakan jalur yang jalan.
      await this.links.revokeLive(input.identity, "send_failed", link.id);
      throw error;
    }
  }

  async recordKeycloakHandoff(input: {
    identity: { issuer: string; subject: string };
    employeeRef: string | null;
    email: string | null;
    accepted: boolean;
    requestedByRef: string;
    kind?: MailKind;
  }): Promise<void> {
    await this.mail.recordKeycloakHandoff({ ...input, kind: input.kind ?? "activation" });
  }

  /**
   * HUB-IMPL-028 §5: kiriman terakhir dengan jenis tertentu, untuk menjawab "baru saja dikirim".
   * Dijawab database supaya tidak ada pemotongan senyap; tidak ada penyimpanan baru untuk ini.
   */
  lastOfKind(subject: string, kind: MailKind): Promise<MailDelivery | null> {
    return this.mail.lastOfKind({ issuer: this.issuer, subject }, kind);
  }
}
