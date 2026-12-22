import { simpleParser } from "mailparser";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadStaffMailConfig } from "../src/modules/staff-mail/config.js";
import type { MailDelivery, MailDeliveryRecord, MailDeliveryStore } from "../src/modules/staff-mail/deliveries.js";
import { SmtpStaffMailSender, type StaffMailEnvelope, type StaffMailMessage, type StaffMailResult, type StaffMailSender } from "../src/modules/staff-mail/sender.js";
import {
  assertNoSecretIn,
  composeSentCopy,
  ImapSentCopier,
  MemorySentCopier,
  REDACTED_LINK_TEXT,
  redactForSentCopy,
  SentCopyLeakError,
  type SentCopier,
  type SentCopyInput,
} from "../src/modules/staff-mail/sent-copy.js";
import { secretsOfLink, StaffMailSendError, StaffMailService } from "../src/modules/staff-mail/service.js";

/**
 * HUB-IMPL-028 §5b — salinan surel terkirim di folder Sent `akun@`.
 *
 * Tiga janji yang diuji di sini: salinannya pesan yang sama (Message-ID, tanggal), tautan aktivasi
 * tidak pernah ikut tersalin dalam bentuk apa pun, dan salinan yang gagal tidak pernah menggagalkan
 * atau mengulang kirimannya.
 */

// Bentuk token sungguhan: 32 bayt acak dalam base64url, 43 aksara.
const TOKEN = "q7Vx2Lm9Rt4Kp1Zs8Wn3Bc6Hd0Fg5Jy-Ue_Ai7Ox2Lm";
const LINK = `https://hub.sabilulquran.or.id/aktivasi#t=${TOKEN}`;
const IDENTITY = { issuer: "https://login.example/realms/sq-staff", subject: "subject-1" };
const SMTP = {
  mode: "smtp" as const,
  from: "akun@example.org",
  host: "mail.example.org",
  port: 465,
  secure: true,
  user: "akun@example.org",
  password: "p",
  sentCopy: { host: "mail.example.org", port: 993 },
};

class MemoryDeliveryStore implements MailDeliveryStore {
  readonly rows: Array<MailDeliveryRecord & { id: string; copy?: { status: string; detail: string } }> = [];
  async record(input: MailDeliveryRecord) {
    const id = `row-${this.rows.length + 1}`;
    this.rows.push({ ...input, id });
    return id;
  }
  async recordSentCopy(id: string, result: { status: "saved" | "failed"; detail: string }) {
    const row = this.rows.find((item) => item.id === id);
    if (row && row.sentCopy === "pending") row.copy = result;
  }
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

class RecordingSender implements StaffMailSender {
  readonly mode = "smtp" as const;
  readonly from = "akun@example.org";
  readonly sent: Array<StaffMailMessage & StaffMailEnvelope> = [];
  constructor(private readonly result: StaffMailResult = { status: "sent", serverReply: "250 OK", errorCode: "250" }) {}
  async send(message: StaffMailMessage, envelope: StaffMailEnvelope) {
    this.sent.push({ ...message, ...envelope });
    return this.result;
  }
}

function activationRequest() {
  return {
    identity: IDENTITY,
    employeeRef: "hcis:employee:1",
    email: "pegawai.contoh@contoh.test",
    linkUrl: LINK,
    expiresInHours: 12,
    requestedByRef: "account:1",
  };
}

/** Setiap bentuk token yang tidak boleh ada di salinan, termasuk potongannya. */
function expectNoTokenIn(haystack: string) {
  expect(haystack).not.toContain(TOKEN);
  expect(haystack).not.toContain(encodeURIComponent(LINK));
  expect(haystack).not.toContain(Buffer.from(TOKEN).toString("base64"));
  expect(haystack).not.toContain("aktivasi#t=");
  for (let start = 0; start + 12 <= TOKEN.length; start += 1) {
    expect(haystack).not.toContain(TOKEN.slice(start, start + 12));
  }
}

describe("the copy of an activation mail", () => {
  it("is the same message as the one sent, with the link replaced", async () => {
    const store = new MemoryDeliveryStore();
    const sender = new RecordingSender();
    const copier = new MemorySentCopier();
    const service = new StaffMailService(SMTP, sender, store, copier);

    expect(await service.sendActivationLink(activationRequest())).toBe(true);
    await service.settled();

    // Pegawainya tetap menerima tautan aslinya.
    expect(sender.sent[0]?.text).toContain(LINK);
    expect(copier.saved).toHaveLength(1);
    const raw = copier.saved[0]!;
    const parsed = await simpleParser(raw);
    expect(parsed.messageId).toBe(sender.sent[0]?.messageId);
    expect(parsed.date?.toISOString()).toBe(sender.sent[0]?.date.toISOString());
    expect(parsed.subject).toBe("Buat kata sandi Akun SQ Anda");
    expect(parsed.text).toContain(REDACTED_LINK_TEXT);
    // Sisa isinya tetap utuh, supaya owner bisa membaca apa yang dikirim.
    expect(parsed.text).toContain("12 jam");

    expectNoTokenIn(raw.toString("utf8"));
    expectNoTokenIn(raw.toString("utf8").replace(/=\r?\n/g, ""));
    expectNoTokenIn(parsed.text ?? "");
    expect(store.rows[0]).toMatchObject({ sentCopy: "pending", copy: { status: "saved" } });
  });

  it("uses a Message-ID on the sender's own domain", async () => {
    const sender = new RecordingSender();
    const service = new StaffMailService(SMTP, sender, new MemoryDeliveryStore(), new MemorySentCopier());
    await service.sendActivationLink(activationRequest());
    await service.settled();
    expect(sender.sent[0]?.messageId).toMatch(/^<[0-9a-f-]{36}@example\.org>$/);
  });
});

/**
 * Temuan review PR #357: potongan 12 aksara dari tautan utuh memuat `sabilulquran`, yang selalu ada
 * di alamat pengirim dan Message-ID production, sehingga setiap salinan aktivasi ditolak. Ujinya
 * memakai domain production di ketiga tempat: pengirim, tautan, dan penerima.
 */
describe("a copy on the foundation's own domain", () => {
  it("is saved, not refused because the sender shares the link's domain", async () => {
    const store = new MemoryDeliveryStore();
    const copier = new MemorySentCopier();
    const sender = new RecordingSender();
    Object.assign(sender, { from: "akun@sabilulquran.or.id" });
    const service = new StaffMailService({ ...SMTP, from: "akun@sabilulquran.or.id" }, sender, store, copier);

    await service.sendActivationLink({ ...activationRequest(), email: "pegawai.contoh@sabilulquran.or.id" });
    await service.settled();

    expect(store.rows[0]?.copy).toEqual({ status: "saved", detail: "Tersimpan di memori (uji)." });
    const raw = copier.saved[0]!.toString("utf8");
    expect(raw).toContain("akun@sabilulquran.or.id");
    expectNoTokenIn(raw.replace(/=\r?\n/g, ""));
  });

  it("still refuses the link when only its encoded form is left", async () => {
    const encoded = encodeURIComponent(LINK);
    const raw = Buffer.from(`From: akun@sabilulquran.or.id\r\nSubject: s\r\n\r\n${encoded}\r\n`);
    await expect(assertNoSecretIn(raw, secretsOfLink(LINK))).rejects.toBeInstanceOf(SentCopyLeakError);
  });
});

describe("redaction", () => {
  const secrets = secretsOfLink(LINK);

  it("knows the link, its fragment and its token", () => {
    expect(secrets).toEqual(expect.arrayContaining([LINK, `t=${TOKEN}`, TOKEN]));
  });

  it.each([
    ["a plain link", `Buka: ${LINK}`],
    ["a link in an HTML attribute", `<a href="${LINK}">Buat kata sandi</a>`],
    ["an HTML-escaped link", `<a href="${LINK.replace("#", "&#35;")}">x</a>`],
    ["an encoded link", `https%3A%2F%2Fhub.sabilulquran.or.id%2Faktivasi%23t%3D${TOKEN}`],
    ["a link with an encoded fragment", `https://hub.sabilulquran.or.id/aktivasi%23t%3D${encodeURIComponent(TOKEN)}`],
    ["the bare token", `kode: ${TOKEN}`],
    ["the token as a parameter of another address", `https://contoh.test/lanjut?t=${TOKEN}&x=1`],
    ["the token in base64", `data: ${Buffer.from(TOKEN).toString("base64")}`],
  ])("removes %s", (_name, content) => {
    const redacted = redactForSentCopy(content, secrets);
    expectNoTokenIn(redacted);
    expect(redacted).toContain(REDACTED_LINK_TEXT);
  });

  it("removes an activation link even when the caller names no secret", () => {
    const redacted = redactForSentCopy(`Buka ${LINK} sekarang`, []);
    expectNoTokenIn(redacted);
    expect(redacted).toBe(`Buka ${REDACTED_LINK_TEXT} sekarang`);
  });

  it("redacts the text and the HTML version alike", async () => {
    const raw = await composeSentCopy({
      from: "akun@example.org",
      to: "pegawai.contoh@contoh.test",
      subject: "Buat kata sandi Akun SQ Anda",
      text: `Buka ${LINK}`,
      html: `<p>Buka <a href="${LINK}">tautan ini</a> (${TOKEN})</p>`,
      messageId: "<m-1@example.org>",
      date: new Date("2026-12-22T03:00:00Z"),
      secrets,
    });
    const parsed = await simpleParser(raw);
    expectNoTokenIn(raw.toString("utf8").replace(/=\r?\n/g, ""));
    expectNoTokenIn(parsed.text ?? "");
    expectNoTokenIn(typeof parsed.html === "string" ? parsed.html : "");
    expect(parsed.html).toContain(REDACTED_LINK_TEXT);
  });
});

describe("the last check on the finished copy", () => {
  it("finds a token that quoted-printable split across two lines", async () => {
    const raw = Buffer.from(
      [
        "From: akun@example.org",
        "To: x@contoh.test",
        "Subject: s",
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=utf-8",
        "Content-Transfer-Encoding: quoted-printable",
        "",
        `kode ${TOKEN.slice(0, 20)}=`,
        `${TOKEN.slice(20)}`,
        "",
      ].join("\r\n"),
    );
    await expect(assertNoSecretIn(raw, [TOKEN])).rejects.toBeInstanceOf(SentCopyLeakError);
  });

  it("finds a token hidden in base64 transfer encoding", async () => {
    const body = Buffer.from(`kode ${TOKEN}`).toString("base64");
    const raw = Buffer.from(
      [
        "From: akun@example.org",
        "Subject: s",
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=utf-8",
        "Content-Transfer-Encoding: base64",
        "",
        body,
        "",
      ].join("\r\n"),
    );
    await expect(assertNoSecretIn(raw, [TOKEN])).rejects.toBeInstanceOf(SentCopyLeakError);
  });

  it("finds half a token left in a parameter", async () => {
    const raw = Buffer.from(`Subject: s\r\n\r\nhttps://contoh.test/?sisa=${TOKEN.slice(10, 30)}\r\n`);
    await expect(assertNoSecretIn(raw, [TOKEN])).rejects.toBeInstanceOf(SentCopyLeakError);
  });

  it("finds an activation link even with no secret named", async () => {
    const raw = Buffer.from(`Subject: s\r\n\r\n${LINK}\r\n`);
    await expect(assertNoSecretIn(raw, [])).rejects.toBeInstanceOf(SentCopyLeakError);
  });

  it("passes a clean copy", async () => {
    const raw = Buffer.from(`Subject: s\r\n\r\n${REDACTED_LINK_TEXT}\r\n`);
    await expect(assertNoSecretIn(raw, [TOKEN])).resolves.toBeUndefined();
  });
});

describe("a copy that could not be kept", () => {
  it("never fails, delays or repeats the send", async () => {
    const store = new MemoryDeliveryStore();
    const sender = new RecordingSender();
    const copier: SentCopier = { save: vi.fn(async () => { throw new Error("IMAP mati"); }) };
    const service = new StaffMailService(SMTP, sender, store, copier);

    await expect(service.sendActivationLink(activationRequest())).resolves.toBe(true);
    await service.settled();
    expect(sender.sent).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({ status: "sent", copy: { status: "failed" } });
  });

  it("does not hold the activation request while IMAP is slow", async () => {
    let release: () => void = () => undefined;
    const copier: SentCopier = {
      save: () => new Promise((resolve) => {
        release = () => resolve({ status: "saved", detail: "Tersimpan di INBOX.Sent." });
      }),
    };
    const store = new MemoryDeliveryStore();
    const service = new StaffMailService(SMTP, new RecordingSender(), store, copier);
    await expect(service.sendActivationLink(activationRequest())).resolves.toBe(true);
    expect(store.rows[0]?.copy).toBeUndefined();
    release();
    await service.settled();
    expect(store.rows[0]?.copy).toEqual({ status: "saved", detail: "Tersimpan di INBOX.Sent." });
  });

  it("keeps the send even when the copy's outcome cannot be written", async () => {
    const store = new MemoryDeliveryStore();
    store.recordSentCopy = async () => { throw new Error("database sibuk"); };
    const service = new StaffMailService(SMTP, new RecordingSender(), store, new MemorySentCopier());
    await expect(service.sendActivationLink(activationRequest())).resolves.toBe(true);
    await expect(service.settled()).resolves.toBeUndefined();
    // Barisnya tetap `pending`: jujur bahwa hasilnya tidak tercatat.
    expect(store.rows[0]?.sentCopy).toBe("pending");
  });
});

describe("no copy at all", () => {
  it("when the mail server refused the mail", async () => {
    const store = new MemoryDeliveryStore();
    const copier = new MemorySentCopier();
    const service = new StaffMailService(
      SMTP,
      new RecordingSender({ status: "rejected", serverReply: "550 no", errorCode: "550" }),
      store,
      copier,
    );
    await expect(service.sendActivationLink(activationRequest())).rejects.toBeInstanceOf(StaffMailSendError);
    await service.settled();
    expect(copier.saved).toHaveLength(0);
    expect(store.rows[0]?.sentCopy).toBeNull();
  });

  it("when the copy is switched off", async () => {
    const store = new MemoryDeliveryStore();
    const service = new StaffMailService(SMTP, new RecordingSender(), store, null);
    await service.sendActivationLink(activationRequest());
    expect(store.rows[0]?.sentCopy).toBeNull();
  });
});

describe("the test mail", () => {
  it("waits for its copy and says where it went", async () => {
    const store = new MemoryDeliveryStore();
    const copier = new MemorySentCopier();
    const service = new StaffMailService(SMTP, new RecordingSender(), store, copier);
    const result = await service.sendTest("account:1");
    expect(result.sentCopy).toEqual({ status: "saved", detail: "Tersimpan di memori (uji)." });
    expect(copier.saved).toHaveLength(1);
    const parsed = await simpleParser(copier.saved[0]!);
    expect(parsed.subject).toBe("Uji kirim Akun SQ");
  });

  it("reports no copy when there is none to keep", async () => {
    const service = new StaffMailService(SMTP, new RecordingSender(), new MemoryDeliveryStore(), null);
    expect((await service.sendTest("account:1")).sentCopy).toBeNull();
  });
});

describe("SmtpStaffMailSender", () => {
  it("sends with the Message-ID and date its copy will carry", async () => {
    const sender = new SmtpStaffMailSender(SMTP);
    const calls: unknown[] = [];
    (sender as unknown as { transport: { sendMail: (input: unknown) => Promise<unknown> } }).transport = {
      sendMail: async (input) => {
        calls.push(input);
        return { response: "250 OK", responseCode: 250 };
      },
    };
    const date = new Date("2026-12-22T03:00:00Z");
    await sender.send({ to: "x@contoh.test", subject: "s", text: "t" }, { messageId: "<m-9@example.org>", date });
    expect(calls[0]).toMatchObject({ messageId: "<m-9@example.org>", date });
  });
});

describe("AKUN_MAIL_SENT_COPY and AKUN_IMAP_*", () => {
  const base = {
    AKUN_MAIL_MODE: "smtp",
    AKUN_MAIL_FROM: "akun@example.org",
    AKUN_SMTP_HOST: "mail.example.org",
    AKUN_SMTP_USER: "akun@example.org",
    AKUN_SMTP_PASSWORD: "x",
  };

  it("is on by default, on the SMTP host over TLS", () => {
    expect(loadStaffMailConfig(base)).toMatchObject({ sentCopy: { host: "mail.example.org", port: 993 } });
  });

  it("can be switched off", () => {
    expect(loadStaffMailConfig({ ...base, AKUN_MAIL_SENT_COPY: "false" })).toMatchObject({ sentCopy: null });
  });

  it("takes its own IMAP host and port when given", () => {
    expect(loadStaffMailConfig({ ...base, AKUN_IMAP_HOST: "imap.example.org", AKUN_IMAP_PORT: "143" }))
      .toMatchObject({ sentCopy: { host: "imap.example.org", port: 143 } });
  });
});

/** imapflow palsu: yang diuji adalah pilihan folder dan cara menyimpannya, bukan jaringannya. */
const imap = vi.hoisted(() => ({
  options: [] as unknown[],
  folders: [] as Array<{ path: string; specialUse?: string; specialUseSource?: string }>,
  appended: [] as Array<{ path: string; content: Buffer; flags: string[]; date: Date }>,
  failConnect: null as Error | null,
  loggedOut: 0,
}));

vi.mock("imapflow", () => ({
  ImapFlow: class {
    constructor(options: unknown) {
      imap.options.push(options);
    }
    on() {}
    async connect() {
      if (imap.failConnect) throw imap.failConnect;
    }
    async list() {
      return imap.folders;
    }
    async append(path: string, content: Buffer, flags: string[], date: Date) {
      imap.appended.push({ path, content, flags, date });
      return { destination: path, uid: 1 };
    }
    async logout() {
      imap.loggedOut += 1;
    }
    close() {}
  },
}));

describe("ImapSentCopier", () => {
  const input: SentCopyInput = {
    from: "akun@example.org",
    to: "pegawai.contoh@contoh.test",
    subject: "Buat kata sandi Akun SQ Anda",
    text: `Buka ${LINK}`,
    messageId: "<m-1@example.org>",
    date: new Date("2026-12-22T03:00:00Z"),
    secrets: secretsOfLink(LINK),
  };
  const copier = new ImapSentCopier({ host: "mail.example.org", port: 993, user: "akun@example.org", password: "p" });

  beforeEach(() => {
    imap.options.length = 0;
    imap.appended.length = 0;
    imap.failConnect = null;
    imap.loggedOut = 0;
    imap.folders = [
      { path: "INBOX", specialUse: "\\Inbox", specialUseSource: "name" },
      // Nama yang tampak benar tetapi hanya ditebak dari namanya: tidak boleh dipilih.
      { path: "Sent", specialUse: "\\Sent", specialUseSource: "name" },
      { path: "INBOX.Sent", specialUse: "\\Sent", specialUseSource: "extension" },
    ];
  });

  it("finds the folder the server marks \\Sent, and saves the copy read, with the original date", async () => {
    expect(await copier.save(input)).toEqual({ status: "saved", detail: "Tersimpan di INBOX.Sent." });
    expect(imap.appended).toHaveLength(1);
    expect(imap.appended[0]).toMatchObject({ path: "INBOX.Sent", flags: ["\\Seen"], date: input.date });
    expectNoTokenIn(imap.appended[0]!.content.toString("utf8").replace(/=\r?\n/g, ""));
    expect(imap.options[0]).toMatchObject({ host: "mail.example.org", port: 993, secure: true });
    expect(imap.loggedOut).toBe(1);
  });

  it("demands STARTTLS on any port but 993", async () => {
    const plain = new ImapSentCopier({ host: "mail.example.org", port: 143, user: "u", password: "p" });
    await plain.save(input);
    expect(imap.options[0]).toMatchObject({ secure: false, doSTARTTLS: true });
  });

  it("never guesses a folder from its name", async () => {
    imap.folders = [{ path: "Sent", specialUse: "\\Sent", specialUseSource: "name" }];
    const result = await copier.save(input);
    expect(result.status).toBe("failed");
    expect(result.detail).toMatch(/\\Sent/);
    expect(imap.appended).toHaveLength(0);
  });

  it("reports a refused login without throwing, and without the address in full", async () => {
    imap.failConnect = Object.assign(new Error("Command failed"), {
      responseText: "Authentication failed for akun@example.org",
    });
    const result = await copier.save(input);
    expect(result.status).toBe("failed");
    expect(result.detail).toContain("Authentication failed");
    expect(result.detail).not.toContain("akun@example.org");
  });

  it("gives up after its own time limit", async () => {
    const slow = new ImapSentCopier({ host: "h", port: 993, user: "u", password: "p" }, 20);
    imap.folders = [];
    const never = vi.spyOn(slow as unknown as { attempt: () => Promise<unknown> }, "attempt")
      .mockImplementation(() => new Promise(() => undefined));
    expect(await slow.save(input)).toMatchObject({ status: "failed", detail: expect.stringMatching(/tepat waktu/) });
    never.mockRestore();
  });

  it("refuses to save a copy that still holds part of the token, rather than saving it", async () => {
    // Potongan token tidak terganti oleh penyaringan, yang mencari bentuk utuhnya. Pemeriksaan
    // terakhir menangkapnya, dan salinannya tidak disimpan sama sekali: gagal tertutup.
    const result = await copier.save({ ...input, text: `sisa: ${TOKEN.slice(5, 30)}` });
    expect(result).toEqual({ status: "failed", detail: "Salinan masih memuat tautan aktivasi; tidak disimpan." });
    expect(imap.appended).toHaveLength(0);
    expect(imap.options).toHaveLength(0);
  });
});
