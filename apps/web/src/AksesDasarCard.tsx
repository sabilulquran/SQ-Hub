import { useCallback, useEffect, useState } from "react";

import type { AksesDasarPutaran, AksesDasarRingkasan } from "@/types";

/**
 * HUB-IMPL-030 §6: satu kartu di Administrasi platform yang menjawab tiga pertanyaan — apakah
 * akses dasar sedang menulis, apa hasil putaran terakhir, dan siapa yang aksesnya sudah dicabut
 * tetapi akunnya masih bisa dipakai masuk.
 */

const MODE: Record<AksesDasarRingkasan["setelan"]["mode"], { label: string; uraian: string }> = {
  mati: { label: "Mati", uraian: "Akses dasar tidak diberikan dan tidak dicabut otomatis." },
  laporan: { label: "Laporan saja", uraian: "Selisihnya dihitung dan dicatat, tetapi tidak ada akses yang berubah." },
  tulis: { label: "Berjalan", uraian: "Akses dasar diberikan dan dicabut otomatis mengikuti status pegawai." },
};

/** Kenapa sebuah putaran berhenti sebelum mencabut siapa pun, dalam bahasa sehari-hari. */
export const SEBAB: Record<string, string> = {
  batas_pencabutan: "Putaran ini hendak mencabut akses lebih banyak orang daripada batas yang disetel, jadi ia berhenti sebelum mencabut siapa pun.",
  direktori_basi: "Data pegawai dari HCIS belum diperbarui dalam 15 menit terakhir, jadi tidak ada akses yang dicabut.",
  direktori_kosong: "Data pegawai dari HCIS kosong, jadi tidak ada akses yang dicabut.",
  direktori_belum_ada: "Data pegawai dari HCIS belum pernah masuk, jadi putaran ini dilewati.",
  sinkron_gagal: "Pengambilan data pegawai dari HCIS gagal, jadi tidak ada akses yang dicabut.",
  penyusutan_tidak_wajar: "Jumlah pegawai aktif turun jauh lebih banyak daripada biasanya, jadi tidak ada akses yang dicabut sampai diperiksa.",
};

export function kalimatPutaran(putaran: AksesDasarPutaran | undefined): string {
  if (!putaran) return "Belum ada putaran yang tercatat.";
  const akanDiberi = typeof putaran.rincian.akanDiberi === "number" ? putaran.rincian.akanDiberi : 0;
  if (putaran.mode === "laporan") {
    return `Akan memberi ${akanDiberi} akses dan mencabut ${putaran.akanDicabut}; ${putaran.dilewati} dilewati. Belum ada yang diubah.`;
  }
  return `${putaran.diberi} akses diberikan, ${putaran.dicabut} dicabut, ${putaran.dilewati} dilewati.`;
}

export function AksesDasarCard() {
  const [data, setData] = useState<AksesDasarRingkasan | null>(null);
  const [sibuk, setSibuk] = useState(false);
  const [pesan, setPesan] = useState<string | null>(null);

  const muat = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/akses-dasar", { credentials: "same-origin", headers: { Accept: "application/json" } });
      setData(response.ok ? ((await response.json()) as AksesDasarRingkasan) : null);
    } catch {
      setData(null);
    }
  }, []);

  useEffect(() => {
    void muat();
  }, [muat]);

  const lanjutkan = async () => {
    const alasan = window.prompt("Alasan melanjutkan pencabutan yang tertahan:");
    if (!alasan?.trim()) return;
    setSibuk(true);
    setPesan(null);
    try {
      const response = await fetch("/api/admin/akses-dasar/lanjutkan", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ alasan: alasan.trim() }),
      });
      setPesan(response.ok ? "Putaran dilanjutkan." : "Gagal melanjutkan. Coba lagi beberapa saat.");
      await muat();
    } catch {
      setPesan("Gagal melanjutkan. Coba lagi beberapa saat.");
    } finally {
      setSibuk(false);
    }
  };

  if (!data) return null;
  return <AksesDasarView data={data} sibuk={sibuk} pesan={pesan} onLanjutkan={() => void lanjutkan()} />;
}

export function AksesDasarView({
  data,
  sibuk = false,
  pesan = null,
  onLanjutkan,
}: {
  data: AksesDasarRingkasan;
  sibuk?: boolean;
  pesan?: string | null;
  onLanjutkan?: () => void;
}) {
  const terakhir = data.putaran[0];
  const mode = MODE[data.setelan.mode];
  const tertahan = terakhir?.hasil === "tertahan" && terakhir.sebab === "batas_pencabutan";
  return (
    <section className="mt-5 rounded-2xl border border-border/70 bg-surface-raised p-4 shadow-[var(--shadow-soft)]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-base font-bold text-brand-heading">Akses dasar pegawai</h2>
        <span className={data.setelan.mode === "tulis"
          ? "inline-flex rounded-full bg-brand-primary-pale px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-brand-primary-deep"
          : "inline-flex rounded-full bg-muted px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground"}>
          {mode.label}
        </span>
      </div>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{mode.uraian}</p>
      <p className="mt-2 text-sm text-brand-heading">
        {terakhir ? (
          <>
            <span className="font-semibold">Putaran terakhir:</span> {kalimatPutaran(terakhir)}
          </>
        ) : "Belum ada putaran yang tercatat."}
      </p>
      {terakhir?.sebab ? (
        <p className="mt-2 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning-ink">
          {SEBAB[terakhir.sebab] ?? `Putaran tertahan: ${terakhir.sebab}.`}
        </p>
      ) : null}
      {tertahan && onLanjutkan ? (
        <button
          type="button"
          disabled={sibuk}
          onClick={onLanjutkan}
          className="mt-3 inline-flex items-center justify-center rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)] disabled:opacity-50"
        >
          {sibuk ? "Melanjutkan..." : "Lanjutkan pencabutan"}
        </button>
      ) : null}
      {pesan ? <p className="sq-admin-message mt-3">{pesan}</p> : null}
      {data.pengingat.length > 0 ? (
        <div className="mt-4 rounded-xl border border-border/70 p-3">
          <p className="text-xs font-bold text-brand-heading">Akses sudah dicabut, akun masih bisa dipakai masuk</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Mematikan akun tetap dilakukan dengan tangan lewat Identity Lifecycle. Daftar ini hanya pengingat.
          </p>
          <ul className="mt-2 divide-y divide-border/60 text-sm">
            {data.pengingat.map((orang) => (
              <li key={orang.username} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
                <span className="font-semibold text-brand-heading">{orang.displayName}</span>
                <span className="text-xs text-muted-foreground">{orang.username} · {orang.aplikasi.join(", ")}</span>
              </li>
            ))}
          </ul>
          <a href="/admin/lifecycle" className="mt-2 inline-flex text-xs font-bold text-brand-primary-deep">Buka Identity Lifecycle</a>
        </div>
      ) : null}
    </section>
  );
}
