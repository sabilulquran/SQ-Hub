/**
 * HUB-IMPL-028 §5 — catatan kiriman surel, dalam kalimat yang dimengerti HC.
 *
 * Yang paling penting di sini adalah kejujuran tentang batasnya: "diserahkan ke Akun SQ" bukan
 * "terkirim". Kebingungan itulah yang membuat kami buta pada 17-18 Desember 2026.
 */

export interface MailDelivery {
  id: string;
  kind: "activation" | "email_verification" | "test";
  toMasked: string;
  transport: "smtp" | "keycloak" | "log";
  status: "sent" | "rejected" | "failed" | "handed_to_keycloak";
  serverReply: string | null;
  errorCode: string | null;
  occurredAt: string;
  /** HUB-IMPL-028 §5b. Null (atau tidak ada, dari API lama) bila tidak ada salinan yang dicoba. */
  sentCopy?: SentCopy | null;
}

export interface SentCopy {
  status: "pending" | "saved" | "failed";
  detail: string | null;
  at?: string | null;
}

/**
 * HUB-IMPL-028 §5b — salinan di folder Sent `akun@`, terpisah dari kirimannya. Salinan yang gagal
 * tidak berarti surelnya tidak sampai; kalimatnya harus mengatakan itu, supaya HC tidak mengirim
 * ulang tautan yang sudah diterima pegawai.
 */
export function sentCopySentence(copy: SentCopy | null | undefined): string | null {
  if (!copy) return null;
  if (copy.status === "saved") {
    return "Salinannya tersimpan di folder Sent akun@ (tautan aktivasinya disembunyikan).";
  }
  if (copy.status === "pending") {
    return "Salinan di folder Sent sedang disimpan, atau hasilnya tidak sempat tercatat.";
  }
  const sebab = copy.detail ? ` ${copy.detail}` : "";
  return `Salinan di folder Sent tidak tersimpan; surelnya sendiri tetap terkirim.${sebab}`;
}

export function sentCopyTone(copy: SentCopy | null | undefined): "ok" | "warn" | null {
  if (!copy) return null;
  return copy.status === "saved" ? "ok" : "warn";
}

export const KIND: Record<MailDelivery["kind"], string> = {
  activation: "Tautan aktivasi",
  email_verification: "Verifikasi alamat surel",
  test: "Surel uji",
};

export function deliverySentence(delivery: MailDelivery): string {
  if (delivery.transport === "log") return "Mode uji: tidak ada surel yang benar-benar dikirim.";
  if (delivery.transport === "keycloak") {
    return delivery.status === "handed_to_keycloak"
      ? "Diserahkan ke Akun SQ untuk dikirim. Akun SQ tidak menyimpan balasan server surat, jadi sampai atau tidaknya tidak terlihat dari sini."
      : "Akun SQ menolak permintaan pengiriman; tidak ada surel yang berangkat.";
  }
  const code = delivery.errorCode ? ` (${delivery.errorCode})` : "";
  if (delivery.status === "sent") {
    return `Server surat menerima surel ini${code}. Diterima server bukan berarti sudah dibaca pegawai; bisa jadi masuk folder spam.`;
  }
  if (delivery.status === "rejected") {
    return `Server surat menolak surel ini${code}. Alamatnya perlu diperiksa, lalu kirim ulang.`;
  }
  return `Pengiriman tidak berhasil${code}. Coba kirim ulang; bila terus gagal, server suratnya yang bermasalah.`;
}

export function deliveryTone(delivery: MailDelivery): "ok" | "warn" | "bad" {
  if (delivery.status === "rejected" || delivery.status === "failed") return "bad";
  if (delivery.transport === "keycloak" || delivery.transport === "log") return "warn";
  return "ok";
}
