import { MailCheck, RefreshCw } from "lucide-react";
import { useState } from "react";

import { hasilKalimat, hasilNada, jamHasil, salinanKalimat, type MailTestResult } from "@/mail-test";

const NADA: Record<"ok" | "bad", string> = {
  ok: "border-l-4 border-l-emerald-500",
  bad: "border-l-4 border-l-rose-500",
};

/**
 * HUB-IMPL-028 §7 — satu tombol untuk memeriksa jalur surat sebelum mengirim ke pegawai sungguhan.
 *
 * Surel ujinya hanya pernah dikirim ke alamat pengirimnya sendiri; alamat pegawai tidak dipakai
 * menguji apa pun. Batas itu ada di server, bukan di layar ini.
 */
export function MailTestCard({
  kirim,
  kelasTombol,
}: {
  kirim: () => Promise<MailTestResult>;
  kelasTombol: string;
}) {
  const [sibuk, setSibuk] = useState(false);
  const [hasil, setHasil] = useState<MailTestResult | null>(null);
  const [galat, setGalat] = useState<string | null>(null);

  return (
    <section className="rounded-2xl border border-border bg-surface-raised p-5 shadow-sm">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold">
        <MailCheck className="h-5 w-5" /> Jalur surat Akun SQ
      </h2>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">
        Mengirim satu surel uji ke alamat pengirim Akun SQ sendiri, lalu menampilkan jawaban server
        surat apa adanya. Tidak ada surel yang dikirim ke alamat pegawai. Periksa ini dulu bila
        aktivasi dikabarkan tidak sampai -- surel dapat dibuang server surat tanpa galat apa pun di
        SQ Hub.
      </p>
      <button
        type="button"
        className={`${kelasTombol} mt-3`}
        disabled={sibuk}
        onClick={() => {
          setSibuk(true);
          setGalat(null);
          setHasil(null);
          kirim()
            .then(setHasil)
            .catch((error: unknown) => {
              // `adminFetch` melempar "redirecting" ketika sesinya habis dan halaman sedang
              // berpindah ke layar masuk. Menampilkan "gagal" di situ menuduh jalur suratnya.
              const pesan = error instanceof Error ? error.message : "MAIL_TEST_FAILED";
              if (pesan !== "redirecting") setGalat(pesan);
            })
            .finally(() => setSibuk(false));
        }}
      >
        {sibuk ? (
          <>
            <RefreshCw className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            Mengirim surel uji...
          </>
        ) : (
          <>
            <MailCheck className="h-4 w-4" /> Kirim surel uji
          </>
        )}
      </button>
      {hasil ? (
        <div className={`mt-3 rounded-lg bg-surface p-3 ${NADA[hasilNada(hasil.status)]}`} role="status">
          <p className="text-xs font-semibold">
            {hasil.status} · {jamHasil(hasil.at)}
          </p>
          <p className="mt-1 text-xs leading-5">{hasilKalimat(hasil)}</p>
          {salinanKalimat(hasil) ? (
            <p
              className={`mt-1 text-xs leading-5 ${
                hasil.sentCopy?.status === "failed" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"
              }`}
            >
              {salinanKalimat(hasil)}
            </p>
          ) : null}
          {hasil.serverReply ? (
            <p className="mt-1 break-words font-mono text-[11px] leading-4 text-muted-foreground">
              Balasan server: {hasil.serverReply}
            </p>
          ) : (
            <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
              Server surat tidak memberi balasan yang tersimpan.
            </p>
          )}
        </div>
      ) : null}
      {galat ? (
        <p className="mt-3 rounded-lg border-l-4 border-l-rose-500 bg-surface p-3 text-xs leading-5">
          {galat}
        </p>
      ) : null}
    </section>
  );
}
