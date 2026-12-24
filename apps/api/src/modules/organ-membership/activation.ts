import { createHash } from "node:crypto";

import type { ActorRef, ApplicationRecord, IdentityRef } from "../application-access/types.js";
import type { IdentityManagement, ManagedStaffIdentity } from "../identity-management/client.js";
import { KirimApiError } from "../kirim/errors.js";
import type { KirimService } from "../kirim/service.js";
import { ORGAN_LINK_CLIENT, type StaffActivationStore } from "../staff-activation/store.js";
import { StaffMailSendError, type StaffMailService } from "../staff-mail/service.js";
import type { Organ } from "./repository.js";

/**
 * ORGAN-IMPL-002 §3.4–§3.5 — the activation an Organ Yayasan member receives.
 *
 * WhatsApp first, through Kirim SQ as the consumer of Portal Organ's own application card, with
 * the same link, page and one-live-link rule as an employee's (HUB-IMPL-027). E-mail is the
 * fallback, never a second message alongside a WhatsApp that was handed over.
 *
 * The link is a credential: it goes into the message and nowhere else. It is never returned to
 * the screen, never logged, and never written to an audit payload.
 */

export type OrganActivationChannel = "whatsapp" | "email";

export interface OrganActivationStep {
  step: "activation_whatsapp" | "activation_email";
  target: "akun-sq";
  status: "succeeded" | "noop" | "failed";
  message: string;
}

export type OrganWhatsAppFailure = "WHATSAPP_NOT_CONNECTED" | "WHATSAPP_REJECTED" | "WHATSAPP_UNAVAILABLE";

export interface OrganWhatsAppSender {
  /** Hands one message to Kirim SQ. Never throws: every failure is a reason for the fallback. */
  send(input: { to: string; text: string; ref: string; idempotencyKey: string; expiresAt: string }): Promise<
    { ok: true } | { ok: false; code: OrganWhatsAppFailure }
  >;
}

/** Why WhatsApp was not used, in the words the administrator reads. */
const WHATSAPP_FAILURE: Record<OrganWhatsAppFailure | "NO_NUMBER", string> = {
  NO_NUMBER: "Tidak ada nomor WhatsApp untuk orang ini.",
  WHATSAPP_NOT_CONNECTED: "Kartu Portal Organ di Kirim SQ belum tersambung ke nomor WhatsApp.",
  WHATSAPP_REJECTED: "Kirim SQ menolak pesannya (nomor tidak sah atau minta tidak dihubungi).",
  WHATSAPP_UNAVAILABLE: "Kirim SQ sedang tidak dapat dihubungi.",
};

/**
 * Kirim SQ in this same process, as Kerja SQ does (`kerja/wa.ts`): the sending number and its
 * credentials stay Kirim SQ's business, and the application card decides which number sends.
 */
export function kirimOrganSender(
  kirim: Pick<KirimService, "requireConsumer" | "acceptMessage">,
  application: () => Promise<ApplicationRecord | null>,
): OrganWhatsAppSender {
  return {
    async send(input) {
      let consumer;
      try {
        const card = await application();
        if (!card || card.status !== "active" || !card.whatsappCapable || !card.machineClientId) {
          return { ok: false, code: "WHATSAPP_NOT_CONNECTED" };
        }
        consumer = await kirim.requireConsumer(card.machineClientId);
      } catch (error) {
        if (error instanceof KirimApiError && error.statusCode === 403) return { ok: false, code: "WHATSAPP_NOT_CONNECTED" };
        return { ok: false, code: "WHATSAPP_UNAVAILABLE" };
      }
      try {
        await kirim.acceptMessage(consumer, input.idempotencyKey, {
          jenis: "notifikasi",
          to: input.to,
          text: input.text,
          prioritas: "tinggi",
          // A message that has not left by the time the link dies would only deliver a dead link.
          kedaluwarsa: input.expiresAt,
          ref: input.ref,
        });
        return { ok: true };
      } catch (error) {
        if (error instanceof KirimApiError) {
          if (error.code === "device_not_connected" || error.statusCode === 403) return { ok: false, code: "WHATSAPP_NOT_CONNECTED" };
          if (error.statusCode === 422) return { ok: false, code: "WHATSAPP_REJECTED" };
        }
        return { ok: false, code: "WHATSAPP_UNAVAILABLE" };
      }
    },
  };
}

/** ORGAN-IMPL-002 §3.5 (DRAFT wording), following HCIS's employee message. */
export function organActivationMessage(input: {
  fullName: string;
  organ: Organ;
  positionLabel: string | null;
  username: string;
  url: string;
  expiresInHours: number;
}): string {
  const organ = { pembina: "Pembina", pengurus: "Pengurus", pengawas: "Pengawas" }[input.organ];
  return [
    `Assalamu'alaikum, ${input.fullName}.`,
    "",
    `Anda dicatat sebagai ${organ} Yayasan Sabilul Qur'an${input.positionLabel ? ` (${input.positionLabel})` : ""}.`,
    "",
    `1. Buka tautan ini untuk membuat kata sandi Akun SQ Anda: ${input.url}`,
    `   Tautan berlaku ${input.expiresInHours} jam dan hanya bisa dipakai satu kali.`,
    `2. Setelah itu masuk ke Portal Organ dengan ${input.username} dan kata sandi baru Anda.`,
    "   Saat masuk pertama, Anda diminta memasang aplikasi autentikator di HP.",
    "",
    "Tautan ini khusus untuk Anda. Jangan diteruskan kepada siapa pun.",
  ].join("\n");
}

/**
 * ORGAN-IMPL-002 §3.5 (DRAFT): activation follows the device's WIB send window like any other
 * notification. The default window is 06:00–21:00; the outbox status on the member's detail shows
 * the real hold, this only warns at the moment of sending.
 */
export function outsideSendWindow(now: Date): boolean {
  const hour = new Date(now.getTime() + 7 * 3_600_000).getUTCHours();
  return hour < 6 || hour >= 21;
}

/** Last four digits: enough for an administrator to recognise the number, never the number. */
export function whatsappHint(normalized: string): string {
  return normalized.length <= 4 ? normalized : normalized.slice(-4);
}

type AuditWrite = (input: {
  actor: ActorRef;
  action: string;
  identity: IdentityRef;
  outcome: "succeeded" | "failed" | "noop";
  payload: Record<string, unknown>;
}) => Promise<void>;

export class OrganActivation {
  constructor(
    private readonly deps: {
      links: Pick<StaffActivationStore, "issueLink" | "revokeLive" | "contactsFor" | "recordContact">;
      management: Pick<IdentityManagement, "sendOrganActivation">;
      /**
       * HUB-IMPL-028 for organ members: with AKUN_MAIL_MODE=smtp SQ Hub sends the e-mail itself, with
       * its own link, a delivery record and a Sent copy without the link. Otherwise Keycloak does.
       */
      mail?: Pick<StaffMailService, "ownsActivationMail" | "sendActivationLink">;
      audit: AuditWrite;
      whatsapp?: OrganWhatsAppSender;
      linkOrigin: string;
      ttlHours: number;
    },
  ) {}

  /**
   * ACT-PAR-001 — keduanya dikirim, bukan salah satu.
   *
   * Keputusan owner 24 Desember 2026: "keduanya jalan paralel aja. tapi link mana yg dipakai
   * duluan, link yg lainnya expired." Owner juga menegaskan tidak pernah memutuskan bahwa surel
   * hanya cadangan bila WhatsApp gagal -- yang justru dilakukan kode sebelumnya di sini: WhatsApp
   * yang berhasil membuat surelnya tidak pernah berangkat, sehingga anggota yang nomornya salah
   * ketik tidak punya jalan kedua.
   *
   * Jadi: setiap kontak yang diketahui dikirimi tautannya sendiri. Keduanya hidup berdampingan,
   * dan yang dipakai lebih dulu mematikan pasangannya -- itu ditegakkan di `consume`, bukan di
   * sini, supaya berlaku juga untuk tautan yang diterbitkan jalur lain.
   *
   * `channel` tidak lagi memilih saluran, hanya menyatakan saluran mana yang diminta secara
   * khusus; ia dipakai untuk kata-kata dan urutan laporan saja.
   */
  async send(input: {
    identity: ManagedStaffIdentity;
    fullName: string;
    organ: Organ;
    positionLabel: string | null;
    /**
     * ACT-PAR-001: `"both"` pada penambahan -- keduanya dikirim sekaligus. Satu saluran hanya
     * ketika HC memilihnya sendiri dari "Kirim ulang": ia tahu mana yang perlu diulang, dan
     * mengirim ulang keduanya akan menggugurkan tautan di saluran yang justru sudah sampai.
     */
    channel: OrganActivationChannel | "both";
    actor: ActorRef;
    reason: string;
  }): Promise<OrganActivationStep[]> {
    if (!input.identity.requiredActions?.includes("UPDATE_PASSWORD")) {
      return [{ step: "activation_email", target: "akun-sq", status: "noop", message: "Akun SQ sudah diaktifkan pemiliknya; tidak ada tautan yang dikirim." }];
    }
    const steps: OrganActivationStep[] = [];
    // Dijalankan berurutan, bukan serentak: keduanya menerbitkan baris tautan untuk orang yang
    // sama, dan `issueLink` memegang kunci penasihat per identitas.
    if (input.channel !== "email") try {
      const whatsapp = await this.sendWhatsApp(input);
      steps.push(whatsapp.step);
    } catch {
      steps.push({
        step: "activation_whatsapp", target: "akun-sq", status: "failed",
        message: "Tautan WhatsApp belum terkirim karena gangguan sementara. Tekan Kirim ulang dari detail anggota.",
      });
    }
    if (input.channel !== "whatsapp") try {
      steps.push(await this.sendEmail(input));
    } catch {
      steps.push({
        step: "activation_email", target: "akun-sq", status: "failed",
        message: "Surel aktivasi belum terkirim karena gangguan sementara. Tekan Kirim ulang dari detail anggota.",
      });
    }
    return steps;
  }

  private async sendWhatsApp(input: {
    identity: ManagedStaffIdentity;
    fullName: string;
    organ: Organ;
    positionLabel: string | null;
    actor: ActorRef;
  }): Promise<{ ok: boolean; step: OrganActivationStep }> {
    const ref: IdentityRef = { issuer: input.identity.issuer, subject: input.identity.subject };
    const number = (await this.deps.links.contactsFor(ref)).find((contact) => contact.channel === "whatsapp")?.value;
    const failed = (reason: OrganWhatsAppFailure | "NO_NUMBER"): { ok: false; step: OrganActivationStep } => ({
      ok: false,
      step: {
        step: "activation_whatsapp", target: "akun-sq", status: reason === "NO_NUMBER" ? "noop" : "failed",
        message: `WhatsApp tidak dipakai: ${WHATSAPP_FAILURE[reason]}`,
      },
    });
    if (!number) return failed("NO_NUMBER");
    if (!this.deps.whatsapp) return failed("WHATSAPP_NOT_CONNECTED");

    const link = await this.deps.links.issueLink({
      identity: ref,
      // The username the activation page binds the link to; for an organ identity, its e-mail.
      employeeNumber: input.identity.username,
      channel: "whatsapp",
      contactHint: whatsappHint(number),
      issuedByRef: input.actor.ref,
      issuedByClient: ORGAN_LINK_CLIENT,
      ttlMinutes: this.deps.ttlHours * 60,
    });
    const url = `${this.deps.linkOrigin}/aktivasi#t=${link.token}`;
    const result = await this.deps.whatsapp.send({
      to: `+62${number}`,
      text: organActivationMessage({
        fullName: input.fullName,
        organ: input.organ,
        positionLabel: input.positionLabel,
        username: input.identity.username,
        url,
        expiresInHours: this.deps.ttlHours,
      }),
      // No personal data in a Kirim ref, and a key derived from the link so a retry of the same
      // hand-over never sends twice while a new link always does.
      ref: `organ-aktivasi:${link.id}`,
      idempotencyKey: `organ-aktivasi:${createHash("sha256").update(link.token).digest("hex").slice(0, 32)}`,
      expiresAt: link.expiresAt.toISOString(),
    });
    // Never the token, never the number: which link, which channel, until when, and the outcome.
    await this.deps.audit({
      actor: input.actor,
      action: "organ_identity.activation_link_issued",
      identity: ref,
      outcome: result.ok ? "succeeded" : "failed",
      payload: {
        linkId: link.id,
        channel: "whatsapp",
        expiresAt: link.expiresAt.toISOString(),
        delivery: result.ok ? "handed_to_kirim" : "not_sent",
        ...(result.ok ? {} : { reasonCode: result.code }),
      },
    }).catch(() => undefined);
    if (!result.ok) {
      // A link nobody received must not stay alive. Should that fail, it still reached nobody, so
      // the e-mail fallback goes on rather than leaving the member with no link at all.
      // Only this link: another administrator may have issued a newer one meanwhile.
      await this.deps.links.revokeLive(ref, "send_failed", link.id).catch(() => undefined);
      return failed(result.code);
    }
    return {
      ok: true,
      step: {
        step: "activation_whatsapp", target: "akun-sq", status: "succeeded",
        message: `Tautan aktivasi diserahkan ke Kirim SQ untuk WhatsApp nomor berakhiran ${whatsappHint(number)}. Berlaku ${this.deps.ttlHours} jam.${outsideSendWindow(new Date()) ? " Sekarang di luar jam kirim 06.00–21.00 WIB, jadi pesannya baru berangkat pukul 06.00; bila perlu lebih cepat, kirim ulang lewat surel." : ""}`,
      },
    };
  }

  private async sendEmail(
    input: { identity: ManagedStaffIdentity; actor: ActorRef; reason: string },
  ): Promise<OrganActivationStep> {
    const ref: IdentityRef = { issuer: input.identity.issuer, subject: input.identity.subject };
    if (!input.identity.email) {
      // `noop`, bukan `failed`: HUB-IMPL-027 §4.0 butir 1 -- "bila hanya punya satu kontak, kirim
      // yang ada". Tidak punya alamat surel adalah keadaan yang sah, bukan kegagalan, dan
      // melaporkannya sebagai gagal menandai seluruh penyimpanan sebagai `partial_failure`.
      // Sisi WhatsApp sudah benar begini untuk nomor yang tidak ada.
      return { step: "activation_email", target: "akun-sq", status: "noop", message: "Akun SQ ini tidak punya alamat surel, jadi hanya WhatsApp yang dikirim." };
    }
    if (this.deps.mail?.ownsActivationMail) return this.sendHubEmail(input, input.identity.email);
    try {
      await this.deps.management.sendOrganActivation(input.identity.subject);
      await this.deps.audit({
        actor: input.actor, action: "organ_identity.activation_email", identity: ref, outcome: "succeeded",
        payload: { requiredAction: "UPDATE_PASSWORD", reason: input.reason, parallel: true },
      });
      return {
        step: "activation_email", target: "akun-sq", status: "succeeded",
        message: `Akun SQ mengirim surel aktivasi (berlaku 12 jam). Statusnya "diserahkan ke server surel"; sampai atau tidaknya tidak terlihat dari sini.`,
      };
    } catch {
      await this.deps.audit({
        actor: input.actor, action: "organ_identity.activation_email", identity: ref, outcome: "failed",
        payload: { reason: input.reason, state: "required_action_pending", parallel: true },
      }).catch(() => undefined);
      return {
        step: "activation_email", target: "akun-sq", status: "failed",
        message: "Surel aktivasi belum terkirim. Tekan Kirim ulang dari detail anggota.",
      };
    }
  }

  /** The e-mail sent by SQ Hub itself (ORGAN-IMPL-002 §3.5 with HUB-IMPL-028). */
  private async sendHubEmail(
    input: { identity: ManagedStaffIdentity; actor: ActorRef; reason: string },
    email: string,
  ): Promise<OrganActivationStep> {
    const ref: IdentityRef = { issuer: input.identity.issuer, subject: input.identity.subject };
    const address = email.trim().toLowerCase();
    try {
      // The address is recorded before the link leaves, so redeeming the link only stamps the time.
      const known = (await this.deps.links.contactsFor(ref)).find((contact) => contact.channel === "email");
      if (!known || known.value !== address) {
        await this.deps.links.recordContact({ identity: ref, channel: "email", value: address, verifiedAt: null, method: "activation_link_issued" });
      }
      // ACT-PAR-001: menerbitkannya hanya mencabut tautan surel lama orang ini, bukan tautan
      // WhatsApp-nya -- pasangannya memang harus hidup berdampingan.
      const link = await this.deps.links.issueLink({
        identity: ref,
        employeeNumber: input.identity.username,
        channel: "email",
        contactHint: null,
        issuedByRef: input.actor.ref,
        issuedByClient: ORGAN_LINK_CLIENT,
        ttlMinutes: this.deps.ttlHours * 60,
      });
      try {
        await this.deps.audit({
          actor: input.actor,
          // Not `organ_identity.activation_email`: that action marks a Keycloak token to revoke on redeem.
          action: "organ_identity.activation_link_issued",
          identity: ref,
          outcome: "succeeded",
          payload: { linkId: link.id, channel: "email", expiresAt: link.expiresAt.toISOString(), parallel: true, reason: input.reason },
        });
        await this.deps.mail!.sendActivationLink({
          identity: ref,
          employeeRef: null,
          email: address,
          linkUrl: `${this.deps.linkOrigin}/aktivasi#t=${link.token}`,
          expiresInHours: this.deps.ttlHours,
          requestedByRef: input.actor.ref,
          organ: { username: input.identity.username },
        });
      } catch (error) {
        // A link nobody received must not stay alive; the delivery record keeps the server's answer.
        // Only this link: another administrator may have issued a newer one meanwhile.
        await this.deps.links.revokeLive(ref, "send_failed", link.id).catch(() => undefined);
        throw error;
      }
      return {
        step: "activation_email", target: "akun-sq", status: "succeeded",
        message: `SQ Hub mengirim surel aktivasi (berlaku ${this.deps.ttlHours} jam) dan server surel menerimanya. Salinannya tersimpan di folder Sent tanpa tautan.`,
      };
    } catch (error) {
      const refused = error instanceof StaffMailSendError;
      const code = refused ? error.serverCode ?? error.code : null;
      await this.deps.audit({
        actor: input.actor, action: "organ_identity.activation_email", identity: ref, outcome: "failed",
        payload: { reason: input.reason, state: refused ? "smtp_not_sent" : "not_sent", parallel: true, ...(code ? { errorCode: code } : {}) },
      }).catch(() => undefined);
      return {
        step: "activation_email", target: "akun-sq", status: "failed",
        message: refused
          ? "Surel aktivasi belum terkirim; server surel tidak menerimanya. Lihat catatan kiriman di detail anggota, lalu tekan Kirim ulang."
          : "Surel aktivasi belum terkirim karena gangguan di SQ Hub; tautannya dicabut. Tekan Kirim ulang beberapa saat lagi.",
      };
    }
  }
}
