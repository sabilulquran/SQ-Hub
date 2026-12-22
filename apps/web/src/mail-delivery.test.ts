import { describe, expect, it } from "vitest";

import { deliverySentence, deliveryTone, sentCopySentence, sentCopyTone, type MailDelivery } from "@/mail-delivery";

/** HUB-IMPL-028 §5: kalimatnya harus jujur tentang apa yang benar-benar diketahui. */

const base: MailDelivery = {
  id: "1",
  kind: "activation",
  toMasked: "pe•••@co•••.test",
  transport: "smtp",
  status: "sent",
  serverReply: "250 OK",
  errorCode: "250",
  occurredAt: "2026-12-19T05:00:00.000Z",
};

describe("deliverySentence", () => {
  it("never calls a Keycloak hand-off 'terkirim'", () => {
    const sentence = deliverySentence({ ...base, transport: "keycloak", status: "handed_to_keycloak" });
    expect(sentence).toContain("Diserahkan");
    expect(sentence).not.toContain("terkirim");
    expect(sentence).toContain("tidak terlihat dari sini");
  });

  it("says a server that accepted is not a pegawai who read it", () => {
    expect(deliverySentence(base)).toContain("spam");
  });

  it("names the code when the server refused", () => {
    const sentence = deliverySentence({ ...base, status: "rejected", errorCode: "550" });
    expect(sentence).toContain("(550)");
    expect(sentence).toContain("kirim ulang");
  });

  it("marks a refusal and a failure as bad, a hand-off as merely unknown", () => {
    expect(deliveryTone({ ...base, status: "rejected" })).toBe("bad");
    expect(deliveryTone({ ...base, status: "failed" })).toBe("bad");
    expect(deliveryTone({ ...base, transport: "keycloak", status: "handed_to_keycloak" })).toBe("warn");
    expect(deliveryTone(base)).toBe("ok");
  });
});

/** HUB-IMPL-028 §5b — salinan di folder Sent, terpisah dari kirimannya. */
describe("sentCopySentence", () => {
  it("says nothing when no copy was tried", () => {
    expect(sentCopySentence(null)).toBeNull();
    expect(sentCopySentence(undefined)).toBeNull();
  });

  it("says the link was hidden in a saved copy", () => {
    expect(sentCopySentence({ status: "saved", detail: "Tersimpan di INBOX.Sent." })).toContain("disembunyikan");
  });

  it("never lets a failed copy read as a failed send", () => {
    const sentence = sentCopySentence({ status: "failed", detail: "Server surat tidak menjawab tepat waktu." }) ?? "";
    expect(sentence).toContain("tetap terkirim");
    expect(sentence).toContain("tidak menjawab tepat waktu");
    expect(sentCopyTone({ status: "failed", detail: null })).toBe("warn");
  });

  it("is honest about a copy whose outcome never arrived", () => {
    expect(sentCopySentence({ status: "pending", detail: null })).toContain("tidak sempat tercatat");
  });
});
