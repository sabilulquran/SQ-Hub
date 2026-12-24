import { z } from "zod";

import type { ActorRef } from "../application-access/types.js";
import {
  IdentityManagementError,
  type IdentityManagement,
} from "../identity-management/client.js";
import type { LifecycleAuditWriter } from "../staff-lifecycle/audit.js";
import type { ActivationChannel, ActivationIdentity, StaffActivationStore, StaffContact } from "./store.js";
import { contactKey, normalizeWhatsapp, ORGAN_LINK_CLIENT } from "./store.js";

/**
 * HUB-IMPL-027 — the activation link HC sends over WhatsApp.
 *
 * The link, the page the employee opens, and the write to Keycloak all live here, in Akun SQ,
 * because the password belongs to Akun SQ. HCIS only asks for a link and shows it once.
 *
 * Owner decision 2026-12-18: "ya ga masalah sih aktivasi hcis tapi linknya pake akun SQ untuk awal".
 */

export const ACTIVATION_LINK_TTL_HOURS = 12;

export const issueLinkSchema = z
  .object({
    employeeNumber: z.string().trim().min(1).max(80),
    identitySubject: z.string().trim().min(1).max(512),
    /** The number HC will send the link to; kept so a later change drops the verified mark. */
    whatsapp: z.string().trim().min(6).max(32),
    requestedBy: z.object({ accountId: z.string().uuid() }).strict(),
  })
  .strict();

export const contactStatusSchema = z
  .object({
    identitySubjects: z.array(z.string().trim().min(1).max(512)).min(1).max(200),
    /** Ask Keycloak for the live e-mail state; only for a single subject. */
    refresh: z.boolean().optional(),
  })
  .strict();

/** HUB-IMPL-028 §6: satu halaman panel HC, bukan seluruh pegawai. */
export const mailDeliveriesSchema = z
  .object({
    identitySubjects: z.array(z.string().trim().min(1).max(512)).min(1).max(50),
    perSubject: z.number().int().min(1).max(20).optional(),
  })
  .strict();

export const completeSchema = z
  .object({
    token: z.string().min(16).max(256),
    password: z.string().min(12).max(128),
  })
  .strict();

export const previewSchema = z.object({ token: z.string().min(16).max(256) }).strict();

export const verifyEmailSchema = z
  .object({ email: z.string().trim().email().max(254) })
  .strict();

export type StaffActivationErrorCode =
  | "STAFF_NOT_FOUND"
  | "EMPLOYEE_IDENTITY_CONFLICT"
  | "PASSWORD_ALREADY_SET"
  | "ACTIVATION_LINK_INVALID"
  | "ACTIVATION_LINK_SUPERSEDED"
  | "ACTIVATION_LINK_EXPIRED"
  | "ACTIVATION_ALREADY_DONE"
  // ACT-PAR-001: aktivasi sudah dipakai lewat pasangan tautan ini, dan kita tahu lewat yang mana.
  | "ACTIVATION_DONE_VIA_WHATSAPP"
  | "ACTIVATION_DONE_VIA_EMAIL"
  | "REFRESH_NEEDS_ONE_SUBJECT"
  | "CONTACT_EMAIL_TAKEN"
  | "CONTACT_EMAIL_NOT_ON_FILE"
  | "EMAIL_VERIFICATION_TOO_SOON"
  | "PASSWORD_REJECTED"
  | "ACTIVATION_UNAVAILABLE";

/** Alamat yang boleh muncul di jawaban API dan di layar: cukup untuk dikenali pemiliknya. */
export function samarkanSurel(address: string): string | null {
  // Satu `@` saja. "a@b@c.id" dulu menjadi "a•@b" -- menyebut domain yang salah dengan yakin,
  // yang lebih buruk daripada tidak menyebut apa pun.
  const bagian = address.split("@");
  if (bagian.length !== 2) return null;
  const [nama = "", domain = ""] = bagian;
  if (!nama || !domain) return null;
  // Selalu sisakan sedikitnya satu huruf tertutup. "ab@x.id" dulu menjadi "ab•@x.id": seluruh
  // nama terbaca, dan tanda samar itu justru mengarang huruf ketiga yang tidak ada.
  const terbuka = Math.max(0, Math.min(2, nama.length - 1));
  return `${nama.slice(0, terbuka)}${"•".repeat(nama.length - terbuka)}@${domain}`;
}

/** Bagian pencatat kiriman surel yang dipakai jalur verifikasi; sengaja sekecil yang dipakai. */
export interface VerificationMailLog {
  recordKeycloakHandoff(input: {
    identity: { issuer: string; subject: string };
    employeeRef: string | null;
    email: string | null;
    accepted: boolean;
    requestedByRef: string;
    kind?: "activation" | "email_verification" | "test";
  }): Promise<void>;
  lastOfKind(
    subject: string,
    kind: "activation" | "email_verification" | "test",
  ): Promise<{ occurredAt: string } | null>;
}

/**
 * Jeda minimum antara dua permintaan verifikasi untuk satu akun.
 *
 * Pada 21 Des 2026 pukul 08.24 WIB tercatat tiga permintaan beruntun dalam satu menit dari satu
 * pegawai: tombolnya tidak memberi tanda apa pun, jadi ia menekannya berulang kali. Layar sudah
 * diperbaiki, tetapi penjagaan yang sesungguhnya ada di sini -- memuat ulang halaman akan
 * mengembalikan tombol yang bisa ditekan lagi.
 *
 * Batasnya, dikatakan apa adanya: ini menahan permintaan yang BERURUTAN. Dua permintaan yang
 * benar-benar bersamaan (dua tab, dua ketukan dalam milidetik yang sama) sama-sama membaca
 * keadaan "belum ada kiriman" sebelum salah satunya menulis, jadi keduanya lolos. Menutup itu
 * menuntut kunci atau unique index beserta migration-nya; tiga surel menjadi dua bukan alasan
 * yang cukup untuk itu, dan keputusannya dicatat sebagai DRAFT di HUB-IMPL-028 §7.7.
 */
export const EMAIL_VERIFICATION_MIN_INTERVAL_SECONDS = 60;

export class StaffActivationError extends Error {
  constructor(
    readonly code: StaffActivationErrorCode,
    readonly statusCode: number,
  ) {
    super(code);
    this.name = "StaffActivationError";
  }
}

/**
 * HUB-IMPL-027 — kenapa sebuah tautan yang dimatikan ditolak, dengan kata yang benar.
 *
 * Satu tautan baru mematikan tautan sebelumnya (`superseded`). Itu kejadian yang wajar: HC menekan
 * tombolnya dua kali, lalu mengirim pesan yang pertama. Tanpa pembedaan ini pegawai yang membuka
 * tautan itu dijawab `ACTIVATION_LINK_INVALID`, yang di halaman aktivasi berbunyi "Pastikan tautan
 * disalin utuh" -- menuduh dia salah menyalin tautan yang sebenarnya disalin dengan benar, dan
 * menyembunyikan satu-satunya hal yang menolong: ada tautan yang lebih baru.
 *
 * `email_link_used` berarti kata sandinya memang sudah dibuat, lewat tautan surel. Itu persis yang
 * sudah dikatakan `ACTIVATION_ALREADY_DONE`.
 *
 * `paired_link_used` (ACT-PAR-001) sama artinya dari sisi pemegangnya: aktivasi dikirim lewat
 * WhatsApp dan surel sekaligus, ia memakai yang satu, lalu membuka yang lain. Jawabannya harus
 * "akunnya sudah aktif, silakan masuk", bukan tuduhan bahwa tautannya salah.
 *
 * `send_failed` dan sebab lain tetap `ACTIVATION_LINK_INVALID`: tautannya tidak pernah sampai ke
 * tangan siapa pun, jadi yang memegangnya memang bukan pemiliknya.
 */
export function penolakanTautanMati(
  revokedReason: string | null,
  usedChannel: ActivationChannel | null = null,
): StaffActivationError {
  if (revokedReason === "superseded") return new StaffActivationError("ACTIVATION_LINK_SUPERSEDED", 410);
  if (revokedReason === "email_link_used") return new StaffActivationError("ACTIVATION_ALREADY_DONE", 409);
  // ACT-PAR-001: pasangannya yang dipakai lebih dulu. Orang ini memegang tautan yang benar, dikirim
  // ke kontaknya yang benar; ia hanya membuka yang kedua. Menjawab "tautan tidak sah" di sini akan
  // membuatnya mengira pengirimannya gagal, padahal akunnya sudah aktif dan ia tinggal masuk.
  if (revokedReason === "paired_link_used") {
    if (usedChannel === "whatsapp") return new StaffActivationError("ACTIVATION_DONE_VIA_WHATSAPP", 409);
    if (usedChannel === "email") return new StaffActivationError("ACTIVATION_DONE_VIA_EMAIL", 409);
    return new StaffActivationError("ACTIVATION_ALREADY_DONE", 409);
  }
  return new StaffActivationError("ACTIVATION_LINK_INVALID", 404);
}

/** ORGAN-IMPL-002 §3.4: what the activation page needs to know about Organ Yayasan accounts. */
export interface OrganActivationPort {
  isOrganProvisionedIdentity(identity: { issuer: string; subject: string; employeeId?: string }): Promise<boolean>;
  /** Where an organ member signs in after setting a password; null while Portal Organ is off. */
  readonly signInUrl: string | null;
}

export interface ActivationLinkIssued {
  url: string;
  expiresAt: string;
  expiresInHours: number;
  /**
   * ACT-PAR-001: apa yang terjadi pada pasangan surelnya, supaya panel HC bisa mengatakannya
   * alih-alih diam. `not_applicable` berarti akun ini memang tidak punya alamat surel.
   */
  email: { status: "sent" | "failed" | "not_applicable"; maskedEmail: string | null };
}

/** ACT-PAR-001: pengirim surel aktivasi, sekecil yang dipakai jalur ini. */
export interface ParallelActivationMail {
  sendActivationMail(input: {
    identity: { issuer: string; subject: string };
    username: string;
    employeeRef: string | null;
    email: string;
    requestedByRef: string;
  }): Promise<boolean>;
}

export interface ContactStatus {
  identitySubject: string;
  emailVerified: boolean;
  emailPresent: boolean;
  whatsappVerified: boolean;
}

/** Last four digits only: enough for HC to recognise the number, never the number itself. */
function contactHint(value: string): string {
  const digits = value.replace(/[^0-9]/g, "");
  return digits.length <= 4 ? digits : digits.slice(-4);
}

export class StaffActivationService {
  constructor(
    private readonly identityManagement: IdentityManagement,
    private readonly store: StaffActivationStore,
    private readonly audit: LifecycleAuditWriter,
    private readonly linkOrigin: string,
    /**
     * HUB-IMPL-028 §2: benar bila surel aktivasi dikirim SQ Hub sendiri. Maka tidak ada token
     * Keycloak yang perlu dicabut, sehingga alamat surel pegawai tidak perlu dikosongkan --
     * pengosongan itu hanya mekanisme peralihan untuk token `execute-actions-email` yang lama.
     */
    private readonly ownsActivationMail = false,
    private readonly ttlHours: number = ACTIVATION_LINK_TTL_HOURS,
    /**
     * HUB-IMPL-028 §5: pencatat kiriman surel. Verifikasi alamat tetap dikirim Keycloak -- token
     * tautannya milik Keycloak dan tidak bisa diminta lewat API mana pun, jadi SQ Hub tidak bisa
     * mengirimnya sendiri -- tetapi permintaannya dicatat di tempat yang sama dengan aktivasi,
     * supaya HC melihat seluruh riwayat satu orang pada satu daftar.
     */
    private readonly mailLog?: VerificationMailLog,
    /**
     * ORGAN-IMPL-002 §3.4: an Organ Yayasan identity SQ Hub created itself redeems its link on the
     * same page. Hub's own record decides that, never a Keycloak attribute; without this port every
     * identity without an HCIS employee link is refused exactly as before.
     */
    private readonly organ?: OrganActivationPort,
    /**
     * ACT-PAR-001: dengan ini, satu permintaan tautan dari HCIS mengirimkan WhatsApp **dan** surel
     * sekaligus. Tanpanya jalurnya tetap seperti dulu, WhatsApp saja -- jadi lingkungan yang belum
     * memasangnya tidak berubah diam-diam.
     */
    private readonly parallelMail?: ParallelActivationMail,
  ) {}

  /**
   * `organ` only for an identity Hub created for an Organ Yayasan membership and that is not staff,
   * and only on a link SQ Hub issued itself: a link from a machine client (HCIS) never opens the
   * organ exception in `setActivationPassword`.
   */
  private async accountKind(
    identity: { issuer: string; subject: string; employeeId?: string },
    issuedByClient: string,
  ): Promise<"staff" | "organ"> {
    if (identity.employeeId || !this.organ || issuedByClient !== ORGAN_LINK_CLIENT) return "staff";
    return (await this.organ.isOrganProvisionedIdentity(identity)) ? "organ" : "staff";
  }

  private identity(subject: string): ActivationIdentity {
    return { issuer: this.identityManagement.issuer, subject };
  }

  /** The identity must exist, be this employee's, be enabled, and still owe a password. */
  private async pendingIdentity(employeeNumber: string, subject: string) {
    let identity;
    try {
      identity = await this.identityManagement.inspect(subject);
    } catch (error) {
      if (error instanceof IdentityManagementError) {
        throw new StaffActivationError("ACTIVATION_UNAVAILABLE", 503);
      }
      throw error;
    }
    if (!identity) throw new StaffActivationError("STAFF_NOT_FOUND", 404);
    if (identity.username.toLowerCase() !== employeeNumber.toLowerCase()) {
      throw new StaffActivationError("EMPLOYEE_IDENTITY_CONFLICT", 409);
    }
    if (!identity.enabled) throw new StaffActivationError("STAFF_NOT_FOUND", 404);
    if (!(identity.requiredActions ?? []).includes("UPDATE_PASSWORD")) {
      throw new StaffActivationError("PASSWORD_ALREADY_SET", 409);
    }
    return identity;
  }

  async issueLink(input: unknown, clientId: string): Promise<ActivationLinkIssued> {
    const parsed = issueLinkSchema.parse(input);
    const actor: ActorRef = {
      kind: "service",
      ref: `${clientId}:hcis-account:${parsed.requestedBy.accountId}`,
    };
    const identity = this.identity(parsed.identitySubject);
    const pending = await this.pendingIdentity(parsed.employeeNumber, parsed.identitySubject);
    // ORGAN-IMPL-002 §3.4: an Organ Yayasan account's activation belongs to SQ Hub alone. A machine
    // client may neither supersede its link nor overwrite its WhatsApp number.
    if (!pending.employeeId && this.organ && (await this.organ.isOrganProvisionedIdentity(pending))) {
      throw new StaffActivationError("EMPLOYEE_IDENTITY_CONFLICT", 409);
    }

    // The number is recorded before the link is sent, so redeeming it only has to stamp the time.
    await this.store.recordContact({
      identity,
      channel: "whatsapp",
      value: normalizeWhatsapp(parsed.whatsapp),
      verifiedAt: null,
      method: "activation_link_issued",
    });

    const link = await this.store.issueLink({
      identity,
      employeeNumber: parsed.employeeNumber,
      channel: "whatsapp",
      contactHint: contactHint(parsed.whatsapp),
      issuedByRef: actor.ref,
      issuedByClient: clientId,
      ttlMinutes: this.ttlHours * 60,
    });

    await this.audit.write({
      actor,
      action: "staff_identity.activation_link_issued",
      identity: { issuer: identity.issuer, subject: identity.subject },
      outcome: "succeeded",
      // Never the token, never the number: only which link, which channel, and for how long.
      payload: { linkId: link.id, channel: "whatsapp", expiresAt: link.expiresAt.toISOString() },
    });

    return {
      url: `${this.linkOrigin}/aktivasi#t=${link.token}`,
      expiresAt: link.expiresAt.toISOString(),
      expiresInHours: this.ttlHours,
      email: await this.kirimPasanganSurel(identity, parsed.employeeNumber, actor.ref),
    };
  }

  /**
   * ACT-PAR-001 — pasangan surel dari tautan WhatsApp yang baru saja diterbitkan.
   *
   * Keputusan owner 24 Des 2026: keduanya berjalan paralel, dan yang dipakai lebih dulu mematikan
   * pasangannya. Sebelumnya surel hanya berangkat bila WhatsApp gagal, sehingga pegawai yang
   * nomornya salah ketik tidak punya jalan kedua sama sekali.
   *
   * Kegagalannya tidak pernah menggagalkan permintaan: tautan WhatsApp-nya sudah terbit dan akan
   * dikirim HCIS. Yang terjadi dikembalikan apa adanya supaya panel HC bisa mengatakannya.
   */
  private async kirimPasanganSurel(
    identity: ActivationIdentity,
    employeeNumber: string,
    requestedByRef: string,
  ): Promise<ActivationLinkIssued["email"]> {
    if (!this.parallelMail) return { status: "not_applicable", maskedEmail: null };
    let current: { email: string | null; employeeId?: string | null } | null;
    try {
      current = await this.identityManagement.inspect(identity.subject);
    } catch {
      return { status: "failed", maskedEmail: null };
    }
    const address = current?.email?.trim().toLowerCase() ?? null;
    if (!address) return { status: "not_applicable", maskedEmail: null };
    try {
      const sent = await this.parallelMail.sendActivationMail({
        identity,
        username: employeeNumber,
        employeeRef: current?.employeeId ?? null,
        email: address,
        requestedByRef,
      });
      // `false` berarti SQ Hub tidak memegang surel aktivasi di lingkungan ini, jadi tidak ada
      // tautan kedua yang berangkat barusan. Itu bukan "akun ini tidak punya alamat surel" --
      // alamatnya ada, dan panel HC akan mengatakan kebalikan dari yang terjadi.
      return { status: sent ? "sent" : "failed", maskedEmail: samarkanSurel(address) };
    } catch {
      return { status: "failed", maskedEmail: samarkanSurel(address) };
    }
  }

  /** What the activation page shows before the employee types anything. */
  async preview(input: unknown): Promise<{ employeeNumber: string; expiresAt: string; account: "staff" | "organ" }> {
    const parsed = previewSchema.parse(input);
    const row = await this.store.findLiveByToken(parsed.token);
    if (!row) throw new StaffActivationError("ACTIVATION_LINK_INVALID", 404);
    if (row.revokedAt) {
      throw penolakanTautanMati(
        row.revokedReason,
        row.revokedReason === "paired_link_used"
          ? await this.store.usedChannel({ issuer: row.identityIssuer, subject: row.identitySubject })
          : null,
      );
    }
    if (row.consumedAt) throw new StaffActivationError("ACTIVATION_ALREADY_DONE", 409);
    if (row.expiresAt.getTime() <= Date.now()) {
      throw new StaffActivationError("ACTIVATION_LINK_EXPIRED", 410);
    }
    // The other direction of "one link used, the other expires": if Keycloak no longer owes a
    // password, the e-mailed link has already been used. Asked live, never cached.
    let pending;
    try {
      pending = await this.pendingIdentity(row.employeeNumber, row.identitySubject);
    } catch (error) {
      if (error instanceof StaffActivationError && error.code === "PASSWORD_ALREADY_SET") {
        await this.store.revokeLive(
          { issuer: row.identityIssuer, subject: row.identitySubject },
          "email_link_used",
        );
        throw new StaffActivationError("ACTIVATION_ALREADY_DONE", 409);
      }
      throw error;
    }
    return {
      employeeNumber: row.employeeNumber,
      expiresAt: row.expiresAt.toISOString(),
      account: await this.accountKind(pending, row.issuedByClient),
    };
  }

  /** The employee's own password, written to Akun SQ, and the e-mailed link put beyond use. */
  async complete(input: unknown): Promise<{ employeeNumber: string; signInPath: string; account: "staff" | "organ" }> {
    const parsed = completeSchema.parse(input);
    const row = await this.store.findLiveByToken(parsed.token);
    if (!row) throw new StaffActivationError("ACTIVATION_LINK_INVALID", 404);
    if (row.revokedAt) {
      throw penolakanTautanMati(
        row.revokedReason,
        row.revokedReason === "paired_link_used"
          ? await this.store.usedChannel({ issuer: row.identityIssuer, subject: row.identitySubject })
          : null,
      );
    }
    if (row.consumedAt) throw new StaffActivationError("ACTIVATION_ALREADY_DONE", 409);
    if (row.expiresAt.getTime() <= Date.now()) {
      throw new StaffActivationError("ACTIVATION_LINK_EXPIRED", 410);
    }

    const identity = { issuer: row.identityIssuer, subject: row.identitySubject };
    // The same binding `preview` checks. `preview` is a separate call that nothing forces a client
    // to make, so the check that the subject still belongs to this NIP belongs here too, where the
    // password is actually written.
    const current = await this.pendingIdentity(row.employeeNumber, row.identitySubject);
    const account = await this.accountKind(current, row.issuedByClient);
    // Claimed first, so two open tabs cannot both write; reopened if the write never happened.
    if (!(await this.store.consume(row.id))) {
      throw new StaffActivationError("ACTIVATION_ALREADY_DONE", 409);
    }

    // Clearing the e-mail is the revocation, and it costs the employee their only self-service
    // password recovery, so it is done only while there is something to revoke. Keycloak's
    // execute-actions token lives exactly as long as ACTIVATION_LINK_TTL_HOURS; past that the
    // e-mailed link is dead on its own and the address stays where it is.
    // HUB-IMPL-028 §2: hanya untuk tautan WhatsApp, dan hanya selama masa peralihan. Tautan surel
    // yang dikirim SQ Hub sendiri adalah baris pada tabel yang sama, jadi indeks parsial "satu
    // tautan hidup per identitas" sudah menggugurkan pasangannya -- tidak ada token Keycloak untuk
    // dicabut, dan alamat pegawai tidak perlu dikorbankan.
    // Membuka tautan surel hanya membuktikan alamat yang tautannya dikirimi. Bila alamat Akun SQ
    // sudah berganti sejak tautan itu terbit, yang terbukti bukan alamat yang sekarang, jadi
    // `emailVerified` tidak dibubuhkan -- pemiliknya membuktikannya sendiri dari laman akun.
    const sentTo = row.channel === "email"
      ? (await this.store.contactsFor(identity)).find((item) => item.channel === "email")?.value ?? null
      : null;
    const provesEmail = sentTo !== null && sentTo === (current.email ?? "").trim().toLowerCase();

    // ORGAN-IMPL-002 §3.4: AKUN_MAIL_MODE=smtp moves only the employee's mail to SQ Hub. An organ
    // member's fallback is still Keycloak's execute-actions e-mail, so it is revoked the same way.
    const lastEmail = row.channel === "whatsapp" && (!this.ownsActivationMail || account === "organ")
      ? await this.store.lastPasswordEmailAt(identity)
      : null;
    const revokeEmailLink = lastEmail !== null
      && Date.now() - lastEmail.getTime() < ACTIVATION_LINK_TTL_HOURS * 60 * 60 * 1000;

    let cleared: string | null;
    try {
      const result = await this.identityManagement.setActivationPassword(
        row.identitySubject,
        parsed.password,
        { revokeEmailLink, markEmailVerified: provesEmail, organIdentity: account === "organ" },
      );
      cleared = result.clearedEmail;
    } catch (error) {
      if (error instanceof IdentityManagementError && error.code === "IDENTITY_ACTION_NOT_PENDING") {
        throw new StaffActivationError("ACTIVATION_ALREADY_DONE", 409);
      }
      await this.store.reopen(row.id);
      if (error instanceof IdentityManagementError && error.code === "PASSWORD_REJECTED") {
        throw new StaffActivationError("PASSWORD_REJECTED", 422);
      }
      if (error instanceof IdentityManagementError) {
        throw new StaffActivationError("ACTIVATION_UNAVAILABLE", 503);
      }
      throw error;
    }

    const contacts = await this.store.contactsFor(identity);
    // Membuka tautan membuktikan kontak yang dikirimi tautan itu, dan hanya itu. Tautan WhatsApp
    // membuktikan nomornya; tautan surel membuktikan alamatnya. Yang satunya tetap belum terbukti.
    const proved = contacts.find((item) => item.channel === row.channel);
    if (proved && (row.channel !== "email" || provesEmail)) {
      await this.store.recordContact({
        identity,
        channel: row.channel,
        value: proved.value,
        verifiedAt: new Date(),
        method: row.channel === "email" ? "activation_link_email" : "activation_link_whatsapp",
      });
    }
    if (cleared) {
      // The address is kept, unverified, so the account page can offer to verify it later.
      await this.store.recordContact({
        identity,
        channel: "email",
        value: cleared,
        verifiedAt: null,
        method: "revoked_for_whatsapp_activation",
      });
    }

    await this.audit.write({
      actor: { kind: "service", ref: `sq-hub:activation-link:${row.id}` },
      action: "staff_identity.activation_link_redeemed",
      identity,
      outcome: "succeeded",
      payload: { linkId: row.id, channel: row.channel, emailLinkRevoked: Boolean(cleared) },
    });

    // `account` is the only destination /auth/oidc/start understands; anything else silently
    // lands on the Hub home page.
    // ORGAN-IMPL-002 §3.4: an organ member signs in at Portal Organ, where Akun SQ then asks for
    // the authenticator the account still owes.
    if (account === "organ" && this.organ?.signInUrl) {
      return { employeeNumber: row.employeeNumber, signInPath: this.organ.signInUrl, account };
    }
    return { employeeNumber: row.employeeNumber, signInPath: "/api/auth/oidc/start?returnTo=account", account };
  }

  /**
   * What the employee's own account page shows about their two contacts. The e-mail's verified
   * state stays Keycloak's to answer; what Hub adds is whether the WhatsApp number was proved, and
   * the address an activation through WhatsApp set aside so it can be put back here.
   */
  async accountContacts(subject: string): Promise<{ whatsappVerified: boolean; pendingEmail: string | null }> {
    const identity = this.identity(subject);
    const contacts = await this.store.contactsFor(identity);
    const email = contacts.find((item) => item.channel === "email");
    const whatsapp = contacts.find((item) => item.channel === "whatsapp");
    return {
      whatsappVerified: Boolean(whatsapp?.verifiedAt),
      pendingEmail: email && !email.verifiedAt ? email.value : null,
    };
  }

  /**
   * The employee puts their address back and asks Akun SQ to prove it. Owner rule 2026-12-18:
   * e-mail verification follows from the account page, it is never forced at activation.
   */
  async verifyEmailFromAccount(subject: string, input: unknown): Promise<{ sent: true }> {
    const parsed = verifyEmailSchema.parse(input);
    const email = parsed.email.toLowerCase();
    // Only an address Akun SQ already holds for this person. An employee who could name any
    // address could take a colleague's: `loginWithEmailAllowed` would then resolve that colleague's
    // own address to this account at sign-in, the colleague could no longer register it
    // (DUPLICATE_EMAIL), and our domain would post verification mail wherever they liked. HC owns
    // the address in HCIS; this page only proves the one on file.
    const onFile = await this.store.contactsFor(this.identity(subject));
    const known = onFile.find((item) => item.channel === "email")?.value;
    // Not swallowed: an unreachable Keycloak must not be reported as "that is not your address".
    const current = (await this.identityManagement.inspect(subject))?.email?.toLowerCase();
    if (email !== known && email !== current) {
      throw new StaffActivationError("CONTACT_EMAIL_NOT_ON_FILE", 409);
    }
    const last = await this.mailLog?.lastOfKind(subject, "email_verification");
    if (last) {
      const sinceSeconds = (Date.now() - new Date(last.occurredAt).getTime()) / 1000;
      if (sinceSeconds < EMAIL_VERIFICATION_MIN_INTERVAL_SECONDS) {
        throw new StaffActivationError("EMAIL_VERIFICATION_TOO_SOON", 429);
      }
    }
    const terjemahkan = (error: unknown): never => {
      if (error instanceof IdentityManagementError) {
        if (error.code === "DUPLICATE_EMAIL") throw new StaffActivationError("CONTACT_EMAIL_TAKEN", 409);
        if (error.code === "STAFF_NOT_FOUND") throw new StaffActivationError("STAFF_NOT_FOUND", 404);
        throw new StaffActivationError("ACTIVATION_UNAVAILABLE", 503);
      }
      throw error;
    };
    try {
      await this.identityManagement.restoreEmail(subject, email);
    } catch (error) {
      terjemahkan(error);
    }
    // Dicatat SEBELUM dikirim, dan itu disengaja: baris inilah yang menahan permintaan berikutnya,
    // jadi pencatatan yang gagal tidak boleh berubah menjadi pengiriman berulang. Bila penulisannya
    // gagal, tidak ada surel yang berangkat sama sekali dan pegawai boleh mencoba lagi. Urutan
    // sebaliknya akan membuat setiap kegagalan menulis melepas jedanya sekaligus menyembunyikan
    // surel yang sudah terkirim.
    await this.mailLog?.recordKeycloakHandoff({
      identity: this.identity(subject),
      employeeRef: null,
      email,
      accepted: true,
      requestedByRef: `akun-sq:${subject}`,
      kind: "email_verification",
    });
    try {
      await this.identityManagement.sendEmailVerification(subject);
    } catch (error) {
      // Keycloak menolak sesudah barisnya ditulis: baris kedua yang mengatakan itu, supaya riwayat
      // orang ini tidak berhenti pada "diserahkan" untuk surel yang tidak pernah berangkat.
      await this.mailLog?.recordKeycloakHandoff({
        identity: this.identity(subject),
        employeeRef: null,
        email,
        accepted: false,
        requestedByRef: `akun-sq:${subject}`,
        kind: "email_verification",
      });
      terjemahkan(error);
    }
    await this.store.recordContact({
      identity: this.identity(subject),
      channel: "email",
      value: email,
      verifiedAt: null,
      method: "account_page_verification_sent",
    });
    await this.audit.write({
      actor: { kind: "human", ref: `akun-sq:${subject}` },
      action: "staff_identity.email_verification_requested",
      identity: this.identity(subject),
      outcome: "succeeded",
      payload: { source: "account_page" },
    });
    return { sent: true };
  }

  async contactStatus(input: unknown): Promise<{ contacts: ContactStatus[] }> {
    const parsed = contactStatusSchema.parse(input);
    const subjects = [...new Set(parsed.identitySubjects)];
    if (parsed.refresh) {
      if (subjects.length !== 1) throw new StaffActivationError("REFRESH_NEEDS_ONE_SUBJECT", 400);
      await this.refreshEmailContact(subjects[0]!);
    }
    const identities = subjects.map((subject) => this.identity(subject));
    const stored = await this.store.contactsForMany(identities);
    return {
      contacts: identities.map((identity) =>
        toStatus(identity.subject, stored.get(contactKey(identity)) ?? []),
      ),
    };
  }

  /** One Keycloak read, used when HCIS reports a first sign-in, to pick up the e-mailed path. */
  private async refreshEmailContact(subject: string): Promise<void> {
    let identity;
    try {
      identity = await this.identityManagement.inspect(subject);
    } catch {
      return;
    }
    if (!identity || !identity.email) return;
    await this.store.recordContact({
      identity: this.identity(subject),
      channel: "email",
      value: identity.email.toLowerCase(),
      verifiedAt: identity.emailVerified ? new Date() : null,
      method: identity.emailVerified ? "keycloak_verify_email" : "keycloak_state",
    });
  }
}

function toStatus(subject: string, contacts: StaffContact[]): ContactStatus {
  const email = contacts.find((item) => item.channel === "email");
  const whatsapp = contacts.find((item) => item.channel === "whatsapp");
  return {
    identitySubject: subject,
    emailPresent: Boolean(email),
    emailVerified: Boolean(email?.verifiedAt),
    whatsappVerified: Boolean(whatsapp?.verifiedAt),
  };
}
