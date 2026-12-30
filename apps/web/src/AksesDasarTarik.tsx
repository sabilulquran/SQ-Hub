/**
 * HUB-IMPL-030 §3.4: pilihan menarik kembali akses yang sudah dibagikan penyelaras, saat sebuah
 * aplikasi berhenti menjadi akses dasar.
 *
 * Pilihan ini hanya muncul bila ada yang bisa ditarik dan penandanya memang sedang dimatikan:
 * menarik sementara penandanya menyala hanya akan dibagikan lagi pada putaran berikutnya.
 */
export function PilihanTarikOtomatis({
  jumlah,
  aksesDasar,
  checked,
  onChange,
}: {
  /** Orang yang memegang aplikasi ini hanya karena penyelaras; null selama belum diketahui. */
  jumlah: number | null;
  aksesDasar: boolean;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  if (aksesDasar || !jumlah) return null;
  return (
    <label className="mt-3 flex items-start gap-2.5 rounded-xl bg-warning-soft px-3 py-2.5">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 h-4 w-4" />
      <span>
        <span className="block text-xs font-bold text-warning-ink">
          Tarik juga dari {jumlah} orang yang sudah mendapatkannya otomatis
        </span>
        <span className="sq-admin-helper block">
          Hanya akses yang dibagikan otomatis. Akses yang diberikan admin dengan tangan tidak disentuh. Bila aplikasi
          ini dijadikan akses dasar lagi, mereka mendapatkannya kembali tanpa diminta.
        </span>
      </span>
    </label>
  );
}

/** Kalimat sesudah menyimpan: menyebut berapa orang yang aksesnya benar-benar ditarik. */
export function pesanSimpanDasar(ditarik: number | null | undefined): string {
  if (ditarik === null || ditarik === undefined) return "Penanda akses dasar disimpan.";
  if (ditarik === 0) return "Penanda akses dasar disimpan. Tidak ada akses otomatis yang perlu ditarik.";
  return `Penanda akses dasar disimpan. Akses otomatis ditarik dari ${ditarik} orang.`;
}
