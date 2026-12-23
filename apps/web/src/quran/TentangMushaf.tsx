import type { Edisi } from "@/quran/api";

const tanggal = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }) : "—";

/**
 * §8.4 "Tentang mushaf ini": the whole attribution in one place, in the words each licence asks
 * for. It is not a credits footnote — Tanzil, Quran Foundation and (from Q2c) QuranEnc each
 * require their attribution to be shown, and QuranEnc requires its version number with it.
 */
export function TentangMushaf({ edisi }: { edisi: Edisi | null }) {
  if (!edisi) {
    return (
      <div className="rounded-2xl border border-border/70 bg-surface-raised p-6">
        <p className="text-sm text-muted-foreground">Isi mushaf belum terpasang, jadi keterangannya belum bisa ditampilkan.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <section className="rounded-2xl border border-border/70 bg-surface-raised p-5 sm:p-6">
        <h2 className="font-display text-lg font-semibold text-brand-heading">Mushaf</h2>
        <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <Baris label="Edisi" nilai={edisi.mushaf.nama} />
          <Baris label="Cetakan" nilai={edisi.mushaf.keterangan} />
          <Baris label="Qiraat" nilai={edisi.mushaf.qirat} />
          <Baris label="Halaman" nilai={`${edisi.jumlah.halaman} halaman, ${edisi.mushaf.baris_per_halaman} baris`} />
          <Baris label="Surah dan ayat" nilai={`${edisi.jumlah.surah} surah, ${edisi.jumlah.ayat} ayat`} />
          <Baris label="Versi isi" nilai={edisi.edisi} />
          <Baris label="Disegarkan" nilai={tanggal(edisi.disinkron_pada)} />
          <Baris label="Dibangun" nilai={tanggal(edisi.dibangun_pada)} />
        </dl>
      </section>

      <section className="rounded-2xl border border-border/70 bg-surface-raised p-5 sm:p-6">
        <h2 className="font-display text-lg font-semibold text-brand-heading">Sumber dan izin</h2>
        <div className="mt-3 flex flex-col gap-4 text-sm leading-6 text-muted-foreground">
          <p>
            <span className="font-semibold text-brand-heading">Teks ayat</span> diperiksa silang dengan{" "}
            <a className="underline" href="https://tanzil.net" rel="noreferrer noopener" target="_blank">Tanzil Project</a>{" "}
            (tanzil.net), teks Uthmani, CC BY 3.0. Teks itu tidak diubah sedikit pun, termasuk spasinya.
          </p>
          <p>
            <span className="font-semibold text-brand-heading">Quran fonts provided by Quran Foundation.</span> Tata
            letak halaman dan font tiap halaman berasal dari Quran Foundation dan dilayani dari server yayasan sendiri,
            menurut Developer Terms mereka.
          </p>
          {edisi.quranenc ? (
            <p>
              <span className="font-semibold text-brand-heading">Terjemah</span> dari{" "}
              <a className="underline" href="https://quranenc.com" rel="noreferrer noopener" target="_blank">QuranEnc.com</a>
              {Object.entries(edisi.quranenc).map(([nama, versi]) => (
                <span key={nama}> · {nama} versi {versi}</span>
              ))}
            </p>
          ) : (
            <p>Terjemah belum dipasang pada edisi ini.</p>
          )}
          {edisi.audio?.length ? (
            <p>
              <span className="font-semibold text-brand-heading">Murattal</span> dari{" "}
              <a className="underline" href="https://quran.foundation" rel="noreferrer noopener" target="_blank">Quran Foundation</a>
              , dibacakan oleh {edisi.audio.map((q) => q.nama).join(", ")}. Rekamannya diputar langsung dari server mereka
              dan tidak disalin ke server yayasan.
            </p>
          ) : null}
        </div>
      </section>

      <section className="rounded-2xl border border-border/70 bg-surface-raised p-5 sm:p-6">
        <h2 className="font-display text-lg font-semibold text-brand-heading">Yang belum ada di sini</h2>
        <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5 text-sm leading-6 text-muted-foreground">
          <li>Menandai bacaan terakhir, dan papan tilawah yang dihitung darinya.</li>
          <li>Bookmark satu ayat atau deretan ayat.</li>
          <li>
            Ukiran asli mushaf cetaknya. Bingkai dan hiasan di sini gambar kami sendiri bergaya mushaf Madinah, dan
            nama surah ditulis dengan huruf Arab perangkat Anda: Quran Foundation tidak menerbitkannya secara terpisah.
          </li>
        </ul>
      </section>
    </div>
  );
}

function Baris({ label, nilai }: { label: string; nilai: string | null }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-brand-heading">{nilai ?? "—"}</dd>
    </div>
  );
}
