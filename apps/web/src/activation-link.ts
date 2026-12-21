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
    case "PASSWORD_REJECTED":
      return "Kata sandi ini ditolak Akun SQ karena terlalu mudah ditebak. Pakai kata sandi yang lebih panjang, dengan campuran huruf dan angka.";
    case "ACTIVATION_UNAVAILABLE":
      return "Akun SQ belum dapat dihubungi. Coba lagi beberapa saat lagi.";
    default:
      return "Tautan ini tidak dikenali. Pastikan tautan disalin utuh, atau mintalah tautan baru kepada bagian SDM.";
  }
}
