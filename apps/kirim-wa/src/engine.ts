import { createHash } from "node:crypto";
import { Readable } from "node:stream";

import type { WaConfig } from "./config.js";
import type { ContactStore } from "./store/contacts.js";
import type { PgDeviceRegistry } from "./store/device-registry.js";
import type { EventStore } from "./store/events.js";
import { HistoryImportStore, MessageIndex, type IndexedMessage } from "./store/messages.js";
import type { MediaStore, StoredMediaRecord } from "./store/media.js";
import type { PhoneStateStore } from "./store/phone-state.js";
import { DeviceManager } from "./wa/device-manager.js";
import type { ProviderChangeEvent } from "./wa/message-changes.js";
import type { WhatsAppServiceFactory } from "./wa/device-manager.js";
import { createNativeReadAwareWhatsAppServiceFactory, type DeviceSentMessage } from "./wa/native-read-service-factory.js";
import { DEFAULT_SEND_SAFETY_CONFIG, PerDeviceSendSafety } from "./wa/send-safety.js";
import type {
  HistoryMessage,
  InboundMessage,
  OutboundMessageReceipt,
  WhatsAppHistoryEvent,
  WhatsAppMetadataEvent,
} from "./wa/service.js";

export type WaLog = (entry: Record<string, unknown>, message: string) => void;

/**
 * KIRIM-IMPL-005 §19.6. How many times one inbound file is fetched before it is given up on. The
 * download reaches WhatsApp's media host over the phone's own connection, and a fetch that comes
 * back short or odd fails in the decrypt pipeline rather than as an HTTP error, so a second go is
 * worth more here than the one attempt this used to make.
 */
export const MEDIA_DOWNLOAD_ATTEMPTS = 2;
/**
 * The wait between the two tries. The copy is awaited before the message reaches the event log, so
 * every millisecond here is a millisecond this one message lands behind messages that arrived
 * after it; a second is enough for a passing fault and small against that cursor's own ordering.
 */
export const MEDIA_DOWNLOAD_RETRY_MS = 1_000;

/**
 * An error's own words, which are what actually say what broke — with anything that could be a
 * phone number, a chat id or a media link taken out first (§12). Without this the engine logs
 * only `errorType`, and a `TypeError` with no message is not something anyone can act on.
 */
export function safeReason(error: unknown): string | undefined {
  if (!(error instanceof Error) || typeof error.message !== "string" || error.message === "") return undefined;
  return (
    error.message
      // Bounded before the scrubbing, not after: a megabyte-long message should not be scanned in
      // full only to be thrown away. Four hundred leaves room for the placeholders to shorten it.
      .slice(0, 400)
      .replace(/https?:\/\/\S+/gi, "<url>")
      // Long runs first. A hash usually contains a run of digits, so masking digits first would
      // cut the hash into fragments too short for this rule and leave most of it in the log.
      .replace(/[A-Za-z0-9+/=_-]{24,}/g, "<token>")
      // Then anything shaped like a phone number, however it is written: a person's WhatsApp name
      // is very often their own number with spaces, dots or brackets in it.
      .replace(/[+(]?\d[\d\s().-]{5,}\d/g, "<digits>")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160)
  );
}

/**
 * Whether fetching the same file again could plausibly go differently. This worker's own refusals
 * — a file over the limit, a type it will not keep — are decided from bytes it already has, so a
 * second fetch would reach the same verdict and only cost the phone another download.
 */
function isWorthRefetching(error: unknown): boolean {
  const name = error instanceof Error ? error.name : "";
  // This worker's own verdicts on bytes it already holds, and a store that already cleaned up
  // after itself: all three give the same answer next time.
  if (name === "MediaTooLargeError" || name === "MediaTypeError" || name === "MediaNotStoredError") return false;
  // WhatsApp's media host answering 4xx means the file is gone from their side, which is the
  // ordinary fate of an old attachment. Asking twice only costs the phone another request.
  const status = statusOf(error);
  return status === undefined || status < 400 || status >= 500;
}

/** Boom carries WhatsApp's own status code; it separates "the host said no" from "our code broke". */
function statusOf(error: unknown): number | undefined {
  const status = (error as { output?: { statusCode?: unknown } } | null)?.output?.statusCode;
  return typeof status === "number" ? status : undefined;
}

/**
 * KIRIM-IMPL-005 §3 and §5. The seam between the WhatsApp layer carried over from JalurPesan and
 * this worker's own store: everything the sockets hear becomes a row in the event log that Kirim
 * SQ pulls by cursor, in exactly the payload shapes `apps/api/src/modules/kirim/ingest.ts` reads.
 *
 * Nothing here logs a number, a message body, a QR or a pairing code (§12).
 */

export interface EngineStores {
  devices: PgDeviceRegistry;
  events: EventStore;
  media: MediaStore;
  messages: MessageIndex;
  imports: HistoryImportStore;
  contacts: ContactStore;
  phoneState: PhoneStateStore;
}

/** How long an inbound media file may be before the engine stops downloading it. */
const INBOUND_MEDIA_MAX_BYTES = 64 * 1024 * 1024;
/** JalurPesan's own window: the phone is asked for its quick replies at most once an hour. */
const QUICK_REPLY_RESYNC_INTERVAL_MS = 3_600_000;

export class WaEngine {
  readonly devices: DeviceManager;
  readonly sendSafety: PerDeviceSendSafety;

  constructor(
    private readonly config: WaConfig,
    private readonly stores: EngineStores,
    private readonly log: WaLog = () => undefined,
    /** Test seam: production builds the real Baileys-backed factory below. */
    serviceFactory?: WhatsAppServiceFactory,
  ) {
    // JalurPesan's own values, kept as they are: Kirim SQ already paces sends per number
    // (`rate_per_menit`, safe hours), so this is the engine's last-resort guard and production
    // behaviour should not change the day a number moves here.
    this.sendSafety = new PerDeviceSendSafety(DEFAULT_SEND_SAFETY_CONFIG);
    const factory = createNativeReadAwareWhatsAppServiceFactory(
      () => undefined,
      (deviceId, message) => void this.onDeviceSent(deviceId, message).catch((error: unknown) => this.failed("device_sent", deviceId, error)),
      (deviceId, change) => void this.onChange(deviceId, change).catch((error: unknown) => this.failed("change", deviceId, error)),
      // KIRIM-IMPL-002 §10.3: the copy WhatsApp pushes at link time is kept for every number, so
      // "import from the stored copy" works without asking WhatsApp again.
      () => true,
    );
    this.devices = new DeviceManager(
      this.stores.devices,
      // The legacy single-folder slot never applies here; it is given a folder of its own so the
      // ported safety check in `clearCredentials` still has two distinct roots to compare.
      `${config.authRoot}-legacy-unused`,
      config.authRoot,
      serviceFactory ?? factory,
      (deviceId, message) => this.onInbound(deviceId, message).catch((error: unknown) => this.failed("inbound", deviceId, error)),
      (deviceId, receipt) => void this.onReceipt(deviceId, receipt).catch((error: unknown) => this.failed("receipt", deviceId, error)),
      (deviceId, event) => void this.onMetadata(deviceId, event).catch((error: unknown) => this.failed("metadata", deviceId, error)),
      (deviceId, event) => void this.onHistory(deviceId, event).catch((error: unknown) => this.failed("history", deviceId, error)),
      {
        maxActiveDevices: config.maxDevices,
        connectStaggerMs: config.connectStaggerMs,
        onDisconnect: (deviceId, state) =>
          this.log(
            {
              event: "kirim_wa.disconnected",
              device: deviceId,
              reason: state.lastDisconnectReason,
              code: state.lastDisconnectCode,
              attempt: state.reconnectAttempts,
              status: state.status,
              requiresReset: state.requiresReset,
              loggedOut: state.loggedOut,
            },
            "number is not connected",
          ),
      },
    );
  }

  // --------------------------------------------------------------------- inbound and events

  private async onInbound(deviceId: string, message: InboundMessage): Promise<void> {
    const media = "mediaType" in message ? await this.copyInboundMedia(deviceId, message) : null;
    const body = "body" in message ? message.body : message.caption;
    const indexed: IndexedMessage = {
      whatsappMessageId: message.whatsappMessageId,
      direction: "inbound",
      chatJid: message.chatJid,
      senderJid: message.senderJid,
      messageType: "mediaType" in message ? message.mediaType : "text",
      body: body ?? null,
      occurredAt: message.receivedAt,
      fromMe: false,
      media: media ? mediaRef(media) : null,
    };
    await this.stores.messages.record(deviceId, indexed);
    await this.stores.events.append({
      deviceId,
      type: "message.received",
      messageId: message.whatsappMessageId,
      occurredAt: message.receivedAt,
      payload: { message: messagePayload(message, "inbound", media) },
    });
  }

  /** J-1: a message typed on the number's own phone or on another linked device. */
  private async onDeviceSent(deviceId: string, message: DeviceSentMessage): Promise<void> {
    const media = "mediaType" in message ? await this.copyInboundMedia(deviceId, message) : null;
    await this.stores.messages.record(deviceId, {
      whatsappMessageId: message.whatsappMessageId,
      direction: "outbound",
      chatJid: message.chatJid,
      senderJid: message.senderJid,
      messageType: "mediaType" in message ? message.mediaType : "text",
      body: ("body" in message ? message.body : message.caption) ?? null,
      occurredAt: message.sentAt,
      fromMe: true,
      media: media ? mediaRef(media) : null,
    });
    await this.stores.events.append({
      deviceId,
      type: "message.sent",
      messageId: message.whatsappMessageId,
      occurredAt: message.sentAt,
      payload: { message: messagePayload(message, "outbound", media) },
    });
  }

  private async onReceipt(deviceId: string, receipt: OutboundMessageReceipt): Promise<void> {
    await this.stores.events.append({
      deviceId,
      type: receipt.status === "read" ? "message.read" : "message.delivered",
      messageId: receipt.whatsappMessageId,
      occurredAt: receipt.occurredAt,
      payload: {
        message: {
          id: receipt.whatsappMessageId,
          whatsappMessageId: receipt.whatsappMessageId,
          status: receipt.status,
          ...(receipt.groupParticipantJid ? { groupParticipantJid: receipt.groupParticipantJid } : {}),
        },
      },
    });
  }

  /** KIRIM-IMPL-004 §6.2: edits, deletions, reactions and call logs. */
  private async onChange(deviceId: string, event: ProviderChangeEvent): Promise<void> {
    if (event.type === "call") {
      await this.stores.events.append({
        deviceId,
        type: "call.logged",
        messageId: event.callId,
        occurredAt: event.endedAt,
        payload: {
          call: {
            callId: event.callId,
            chatJid: event.chatJid,
            fromJid: event.fromJid,
            callerPnJid: event.callerPnJid,
            isVideo: event.isVideo,
            isGroup: event.isGroup,
            groupJid: event.groupJid,
            fromMe: event.fromMe,
            revision: event.revision,
            outcome: event.outcome,
            startedAt: event.startedAt,
            answeredAt: event.answeredAt,
            endedAt: event.endedAt,
            durationSeconds: event.durationSeconds,
          },
        },
      });
      return;
    }
    const base = {
      whatsappMessageId: event.whatsappMessageId,
      chatJid: event.chatJid,
      senderJid: event.senderJid,
      peerJidAlt: event.peerJidAlt,
      fromMe: event.fromMe,
      recipientType: event.recipientType,
    };
    if (event.type === "reaction") {
      await this.stores.events.append({
        deviceId,
        type: "message.reaction",
        messageId: event.whatsappMessageId,
        occurredAt: event.occurredAt,
        payload: { reaction: { ...base, emoji: event.emoji, reactionKey: event.reactionKey, reactedAt: event.occurredAt } },
      });
      return;
    }
    await this.stores.events.append({
      deviceId,
      type: event.type === "edited" ? "message.edited" : "message.deleted",
      messageId: event.whatsappMessageId,
      occurredAt: event.occurredAt,
      payload: {
        change: {
          ...base,
          ...(event.type === "edited" ? { body: event.body, editedAt: event.occurredAt } : { deletedAt: event.occurredAt }),
        },
      },
    });
  }

  /** What WhatsApp tells us about contacts, groups, quick replies and labels; never an event for Kirim SQ. */
  private async onMetadata(deviceId: string, event: WhatsAppMetadataEvent): Promise<void> {
    if (event.type === "lid-mapping") {
      await this.stores.contacts.linkLid(deviceId, event.lid, event.pn);
      return;
    }
    if (event.type === "contact") {
      await this.stores.contacts.upsert(deviceId, {
        identities: event.identities,
        displayName: event.displayName,
        displayPriority: event.displayPriority,
      });
      return;
    }
    if (event.type === "quick-reply") {
      this.stores.phoneState.upsertQuickReply(deviceId, {
        waId: event.waId,
        shortcut: event.shortcut,
        message: event.message,
        deleted: event.deleted,
        updatedAt: new Date().toISOString(),
      });
      return;
    }
    if (event.type === "label") {
      this.stores.phoneState.upsertLabel(deviceId, { id: event.id, name: event.name, color: event.color, deleted: event.deleted, predefinedId: event.predefinedId });
      return;
    }
    if (event.type === "chat-label") {
      this.stores.phoneState.setChatLabel(deviceId, event.labelId, event.chatJid, event.labeled);
      return;
    }
    if (event.type === "labels-snapshot") {
      this.stores.phoneState.markLabelsSnapshot(deviceId, event.startedAt);
    }
    // `group` metadata needs nothing stored: Kirim SQ asks for the group list on its own beat.
  }

  /**
   * History from WhatsApp: either the chunk pushed when the number was linked (`bootstrap`), or
   * the answer to a "fetch older messages" request. Both end up in the message index; the second
   * also finishes the import Kirim SQ is waiting on.
   */
  private async onHistory(deviceId: string, event: WhatsAppHistoryEvent): Promise<void> {
    if (event.type === "status") return;
    const bootstrap = event.type === "bootstrap";
    for (const message of event.messages) {
      await this.stores.messages.record(deviceId, indexHistoryMessage(message), bootstrap);
    }
    if (event.type !== "messages" || !event.providerRequestId) return;
    const record = await this.stores.imports.findByRequestId(event.providerRequestId);
    if (record) await this.stores.imports.complete(record.id);
  }

  // ----------------------------------------------------------------------------- media

  private async copyInboundMedia(deviceId: string, message: { mediaType: string; mimeType: string; originalFilename: string | null; download: () => Promise<Readable> }): Promise<StoredMediaRecord | null> {
    // At least one pass whatever the constant says: a file dropped with no log line at all is the
    // exact silence this is here to end.
    const attempts = Math.max(1, MEDIA_DOWNLOAD_ATTEMPTS);
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const stream = await message.download();
        return await this.stores.media.storeStream({
          kode: deviceId,
          source: "inbound",
          mediaType: message.mediaType as StoredMediaRecord["mediaType"],
          mimeType: message.mimeType,
          originalFilename: message.originalFilename,
          stream,
          maxBytes: INBOUND_MEDIA_MAX_BYTES,
        });
      } catch (error) {
        // A file this worker has already refused on its own terms — too large, a type it will not
        // keep — fails the same way every time, so it is reported once and not fetched again.
        const retry = attempt < attempts && isWorthRefetching(error);
        this.failed("media_download", deviceId, error, { mediaType: message.mediaType, attempt, retrying: retry });
        // The message is still delivered without its file; Kirim SQ records it as not copied.
        if (!retry) return null;
        await new Promise((done) => setTimeout(done, MEDIA_DOWNLOAD_RETRY_MS));
      }
    }
    return null;
  }

  // ----------------------------------------------------------------------------- lifecycle

  /** Reads what the worker knows before it serves anything; cheap, and awaited by the caller. */
  async load(): Promise<void> {
    await this.stores.devices.load();
    await this.stores.phoneState.load();
    await this.stores.media.init();
  }

  /**
   * Opens a socket for every number that has stored credentials. Slow and unbounded: one number
   * whose phone is unreachable holds its `connect()` for the Baileys timeout, so this is started
   * after the port is open (see `startWorker`), never before it.
   */
  async start(): Promise<void> {
    const restored = await this.devices.restoreIfAuthenticated();
    this.log(
      {
        event: "kirim_wa.restored",
        restored: restored.restoredDeviceIds.length,
        skippedCapacity: restored.skippedCapacityDeviceIds.length,
        skippedReset: restored.skippedResetRequiredDeviceIds.length,
      },
      "numbers restored from stored credentials",
    );
  }

  /**
   * KIRIM-IMPL-005 §19.2. Connects every number that is down with its WhatsApp session intact.
   * Runs on its own short beat: the per-number backoff is what normally heals a number, and this
   * only picks up the ones no backoff is working on.
   */
  async reviveNumbers(): Promise<void> {
    try {
      const revived = await this.devices.reviveDisconnectedDevices();
      if (revived.length === 0) return;
      this.log(
        { event: "kirim_wa.revived", revived: revived.length, devices: revived },
        "numbers connected again by the sweep",
      );
    } catch (error) {
      this.failed("revive", null, error);
    }
  }

  /** Housekeeping, on the slow beat; each step is independent and a failure is only logged. */
  async housekeeping(): Promise<void> {
    const steps: Array<[string, () => Promise<number>]> = [
      ["media", () => this.stores.media.expire(this.config.mediaTtlHours)],
      ["messages", () => this.stores.messages.prune(this.config.messageRetentionDays)],
      ["events", () => this.stores.events.prune(7)],
      ["imports", () => this.stores.imports.timeOutStale(15)],
    ];
    for (const [name, run] of steps) {
      try {
        await run();
      } catch (error) {
        this.failed(`housekeeping.${name}`, null, error);
      }
    }
  }

  /** Quick replies are read again from the phone at most once an hour (JalurPesan's own window). */
  mayResyncQuickReplies(deviceId: string): boolean {
    return this.stores.phoneState.mayResyncQuickReplies(deviceId, QUICK_REPLY_RESYNC_INTERVAL_MS);
  }

  private failed(stage: string, deviceId: string | null, error: unknown, extra: Record<string, unknown> = {}): void {
    const reason = safeReason(error);
    const status = statusOf(error);
    this.log(
      {
        event: `kirim_wa.${stage}.failed`,
        ...(deviceId ? { device: deviceId } : {}),
        errorType: error instanceof Error ? error.name : "unknown",
        ...(reason ? { reason } : {}),
        ...(status !== undefined ? { status } : {}),
        ...extra,
      },
      "engine step failed",
    );
  }
}

function mediaRef(media: StoredMediaRecord): IndexedMessage["media"] {
  return { id: media.id, mimeType: media.mimeType, sizeBytes: media.sizeBytes, sha256: media.sha256 };
}

/**
 * One message as Kirim SQ's `ingest.ts` reads it. `id` is the WhatsApp message id: JalurPesan had
 * an id of its own and answered sends with the WhatsApp one, and Kirim SQ matches receipts on
 * either, so using the WhatsApp id for both is right and keeps the two engines interchangeable.
 */
function messagePayload(
  message: InboundMessage | DeviceSentMessage,
  direction: "inbound" | "outbound",
  media: StoredMediaRecord | null,
): Record<string, unknown> {
  const isMedia = "mediaType" in message;
  const at = direction === "inbound" ? (message as InboundMessage).receivedAt : (message as DeviceSentMessage).sentAt;
  return {
    id: message.whatsappMessageId,
    whatsappMessageId: message.whatsappMessageId,
    direction,
    chatJid: message.chatJid,
    peerJidAlt: message.peerJidAlt,
    senderJid: message.senderJid,
    senderDisplayName: message.senderDisplayName ?? null,
    recipientType: message.recipientType,
    messageType: isMedia ? (message as { mediaType: string }).mediaType : "text",
    body: (isMedia ? (message as { caption: string | null }).caption : (message as { body: string }).body) || null,
    ...(direction === "inbound" ? { receivedAt: at } : { sentAt: at }),
    mentionedJids: message.mentionedJids ?? [],
    forwarded: message.forwarded === true,
    ...(message.quoted ? { quoted: { id: message.quoted.id, participant: message.quoted.participant } } : {}),
    media: media ? { id: media.id, mimeType: media.mimeType, sizeBytes: media.sizeBytes, sha256: media.sha256 } : null,
  };
}

function indexHistoryMessage(message: HistoryMessage): IndexedMessage {
  const isMedia = "mediaType" in message;
  const occurredAt = message.direction === "inbound" ? message.receivedAt : message.sentAt;
  return {
    whatsappMessageId: message.whatsappMessageId,
    direction: message.direction,
    chatJid: message.chatJid,
    senderJid: message.senderJid,
    messageType: isMedia ? (message as { mediaType: string }).mediaType : "text",
    body: (isMedia ? (message as { caption: string | null }).caption : (message as { body: string }).body) || null,
    occurredAt,
    fromMe: message.direction === "outbound",
    media: null,
  };
}

/** Stable identity of a send, for the duplicate window in the ported send safety. */
export function sendIdentity(target: string, content: string): string {
  return createHash("sha256").update(`${target}\u0000${content}`).digest("hex");
}

export function bufferToStream(data: Buffer): Readable {
  return Readable.from([data]);
}
