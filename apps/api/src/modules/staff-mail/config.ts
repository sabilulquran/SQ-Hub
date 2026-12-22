import { z } from "zod";

/**
 * HUB-IMPL-028 §3. Kredensial kotak surat `akun@` hanya ada di env production di Mi8, seperti
 * SEK-IMPL-001 §10 untuk kotak surat Sekretariat. Tidak ada tempat penyimpanan baru.
 */
export type StaffMailConfig =
  | { mode: "keycloak" }
  | { mode: "log"; from: string }
  | {
      mode: "smtp";
      from: string;
      host: string;
      port: number;
      secure: boolean;
      user: string;
      password: string;
      /**
       * HUB-IMPL-028 §5b: salinan tiap surel yang berhasil dikirim, disimpan ke folder Sent kotak
       * surat pengirimnya lewat IMAP, dengan kredensial yang sama. `null` bila dimatikan.
       */
      sentCopy: { host: string; port: number } | null;
    };

const booleanString = z.enum(["true", "false"]).transform((value) => value === "true");
const optionalNonempty = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

const envSchema = z.object({
  /**
   * `keycloak` (bawaan): Keycloak yang mengirim, seperti sebelum HUB-IMPL-028, dan yang bisa kita
   * catat hanya "diminta". `smtp`: SQ Hub mengirim sendiri dan menyimpan balasan server surat.
   * `log`: tidak ada yang berangkat (pengembangan dan uji).
   *
   * Bawaannya sengaja `keycloak`, supaya merilis HUB-IMPL-028 tidak memindahkan jalur aktivasi
   * siapa pun; perpindahannya satu perubahan env yang disengaja sesudah surel uji berhasil.
   */
  AKUN_MAIL_MODE: z.enum(["keycloak", "log", "smtp"]).default("keycloak"),
  AKUN_MAIL_FROM: optionalNonempty(z.string().trim().email()),
  AKUN_SMTP_HOST: optionalNonempty(z.string().trim().min(1)),
  AKUN_SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(465),
  AKUN_SMTP_SECURE: optionalNonempty(booleanString),
  AKUN_SMTP_USER: optionalNonempty(z.string().trim().min(1)),
  AKUN_SMTP_PASSWORD: optionalNonempty(z.string().min(1)),
  /**
   * HUB-IMPL-028 §5b. Bawaannya menyala: keputusan owner 22 Des 2026 ("dibuat tersimpan di sent
   * aja biar saya juga bisa pantau"). Host IMAP bawaannya sama dengan host SMTP; port 993 berarti
   * TLS sejak awal, port lain mewajibkan STARTTLS.
   */
  AKUN_MAIL_SENT_COPY: optionalNonempty(booleanString),
  AKUN_IMAP_HOST: optionalNonempty(z.string().trim().min(1)),
  AKUN_IMAP_PORT: z.coerce.number().int().min(1).max(65535).default(993),
});

export function loadStaffMailConfig(env: NodeJS.ProcessEnv = process.env): StaffMailConfig {
  const parsed = envSchema.parse(env);
  if (parsed.AKUN_MAIL_MODE === "keycloak") return { mode: "keycloak" };
  if (!parsed.AKUN_MAIL_FROM) {
    throw new Error("AKUN_MAIL_FROM is required when AKUN_MAIL_MODE is log or smtp");
  }
  if (parsed.AKUN_MAIL_MODE === "log") return { mode: "log", from: parsed.AKUN_MAIL_FROM };
  if (!parsed.AKUN_SMTP_HOST || !parsed.AKUN_SMTP_USER || !parsed.AKUN_SMTP_PASSWORD) {
    throw new Error("AKUN_SMTP_HOST, AKUN_SMTP_USER and AKUN_SMTP_PASSWORD are required when AKUN_MAIL_MODE=smtp");
  }
  return {
    mode: "smtp",
    from: parsed.AKUN_MAIL_FROM,
    host: parsed.AKUN_SMTP_HOST,
    port: parsed.AKUN_SMTP_PORT,
    secure: parsed.AKUN_SMTP_SECURE ?? parsed.AKUN_SMTP_PORT === 465,
    user: parsed.AKUN_SMTP_USER,
    password: parsed.AKUN_SMTP_PASSWORD,
    sentCopy: (parsed.AKUN_MAIL_SENT_COPY ?? true)
      ? { host: parsed.AKUN_IMAP_HOST ?? parsed.AKUN_SMTP_HOST, port: parsed.AKUN_IMAP_PORT }
      : null,
  };
}
