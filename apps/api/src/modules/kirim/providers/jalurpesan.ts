import {
  ProviderOperationError,
  type ActionChat,
  type ActionResult,
  type ActionTarget,
  type DeviceRef,
  type GroupContent,
  type KirimProvider,
  type MediaFile,
  type PairingResult,
  type ParticipantUpdate,
  type ProviderContactPage,
  type ProviderDeviceStatus,
  type ProviderEventPage,
  type ProviderGroup,
  type ProviderGroupParticipant,
  type ProviderHistoryChat,
  type ProviderHistoryMessage,
  type ProviderHistoryStatus,
  type ReadReceiptKey,
  type Recipient,
  type SendOptions,
  type SendResult,
  type ProviderGroupSetting,
  type ProviderGroupSettings,
  type ProviderJoinRequest,
  type ProviderQuickReply,
  type ProviderCatalogProduct,
  type ProviderBusinessHours,
  type ProviderBusinessProfile,
  type ProviderCatalogPage,
  type ProviderBusinessProfileUpdate,
  type ProviderProductInput,
  type ProviderName,
} from "./types.js";

/** Cache of engine `mediaId` per Kirim media and number, so a retry never uploads again (§3.2). */
export interface EngineMediaRefs {
  get(mediaId: string, deviceId: string): Promise<string | null>;
  put(mediaId: string, deviceId: string, providerMediaId: string): Promise<void>;
  remove(mediaId: string, deviceId: string): Promise<void>;
}

export const JALURPESAN_TIMEOUT_MS = 15_000;
/**
 * §17.3–§17.4: writes carrying images. The engine uploads each image to WhatsApp (up to 30 s each) before the IQ, so
 * the default 15 s would report a failure for a write that then succeeds.
 */
export const JALURPESAN_IMAGE_WRITE_TIMEOUT_MS = 120_000;
const CAPACITY_ERROR = "Configured active device safety cap reached";

export interface EngineResponse {
  status: number;
  body: Record<string, unknown>;
}

class EngineUnavailable extends Error {
  /** The engine refused the connection, so the request never reached it. */
  constructor(readonly refused = false) {
    super("engine request failed");
  }
}

/**
 * JalurPesan platform adapter (§3.2), one tenant per Kirim SQ number under platform `sq-core`.
 * QR data-URLs and pairing codes are returned to the caller only; this adapter never logs.
 */
export class JalurPesanProvider implements KirimProvider {
  /** Overridden by `WaEngineProvider`, which speaks the same contract to Kirim SQ's own worker. */
  readonly name: ProviderName = "jalurpesan";

  constructor(
    private readonly options: { baseUrl: string; platformKey: string; timeoutMs?: number; imageWriteTimeoutMs?: number },
    private readonly mediaRefs: EngineMediaRefs,
  ) {}

  async provision(device: DeviceRef, label: string): Promise<void> {
    const response = await this.lifecycle("PUT", device, "/device", { name: label.slice(0, 100) });
    if (response.status === 200 || response.status === 201) return;
    throw this.lifecycleError(response);
  }

  async deviceStatus(device: DeviceRef): Promise<ProviderDeviceStatus> {
    const response = await this.lifecycle("GET", device, "/device");
    if (response.status === 404) return { status: "belum_dipasang", qr: null, phoneDigits: null, engineDeviceId: null };
    if (response.status !== 200) throw this.lifecycleError(response);
    return mapDeviceState(response.body);
  }

  async startPairing(device: DeviceRef, mode: "qr" | { phone: string }): Promise<PairingResult> {
    if (mode === "qr") {
      const connected = await this.lifecycle("POST", device, "/device/connect");
      if (connected.status !== 200) throw this.lifecycleError(connected);
      const state = await this.deviceStatus(device);
      return { mode: "qr", qr: state.qr };
    }
    const phone = mode.phone.replace(/\D/g, "");
    if (!/^\d{8,15}$/.test(phone)) throw new ProviderOperationError("engine_rejected", "pairing phone must be 8-15 digits");
    const response = await this.lifecycle("POST", device, "/device/pairing-code", { phone });
    if (response.status !== 200 || typeof response.body.pairingCode !== "string") throw this.lifecycleError(response);
    return { mode: "kode", pairingCode: response.body.pairingCode };
  }

  async disconnect(device: DeviceRef): Promise<void> {
    const response = await this.lifecycle("POST", device, "/device/logout");
    if (response.status !== 200) throw this.lifecycleError(response);
  }

  async resetSession(device: DeviceRef): Promise<void> {
    const response = await this.lifecycle("POST", device, "/device/reset");
    if (response.status !== 200) throw this.lifecycleError(response);
  }

  async resumeSession(device: DeviceRef): Promise<ProviderDeviceStatus> {
    const response = await this.lifecycle("POST", device, "/device/connect");
    if (response.status !== 200) throw this.lifecycleError(response);
    return this.deviceStatus(device);
  }

  async sendText(device: DeviceRef, to: Recipient, text: string, idempotencyKey: string, options?: SendOptions): Promise<SendResult> {
    return this.sendMessage(device, { ...target(to), message: text, ...sendExtras(options) }, idempotencyKey);
  }

  async sendDocument(
    device: DeviceRef,
    to: Recipient,
    file: MediaFile,
    caption: string | null,
    idempotencyKey: string,
    options?: SendOptions,
  ): Promise<SendResult> {
    const engineMediaId = await this.engineMedia(device, file);
    if (typeof engineMediaId !== "string") return engineMediaId;
    return this.sendMessage(
      device,
      { ...target(to), mediaId: engineMediaId, ...(caption ? { caption } : {}), ...sendExtras(options) },
      idempotencyKey,
      () => this.forgetMedia(device, file),
    );
  }

  /** KIRIM-IMPL-002 §6.2. The group answer carries the WhatsApp message id like a private send. */
  async sendGroup(device: DeviceRef, groupJid: string, content: GroupContent, idempotencyKey: string, options?: SendOptions): Promise<SendResult> {
    let body: Record<string, unknown>;
    let onMediaMissing: (() => Promise<void>) | undefined;
    if ("text" in content) {
      body = { message: content.text };
    } else {
      const engineMediaId = await this.engineMedia(device, content.file);
      if (typeof engineMediaId !== "string") return engineMediaId;
      body = { mediaId: engineMediaId, ...(content.caption ? { caption: content.caption } : {}) };
      onMediaMissing = () => this.forgetMedia(device, content.file);
    }
    let response: EngineResponse;
    try {
      response = await this.request("POST", this.url(device, `/groups/${encodeURIComponent(groupJid)}/messages`), {
        json: { ...body, ...sendExtras(options) },
        headers: { "idempotency-key": idempotencyKey },
      });
    } catch {
      return { ok: false, kind: "retryable", code: "engine_unavailable" };
    }
    // The number left the group or the group is gone: retrying cannot help.
    if (response.status === 404 && typeof response.body.error === "string" && response.body.error.startsWith("WhatsApp group not found")) {
      return { ok: false, kind: "rejected", code: "engine_rejected" };
    }
    return mapSendResponse(response, onMediaMissing);
  }

  async markRead(device: DeviceRef, messages: ReadReceiptKey[]): Promise<void> {
    for (let index = 0; index < messages.length; index += 100) {
      const response = await this.lifecycle("POST", device, "/messages/read", { messages: messages.slice(index, index + 100) });
      if (response.status !== 200) throw this.lifecycleError(response);
    }
  }

  async listGroups(device: DeviceRef): Promise<ProviderGroup[]> {
    const response = await this.lifecycle("GET", device, "/groups");
    if (response.status !== 200 || !Array.isArray(response.body.groups)) throw this.lifecycleError(response);
    return (response.body.groups as unknown[]).flatMap((group) => {
      const read = readGroup(group);
      return read ? [read] : [];
    });
  }

  // ------------------------------------------------------------- K3.2 §B: actions on a message

  async react(device: DeviceRef, target: ActionTarget & { fromMe: boolean; participant?: string }, emoji: string, idempotencyKey: string): Promise<ActionResult> {
    return this.messageAction(device, target, "reaction", {
      fromMe: target.fromMe,
      ...(target.participant ? { participant: target.participant } : {}),
      emoji,
    }, idempotencyKey);
  }

  async editMessage(device: DeviceRef, target: ActionTarget, text: string, idempotencyKey: string): Promise<ActionResult> {
    return this.messageAction(device, target, "edit", { message: text }, idempotencyKey);
  }

  async deleteMessage(device: DeviceRef, target: ActionTarget, idempotencyKey: string): Promise<ActionResult> {
    return this.messageAction(device, target, "delete", {}, idempotencyKey);
  }

  private async messageAction(
    device: DeviceRef,
    target: ActionTarget,
    action: "reaction" | "edit" | "delete",
    body: Record<string, unknown>,
    idempotencyKey: string,
  ): Promise<ActionResult> {
    let response: EngineResponse;
    try {
      response = await this.request("POST", this.url(device, `/messages/${encodeURIComponent(target.whatsappMessageId)}/${action}`), {
        json: { ...chatTarget(target.chat), ...body },
        headers: { "idempotency-key": idempotencyKey },
      });
    } catch {
      return { ok: false, code: "engine_unavailable" };
    }
    return mapActionResponse(response);
  }

  // ----------------------------------------------------------------- K3.2 §D: profile photos

  async profilePicture(device: DeviceRef, jid: string): Promise<Buffer | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(this.url(device, `/profile-picture?jid=${encodeURIComponent(jid)}`), {
        headers: { authorization: `Bearer ${this.options.platformKey}` },
        signal: controller.signal,
        redirect: "manual",
      });
      if (response.status !== 200 || !response.body) {
        const text = await response.text().catch(() => "");
        let body: Record<string, unknown> = {};
        try {
          const parsed = text ? JSON.parse(text) : {};
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
        } catch {
          body = {};
        }
        if (response.status === 404 && body.code === "profile_picture_unavailable") return null;
        if (response.status === 503) throw new ProviderOperationError("not_connected", "WhatsApp is not connected");
        // K3.2 §D: 120 photo requests per hour per number; wait for the next round instead of recording "no photo".
        if (response.status === 429) throw new ProviderOperationError("engine_unavailable", "profile picture rate limited");
        throw this.lifecycleError({ status: response.status, body });
      }
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of response.body) {
        total += chunk.length;
        if (total > PROFILE_PICTURE_MAX_BYTES) {
          controller.abort();
          throw new ProviderOperationError("engine_rejected", "profile picture larger than expected");
        }
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    } catch (error) {
      if (error instanceof ProviderOperationError) throw error;
      throw new ProviderOperationError("engine_unavailable", "profile picture download failed");
    } finally {
      clearTimeout(timer);
    }
  }

  // ----------------------------------------------------------- K3.2 §E: managing a group (R3)

  async createGroup(device: DeviceRef, subject: string, participants: string[]): Promise<ProviderGroup> {
    const response = await this.lifecycle("POST", device, "/groups", { subject, participants });
    const group = (response.status === 200 || response.status === 201) ? readGroup(response.body.group) : null;
    if (group) return group;
    throw this.groupError(response);
  }

  async updateParticipants(
    device: DeviceRef,
    groupJid: string,
    action: "add" | "remove" | "promote" | "demote",
    participants: string[],
  ): Promise<{ updates: ParticipantUpdate[]; group: ProviderGroup | null }> {
    const response = await this.lifecycle("POST", device, `/groups/${encodeURIComponent(groupJid)}/participants`, { action, participants });
    if (response.status !== 200 || !Array.isArray(response.body.updates)) throw this.groupError(response);
    return {
      updates: (response.body.updates as unknown[]).flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const value = item as Record<string, unknown>;
        return typeof value.jid === "string" ? [{ jid: value.jid, status: String(value.status ?? "") }] : [];
      }),
      group: readGroup(response.body.group),
    };
  }

  async setGroupSubject(device: DeviceRef, groupJid: string, subject: string): Promise<void> {
    const response = await this.lifecycle("PATCH", device, `/groups/${encodeURIComponent(groupJid)}/subject`, { subject });
    if (response.status !== 200) throw this.groupError(response);
  }

  async setGroupDescription(device: DeviceRef, groupJid: string, description: string): Promise<void> {
    const response = await this.lifecycle("PATCH", device, `/groups/${encodeURIComponent(groupJid)}/description`, { description });
    if (response.status !== 200) throw this.groupError(response);
  }

  async groupInviteCode(device: DeviceRef, groupJid: string): Promise<string> {
    const response = await this.lifecycle("GET", device, `/groups/${encodeURIComponent(groupJid)}/invite`);
    if (response.status === 200 && typeof response.body.code === "string" && response.body.code) return response.body.code;
    throw this.groupError(response);
  }

  async revokeGroupInvite(device: DeviceRef, groupJid: string): Promise<string> {
    const response = await this.lifecycle("POST", device, `/groups/${encodeURIComponent(groupJid)}/invite/revoke`, {});
    if (response.status === 200 && typeof response.body.code === "string" && response.body.code) return response.body.code;
    throw this.groupError(response);
  }

  async groupSettings(device: DeviceRef, groupJid: string): Promise<ProviderGroupSettings> {
    const response = await this.lifecycle("GET", device, `/groups/${encodeURIComponent(groupJid)}`);
    if (response.status !== 200 || !response.body.group || typeof response.body.group !== "object") throw this.groupError(response);
    return readGroupSettings((response.body.group as Record<string, unknown>).settings);
  }

  async groupInfo(device: DeviceRef, groupJid: string): Promise<ProviderGroup | null> {
    const response = await this.lifecycle("GET", device, `/groups/${encodeURIComponent(groupJid)}`);
    if (response.status !== 200) throw this.groupError(response);
    return readGroup(response.body.group);
  }

  async setGroupSetting(device: DeviceRef, groupJid: string, setting: ProviderGroupSetting): Promise<void> {
    const response = await this.lifecycle("POST", device, `/groups/${encodeURIComponent(groupJid)}/settings`, { setting });
    if (response.status !== 200) throw this.groupError(response);
  }

  async groupJoinRequests(device: DeviceRef, groupJid: string): Promise<ProviderJoinRequest[]> {
    const response = await this.lifecycle("GET", device, `/groups/${encodeURIComponent(groupJid)}/requests`);
    if (response.status !== 200 || !Array.isArray(response.body.requests)) throw this.groupError(response);
    return (response.body.requests as unknown[]).flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const value = item as Record<string, unknown>;
      if (typeof value.jid !== "string") return [];
      return [{
        jid: value.jid,
        phoneJid: typeof value.phoneJid === "string" && value.phoneJid ? value.phoneJid : null,
        requestedAt: typeof value.requestedAt === "string" ? value.requestedAt : null,
      }];
    });
  }

  async answerJoinRequests(device: DeviceRef, groupJid: string, participants: string[], approve: boolean): Promise<ParticipantUpdate[]> {
    const response = await this.lifecycle("POST", device, `/groups/${encodeURIComponent(groupJid)}/requests`,
      { participants, action: approve ? "approve" : "reject" });
    if (response.status !== 200 || !Array.isArray(response.body.updates)) throw this.groupError(response);
    return (response.body.updates as unknown[]).flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const value = item as Record<string, unknown>;
      return typeof value.jid === "string" ? [{ jid: value.jid, status: String(value.status ?? "") }] : [];
    });
  }

  async setGroupPicture(device: DeviceRef, groupJid: string, jpeg: Buffer | null): Promise<void> {
    const path = `/groups/${encodeURIComponent(groupJid)}/picture`;
    const response = jpeg
      ? await this.lifecycle("PUT", device, path, { image: jpeg.toString("base64") })
      : await this.lifecycle("DELETE", device, path);
    if (response.status !== 200) throw this.groupError(response);
  }

  async listQuickReplies(device: DeviceRef): Promise<ProviderQuickReply[]> {
    const response = await this.lifecycle("GET", device, "/quick-replies");
    if (response.status !== 200 || !Array.isArray(response.body.quickReplies)) throw this.lifecycleError(response);
    return (response.body.quickReplies as unknown[]).flatMap((item) => {
      const q = item as Record<string, unknown>;
      if (!q || typeof q.waId !== "string") return [];
      return [{
        waId: q.waId,
        shortcut: typeof q.shortcut === "string" ? q.shortcut : "",
        message: typeof q.message === "string" ? q.message : "",
        deleted: q.deleted === true,
        updatedAt: typeof q.updatedAt === "string" ? q.updatedAt : new Date(0).toISOString(),
      }];
    });
  }

  async upsertQuickReply(device: DeviceRef, waId: string | null, shortcut: string, message: string): Promise<string> {
    const response = await this.lifecycle("PUT", device, `/quick-replies/${encodeURIComponent(waId ?? "baru")}`, { shortcut, message });
    if (response.status === 200 && typeof response.body.waId === "string") return response.body.waId;
    throw this.lifecycleError(response);
  }

  async removeQuickReply(device: DeviceRef, waId: string): Promise<void> {
    const response = await this.lifecycle("DELETE", device, `/quick-replies/${encodeURIComponent(waId)}`);
    if (response.status !== 200) throw this.lifecycleError(response);
  }

  async resyncQuickReplies(device: DeviceRef): Promise<boolean> {
    const response = await this.lifecycle("POST", device, "/quick-replies/resync");
    if (response.status !== 200) throw this.lifecycleError(response);
    return response.body.resynced === true;
  }

  async setBusinessHours(device: DeviceRef, hours: ProviderBusinessHours): Promise<{ verified: boolean | null }> {
    const response = await this.lifecycle("PUT", device, "/business-hours", hours);
    if (response.status !== 200 || response.body.applied !== true) throw this.lifecycleError(response);
    return { verified: typeof response.body.verified === "boolean" ? response.body.verified : null };
  }

  async setChatLabels(device: DeviceRef, chat: { jid: string; altJid: string | null }, managed: string[], labels: string[]): Promise<string[]> {
    const response = await this.lifecycle("PUT", device, "/chat-labels", { chatJid: chat.jid, altJid: chat.altJid, managed, labels });
    if (response.status !== 200 || !Array.isArray(response.body.labels)) throw this.lifecycleError(response);
    return (response.body.labels as unknown[]).filter((name): name is string => typeof name === "string");
  }

  async listCatalog(device: DeviceRef, cursor: string | null): Promise<ProviderCatalogPage> {
    const response = await this.lifecycle("GET", device, `/catalog${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
    if (response.status !== 200 || !Array.isArray(response.body.products)) throw this.lifecycleError(response);
    return {
      products: (response.body.products as unknown[]).flatMap((item) => {
        const product = readProduct(item);
        return product ? [product] : [];
      }),
      nextCursor: typeof response.body.nextCursor === "string" ? response.body.nextCursor : null,
      catalogExists: response.body.catalog === "present" ? true : response.body.catalog === "missing" ? false : null,
    };
  }

  // ------------------------------------------------------- §17.3–§17.4: WhatsApp Business profile and catalog writes

  async businessProfile(device: DeviceRef): Promise<ProviderBusinessProfile> {
    const response = await this.lifecycle("GET", device, "/business-profile");
    const profile = response.status === 200 ? readBusinessProfile(response.body.profile) : null;
    if (!profile) throw this.lifecycleError(response);
    return profile;
  }

  async updateBusinessProfile(device: DeviceRef, update: ProviderBusinessProfileUpdate): Promise<{ verified: boolean | null; profile: ProviderBusinessProfile | null }> {
    const response = await this.businessWrite("PATCH", device, "/business-profile", update, this.timeoutMs);
    if (response.status !== 200 || response.body.applied !== true) throw this.lifecycleError(response);
    return { verified: typeof response.body.verified === "boolean" ? response.body.verified : null, profile: readBusinessProfile(response.body.profile) };
  }

  async setOwnProfilePicture(device: DeviceRef, jpeg: Buffer | null): Promise<{ verified: boolean | null }> {
    const response = jpeg
      ? await this.businessWrite("PUT", device, "/business-profile/picture", { image: jpeg.toString("base64") }, this.imageWriteTimeoutMs)
      : await this.businessWrite("DELETE", device, "/business-profile/picture", undefined, this.timeoutMs);
    if (response.status !== 200 || response.body.applied !== true) throw this.lifecycleError(response);
    return { verified: typeof response.body.verified === "boolean" ? response.body.verified : null };
  }

  async setCoverPhoto(device: DeviceRef, jpeg: Buffer): Promise<{ id: string; verified: boolean | null }> {
    const response = await this.businessWrite("PUT", device, "/business-profile/cover-photo", { image: jpeg.toString("base64") }, this.imageWriteTimeoutMs);
    if (response.status !== 200 || typeof response.body.id !== "string") throw this.lifecycleError(response);
    return { id: response.body.id, verified: typeof response.body.verified === "boolean" ? response.body.verified : null };
  }

  async removeCoverPhoto(device: DeviceRef, id: string | null): Promise<{ id: string } | null> {
    const response = await this.businessWrite("DELETE", device, `/business-profile/cover-photo${id ? `?id=${encodeURIComponent(id)}` : ""}`, undefined, this.timeoutMs);
    if (response.status === 409 && response.body.code === "cover_photo_unknown") return null;
    if (response.status !== 200 || typeof response.body.id !== "string") throw this.lifecycleError(response);
    return { id: response.body.id };
  }

  async createProduct(device: DeviceRef, input: ProviderProductInput): Promise<{ product: ProviderCatalogProduct; verified: boolean }> {
    return this.productWrite(await this.businessWrite("POST", device, "/catalog/products", productBody(input), this.imageWriteTimeoutMs));
  }

  async updateProduct(device: DeviceRef, productId: string, input: ProviderProductInput): Promise<{ product: ProviderCatalogProduct; verified: boolean }> {
    return this.productWrite(
      await this.businessWrite("PUT", device, `/catalog/products/${encodeURIComponent(productId)}`, productBody(input), this.imageWriteTimeoutMs),
    );
  }

  async deleteProduct(device: DeviceRef, productId: string): Promise<number> {
    const response = await this.businessWrite("DELETE", device, `/catalog/products/${encodeURIComponent(productId)}`, undefined, this.timeoutMs);
    if (response.status !== 200) throw this.lifecycleError(response);
    return typeof response.body.deleted === "number" ? response.body.deleted : 0;
  }

  /**
   * A WhatsApp Business write. No answer in time (or a dropped connection), the engine's 502
   * `whatsapp_outcome_unknown`, or a gateway time-out mean the change may have happened: `outcome_unknown`, never a
   * plain failure the caller would retry. Only a refused connection is a sure "not done".
   */
  private async businessWrite(method: string, device: DeviceRef, path: string, json: unknown, timeoutMs: number): Promise<EngineResponse> {
    let response: EngineResponse;
    try {
      response = await this.request(method, this.url(device, path), { ...(json === undefined ? {} : { json }), timeoutMs });
    } catch (error) {
      if (!(error instanceof EngineUnavailable)) throw error;
      if (error.refused) throw new ProviderOperationError("engine_unavailable", "JalurPesan is unavailable");
      throw new ProviderOperationError("outcome_unknown", "JalurPesan did not answer in time");
    }
    if ((response.status === 502 && response.body.code === "whatsapp_outcome_unknown") || response.status === 504) {
      throw new ProviderOperationError("outcome_unknown", "WhatsApp did not confirm the change");
    }
    return response;
  }

  private get imageWriteTimeoutMs(): number {
    return this.options.imageWriteTimeoutMs ?? JALURPESAN_IMAGE_WRITE_TIMEOUT_MS;
  }

  private productWrite(response: EngineResponse): { product: ProviderCatalogProduct; verified: boolean } {
    if (response.status === 422 && response.body.code === "catalog_missing") {
      throw new ProviderOperationError("catalog_missing", "this number has no WhatsApp Business catalog yet");
    }
    if (response.status !== 200) throw this.lifecycleError(response);
    const product = readProduct(response.body.product);
    // The engine answered success but without a product it can name: WhatsApp may have it, so never a sure failure.
    if (!product) throw new ProviderOperationError("outcome_unknown", "JalurPesan answered without the product");
    return { product, verified: response.body.verified === true };
  }

  async leaveGroup(device: DeviceRef, groupJid: string): Promise<void> {
    const response = await this.lifecycle("POST", device, `/groups/${encodeURIComponent(groupJid)}/leave`, {});
    if (response.status !== 200) throw this.groupError(response);
  }

  private groupError(response: EngineResponse): ProviderOperationError {
    if (response.status === 404 && typeof response.body.error === "string" && response.body.error.startsWith("WhatsApp group not found")) {
      return new ProviderOperationError("group_not_found", "WhatsApp group not found for this device");
    }
    if (response.status === 503) return new ProviderOperationError("not_connected", "WhatsApp is not connected");
    // JalurPesan #22: WhatsApp refused because this number is not an admin of the group.
    if (response.status === 403 && response.body.code === "not_group_admin") {
      return new ProviderOperationError("not_group_admin", "this number is not an admin of the group");
    }
    return this.lifecycleError(response);
  }

  async listContacts(device: DeviceRef, page: number): Promise<ProviderContactPage> {
    const response = await this.lifecycle("GET", device, `/contacts?page=${page}&pageSize=200`);
    if (response.status !== 200 || !Array.isArray(response.body.contacts)) throw this.lifecycleError(response);
    const pagination = (response.body.pagination ?? {}) as Record<string, unknown>;
    return {
      contacts: (response.body.contacts as Array<Record<string, unknown>>).flatMap((contact) =>
        typeof contact.jid === "string"
          ? [{
              jid: contact.jid,
              canonicalJid: typeof contact.canonicalJid === "string" ? contact.canonicalJid : contact.jid,
              displayName: typeof contact.displayName === "string" && contact.displayName.trim() ? contact.displayName.trim().slice(0, 200) : null,
            }]
          : [],
      ),
      hasMore: typeof pagination.totalPages === "number" && page < pagination.totalPages,
    };
  }

  /** J-2 platform routes (KIRIM-IMPL-002 §2); a 404 on the route means the engine predates J-2. */
  async requestHistory(device: DeviceRef, chatJid: string, maxMessages: number): Promise<{ importId: string }> {
    const response = await this.lifecycle("POST", device, "/history-imports", { chatJid, maxMessages });
    const record = (response.body.historyImport ?? {}) as Record<string, unknown>;
    if (response.status === 202 && typeof record.id === "string") return { importId: record.id };
    // The engine still holds this number's previous request (it lets go after 15 minutes): wait, do not fail.
    if (response.status === 409 && response.body.code === "import_active") {
      throw new ProviderOperationError("engine_unavailable", "JalurPesan history import still active for this number");
    }
    throw this.lifecycleError(response);
  }

  async historyStatus(device: DeviceRef, importId: string): Promise<ProviderHistoryStatus> {
    const response = await this.lifecycle("GET", device, `/history-imports/${encodeURIComponent(importId)}`);
    if (response.status !== 200) throw this.lifecycleError(response);
    const record = (response.body.historyImport ?? {}) as Record<string, unknown>;
    if (record.status === "completed") return { status: "completed" };
    if (record.status === "failed") return { status: "failed", reason: typeof record.error === "string" ? record.error.slice(0, 200) : "failed" };
    return { status: "awaiting" };
  }

  async historyMessages(device: DeviceRef, importId: string, page: number): Promise<{ messages: ProviderHistoryMessage[]; hasMore: boolean }> {
    const response = await this.lifecycle("GET", device, `/history-imports/${encodeURIComponent(importId)}/messages?page=${page}&pageSize=100`);
    if (response.status !== 200 || !Array.isArray(response.body.messages)) throw this.lifecycleError(response);
    const pagination = (response.body.pagination ?? {}) as Record<string, unknown>;
    return {
      messages: (response.body.messages as unknown[]).flatMap((item) => {
        const message = readHistoryMessage(item);
        return message ? [message] : [];
      }),
      hasMore: typeof pagination.totalPages === "number" && page < pagination.totalPages,
    };
  }

  async listHistoryChats(device: DeviceRef, page: number): Promise<{ chats: ProviderHistoryChat[]; hasMore: boolean }> {
    const response = await this.lifecycle("GET", device, `/history-chats?page=${page}&pageSize=200`);
    if (response.status !== 200 || !Array.isArray(response.body.chats)) throw this.lifecycleError(response);
    const pagination = (response.body.pagination ?? {}) as Record<string, unknown>;
    return {
      chats: (response.body.chats as unknown[]).flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const value = item as Record<string, unknown>;
        if (typeof value.chatJid !== "string" || !value.chatJid || value.chatJid.length > 200) return [];
        const phone = typeof value.phone === "string" ? value.phone.replace(/^\+/, "") : "";
        return [{
          chatJid: value.chatJid,
          phoneDigits: /^\d{8,15}$/.test(phone) ? phone : null,
          messageCount: typeof value.messageCount === "number" && value.messageCount >= 0 ? value.messageCount : 0,
        }];
      }),
      hasMore: typeof pagination.totalPages === "number" && page < pagination.totalPages,
    };
  }

  async requestStoredHistory(device: DeviceRef, chatJid: string): Promise<{ importId: string } | null> {
    const response = await this.lifecycle("POST", device, "/history-imports", { chatJid, source: "stored" });
    const record = (response.body.historyImport ?? {}) as Record<string, unknown>;
    if ((response.status === 201 || response.status === 200) && typeof record.id === "string") return { importId: record.id };
    if (response.status === 409 && (response.body.code === "no_anchor" || response.body.error === "no_anchor")) return null;
    throw this.lifecycleError(response);
  }

  private async engineMedia(device: DeviceRef, file: MediaFile): Promise<string | SendResult> {
    const cached = await this.mediaRefs.get(file.mediaId, device.id);
    if (cached) return cached;
    const uploaded = await this.upload(device, file);
    if (!uploaded.ok) return uploaded.result;
    await this.mediaRefs.put(file.mediaId, device.id, uploaded.mediaId);
    return uploaded.mediaId;
  }

  /** The engine no longer holds the file: forget the reference and upload again on retry. */
  private async forgetMedia(device: DeviceRef, file: MediaFile): Promise<void> {
    await this.mediaRefs.remove(file.mediaId, device.id);
  }

  async pullEvents(device: DeviceRef, cursor: number, limit: number): Promise<ProviderEventPage> {
    const response = await this.lifecycle("GET", device, `/events?after=${cursor}&limit=${limit}`);
    if (response.status === 404) throw new ProviderOperationError("device_not_found", "tenant device not found");
    if (response.status !== 200 || !Array.isArray(response.body.events)) throw this.lifecycleError(response);
    const events = (response.body.events as Array<Record<string, unknown>>).flatMap((event) =>
      typeof event.eventId === "string" && typeof event.cursor === "number" && typeof event.type === "string"
        ? [{
            eventId: event.eventId,
            cursor: event.cursor,
            type: event.type,
            engineDeviceId: typeof event.deviceId === "string" ? event.deviceId : "",
            messageId: typeof event.messageId === "string" ? event.messageId : null,
            occurredAt: typeof event.occurredAt === "string" ? event.occurredAt : new Date().toISOString(),
            payload: event.payload,
          }]
        : [],
    );
    return {
      events,
      nextCursor: typeof response.body.nextCursor === "number" ? response.body.nextCursor : cursor,
      hasMore: response.body.hasMore === true,
    };
  }

  async downloadMedia(device: DeviceRef, providerMediaId: string, maxBytes: number): Promise<Buffer | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(this.url(device, `/media/${encodeURIComponent(providerMediaId)}`), {
        headers: { authorization: `Bearer ${this.options.platformKey}` },
        signal: controller.signal,
        redirect: "manual",
      });
      if (response.status !== 200 || !response.body) {
        await response.body?.cancel();
        throw new ProviderOperationError(response.status >= 500 ? "engine_unavailable" : "engine_rejected", `media download returned ${response.status}`);
      }
      const declared = Number(response.headers.get("content-length") ?? "NaN");
      if (Number.isFinite(declared) && declared > maxBytes) {
        await response.body.cancel();
        return null;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of response.body) {
        total += chunk.length;
        if (total > maxBytes) {
          controller.abort();
          return null;
        }
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    } catch (error) {
      if (error instanceof ProviderOperationError) throw error;
      throw new ProviderOperationError("engine_unavailable", "media download failed");
    } finally {
      clearTimeout(timer);
    }
  }

  private get timeoutMs(): number {
    return this.options.timeoutMs ?? JALURPESAN_TIMEOUT_MS;
  }

  private url(device: DeviceRef, path: string): string {
    if (!device.providerRef) throw new ProviderOperationError("engine_rejected", "number has no JalurPesan tenant");
    return `${this.options.baseUrl}/api/v1/platform/tenants/${encodeURIComponent(device.providerRef)}${path}`;
  }

  private async request(
    method: string,
    url: string,
    init: { json?: unknown; form?: FormData; headers?: Record<string, string>; timeoutMs?: number } = {},
  ): Promise<EngineResponse> {
    try {
      const response = await fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${this.options.platformKey}`,
          ...(init.json !== undefined ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
        ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : init.form ? { body: init.form } : {}),
        signal: AbortSignal.timeout(init.timeoutMs ?? this.timeoutMs),
        redirect: "manual",
      });
      const text = await response.text();
      let body: Record<string, unknown> = {};
      try {
        const parsed = text ? JSON.parse(text) : {};
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
      } catch {
        body = {};
      }
      return { status: response.status, body };
    } catch (error) {
      throw new EngineUnavailable((error as { cause?: { code?: unknown } } | null)?.cause?.code === "ECONNREFUSED");
    }
  }

  private async lifecycle(method: string, device: DeviceRef, path: string, json?: unknown): Promise<EngineResponse> {
    try {
      return await this.request(method, this.url(device, path), json === undefined ? {} : { json });
    } catch (error) {
      if (error instanceof EngineUnavailable) throw new ProviderOperationError("engine_unavailable", "JalurPesan is unavailable");
      throw error;
    }
  }

  private lifecycleError(response: EngineResponse): ProviderOperationError {
    if (response.status === 404) return new ProviderOperationError("device_not_found", "tenant device not found");
    if (response.status === 409 && response.body.error === CAPACITY_ERROR) {
      return new ProviderOperationError("engine_capacity", "JalurPesan device capacity reached");
    }
    if (response.status === 409 && response.body.recoveryAction === "reset") {
      return new ProviderOperationError("session_reset_required", "WhatsApp session must be reset");
    }
    if (response.status >= 500) return new ProviderOperationError("engine_unavailable", `JalurPesan returned ${response.status}`);
    return new ProviderOperationError("engine_rejected", `JalurPesan returned ${response.status}`);
  }

  private async upload(device: DeviceRef, file: MediaFile): Promise<{ ok: true; mediaId: string } | { ok: false; result: SendResult }> {
    const form = new FormData();
    form.append("file", new Blob([await file.data()], { type: file.mime }), file.filename);
    let response: EngineResponse;
    try {
      response = await this.request("POST", this.url(device, `/media?type=${file.kind ?? "document"}`), { form });
    } catch {
      return { ok: false, result: { ok: false, kind: "retryable", code: "engine_unavailable" } };
    }
    if (response.status === 201 && typeof response.body.mediaId === "string") return { ok: true, mediaId: response.body.mediaId };
    if (response.status === 404) return { ok: false, result: { ok: false, kind: "device", code: "device_disconnected" } };
    if (response.status >= 500 || response.status === 429) {
      return { ok: false, result: { ok: false, kind: "retryable", code: "engine_unavailable" } };
    }
    return { ok: false, result: { ok: false, kind: "rejected", code: "engine_rejected" } };
  }

  private async sendMessage(
    device: DeviceRef,
    body: Record<string, unknown>,
    idempotencyKey: string,
    onMediaMissing?: () => Promise<void>,
  ): Promise<SendResult> {
    let response: EngineResponse;
    try {
      response = await this.request("POST", this.url(device, "/messages"), {
        json: body,
        headers: { "idempotency-key": idempotencyKey },
      });
    } catch {
      return { ok: false, kind: "retryable", code: "engine_unavailable" };
    }
    return mapSendResponse(response, onMediaMissing);
  }
}

/** A catalog product from the engine; null when it lacks an id or a name. */
function readProduct(item: unknown): ProviderCatalogProduct | null {
  const p = item as Record<string, unknown> | null;
  if (!p || typeof p !== "object" || typeof p.id !== "string" || typeof p.name !== "string") return null;
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  return {
    id: p.id,
    name: p.name,
    description: text(p.description) ?? "",
    price: typeof p.price === "number" ? p.price : null,
    currency: text(p.currency),
    url: text(p.url),
    hidden: p.hidden === true,
    imageUrl: text(p.imageUrl),
    retailerId: text(p.retailerId),
    reviewStatus: text(p.reviewStatus),
  };
}

function productBody(input: ProviderProductInput): Record<string, unknown> {
  return {
    name: input.name,
    ...(input.description === null ? {} : { description: input.description }),
    price: input.price,
    currency: input.currency,
    url: input.url,
    retailerId: input.retailerId,
    hidden: input.hidden,
    ...(input.images ? { images: input.images.map((image) => image.toString("base64")) } : {}),
  };
}

/** The engine's business profile; null when it is not one. The photo URL itself is not kept (only whether there is one). */
export function readBusinessProfile(value: unknown): ProviderBusinessProfile | null {
  const p = value as Record<string, unknown> | null;
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  const text = (v: unknown) => (typeof v === "string" ? v : null);
  const hours = p.hours as { timezone?: unknown; days?: unknown } | null | undefined;
  const cover = p.coverPhoto as { id?: unknown } | null | undefined;
  const minutes = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1440 ? v : null);
  return {
    name: text(p.name),
    description: text(p.description) ?? "",
    address: text(p.address),
    email: text(p.email),
    websites: Array.isArray(p.websites) ? p.websites.filter((w): w is string => typeof w === "string") : [],
    categories: Array.isArray(p.categories)
      ? p.categories.flatMap((c) => {
          const item = c as { id?: unknown; name?: unknown } | null;
          return item && typeof item.name === "string" ? [{ id: text(item.id), name: item.name }] : [];
        })
      : [],
    hours: hours && typeof hours === "object"
      ? {
          timezone: text(hours.timezone),
          days: Array.isArray(hours.days)
            ? hours.days.flatMap((d) => {
                const day = d as Record<string, unknown> | null;
                return day && typeof day.day === "string" && typeof day.mode === "string"
                  ? [{ day: day.day, mode: day.mode, openMinutes: minutes(day.openMinutes), closeMinutes: minutes(day.closeMinutes) }]
                  : [];
              })
            : [],
        }
      : null,
    hasPicture: typeof p.profilePictureUrl === "string" && p.profilePictureUrl.length > 0,
    coverPhotoId: cover && typeof cover.id === "string" ? cover.id : null,
  };
}

/** §3.2 send mapping. 429 (engine send safety) is treated as temporary; see PR notes. */
async function mapSendResponse(response: EngineResponse, onMediaMissing?: () => Promise<void>): Promise<SendResult> {
  const { status, body } = response;
  if (status === 200 && typeof body.messageId === "string" && body.messageId) {
    return { ok: true, providerMessageId: body.messageId, dryRun: false };
  }
  if (status === 404 && body.error === "Media not found" && onMediaMissing) {
    await onMediaMissing();
    return { ok: false, kind: "retryable", code: "engine_unavailable" };
  }
  if (status === 404) return { ok: false, kind: "device", code: "device_disconnected" };
  if (status === 409 && body.code === "idempotency_key_conflict") return { ok: false, kind: "rejected", code: "engine_conflict" };
  if (status === 409) return { ok: false, kind: "device", code: "device_disconnected" };
  if (status === 400 && typeof body.error === "string" && body.error.startsWith("Invalid recipient")) {
    return { ok: false, kind: "rejected", code: "invalid_number" };
  }
  if (status >= 500 || status === 429) return { ok: false, kind: "retryable", code: "engine_unavailable" };
  return { ok: false, kind: "rejected", code: "engine_rejected" };
}

function target(to: Recipient): { to: string } | { toJid: string } {
  return "jid" in to ? { toJid: to.jid } : { to: to.phoneDigits };
}

/** JalurPesan K3.2 §D: previews are at most 256 KiB; anything far larger is not a preview. */
export const PROFILE_PICTURE_MAX_BYTES = 512 * 1024;

/** K3.2 §A: `quoted` and `forwarded` only when set, so an ordinary send keeps its R2 body and fingerprint. */
function sendExtras(options: SendOptions | undefined): Record<string, unknown> {
  if (!options) return {};
  const quoted = options.quoted
    ? {
        id: options.quoted.id,
        fromMe: options.quoted.fromMe,
        ...(options.quoted.participant ? { participant: options.quoted.participant } : {}),
        ...(options.quoted.text ? { text: options.quoted.text.slice(0, 4096) } : {}),
        ...(options.quoted.messageType ? { messageType: options.quoted.messageType } : {}),
      }
    : null;
  return { ...(quoted ? { quoted } : {}), ...(options.forwarded ? { forwarded: true } : {}),
    ...(options.mentions?.length ? { mentions: options.mentions } : {}) };
}

/** K3.2 §B: exactly one of `to`, `toJid`, `groupJid`. */
function chatTarget(chat: ActionChat): Record<string, string> {
  if ("groupJid" in chat) return { groupJid: chat.groupJid };
  return target(chat);
}

/** K3.2 §B answers. 409 "in progress" is temporary; 429 carries the engine's rate-limit code. */
export function mapActionResponse(response: EngineResponse): ActionResult {
  const { status, body } = response;
  if (status === 200 && body.success !== false) return { ok: true, dryRun: false };
  if (status === 409 && body.code === "idempotency_key_conflict") return { ok: false, code: "engine_conflict" };
  if (status === 409) return { ok: false, code: "engine_unavailable" };
  if (status === 429) return { ok: false, code: "rate_limited", reason: typeof body.code === "string" ? body.code.slice(0, 50) : null };
  if (status === 404 && body.error === "Tenant device not found") return { ok: false, code: "device_disconnected" };
  if (status === 503) return { ok: false, code: "device_disconnected" };
  if (status >= 500) return { ok: false, code: "engine_unavailable" };
  return { ok: false, code: "engine_rejected" };
}

/** JalurPesan `settings` of a group; anything unreadable is null. */
export function readGroupSettings(value: unknown): ProviderGroupSettings {
  const settings = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const flag = (key: string) => (typeof settings[key] === "boolean" ? (settings[key] as boolean) : null);
  return { announce: flag("announce"), restrict: flag("restrict"), memberAddMode: flag("memberAddMode"), joinApprovalMode: flag("joinApprovalMode") };
}

/** One engine group (`GET /groups`, `POST /groups`, participant updates), read defensively. */
export function readGroup(value: unknown): ProviderGroup | null {
  if (!value || typeof value !== "object") return null;
  const group = value as Record<string, unknown>;
  if (typeof group.id !== "string" || !group.id) return null;
  const participants: ProviderGroupParticipant[] = Array.isArray(group.participants)
    ? (group.participants as unknown[]).flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const participant = item as Record<string, unknown>;
        if (typeof participant.jid !== "string") return [];
        return [{
          jid: participant.jid,
          admin: participant.admin === "admin" || participant.admin === "superadmin" || participant.admin === true,
          phoneJid: typeof participant.phoneJid === "string" && participant.phoneJid ? participant.phoneJid : null,
          lidJid: typeof participant.lidJid === "string" && participant.lidJid ? participant.lidJid : null,
        }];
      })
    : [];
  return {
    jid: group.id,
    name: typeof group.subject === "string" ? group.subject.slice(0, 200) : "",
    size: typeof group.size === "number" ? group.size : null,
    participants,
  };
}

/** Reads one J-2 history message defensively; unknown shapes are skipped, never guessed. */
export function readHistoryMessage(item: unknown): ProviderHistoryMessage | null {
  if (!item || typeof item !== "object") return null;
  const value = item as Record<string, unknown>;
  if (typeof value.whatsappMessageId !== "string" || !value.whatsappMessageId || typeof value.chatJid !== "string") return null;
  if (value.direction !== "inbound" && value.direction !== "outbound") return null;
  const occurredAt = [value.occurredAt, value.receivedAt, value.sentAt, value.createdAt].find(
    (candidate): candidate is string => typeof candidate === "string" && !Number.isNaN(Date.parse(candidate)),
  );
  if (!occurredAt) return null;
  const media = value.media && typeof value.media === "object" ? (value.media as Record<string, unknown>) : null;
  return {
    whatsappMessageId: value.whatsappMessageId.slice(0, 200),
    direction: value.direction,
    chatJid: value.chatJid,
    senderJid: typeof value.senderJid === "string" ? value.senderJid : null,
    messageType: typeof value.messageType === "string" ? value.messageType : "lainnya",
    body: typeof value.body === "string" && value.body.length > 0 ? value.body : null,
    occurredAt,
    media: media && typeof media.id === "string"
      ? {
          id: media.id,
          mimeType: typeof media.mimeType === "string" ? media.mimeType.slice(0, 255) : "application/octet-stream",
          sizeBytes: typeof media.sizeBytes === "number" && media.sizeBytes >= 0 ? media.sizeBytes : 0,
          sha256: typeof media.sha256 === "string" && /^[0-9a-f]{64}$/.test(media.sha256) ? media.sha256 : null,
        }
      : null,
  };
}

function mapDeviceState(body: Record<string, unknown>): ProviderDeviceStatus {
  const device = (body.device ?? {}) as Record<string, unknown>;
  const live = (body.liveState ?? {}) as Record<string, unknown>;
  const everConnected = Boolean(device.pairedAt || device.lastConnectedAt || live.connectedAt);
  const status = live.status === "connected"
    ? "tersambung"
    : live.status === "qr"
      ? "menunggu_pairing"
      : live.status === "connecting"
        ? (everConnected ? "terputus" : "menunggu_pairing")
        : "terputus";
  const phone = typeof device.whatsappPhone === "string" && /^\d{8,15}$/.test(device.whatsappPhone)
    ? device.whatsappPhone
    : typeof live.jid === "string" ? (/^(\d{8,15})[:@]/.exec(live.jid)?.[1] ?? null) : null;
  return {
    status,
    qr: status === "menunggu_pairing" && typeof live.qr === "string" ? live.qr : null,
    phoneDigits: phone,
    engineDeviceId: typeof device.id === "string" ? device.id : null,
  };
}
