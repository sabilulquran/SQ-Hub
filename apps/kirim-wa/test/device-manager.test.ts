import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  DeviceCapacityError,
  DeviceManager,
  DeviceParkedError,
  UnsafeAuthRootError,
  type ManagedWhatsAppService,
} from "../src/wa/device-manager.js";
import {
  DeviceNotFoundError,
  TenantDeviceNotFoundError,
  type CreateDeviceInput,
  type DeviceConnectionMetadata,
  type DeviceDisconnectMetadata,
  type DeviceRecord,
  type DeviceRepository,
  type ProvisionTenantDeviceResult,
} from "../src/store/device-registry.js";
import type { DeviceState } from "../src/wa/service.js";

/**
 * Adapted from JalurPesan `server/test/device-manager.test.ts` (KIRIM-IMPL-005 §13), against this
 * worker's own registry rather than SQLite, and extended for what is new here: one auth folder per
 * number code (§4.1) and parking a number so the other engine may hold it (§9).
 */

const disconnected: DeviceState = {
  status: "disconnected",
  qr: null,
  jid: null,
  name: null,
  connectedAt: null,
  lastDisconnectReason: null,
  lastDisconnectCode: null,
  lastDisconnectDetail: null,
  lastDisconnectedAt: null,
  loggedOut: false,
  requiresReset: false,
  reconnectAttempts: 0,
};

/** The registry the ported device manager reads synchronously, without a database. */
class MemoryRegistry implements DeviceRepository {
  private readonly devices = new Map<string, DeviceRecord>();

  create(input: CreateDeviceInput): DeviceRecord {
    const now = new Date().toISOString();
    const device: DeviceRecord = {
      id: input.id,
      name: input.name,
      platformId: input.platformId ?? null,
      externalTenantId: input.externalTenantId ?? null,
      whatsappJid: null,
      whatsappPhone: null,
      whatsappDisplayName: null,
      pairedAt: null,
      lastConnectedAt: null,
      lastDisconnectReason: null,
      lastDisconnectCode: null,
      lastDisconnectedAt: null,
      requiresSessionReset: false,
      parked: false,
      authStorageSlot: "isolated",
      createdAt: now,
      updatedAt: now,
    };
    this.devices.set(device.id, device);
    return device;
  }

  findById(id: string): DeviceRecord | null {
    return this.devices.get(id) ?? null;
  }

  getRequired(id: string): DeviceRecord {
    const device = this.devices.get(id);
    if (!device) throw new DeviceNotFoundError(id);
    return device;
  }

  findActiveByTenant(platformId: string, externalTenantId: string): DeviceRecord | null {
    return [...this.devices.values()].find((d) => d.platformId === platformId && d.externalTenantId === externalTenantId) ?? null;
  }

  getRequiredForTenant(platformId: string, externalTenantId: string): DeviceRecord {
    const device = this.findActiveByTenant(platformId, externalTenantId);
    if (!device) throw new TenantDeviceNotFoundError(platformId, externalTenantId);
    return device;
  }

  provisionForTenant(input: CreateDeviceInput & { platformId: string; externalTenantId: string }): ProvisionTenantDeviceResult {
    const existing = this.findActiveByTenant(input.platformId, input.externalTenantId);
    if (existing) return { device: existing, created: false };
    return { device: this.create(input), created: true };
  }

  list(): DeviceRecord[] {
    return [...this.devices.values()];
  }

  updateConnected(id: string, metadata: DeviceConnectionMetadata): DeviceRecord {
    return this.put(id, { ...metadata, pairedAt: metadata.connectedAt, lastConnectedAt: metadata.connectedAt, requiresSessionReset: false });
  }

  updateDisconnected(id: string, metadata: DeviceDisconnectMetadata): DeviceRecord {
    return this.put(id, {
      lastDisconnectReason: metadata.reason,
      lastDisconnectCode: metadata.code,
      lastDisconnectedAt: metadata.disconnectedAt,
      requiresSessionReset: metadata.requiresSessionReset,
    });
  }

  clearIdentity(id: string): DeviceRecord {
    return this.put(id, { whatsappJid: null, whatsappPhone: null, pairedAt: null, requiresSessionReset: false });
  }

  setParked(id: string, parked: boolean): DeviceRecord {
    return this.put(id, { parked });
  }

  softDelete(id: string): void {
    this.getRequired(id);
    this.devices.delete(id);
  }

  private put(id: string, patch: Partial<DeviceRecord>): DeviceRecord {
    const next = { ...this.getRequired(id), ...patch, updatedAt: new Date().toISOString() };
    this.devices.set(id, next);
    return next;
  }
}

class FakeService implements ManagedWhatsAppService {
  connected = false;
  stopped: string[] = [];
  credentials = false;
  reconnecting = false;
  private extra: Partial<DeviceState> = {};
  constructor(
    readonly authDirectory: string,
    private readonly onStateChange: (state: DeviceState) => void = () => undefined,
  ) {}
  getState(): DeviceState {
    return {
      ...disconnected,
      status: this.connected ? "connected" : "disconnected",
      ...this.extra,
    };
  }
  /** Stands in for the socket pushing a new state up to the manager. */
  emitState(extra: Partial<DeviceState>): void {
    this.extra = { ...this.extra, ...extra };
    this.onStateChange(this.getState());
  }
  hasActiveSocket(): boolean {
    return this.connected;
  }
  isReconnecting(): boolean {
    return this.reconnecting;
  }
  hasStoredCredentials(): boolean {
    return this.credentials;
  }
  async connect(): Promise<DeviceState> {
    this.connected = true;
    return this.getState();
  }
  async reconnect(): Promise<DeviceState> {
    return this.getState();
  }
  async logout(): Promise<DeviceState> {
    this.connected = false;
    return this.getState();
  }
  async stop(reason?: string): Promise<DeviceState> {
    this.stopped.push(reason ?? "");
    this.connected = false;
    return this.getState();
  }
  async sendText() {
    return { messageId: "x" };
  }
  async sendTextToJid() {
    return { messageId: "x" };
  }
  async sendMedia() {
    return { messageId: "x" };
  }
  async sendMediaToIndividualJid() {
    return { messageId: "x" };
  }
  async requestPairingCode(): Promise<string> {
    return "12345678";
  }
  async listJoinedGroups() {
    return [];
  }
  async getGroupMetadata(): Promise<never> {
    throw new Error("not used");
  }
  async sendGroupText() {
    return { messageId: "x" };
  }
  async sendGroupMedia() {
    return { messageId: "x" };
  }
  async requestMessageHistory(): Promise<string> {
    return "request-1";
  }
}

describe("device manager", () => {
  let root: string;
  const services = new Map<string, FakeService>();

  const manager = (
    registry: MemoryRegistry,
    options: {
      maxActiveDevices?: number;
      onDisconnect?: (deviceId: string, state: DeviceState) => void;
      onConnect?: (deviceId: string, state: DeviceState) => void;
    } = {},
  ) =>
    new DeviceManager(
      registry,
      `${root}-legacy`,
      root,
      (deviceId, authDirectory, onStateChange) => {
        const service = new FakeService(authDirectory, onStateChange);
        // Stored credentials are a file on disk, exactly as Baileys sees them.
        service.credentials = existsSync(join(authDirectory, "creds.json"));
        services.set(deviceId, service);
        return service;
      },
      undefined,
      undefined,
      undefined,
      undefined,
      options,
    );

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "kirim-wa-dm-"));
    services.clear();
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(`${root}-legacy`, { recursive: true, force: true });
  });

  it("gives every number a folder named after its own code", () => {
    const registry = new MemoryRegistry();
    const devices = manager(registry);
    devices.provisionTenantDevice("sq-hub", "spmb", "Nomor SPMB");
    devices.provisionTenantDevice("sq-hub", "hcis", "Nomor HCIS");

    expect(devices.authDirectoryFor("spmb")).toBe(resolve(join(root, "spmb")));
    expect(devices.authDirectoryFor("hcis")).toBe(resolve(join(root, "hcis")));
    // Separate folders: one number's keys can never be read as another's.
    expect(devices.authDirectoryFor("spmb")).not.toBe(devices.authDirectoryFor("hcis"));
  });

  it("makes the tenant id the device id, so one number is one row and one folder", () => {
    const registry = new MemoryRegistry();
    const devices = manager(registry);
    const first = devices.provisionTenantDevice("sq-hub", "luar", "Aplikasi luar");
    const again = devices.provisionTenantDevice("sq-hub", "luar", "Aplikasi luar");

    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(first.device.id).toBe("luar");
    expect(registry.list()).toHaveLength(1);
  });

  /**
   * KIRIM-IMPL-005 §19.2. Until 2026-12-02 a number whose socket was gone stayed gone: nothing
   * tried it again, and the pages read "Terputus" for a fortnight while WhatsApp still listed the
   * linked device. The sweep is the net under the per-number backoff.
   */
  it("connects a number that is down with its session intact, and leaves the others alone", async () => {
    const registry = new MemoryRegistry();
    const devices = manager(registry);
    for (const kode of ["hcis", "spmb", "luar", "keluarga"]) {
      devices.provisionTenantDevice("sq-hub", kode, kode);
      await mkdir(join(root, kode), { recursive: true });
      await writeFile(join(root, kode, "creds.json"), "{}", "utf8");
    }
    // Never paired: no keys to connect with.
    devices.provisionTenantDevice("sq-hub", "belum", "Belum dipasang");
    // Held for the other engine (§9).
    await devices.parkDevice("spmb");
    // One the backoff ladder is already working on: the sweep must not race it.
    await devices.connectDevice("luar");
    services.get("luar")!.connected = false;
    services.get("luar")!.reconnecting = true;
    // One that is simply up.
    await devices.connectDevice("keluarga");

    const revived = await devices.reviveDisconnectedDevices();

    expect(revived).toEqual(["hcis"]);
    expect(services.get("hcis")!.connected).toBe(true);
    // A parked number is never even opened by the sweep.
    expect(services.get("spmb")?.connected ?? false).toBe(false);
    expect(services.get("luar")!.connected).toBe(false);
    expect(services.get("belum")!.connected).toBe(false);
  });

  /**
   * KIRIM-IMPL-005 §19.5. The HCIS number on 2026-12-02: one `badSession` set the reset flag and
   * nothing ever tried again, so it was off the air for fifteen hours — and then connected on the
   * first retry with the keys it supposedly no longer had.
   */
  it("gives a number waiting for a reset one retry, and only once an hour", async () => {
    const registry = new MemoryRegistry();
    const devices = manager(registry);
    for (const kode of ["hcis", "keluar"]) {
      devices.provisionTenantDevice("sq-hub", kode, kode);
      await mkdir(join(root, kode), { recursive: true });
      await writeFile(join(root, kode, "creds.json"), "{}", "utf8");
    }
    const stamp = "2026-12-02T09:41:08.617Z";
    registry.updateDisconnected("hcis", { reason: "bad_session", code: 500, disconnectedAt: stamp, requiresSessionReset: true });
    // WhatsApp logged this one out: a retry cannot help, only a person can.
    registry.updateDisconnected("keluar", { reason: "logged_out", code: 401, disconnectedAt: stamp, requiresSessionReset: true });

    expect(await devices.reviveDisconnectedDevices()).toEqual(["hcis"]);
    expect(services.get("hcis")!.stopped).toEqual(["reset_retry"]);
    expect(services.get("hcis")!.connected).toBe(true);
    expect(registry.getRequired("hcis").requiresSessionReset).toBe(false);
    // Not even opened: a logged-out number is settled before a service exists for it.
    expect(services.has("keluar")).toBe(false);
    expect(registry.getRequired("keluar").requiresSessionReset).toBe(true);

    // It failed again: the next sweep leaves it be rather than reconnecting every two minutes.
    services.get("hcis")!.connected = false;
    registry.updateDisconnected("hcis", { reason: "bad_session", code: 500, disconnectedAt: stamp, requiresSessionReset: true });
    expect(await devices.reviveDisconnectedDevices()).toEqual([]);
    expect(services.get("hcis")!.stopped).toEqual(["reset_retry"]);
  });

  it("keeps the reset flag when the retry never reaches a socket", async () => {
    const registry = new MemoryRegistry();
    const devices = manager(registry, { maxActiveDevices: 1 });
    for (const kode of ["hcis", "lain"]) {
      devices.provisionTenantDevice("sq-hub", kode, kode);
      await mkdir(join(root, kode), { recursive: true });
      await writeFile(join(root, kode, "creds.json"), "{}", "utf8");
    }
    // The one socket this engine may hold is already taken.
    await devices.connectDevice("lain");
    registry.updateDisconnected("hcis", { reason: "bad_session", code: 500, disconnectedAt: "2026-12-02T09:41:08.617Z", requiresSessionReset: true });

    expect(await devices.reviveDisconnectedDevices()).toEqual([]);
    expect(services.get("hcis")!.connected).toBe(false);
    // Left cleared, the number would fall out of the hourly gate and be dialled every two minutes.
    expect(registry.getRequired("hcis").requiresSessionReset).toBe(true);
    expect(registry.getRequired("hcis").lastDisconnectReason).toBe("bad_session");
    expect(registry.getRequired("hcis").lastDisconnectCode).toBe(500);
  });

  it("starts the hour over once a number has connected, and leaves other verdicts alone", async () => {
    const registry = new MemoryRegistry();
    const devices = manager(registry);
    for (const kode of ["hcis", "dilarang"]) {
      devices.provisionTenantDevice("sq-hub", kode, kode);
      await mkdir(join(root, kode), { recursive: true });
      await writeFile(join(root, kode, "creds.json"), "{}", "utf8");
    }
    const flag = (kode: string, reason: string, code: number) =>
      registry.updateDisconnected(kode, { reason, code, disconnectedAt: "2026-12-02T09:41:08.617Z", requiresSessionReset: true });

    // 403 is a number WhatsApp refuses; the same keys can never fix it, so it is not dialled.
    flag("dilarang", "forbidden", 403);
    flag("hcis", "bad_session", 500);
    expect(await devices.reviveDisconnectedDevices()).toEqual(["hcis"]);
    expect(services.has("dilarang")).toBe(false);

    // The retry worked, so the next rejection is retried at once rather than an hour from now.
    services.get("hcis")!.emitState({ connectedAt: "2026-12-03T00:13:45.228Z" });
    services.get("hcis")!.connected = false;
    flag("hcis", "bad_session", 500);

    expect(await devices.reviveDisconnectedDevices()).toEqual(["hcis"]);
    expect(services.get("hcis")!.stopped).toEqual(["reset_retry", "reset_retry"]);
  });

  it("reports every disconnect and every retry once, so the engine log can carry them", async () => {
    const registry = new MemoryRegistry();
    const reported: Array<{ device: string; reason: string | null; attempt: number; detail: string | null }> = [];
    const devices = manager(registry, {
      onDisconnect: (device, state) =>
        reported.push({
          device,
          reason: state.lastDisconnectReason,
          attempt: state.reconnectAttempts,
          // §19.7: what WhatsApp said has to survive the trip to the reporter, or the log is back
          // to a bare status code that cannot tell two different faults apart.
          detail: state.lastDisconnectDetail,
        }),
    });
    devices.provisionTenantDevice("sq-hub", "hcis", "Nomor HCIS");
    await devices.connectDevice("hcis");
    const service = services.get("hcis")!;
    service.connected = false;

    const close = { lastDisconnectReason: "connection_throttled", lastDisconnectCode: 405, lastDisconnectDetail: "Stream Errored (frequent-disconnects)", lastDisconnectedAt: "2026-12-02T06:43:14.087Z" };
    service.emitState({ ...close, reconnectAttempts: 1 });
    service.emitState({ ...close, reconnectAttempts: 1 });
    service.emitState({ ...close, reconnectAttempts: 2 });

    expect(reported).toEqual([
      { device: "hcis", reason: "connection_throttled", attempt: 1, detail: "Stream Errored (frequent-disconnects)" },
      { device: "hcis", reason: "connection_throttled", attempt: 2, detail: "Stream Errored (frequent-disconnects)" },
    ]);
  });

  /**
   * KIRIM-IMPL-005 §19.7. Without a line for the connection itself, how long a number stayed up
   * can only be guessed from the gap between two failures — which is how a number closing every
   * fifty minutes went unnoticed. A connected number keeps emitting state changes, so the line
   * has to be tied to the connection rather than to the update that carried it.
   */
  it("reports a connection once, however many updates that connection goes on to produce", async () => {
    const registry = new MemoryRegistry();
    const reported: Array<{ device: string; connectedAt: string | null }> = [];
    const devices = manager(registry, {
      onConnect: (device, state) => reported.push({ device, connectedAt: state.connectedAt }),
    });
    devices.provisionTenantDevice("sq-hub", "hcis", "Nomor HCIS");
    await devices.connectDevice("hcis");
    const service = services.get("hcis")!;

    service.emitState({ status: "connected", connectedAt: "2026-12-03T04:50:49.302Z", jid: "x@s.whatsapp.net" });
    service.emitState({ status: "connected", connectedAt: "2026-12-03T04:50:49.302Z", name: "HCM" });
    // Closed, then back: a second connection, so a second line — this is the pair the uptime is
    // measured between.
    service.connected = false;
    service.emitState({ status: "connecting", connectedAt: null, lastDisconnectReason: "bad_session", lastDisconnectCode: 500, lastDisconnectedAt: "2026-12-03T05:41:20.118Z" });
    service.emitState({ status: "connected", connectedAt: "2026-12-03T05:41:52.004Z" });

    expect(reported).toEqual([
      { device: "hcis", connectedAt: "2026-12-03T04:50:49.302Z" },
      { device: "hcis", connectedAt: "2026-12-03T05:41:52.004Z" },
    ]);
  });

  it("refuses an auth root that is not a directory of its own", () => {
    expect(() => new DeviceManager(new MemoryRegistry(), root, root)).toThrow(UnsafeAuthRootError);
  });

  it("parks a number without logging it out, and refuses to connect it while parked", async () => {
    const registry = new MemoryRegistry();
    const devices = manager(registry);
    devices.provisionTenantDevice("sq-hub", "luar", "Aplikasi luar");
    await devices.connectDevice("luar");

    await devices.parkDevice("luar");

    expect(registry.getRequired("luar").parked).toBe(true);
    // Stopped, not logged out: the credentials are still there for the other engine.
    expect(services.get("luar")!.stopped).toEqual(["parked"]);
    expect(services.get("luar")!.connected).toBe(false);
    await expect(devices.connectDevice("luar")).rejects.toBeInstanceOf(DeviceParkedError);

    devices.unparkDevice("luar");
    await expect(devices.connectDevice("luar")).resolves.toMatchObject({ status: "connected" });
  });

  it("leaves a parked number alone when it restores the others after a restart", async () => {
    const registry = new MemoryRegistry();
    const devices = manager(registry, {});
    devices.provisionTenantDevice("sq-hub", "spmb", "Nomor SPMB");
    devices.provisionTenantDevice("sq-hub", "luar", "Aplikasi luar");
    for (const id of ["spmb", "luar"]) {
      await mkdir(join(root, id), { recursive: true });
      await writeFile(join(root, id, "creds.json"), "{}", "utf8");
    }
    // Credentials exist for both; one is parked because the other engine holds it.
    registry.setParked("luar", true);

    const restored = await devices.restoreIfAuthenticated();

    expect(restored.restoredDeviceIds).toEqual(["spmb"]);
    expect(services.get("luar")?.connected ?? false).toBe(false);
  });

  it("enforces the configured cap on how many numbers may be live at once", async () => {
    const registry = new MemoryRegistry();
    const devices = manager(registry, { maxActiveDevices: 1 });
    devices.provisionTenantDevice("sq-hub", "spmb", "Nomor SPMB");
    devices.provisionTenantDevice("sq-hub", "hcis", "Nomor HCIS");

    await devices.connectDevice("spmb");
    await expect(devices.connectDevice("hcis")).rejects.toBeInstanceOf(DeviceCapacityError);
  });
});
