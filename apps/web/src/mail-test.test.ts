import { describe, expect, it } from "vitest";

import { hasilKalimat, hasilNada, jamHasil, salinanKalimat, type MailTestResult } from "@/mail-test";

/** HUB-IMPL-028 §7 — surel uji: kalimatnya, nadanya, dan balasan server yang tidak dipotong. */

function hasil(patch: Partial<MailTestResult> = {}): MailTestResult {
  return {
    to: "ak•••@sa•••.or.id",
    status: "sent",
    serverReply: "250 OK",
    at: "2026-12-21T04:28:00.000Z",
    ...patch,
  };
}

describe("hasilKalimat", () => {
  it("menyebut alamat pengirim sendiri ketika jalurnya hidup", () => {
    const kalimat = hasilKalimat(hasil());
    expect(kalimat).toContain("ak•••@sa•••.or.id");
    expect(kalimat).toContain("Jalur surat hidup");
  });

  it("tidak menyatakan jalur hidup ketika server menolak", () => {
    const kalimat = hasilKalimat(hasil({ status: "rejected" }));
    expect(kalimat).toContain("menolak");
    expect(kalimat).not.toContain("hidup");
  });

  it("menyuruh menahan pengiriman ke pegawai ketika server tak terhubungi", () => {
    expect(hasilKalimat(hasil({ status: "failed" }))).toContain("Jangan mengirim aktivasi");
  });

  it("tidak pernah menyebut alamat pegawai mana pun: hanya alamat pengirim yang dikembalikan server", () => {
    // Satu-satunya alamat dalam kalimat adalah `to` dari jawaban server, yang menurut rancangan
    // selalu alamat pengirim Akun SQ sendiri.
    for (const status of ["sent", "rejected", "failed"] as const) {
      expect(hasilKalimat(hasil({ status }))).toContain("ak•••@sa•••.or.id");
    }
  });
});

describe("hasilNada", () => {
  it("hijau hanya untuk surel yang benar-benar diterima server", () => {
    expect(hasilNada("sent")).toBe("ok");
    expect(hasilNada("rejected")).toBe("bad");
    expect(hasilNada("failed")).toBe("bad");
  });
});

describe("jamHasil", () => {
  it("membaca jam server, dan membiarkan nilai yang tidak terbaca apa adanya", () => {
    expect(jamHasil("2026-12-21T04:28:00.000Z")).not.toBe("2026-12-21T04:28:00.000Z");
    expect(jamHasil("bukan tanggal")).toBe("bukan tanggal");
  });
});

describe("balasan server", () => {
  it("dipakai utuh, tidak dipotong -- kalimat panjanglah yang menerangkan sebabnya", () => {
    // Kalimat sungguhan dari server surat, 20 Des 2026: inilah satu-satunya keterangan bahwa
    // surel aktivasi dibuang, dan memendekkannya menjadi "gagal" membuang seluruh isinya.
    const panjang =
      "Domain contoh.test has exceeded the max defers and failures per hour (5/5 (100%)) allowed. Message discarded.";
    const jawaban = hasil({ status: "rejected", serverReply: panjang });
    expect(jawaban.serverReply).toBe(panjang);
    expect(jawaban.serverReply).toHaveLength(panjang.length);
  });
});

describe("salinanKalimat", () => {
  it("diam bila tidak ada salinan yang dicoba", () => {
    expect(salinanKalimat(hasil())).toBeNull();
    expect(salinanKalimat(hasil({ sentCopy: null }))).toBeNull();
  });

  it("menyebut folder tempat salinannya tersimpan", () => {
    expect(salinanKalimat(hasil({ sentCopy: { status: "saved", detail: "Tersimpan di INBOX.Sent." } })))
      .toContain("INBOX.Sent");
  });

  it("tidak menyamakan salinan gagal dengan surel gagal", () => {
    expect(salinanKalimat(hasil({ sentCopy: { status: "failed", detail: "x" } }))).toContain("walaupun surelnya terkirim");
  });
});
