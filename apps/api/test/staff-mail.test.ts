import { describe, expect, it } from "vitest";

import { loadStaffMailConfig } from "../src/modules/staff-mail/config.js";
import { maskEmail, maskEmailsIn, type MailDelivery, type MailDeliveryRecord, type MailDeliveryStore } from "../src/modules/staff-mail/deliveries.js";
import { LogStaffMailSender, SmtpStaffMailSender, type StaffMailResult, type StaffMailSender } from "../src/modules/staff-mail/sender.js";
import { activationMailText, StaffMailSendError, StaffMailService, StaffMailUnavailableError } from "../src/modules/staff-mail/service.js";
import { SqHubActivationMail } from "../src/modules/staff-mail/activation-mail.js";

/** HUB-IMPL-028 — catatan kiriman, penyamaran, dan saklar `AKUN_MAIL_MODE`. */

class MemoryDeliveryStore implements MailDeliveryStore {
  readonly rows: MailDeliveryRecord[] = [];
  async record(input: MailDeliveryRecord) {
    this.rows.push(input);
    return `row-${this.rows.length}`;
  }
  async recordSentCopy() {}
  async recent(): Promise<MailDelivery[]> {
    return [];
  }
  async lastOfKind(): Promise<MailDelivery | null> {
    return null;
  }
  async recentForMany(): Promise<Map<string, MailDelivery[]>> {
    return new Map();
  }
}

class StubSender implements StaffMailSender {
  readonly mode = "smtp" as const;
  readonly from = "akun@example.org";
  readonly sent: Array<{ to: string; text: string }> = [];
  constructor(private readonly result: StaffMailResult) {}
  async send(message: { to: string; subject: string; text: string }) {
    this.sent.push({ to: message.to, text: message.text });
    return this.result;
  }
}

const IDENTITY = { issuer: "https://login.example/realms/sq-staff", subject: "subject-1" };

/** Penulis audit sekali pakai; isinya diperiksa pada uji yang memang menguji auditnya. */
const auditLog: Array<{ action: string; payload: unknown }> = [];
function audit() {
  return { write: async (event: { action: string; payload?: unknown }) => { auditLog.push({ action: event.action, payload: event.payload }); } } as never;
}

describe("maskEmail", () => {
  it("keeps enough to recognise the address and no more", () => {
    expect(maskEmail("pegawai.contoh@contoh.test")).toBe("pe•••@co•••.test");
    // Bagian yang sangat pendek disamarkan lebih dalam: dua aksara sudah seluruh alamatnya.
    expect(maskEmail("ab@x.co")).toBe("a•••@x•••.co");
  });

  it("never passes through something that is not an address", () => {
    expect(maskEmail("bukan alamat")).toBe("•••");
    expect(maskEmail("nama@tanpatld")).toBe("•••");
    expect(maskEmail("@contoh.test")).toBe("•••");
  });
});

describe("AKUN_MAIL_MODE", () => {
  it("defaults to keycloak, so a release changes nobody's activation path", () => {
    expect(loadStaffMailConfig({})).toEqual({ mode: "keycloak" });
  });

  it("refuses smtp without the credentials rather than falling back quietly", () => {
    expect(() => loadStaffMailConfig({ AKUN_MAIL_MODE: "smtp", AKUN_MAIL_FROM: "akun@example.org" }))
      .toThrow(/AKUN_SMTP_HOST/);
  });

  it("takes TLS from the port when it is not stated", () => {
    const config = loadStaffMailConfig({
      AKUN_MAIL_MODE: "smtp",
      AKUN_MAIL_FROM: "akun@example.org",
      AKUN_SMTP_HOST: "mail.example.org",
      AKUN_SMTP_USER: "akun@example.org",
      AKUN_SMTP_PASSWORD: "x",
    });
    expect(config).toMatchObject({ mode: "smtp", port: 465, secure: true });
  });
});

describe("StaffMailService", () => {
  it("records the mail server's own reply, verbatim", async () => {
    const store = new MemoryDeliveryStore();
    const sender = new StubSender({ status: "sent", serverReply: "250 2.0.0 Ok: queued as 4F2", errorCode: "250" });
    const service = new StaffMailService({ mode: "smtp", from: "akun@example.org", host: "h", port: 465, secure: true, user: "u", password: "p", sentCopy: null }, sender, store);

    expect(await service.sendActivationLink({
      identity: IDENTITY,
      employeeRef: "hcis:employee:1",
      email: "pegawai.contoh@contoh.test",
      linkUrl: "https://hub.example/aktivasi#t=rahasia",
      expiresInHours: 12,
      requestedByRef: "account:1",
    })).toBe(true);

    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      kind: "activation",
      transport: "smtp",
      status: "sent",
      serverReply: "250 2.0.0 Ok: queued as 4F2",
      toMasked: "pe•••@co•••.test",
    });
  });

  it("never writes the link, the token, or the address into the log", async () => {
    const store = new MemoryDeliveryStore();
    const service = new StaffMailService({ mode: "log", from: "akun@example.org" }, new LogStaffMailSender(), store);
    await service.sendActivationLink({
      identity: IDENTITY,
      employeeRef: "hcis:employee:1",
      email: "pegawai.contoh@contoh.test",
      linkUrl: "https://hub.example/aktivasi#t=token-rahasia",
      expiresInHours: 12,
      requestedByRef: "account:1",
    });
    const written = JSON.stringify(store.rows);
    expect(written).not.toContain("token-rahasia");
    expect(written).not.toContain("aktivasi#t=");
    expect(written).not.toContain("pegawai.contoh@contoh.test");
  });

  it("says plainly that the Keycloak path keeps no reply", async () => {
    const store = new MemoryDeliveryStore();
    const service = new StaffMailService({ mode: "keycloak" }, null, store);
    expect(service.ownsActivationMail).toBe(false);
    expect(await service.sendActivationLink({
      identity: IDENTITY,
      employeeRef: null,
      email: "x@y.co",
      linkUrl: "https://hub.example/aktivasi#t=a",
      expiresInHours: 12,
      requestedByRef: "account:1",
    })).toBe(false);

    await service.recordKeycloakHandoff({
      identity: IDENTITY,
      employeeRef: null,
      email: "pegawai.contoh@contoh.test",
      kind: "activation",
      accepted: true,
      requestedByRef: "account:1",
    });
    expect(store.rows[0]).toMatchObject({ transport: "keycloak", status: "handed_to_keycloak" });
    expect(store.rows[0]?.serverReply).toMatch(/tidak tersimpan/);
  });

  it("sends a test only to its own address, never to one the caller names", async () => {
    const store = new MemoryDeliveryStore();
    const sender = new StubSender({ status: "sent", serverReply: "250 OK", errorCode: "250" });
    const service = new StaffMailService({ mode: "smtp", from: "akun@example.org", host: "h", port: 465, secure: true, user: "u", password: "p", sentCopy: null }, sender, store);
    const result = await service.sendTest("account:1");
    expect(sender.sent[0]?.to).toBe("akun@example.org");
    expect(result.to).toBe("ak•••@ex•••.org");
  });

  it("refuses a test while the mail still goes through Keycloak", async () => {
    const service = new StaffMailService({ mode: "keycloak" }, null, new MemoryDeliveryStore());
    await expect(service.sendTest("account:1")).rejects.toBeInstanceOf(StaffMailUnavailableError);
  });
});

describe("activation mail text", () => {
  it("carries the link and says it is single use", () => {
    const text = activationMailText({
      identity: IDENTITY,
      employeeRef: "hcis:employee:1",
      email: "x@y.co",
      linkUrl: "https://hub.example/aktivasi#t=abc",
      expiresInHours: 12,
      requestedByRef: "account:1",
    });
    expect(text).toContain("https://hub.example/aktivasi#t=abc");
    expect(text).toContain("12 jam");
    expect(text).toContain("satu kali");
  });
});

describe("SqHubActivationMail", () => {
  it("issues an SQ Hub link and sends it itself when SQ Hub owns the mail", async () => {
    const store = new MemoryDeliveryStore();
    const sender = new StubSender({ status: "sent", serverReply: "250 OK", errorCode: "250" });
    const mail = new StaffMailService({ mode: "smtp", from: "akun@example.org", host: "h", port: 465, secure: true, user: "u", password: "p", sentCopy: null }, sender, store);
    const issued: unknown[] = [];
    const links = {
      async issueLink(input: unknown) {
        issued.push(input);
        return { id: "link-1", token: "tok-1", expiresAt: new Date(Date.now() + 3_600_000) };
      },
      async recordContact() {},
      async contactsFor() { return []; },
      async revokeLive() { return null; },
    };
    const bridge = new SqHubActivationMail(mail, links as never, audit(), "https://hub.example", 12, IDENTITY.issuer);

    expect(await bridge.sendActivationMail({
      identity: IDENTITY,
      username: "19870099",
      employeeRef: "hcis:employee:1",
      email: "pegawai.contoh@contoh.test",
      requestedByRef: "account:1",
    })).toBe(true);
    // Baris tautan harus memegang username, bukan rujukan pegawai: `complete()` mencocokkannya
    // dengan `identity.username`, jadi rujukan HCIS di sini akan menggagalkan aktivasinya.
    expect(issued[0]).toMatchObject({ channel: "email", employeeNumber: "19870099" });
    expect(sender.sent[0]?.text).toContain("https://hub.example/aktivasi#t=tok-1");
  });

  it("issues no link at all while the mail still goes through Keycloak", async () => {
    const mail = new StaffMailService({ mode: "keycloak" }, null, new MemoryDeliveryStore());
    let issues = 0;
    const links = {
      async issueLink() {
        issues += 1;
        return { id: "x", token: "y", expiresAt: new Date() };
      },
      async recordContact() {},
      async contactsFor() { return []; },
      async revokeLive() { return null; },
    };
    const bridge = new SqHubActivationMail(mail, links as never, audit(), "https://hub.example", 12, IDENTITY.issuer);
    expect(await bridge.sendActivationMail({
      identity: IDENTITY,
      username: "19870099",
      employeeRef: null,
      email: "x@y.co",
      requestedByRef: "account:1",
    })).toBe(false);
    expect(issues).toBe(0);
  });
});

describe("SmtpStaffMailSender", () => {
  /** Transport palsu, supaya yang diuji adalah penanganan balasan server, bukan nodemailer. */
  function senderWith(behaviour: () => Promise<unknown>) {
    const sender = new SmtpStaffMailSender({
      mode: "smtp", from: "akun@example.org", host: "h", port: 465, secure: true, user: "u", password: "p", sentCopy: null,
    });
    (sender as unknown as { transport: { sendMail: () => Promise<unknown> } }).transport = {
      sendMail: behaviour,
    };
    return sender;
  }

  const message = { to: "x@y.co", subject: "s", text: "t" };
  const envelope = { messageId: "<m-1@example.org>", date: new Date("2026-12-22T03:00:00Z") };

  it("keeps the server's reply on success, not only its code", async () => {
    const sender = senderWith(async () => ({ response: "250 2.0.0 Ok: queued as B17", responseCode: 250 }));
    expect(await sender.send(message, envelope)).toEqual({
      status: "sent",
      serverReply: "250 2.0.0 Ok: queued as B17",
      errorCode: "250",
    });
  });

  it("keeps the server's reply when it refuses, which is the whole point -- with the address masked", async () => {
    const sender = senderWith(async () => {
      throw Object.assign(new Error("rejected"), {
        responseCode: 550,
        response: "550 5.1.1 <pegawai.contoh@contoh.test>: Recipient address rejected: User unknown",
      });
    });
    expect(await sender.send(message, envelope)).toEqual({
      status: "rejected",
      serverReply: "550 5.1.1 <pe\u2022\u2022\u2022@co\u2022\u2022\u2022.test>: Recipient address rejected: User unknown",
      errorCode: "550",
    });
  });

  /**
   * Gejala kata sandi yang salah, dipasang supaya tetap begitu: owner yang mengisinya, dan yang
   * menemukan salah ketiknya nanti mungkin orang lain. 535 adalah penolakan tetap, jadi barisnya
   * merah dengan kodenya terbaca -- bukan "sedang gangguan, coba lagi".
   */
  it("marks a refused login as a permanent refusal, with 535 readable in the row", async () => {
    const sender = senderWith(async () => {
      throw Object.assign(new Error("auth"), {
        code: "EAUTH",
        responseCode: 535,
        response: "535 Incorrect authentication data",
      });
    });
    expect(await sender.send(message, envelope)).toEqual({
      status: "rejected",
      serverReply: "535 Incorrect authentication data",
      errorCode: "535",
    });
  });

  it("calls a timeout temporary, so HC knows to try again", async () => {
    const sender = senderWith(async () => {
      throw Object.assign(new Error("timeout"), { code: "ETIMEDOUT" });
    });
    expect(await sender.send(message, envelope)).toEqual({ status: "failed", serverReply: null, errorCode: "ETIMEDOUT" });
  });

  it("never throws: a send that fails must still leave a record", async () => {
    const sender = senderWith(async () => {
      throw new Error("tidak ada responseCode maupun code");
    });
    await expect(sender.send(message, envelope)).resolves.toMatchObject({ status: "failed" });
  });
});

/** HUB-IMPL-028 — apa yang terjadi ketika server surat menolak. */
describe("a send the mail server did not take", () => {
  function failingService(store = new MemoryDeliveryStore()) {
    const sender = new StubSender({ status: "rejected", serverReply: "550 5.1.1 User unknown", errorCode: "550" });
    const mail = new StaffMailService(
      { mode: "smtp", from: "akun@example.org", host: "h", port: 465, secure: true, user: "u", password: "p", sentCopy: null },
      sender,
      store,
    );
    return { mail, store };
  }

  it("records the refusal first, then refuses to call it a success", async () => {
    const { mail, store } = failingService();
    await expect(mail.sendActivationLink({
      identity: IDENTITY,
      employeeRef: null,
      email: "x@contoh.test",
      linkUrl: "https://hub.example/aktivasi#t=a",
      expiresInHours: 12,
      requestedByRef: "account:1",
    })).rejects.toBeInstanceOf(StaffMailSendError);
    // Buktinya tetap tersimpan: itulah gunanya catatan ini.
    expect(store.rows[0]).toMatchObject({ status: "rejected", serverReply: "550 5.1.1 User unknown" });
  });

  it("revokes the link that never went out", async () => {
    const { mail } = failingService();
    const revoked: string[] = [];
    const links = {
      async issueLink() { return { id: "link-1", token: "tok-1", expiresAt: new Date(Date.now() + 3_600_000) }; },
      async recordContact() {},
      async contactsFor() { return []; },
      async revokeLive(_identity: unknown, reason: string) { revoked.push(reason); return null; },
    };
    const bridge = new SqHubActivationMail(mail, links as never, audit(), "https://hub.example", 12, IDENTITY.issuer);
    await expect(bridge.sendActivationMail({
      identity: IDENTITY,
      username: "19870099",
      employeeRef: null,
      email: "x@contoh.test",
      requestedByRef: "account:1",
    })).rejects.toBeInstanceOf(StaffMailSendError);
    expect(revoked).toEqual(["send_failed"]);
  });
});

describe("an address that is already proved", () => {
  it("stays proved when the same address is sent another link", async () => {
    const store = new MemoryDeliveryStore();
    const sender = new StubSender({ status: "sent", serverReply: "250 OK", errorCode: "250" });
    const mail = new StaffMailService({ mode: "smtp", from: "akun@example.org", host: "h", port: 465, secure: true, user: "u", password: "p", sentCopy: null }, sender, store);
    const recorded: unknown[] = [];
    const links = {
      async issueLink() { return { id: "l", token: "t", expiresAt: new Date(Date.now() + 3_600_000) }; },
      async recordContact(input: unknown) { recorded.push(input); },
      async contactsFor() {
        return [{ channel: "email" as const, value: "x@contoh.test", verifiedAt: new Date(), verifiedMethod: "activation_link_email" }];
      },
      async revokeLive() { return null; },
    };
    const bridge = new SqHubActivationMail(mail, links as never, audit(), "https://hub.example", 12, IDENTITY.issuer);
    await bridge.sendActivationMail({
      identity: IDENTITY,
      username: "19870099",
      employeeRef: null,
      email: "X@Contoh.test",
      requestedByRef: "account:1",
    });
    expect(recorded).toEqual([]);
  });

  it("is written afresh, unproved, when the address changed", async () => {
    const store = new MemoryDeliveryStore();
    const sender = new StubSender({ status: "sent", serverReply: "250 OK", errorCode: "250" });
    const mail = new StaffMailService({ mode: "smtp", from: "akun@example.org", host: "h", port: 465, secure: true, user: "u", password: "p", sentCopy: null }, sender, store);
    const recorded: Array<{ verifiedAt: Date | null }> = [];
    const links = {
      async issueLink() { return { id: "l", token: "t", expiresAt: new Date(Date.now() + 3_600_000) }; },
      async recordContact(input: { verifiedAt: Date | null }) { recorded.push(input); },
      async contactsFor() {
        return [{ channel: "email" as const, value: "lama@contoh.test", verifiedAt: new Date(), verifiedMethod: "activation_link_email" }];
      },
      async revokeLive() { return null; },
    };
    const bridge = new SqHubActivationMail(mail, links as never, audit(), "https://hub.example", 12, IDENTITY.issuer);
    await bridge.sendActivationMail({
      identity: IDENTITY,
      username: "19870099",
      employeeRef: null,
      email: "baru@contoh.test",
      requestedByRef: "account:1",
    });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.verifiedAt).toBeNull();
  });
});

describe("audit of an e-mail activation link", () => {
  it("records which link and until when, and never the token or the address", async () => {
    auditLog.length = 0;
    const store = new MemoryDeliveryStore();
    const sender = new StubSender({ status: "sent", serverReply: "250 OK", errorCode: "250" });
    const mail = new StaffMailService({ mode: "smtp", from: "akun@example.org", host: "h", port: 465, secure: true, user: "u", password: "p", sentCopy: null }, sender, store);
    const links = {
      async issueLink() { return { id: "link-7", token: "tok-rahasia", expiresAt: new Date("2026-12-20T00:00:00.000Z") }; },
      async recordContact() {},
      async contactsFor() { return []; },
      async revokeLive() { return null; },
    };
    const bridge = new SqHubActivationMail(mail, links as never, audit(), "https://hub.example", 12, IDENTITY.issuer);
    await bridge.sendActivationMail({
      identity: IDENTITY,
      username: "19870099",
      employeeRef: null,
      email: "x@contoh.test",
      requestedByRef: "account:1",
    });
    const issued = auditLog.find((event) => event.action === "staff_identity.activation_link_issued");
    expect(issued?.payload).toEqual({ linkId: "link-7", channel: "email", expiresAt: "2026-12-20T00:00:00.000Z" });
    const written = JSON.stringify(auditLog);
    expect(written).not.toContain("tok-rahasia");
    expect(written).not.toContain("x@contoh.test");
  });
});

/**
 * HUB-IMPL-028: balasan SMTP hampir selalu mengulang alamat penerimanya, jadi menyimpannya apa
 * adanya akan membatalkan penyamaran di `to_masked`. Batas yang dipegang: catatan ini tidak
 * pernah memuat alamat utuh, dari mana pun datangnya.
 */
describe("penyamaran alamat di dalam balasan server", () => {
  it("menyamarkan alamat di balasan penolakan, tanpa membuang kode dan alasannya", () => {
    const hasil = maskEmailsIn("550 5.1.1 <pegawai.contoh@contoh.test>: Recipient address rejected: User unknown");
    expect(hasil).not.toContain("pegawai.contoh@contoh.test");
    expect(hasil).toContain("550 5.1.1");
    expect(hasil).toContain("Recipient address rejected: User unknown");
    expect(hasil).toContain("pe\u2022\u2022\u2022@co\u2022\u2022\u2022.test");
  });

  it("menyamarkan setiap alamat bila balasannya memuat lebih dari satu", () => {
    const hasil = maskEmailsIn("250 2.0.0 from=<akun@contoh.test> to=<pegawai.contoh@contoh.test> queued");
    expect(hasil).not.toContain("@contoh.test>");
    expect(hasil.match(/\u2022\u2022\u2022/g)?.length).toBe(4);
  });

  it("membiarkan balasan tanpa alamat apa adanya", () => {
    expect(maskEmailsIn("421 4.7.0 Try again later")).toBe("421 4.7.0 Try again later");
  });
});
