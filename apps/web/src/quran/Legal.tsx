/**
 * QF-7: Privacy Policy and Terms of Use must be reachable **without signing in**, so these two
 * pages render before any session exists and never call the API.
 */
function Halaman({ judul, children }: { judul: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border/70">
        <div className="mx-auto max-w-3xl px-5 py-4 sm:px-8">
          <a href="/" className="font-display text-lg font-semibold text-brand-heading">
            Al-Qur&rsquo;an
          </a>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-10 sm:px-8">
        <h1 className="font-display text-2xl font-bold text-brand-heading sm:text-3xl">{judul}</h1>
        <div className="mt-6 flex flex-col gap-4 text-sm leading-7 text-muted-foreground">{children}</div>
      </main>
      <footer className="border-t border-border/70">
        <div className="mx-auto max-w-3xl px-5 py-6 text-xs text-muted-foreground sm:px-8">
          Yayasan Sabilul Qur&rsquo;an · <a className="underline" href="/privasi">Kebijakan Privasi</a> ·{" "}
          <a className="underline" href="/ketentuan">Ketentuan Penggunaan</a>
        </div>
      </footer>
    </div>
  );
}

export function Privasi() {
  return (
    <Halaman judul="Kebijakan Privasi">
      <p>
        Aplikasi Al-Qur&rsquo;an Yayasan Sabilul Qur&rsquo;an dipakai oleh pegawai yayasan dengan Akun SQ. Halaman ini
        menjelaskan data apa yang disimpan dan apa yang tidak.
      </p>
      <h2 className="font-display text-base font-semibold text-brand-heading">Yang disimpan</h2>
      <p>
        Identitas Akun SQ Anda (penerbit dan pengenal akun), dan — pada tahap berikutnya — tanda bacaan terakhir serta
        bookmark yang Anda buat sendiri. Tanda bacaan dipakai untuk menghitung papan tilawah yayasan.
      </p>
      <h2 className="font-display text-base font-semibold text-brand-heading">Yang tidak disimpan</h2>
      <p>
        Lama Anda membaca tidak pernah ditampilkan dan tidak dipakai menilai siapa pun. Halaman yang Anda buka tidak
        masuk ke log server maupun jejak audit: alamat halaman dipotong sebelum dicatat. Jejak audit hanya memuat
        tindakan pengelola dan pergantian isi mushaf, tidak pernah apa yang dibaca seseorang.
      </p>
      <h2 className="font-display text-base font-semibold text-brand-heading">Isi mushaf</h2>
      <p>
        Tata letak dan font mushaf disalin dari Quran Foundation dan dilayani dari server yayasan sendiri. Teks ayat
        diperiksa silang dengan Tanzil Project. Membaca mushaf tidak mengirim data Anda ke pihak mana pun di luar
        yayasan.
      </p>
      <h2 className="font-display text-base font-semibold text-brand-heading">Murattal</h2>
      <p>
        Saat Anda memutar murattal, peramban Anda mengambil rekamannya langsung dari server Quran Foundation. Server itu
        menerima alamat internet perangkat Anda dan surah yang diputar, tetapi tidak menerima nama atau Akun SQ Anda.
        Yayasan tidak mencatat apa yang Anda dengarkan.
      </p>
      <h2 className="font-display text-base font-semibold text-brand-heading">Pertanyaan</h2>
      <p>Hubungi Sekretariat Yayasan Sabilul Qur&rsquo;an.</p>
    </Halaman>
  );
}

export function Ketentuan() {
  return (
    <Halaman judul="Ketentuan Penggunaan">
      <p>
        Aplikasi ini disediakan Yayasan Sabilul Qur&rsquo;an untuk pegawai yayasan, tanpa biaya dan bukan untuk
        diperjualbelikan.
      </p>
      <h2 className="font-display text-base font-semibold text-brand-heading">Isi mushaf</h2>
      <p>
        Tata letak halaman dan font berasal dari Quran Foundation dan dipakai menurut Developer Terms mereka. Teks ayat
        diperiksa silang dengan Tanzil Project (CC BY 3.0). Rekaman murattal juga dari Quran Foundation. Isi mushaf dan
        rekamannya tidak boleh disalin keluar dari aplikasi ini atau
        disebarkan ulang.
      </p>
      <h2 className="font-display text-base font-semibold text-brand-heading">Pemakaian yang wajar</h2>
      <p>
        Akun dipakai sendiri, tidak dibagi. Mengambil isi mushaf secara otomatis dalam jumlah besar, atau memakainya di
        luar keperluan membaca, tidak diizinkan.
      </p>
      <h2 className="font-display text-base font-semibold text-brand-heading">Ketersediaan</h2>
      <p>
        Bila salinan mushaf tidak dapat disegarkan dalam waktu lama, aplikasi akan mengatakannya dengan terus terang dan
        berhenti melayani isi mushaf, bukan menampilkan salinan basi tanpa pemberitahuan.
      </p>
    </Halaman>
  );
}
