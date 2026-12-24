/** HUB-IMPL-027: reading the activation token out of the URL, and what each refusal says. */

export function readActivationToken(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw) return null;
  const value = new URLSearchParams(raw).get("t");
  return value && value.length >= 16 ? value : null;
}

/** One sentence per refusal: what happened, and the one thing the employee can do about it. */
export function refusalMessage(code: string): string {
  switch (code) {
    case "ACTIVATION_LINK_EXPIRED":
      return "Tautan ini sudah lewat masa berlakunya. Mintalah tautan baru kepada bagian SDM.";
    case "ACTIVATION_LINK_SUPERSEDED":
      // Tautannya benar dan disalin utuh; yang terjadi adalah ada tautan yang lebih baru untuk
      // akun ini, dan tautan baru selalu mematikan yang lama. Jangan menyuruh memeriksa salinan.
      return "Sudah ada tautan yang lebih baru untuk akun ini, jadi tautan ini dimatikan. Buka pesan terakhir yang Anda terima, atau mintalah tautan baru kepada bagian SDM.";
    case "ACTIVATION_ALREADY_DONE":
      return "Kata sandi akun ini sudah pernah dibuat. Silakan langsung masuk; bila lupa kata sandi, hubungi bagian SDM.";
    case "ACTIVATION_DONE_VIA_WHATSAPP":
      // ACT-PAR-001: aktivasi dikirim lewat WhatsApp dan surel sekaligus. Orang ini memakai yang
      // satu, lalu membuka yang lain -- tautannya benar, dan tidak ada yang perlu ia perbaiki.
      return "Akun ini sudah diaktifkan lewat tautan yang dikirim ke WhatsApp Anda, jadi tautan ini tidak berlaku lagi. Silakan langsung masuk.";
    case "ACTIVATION_DONE_VIA_EMAIL":
      return "Akun ini sudah diaktifkan lewat tautan yang dikirim ke surel Anda, jadi tautan ini tidak berlaku lagi. Silakan langsung masuk.";
    case "PASSWORD_REJECTED":
      return "Kata sandi ini ditolak Akun SQ karena terlalu mudah ditebak. Pakai kata sandi yang lebih panjang, dengan campuran huruf dan angka.";
    case "PASSWORD_ALREADY_SET":
      // `complete()` melemparkan ini ketika kata sandinya ternyata sudah dibuat di sela-sela --
      // pegawainya membuka tautan surel di tab lain, lalu menekan Simpan di tab ini. Keadaannya
      // sama persis dengan ACTIVATION_ALREADY_DONE, jadi kalimatnya pun sama.
      return "Kata sandi akun ini sudah pernah dibuat. Silakan langsung masuk; bila lupa kata sandi, hubungi bagian SDM.";
    case "EMPLOYEE_IDENTITY_CONFLICT":
      // Nomor induk pada tautan tidak lagi cocok dengan akun yang dituju. Itu urusan data, bukan
      // urusan pegawainya; menyuruh dia memeriksa salinan tautan tidak akan pernah menolong.
      return "Tautan ini tidak lagi cocok dengan data akun Anda. Hubungi bagian SDM; tautan baru tidak akan menyelesaikannya.";
    case "ACTIVATION_UNAVAILABLE":
      return "Akun SQ belum dapat dihubungi. Coba lagi beberapa saat lagi.";
    default:
      return "Tautan ini tidak dikenali. Pastikan tautan disalin utuh, atau mintalah tautan baru kepada bagian SDM.";
  }
}
