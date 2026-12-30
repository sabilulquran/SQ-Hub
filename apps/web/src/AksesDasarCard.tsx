import { useCallback, useEffect, useState } from "react";

import type { AksesDasarPutaran, AksesDasarRingkasan } from "@/types";

/**
 * HUB-IMPL-030 §6: satu kartu di Administrasi platform yang menjawab tiga pertanyaan — apakah
 * akses dasar sedang menulis, apa hasil putaran terakhir, dan siapa yang aksesnya sudah dicabut
 * tetapi akunnya masih bisa dipakai masuk. Saklarnya ada di sini juga, supaya menghentikan
 * penyelaras tidak pernah menunggu rilis atau SSH (§5).
 */

type Mode = AksesDasarRingkasan["setelan"]["mode"];

const MODE: Record<Mode, { label: string; uraian: string }> = {
  mati: { label: "Mati", uraian: "Akses dasar tidak diberikan dan tidak dicabut otomatis." },
  laporan: { label: "Laporan saja", uraian: "Selisihnya dihitung dan dicatat, tetapi tidak ada akses yang berubah." },
  tulis: { label: "Berjalan", uraian: "Akses dasar diberikan dan dicabut otomatis mengikuti status pegawai." },
};

const URUTAN_MODE: Mode[] = ["mati", "laporan", "tulis"];

/** Kenapa sebuah putaran berhenti sebelum mencabut siapa pun, dalam bahasa sehari-hari. */
export const SEBAB: Record<string, string> = {
  batas_pencabutan: "Putaran ini hendak mencabut akses lebih banyak orang daripada batas yang disetel, jadi ia berhenti sebelum mencabut siapa pun.",
  direktori_basi: "Data pegawai dari HCIS belum diperbarui dalam 15 menit terakhir, jadi tidak ada akses yang dicabut.",
  direktori_kosong: "Data pegawai dari HCIS kosong, jadi tidak ada akses yang dicabut.",
  direktori_belum_ada: "Data pegawai dari HCIS belum pernah masuk, jadi putaran ini dilewati.",
  sinkron_gagal: "Pengambilan data pegawai dari HCIS gagal, jadi tidak ada akses yang dicabut.",
  penyusutan_tidak_wajar: "Jumlah pegawai aktif turun jauh lebih banyak daripada biasanya, jadi tidak ada akses yang dicabut sampai diperiksa.",
};

/**
 * Kalimat sebab selalu menyebut jumlah orangnya ketika putaran tertahan batas. Seluruh maksud
 * pengaman itu adalah pemeriksaan manusia, dan manusia tidak bisa memeriksa angka yang tidak
 * pernah ditampilkan sebelum ia menekan "Lanjutkan".
 */
export function kalimatSebab(putaran: AksesDasarPutaran): string {
  if (putaran.sebab === "batas_pencabutan") {
    return `Putaran ini hendak mencabut akses ${putaran.akanDicabut} orang — lebih banyak daripada batas yang disetel — jadi ia berhenti sebelum mencabut siapa pun.`;
  }
  return SEBAB[putaran.sebab ?? ""] ?? `Putaran tertahan: ${putaran.sebab}.`;
}

export function kalimatPutaran(putaran: AksesDasarPutaran | undefined): string {
  if (!putaran) return "Belum ada putaran yang tercatat.";
  const akanDiberi = typeof putaran.rincian.akanDiberi === "number" ? putaran.rincian.akanDiberi : 0;
  if (putaran.mode === "laporan") {
    return `Akan memberi ${akanDiberi} akses dan mencabut ${putaran.akanDicabut}; ${putaran.dilewati} dilewati. Belum ada yang diubah.`;
  }
  const tertahan = putaran.akanDicabut > putaran.dicabut
    ? ` ${putaran.akanDicabut} pencabutan dihitung tetapi ditahan.`
    : "";
  return `${putaran.diberi} akses diberikan, ${putaran.dicabut} dicabut, ${putaran.dilewati} dilewati.${tertahan}`;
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

  const kirim = async (jalur: string, badan: Record<string, unknown>, berhasil: string) => {
    setSibuk(true);
    setPesan(null);
    try {
      const response = await fetch(`/api/admin/akses-dasar${jalur}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify(badan),
      });
      setPesan(response.ok ? berhasil : "Gagal. Coba lagi beberapa saat.");
      await muat();
    } catch {
      setPesan("Gagal. Coba lagi beberapa saat.");
    } finally {
      setSibuk(false);
    }
  };

  const lanjutkan = async () => {
    const alasan = window.prompt("Alasan melanjutkan pencabutan yang tertahan:");
    if (!alasan?.trim()) return;
    await kirim("/lanjutkan", { alasan: alasan.trim() }, "Putaran dilanjutkan.");
  };

  const ubahMode = async (mode: Mode) => {
    const alasan = window.prompt(`Alasan mengubah akses dasar menjadi "${MODE[mode].label}":`);
    if (!alasan?.trim()) return;
    await kirim("/setelan", { mode, alasan: alasan.trim() }, `Akses dasar sekarang: ${MODE[mode].label}.`);
  };

  if (!data) return null;
  return (
    <AksesDasarView
      data={data}
      sibuk={sibuk}
      pesan={pesan}
      onLanjutkan={() => void lanjutkan()}
      onUbahMode={(mode) => void ubahMode(mode)}
      onJalankan={() => void kirim("/jalankan", {}, "Satu putaran dijalankan.")}
    />
  );
}

export function AksesDasarView({
  data,
  sibuk = false,
  pesan = null,
  onLanjutkan,
  onUbahMode,
  onJalankan,
}: {
  data: AksesDasarRingkasan;
  sibuk?: boolean;
  pesan?: string | null;
  onLanjutkan?: () => void;
  onUbahMode?: (mode: Mode) => void;
  onJalankan?: () => void;
}) {
  const terakhir = data.putaran[0];
  const mode = MODE[data.setelan.mode];
  // Tombol "Lanjutkan" hanya berarti pada mode tulis: izinnya sekali pakai, dan pada mode laporan
  // tidak ada satu pun akses yang akan berubah karenanya.
  const tertahan = terakhir?.hasil === "tertahan"
    && terakhir.sebab === "batas_pencabutan"
    && data.setelan.mode === "tulis";
  const gagal = data.pengingatGagal ?? 0;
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
        <p className="mt-2 rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning-ink">{kalimatSebab(terakhir)}</p>
      ) : null}
      {tertahan && onLanjutkan ? (
        <button
          type="button"
          disabled={sibuk}
          onClick={onLanjutkan}
          className="mt-3 inline-flex items-center justify-center rounded-xl bg-brand-primary px-4 py-2.5 text-sm font-bold text-brand-foreground shadow-[var(--shadow-button)] disabled:opacity-50"
        >
          {sibuk ? "Melanjutkan..." : `Lanjutkan pencabutan ${terakhir.akanDicabut} orang`}
        </button>
      ) : null}
      {onUbahMode ? (
        <div className="mt-4 rounded-xl border border-border/70 p-3">
          <p className="text-xs font-bold text-brand-heading">Saklar</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            "Mati" menghentikan penyelaras seketika, tanpa menunggu rilis. Perubahan saklar dicatat di jejak audit.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {URUTAN_MODE.map((pilihan) => (
              <button
                key={pilihan}
                type="button"
                disabled={sibuk || pilihan === data.setelan.mode}
                onClick={() => onUbahMode(pilihan)}
                className={pilihan === data.setelan.mode
                  ? "rounded-xl border border-brand-primary bg-brand-primary-pale px-3 py-1.5 text-xs font-bold text-brand-primary-deep"
                  : "rounded-xl border border-border px-3 py-1.5 text-xs font-bold text-brand-heading disabled:opacity-50"}
              >
                {MODE[pilihan].label}
              </button>
            ))}
            {onJalankan ? (
              <button
                type="button"
                disabled={sibuk || data.setelan.mode === "mati"}
                onClick={onJalankan}
                className="rounded-xl border border-border px-3 py-1.5 text-xs font-bold text-brand-heading disabled:opacity-50"
              >
                Jalankan sekarang
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {pesan ? <p className="sq-admin-message mt-3">{pesan}</p> : null}
      {data.pengingat.length > 0 || gagal > 0 ? (
        <div className="mt-4 rounded-xl border border-border/70 p-3">
          <p className="text-xs font-bold text-brand-heading">Akses sudah dicabut, akun masih bisa dipakai masuk</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Mematikan akun tetap dilakukan dengan tangan lewat Identity Lifecycle. Daftar ini hanya pengingat.
          </p>
          {gagal > 0 ? (
            <p className="mt-2 rounded-lg bg-warning-soft px-2.5 py-1.5 text-xs text-warning-ink">
              {gagal} akun tidak bisa diperiksa sekarang, jadi daftar ini belum tentu lengkap.
            </p>
          ) : null}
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
