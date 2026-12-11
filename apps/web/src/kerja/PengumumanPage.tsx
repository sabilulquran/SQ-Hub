import { ArrowLeft, Eye, Megaphone, Plus } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { DetailDialog } from "@/components/DetailDialog";
import { TombolApresiasi } from "@/kerja/Apresiasi";
import { errorMessage, kerjaFetch, type DaftarPengumuman, type PembacaPengumuman, type Pengumuman, type RuangDetail } from "@/kerja/api";
import { Composer, RichText } from "@/kerja/Composer";
import { formatTanggal, PERAN } from "@/kerja/format";
import { FlashNote } from "@/kerja/massal";
import { popupParam } from "@/kerja/popup";
import { Avatar, ErrorNote, Link, PageHeader, primaryButton, secondaryButton, StateCard, useLoad, useWaTersedia, type Loaded } from "@/kerja/ui";

const tulis = popupParam("tulis");
const pembaca = popupParam("dibaca");

/**
 * KERJA-IMPL-002 §8, §19: a room's pengumuman, newest first. Every role of the room reads; only
 * the penanggung jawab of a room that is not archived writes (§9). Writing and the list of readers
 * open as pop-ups (`?tulis=1`, `?dibaca=<id>`), so the list never moves.
 *
 * What the screen shows is marked read for the viewer (§19.2): the ids go to the server once both
 * the room and the list have loaded, and never for an archived room, which is frozen.
 */
export function PengumumanPage({ ruangId, preview }: { ruangId: string; preview?: { ruang: RuangDetail; daftar: DaftarPengumuman } }) {
  const ruang = useLoad<RuangDetail>(() => kerjaFetch<RuangDetail>(`/ruang/${ruangId}`), ruangId, preview?.ruang);
  const [daftar, setDaftar] = useState<Loaded<DaftarPengumuman>>(preview ? { status: "ready", data: preview.daftar } : { status: "loading" });
  // What was unread when it reached the screen keeps its "Baru" mark while the screen stays open.
  const [baru, setBaru] = useState<Set<string>>(() => new Set(preview?.daftar.items.filter((item) => !item.dibacaSaya).map((item) => item.id)));
  const terkirim = useRef(new Set<string>());
  const [memuatLagi, setMemuatLagi] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const tulisTerbuka = tulis.useOpen() !== null;
  const pembacaId = pembaca.useOpen();

  const muat = useCallback(async (sebelum?: string) => {
    const page = await kerjaFetch<DaftarPengumuman>(`/ruang/${ruangId}/pengumuman${sebelum ? `?sebelum=${sebelum}` : ""}`);
    setDaftar((state) => (sebelum && state.status === "ready" ? { status: "ready", data: { ...page, items: [...state.data.items, ...page.items] } } : { status: "ready", data: page }));
  }, [ruangId]);

  useEffect(() => {
    if (preview) return;
    let alive = true;
    muat().catch((failure: unknown) => {
      if (!alive) return;
      const code = (failure as { code?: string }).code;
      setDaftar({ status: "error", message: errorMessage(failure, "Gagal memuat."), ...(code ? { code } : {}) });
    });
    return () => { alive = false; };
  }, [muat, preview]);

  const aktif = ruang.state.status === "ready" ? ruang.state.data.status === "aktif" : null;
  useEffect(() => {
    if (preview || aktif !== true || daftar.status !== "ready") return;
    const ids = daftar.data.items.filter((item) => !item.dibacaSaya && !terkirim.current.has(item.id)).map((item) => item.id);
    if (ids.length === 0) return;
    for (const id of ids) terkirim.current.add(id);
    setBaru((before) => new Set([...before, ...ids]));
    // A marker that fails is simply sent again the next time the screen opens.
    void kerjaFetch("/pengumuman/terbaca", { method: "POST", body: { ids } })
      .then(() => setDaftar((state) => (state.status === "ready"
        ? { status: "ready", data: { ...state.data, items: state.data.items.map((item) => (ids.includes(item.id) ? { ...item, dibacaSaya: true, dibaca: item.dibaca + 1 } : item)) } }
        : state)))
      .catch(() => undefined);
  }, [aktif, daftar, preview]);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 6000);
    return () => window.clearTimeout(timer);
  }, [flash]);

  if (ruang.state.status === "loading" || daftar.status === "loading") return <StateCard kind="loading" title="Memuat pengumuman" />;
  if (ruang.state.status === "error" || daftar.status === "error") {
    const failed = ruang.state.status === "error" ? ruang.state : daftar.status === "error" ? daftar : null;
    const hilang = failed?.code === "tidak_ditemukan";
    return <StateCard kind="error" title={hilang ? "Ruang tidak ditemukan" : "Pengumuman belum dapat dimuat"} body={hilang ? "Ruang ini tidak ada atau Anda bukan anggotanya." : failed?.message ?? ""} />;
  }
  const room = ruang.state.data;
  const data = daftar.data;
  const bolehTulis = data.peranSaya === "pj" && room.status === "aktif";
  const papanPertama = room.papan[0];

  const lagi = async () => {
    if (!data.berikutnya) return;
    setMemuatLagi(true);
    setGalat(null);
    try {
      await muat(data.berikutnya);
    } catch (failure) {
      setGalat(errorMessage(failure, "Pengumuman yang lebih lama belum dapat dimuat."));
    } finally {
      setMemuatLagi(false);
    }
  };

  const tombolTulis = bolehTulis ? (
    <button type="button" className={`${primaryButton} col-span-2`} onClick={() => tulis.open("1")}><Plus className="h-4 w-4" aria-hidden="true" />Tulis pengumuman</button>
  ) : undefined;

  return (
    <>
      <PageHeader
        eyebrow={<Link href={papanPertama ? `/papan/${papanPertama.id}` : "/ruang"} className="inline-flex items-center gap-1 hover:underline"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />{room.nama}</Link>}
        icon={Megaphone}
        title="Pengumuman"
        actions={tombolTulis}
      >
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Kabar untuk seluruh anggota ruang ini. Ditulis oleh penanggung jawab ruang.</p>
      </PageHeader>
      <FlashNote message={flash} />
      {room.status !== "aktif" ? <p className="mb-3 rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">Ruang ini diarsipkan. Pengumumannya tetap bisa dibaca, tetapi tidak ada yang bisa ditambahkan.</p> : null}

      {data.items.length === 0 ? (
        <StateCard
          kind="empty"
          title="Belum ada pengumuman"
          body={bolehTulis
            ? "Tulis kabar yang perlu diketahui seluruh anggota ruang, misalnya jadwal rapat atau perubahan tenggat. Anda bisa melihat siapa saja yang sudah membacanya."
            : "Penanggung jawab ruang menulis pengumuman di sini."}
          action={bolehTulis ? <button type="button" className={primaryButton} onClick={() => tulis.open("1")}><Plus className="h-4 w-4" aria-hidden="true" />Tulis pengumuman</button> : undefined}
        />
      ) : (
        <ul className="mx-auto flex max-w-3xl flex-col gap-3">
          {data.items.map((item) => <Butir key={item.id} item={item} anggota={data.anggota} baru={baru.has(item.id)} />)}
        </ul>
      )}
      {data.berikutnya ? (
        <div className="mx-auto mt-4 max-w-3xl">
          <ErrorNote message={galat} />
          <button type="button" className={`${secondaryButton} mt-2 w-full`} onClick={() => void lagi()} disabled={memuatLagi}>{memuatLagi ? "Memuat" : "Muat yang lebih lama"}</button>
        </div>
      ) : null}

      {tulisTerbuka && bolehTulis ? <TulisDialog ruang={room} onTerbit={() => { setFlash("Pengumuman diterbitkan."); void muat().catch(() => undefined); }} /> : null}
      {pembacaId ? <PembacaDialog key={pembacaId} pengumumanId={pembacaId} /> : null}
    </>
  );
}

function Butir({ item, anggota, baru }: { item: Pengumuman; anggota: number; baru: boolean }) {
  return (
    <li>
      <article className="rounded-2xl border border-border/70 bg-surface-raised p-4" aria-label={`Pengumuman dari ${item.penulis.nama}, ${formatTanggal(item.dibuatPada)}`}>
        <header className="flex items-center gap-2.5">
          <Avatar orang={item.penulis} size="md" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-foreground">{item.penulis.nama}</p>
            <p className="text-xs text-muted-foreground">{formatTanggal(item.dibuatPada)}</p>
          </div>
          {baru ? <span className="shrink-0 rounded-md bg-brand-primary-pale px-1.5 py-0.5 text-xs font-bold text-brand-primary-deep">Baru</span> : null}
        </header>
        <div className="mt-3 break-words"><RichText html={item.isi} /></div>
        <div className="-ml-2 mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
          <button
            type="button"
            onClick={() => pembaca.open(item.id)}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-brand-primary-deep hover:bg-muted"
          >
            <Eye className="h-4 w-4" aria-hidden="true" />
            Dibaca {Math.min(item.dibaca, anggota)} dari {anggota}
          </button>
          <TombolApresiasi jenis="pengumuman" id={item.id} nilai={item.apresiasi} untuk={item.penulis.nama} />
        </div>
      </article>
    </li>
  );
}

/** §19.1: nothing is published until "Terbitkan pengumuman", and a published one cannot be changed. */
function TulisDialog({ ruang, onTerbit }: { ruang: RuangDetail; onTerbit: () => void }) {
  const draf = useRef("");
  const waTersedia = useWaTersedia();
  const [adaTeks, setAdaTeks] = useState(false);
  // §7.2: off unless the writer asks for it, because WhatsApp reaches people outside the app.
  const [kirimWa, setKirimWa] = useState(false);
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);

  const tutup = () => {
    if (sibuk) return;
    if (adaTeks && !window.confirm("Pengumuman ini belum diterbitkan. Tutup dan buang tulisannya?")) return;
    tulis.close();
  };
  const terbitkan = async () => {
    setSibuk(true);
    setGalat(null);
    try {
      await kerjaFetch(`/ruang/${ruang.id}/pengumuman`, { method: "POST", body: { isi: draf.current, kirim_wa: kirimWa } });
      tulis.close();
      onTerbit();
    } catch (failure) {
      setGalat(errorMessage(failure, "Pengumuman belum bisa diterbitkan."));
    } finally {
      setSibuk(false);
    }
  };

  return (
    <DetailDialog title="Tulis pengumuman" description={`Untuk ${ruang.anggota.length} anggota ${ruang.nama}`} onClose={tutup}>
      <Composer
        members={ruang.anggota}
        label="Isi pengumuman"
        placeholder="Tulis kabar untuk seluruh anggota ruang"
        autoFocus
        onChange={(html, text) => { draf.current = html; setAdaTeks(text.trim().length > 0); }}
      />
      {waTersedia ? (
        <label className="mt-3 flex items-start gap-2 rounded-xl bg-muted p-3 text-sm">
          <input type="checkbox" className="mt-0.5" checked={kirimWa} onChange={(event) => setKirimWa(event.target.checked)} />
          <span>
            Kirim juga lewat WhatsApp
            <span className="block text-xs leading-5 text-muted-foreground">Yang terkirim hanya nama ruang, baris pertama pengumuman, dan tautannya. Anggota yang mematikan WhatsApp di Preferensi tetap membacanya di sini.</span>
          </span>
        </label>
      ) : null}
      <p className="mt-3 text-xs leading-5 text-muted-foreground">Pengumuman yang sudah diterbitkan tidak bisa disunting atau dihapus. Bila ada yang keliru, tulis pengumuman baru sebagai ralat.</p>
      <ErrorNote message={galat} />
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" className={secondaryButton} onClick={tutup} disabled={sibuk}>Batal</button>
        <button type="button" className={primaryButton} onClick={() => void terbitkan()} disabled={!adaTeks || sibuk}>Terbitkan pengumuman</button>
      </div>
    </DetailDialog>
  );
}

/** §19.2: who of the room's members has read one pengumuman, and who has not. */
export function PembacaDialog({ pengumumanId, preview }: { pengumumanId: string; preview?: PembacaPengumuman }) {
  const { state } = useLoad<PembacaPengumuman>(() => kerjaFetch<PembacaPengumuman>(`/pengumuman/${pengumumanId}/terbaca`), pengumumanId, preview);
  const judul = state.status === "ready" ? `Dibaca ${state.data.sudah.length} dari ${state.data.sudah.length + state.data.belum.length}` : "Pembaca pengumuman";
  return (
    <DetailDialog title={judul} description="Anggota ruang saat ini" onClose={pembaca.close}>
      {state.status === "loading" ? <StateCard kind="loading" title="Memuat pembaca" /> : null}
      {state.status === "error" ? (
        <StateCard kind="error" title={state.code === "tidak_ditemukan" ? "Pengumuman tidak ditemukan" : "Pembaca belum dapat dimuat"} body={state.code === "tidak_ditemukan" ? "Pengumuman ini tidak ada atau berada di ruang yang tidak Anda ikuti." : state.message} />
      ) : null}
      {state.status === "ready" ? (
        <div className="flex flex-col gap-6">
          <section aria-label="Sudah membaca">
            <h3 className="mb-2 flex items-baseline gap-2 text-sm font-semibold text-brand-heading">Sudah membaca<span className="text-xs font-normal tabular-nums text-muted-foreground">{state.data.sudah.length}</span></h3>
            {state.data.sudah.length === 0 ? <p className="text-sm text-muted-foreground">Belum ada yang membaca.</p> : (
              <ul className="divide-y divide-border/70">
                {state.data.sudah.map((orang) => (
                  <li key={orang.id} className="flex items-center gap-2.5 py-2">
                    <Avatar orang={orang} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{orang.nama}</p>
                      <p className="text-xs text-muted-foreground">{PERAN[orang.peran]}</p>
                    </div>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatTanggal(orang.pada)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-label="Belum membaca">
            <h3 className="mb-2 flex items-baseline gap-2 text-sm font-semibold text-brand-heading">Belum membaca<span className="text-xs font-normal tabular-nums text-muted-foreground">{state.data.belum.length}</span></h3>
            {state.data.belum.length === 0 ? <p className="text-sm text-muted-foreground">Semua anggota ruang sudah membaca.</p> : (
              <ul className="divide-y divide-border/70">
                {state.data.belum.map((orang) => (
                  <li key={orang.id} className="flex items-center gap-2.5 py-2">
                    <Avatar orang={orang} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{orang.nama}</p>
                      <p className="text-xs text-muted-foreground">{PERAN[orang.peran]}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </DetailDialog>
  );
}
