/**
 * HUB-IMPL-028 §7 — surel uji jalur surat, dalam kalimat yang dimengerti HC.
 *
 * Kenapa layar ini ada. Pada 20 Des 2026 sebuah surel aktivasi tidak pernah berangkat: server
 * suratnya sendiri membuangnya karena jatah kegagalan per jam untuk domain kita sudah penuh,
 * terpakai oleh penerusan otomatis sebuah kotak surat lain yang ditolak berkali-kali. Tidak ada
 * galat di SQ Hub, tidak ada galat di Akun SQ. Satu-satunya cara mengetahuinya lebih dulu adalah
 * mengirim satu surel ke alamat pengirimnya sendiri dan membaca jawaban server apa adanya.
 *
 * Karena itu balasan server tidak pernah dipendekkan di sini, betapa pun panjangnya: kalimat
 * seperti "Domain ... has exceeded the max defers and failures per hour" adalah seluruh
 * jawabannya, dan memotongnya menjadi "gagal" membuang satu-satunya hal yang menolong.
 */

/**
 * Tiga keadaan, bukan empat: `sendTest` menolak dengan MAIL_SENDER_UNAVAILABLE ketika SQ Hub belum
 * menjadi pengirim surelnya sendiri, jadi `handed_to_keycloak` tidak pernah sampai ke layar ini.
 */
export type MailTestStatus = "sent" | "rejected" | "failed";

export interface MailTestResult {
  to: string;
  status: MailTestStatus;
  serverReply: string | null;
  at: string;
  /** HUB-IMPL-028 §5b: salinan di folder Sent. Null bila tidak dicoba (kirimannya gagal, atau dimatikan). */
  sentCopy?: { status: "saved" | "failed"; detail: string } | null;
}

/** Satu kalimat tentang salinan surel uji di folder Sent; null bila tidak ada yang perlu dikatakan. */
export function salinanKalimat(hasil: MailTestResult): string | null {
  if (!hasil.sentCopy) return null;
  if (hasil.sentCopy.status === "saved") {
    return `Salinannya tersimpan di folder Sent. ${hasil.sentCopy.detail}`;
  }
  return `Salinan di folder Sent tidak tersimpan, walaupun surelnya terkirim. ${hasil.sentCopy.detail}`;
}

export function hasilNada(status: MailTestStatus): "ok" | "bad" {
  return status === "sent" ? "ok" : "bad";
}

export function hasilKalimat(hasil: MailTestResult): string {
  switch (hasil.status) {
    case "sent":
      return `Server surat menerima surel uji untuk ${hasil.to}. Jalur surat hidup. Bila surelnya tetap tidak sampai, masalahnya ada setelah server surat kita -- di penyedia kotak surat penerima.`;
    case "rejected":
      return `Server surat menolak surel uji untuk ${hasil.to}. Tidak ada surel yang berangkat, dan surel ke pegawai pun akan ditolak sampai sebabnya diperbaiki.`;
    case "failed":
      return `Server surat tidak bisa dihubungi, jadi surel uji untuk ${hasil.to} tidak berangkat. Jangan mengirim aktivasi ke pegawai sebelum ini bersih.`;
  }
}

/** Jam server, ditulis dalam waktu setempat pembacanya. */
export function jamHasil(at: string): string {
  const waktu = new Date(at);
  if (Number.isNaN(waktu.getTime())) return at;
  return waktu.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}
