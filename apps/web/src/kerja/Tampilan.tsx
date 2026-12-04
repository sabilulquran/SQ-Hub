import { ArrowDown, ArrowUp, Bookmark, BookmarkPlus, Settings2, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { DetailDialog } from "@/components/DetailDialog";
import { errorMessage, kerjaFetch, type DaftarTampilan, type Penyaring, type Tampilan } from "@/kerja/api";
import { popupParam } from "@/kerja/popup";
import { samaPenyaring } from "@/kerja/format";
import { dangerButton, ErrorNote, Field, primaryButton, secondaryButton } from "@/kerja/ui";

const simpan = popupParam("simpan-tampilan");
const kelola = popupParam("kelola-tampilan");

/**
 * KERJA-IMPL-002 §8, §21 (D-16): the saved-view bar above Tugas Saya and above a board.
 *
 * A tampilan is the person's own named filter. The bar shows what they saved, in their order;
 * pressing one puts its filter on the screen. Saving and managing open as pop-ups (`?simpan-tampilan=1`,
 * `?kelola-tampilan=1`), so the list underneath never moves (sq-core-app-shell.md).
 *
 * The filter itself lives in the page that owns the screen; this bar only reads it and gives it
 * back. A tampilan whose filter no longer resolves (`tersedia: false`) stays on the bar, marked,
 * and can be saved again over the filter on screen or deleted.
 */
export function BilahTampilan({ basis, penyaring, onPakai, preview }: {
  /** "" for Tugas Saya, or a room id. */
  basis: string;
  /** The filter on screen now, exactly as it would be stored. */
  penyaring: Penyaring;
  onPakai: (penyaring: Penyaring) => void;
  preview?: DaftarTampilan;
}) {
  const path = basis ? `/ruang/${basis}/tampilan` : "/tampilan";
  const [daftar, setDaftar] = useState<DaftarTampilan | null>(preview ?? null);
  const [galat, setGalat] = useState<string | null>(null);
  const simpanTerbuka = simpan.useOpen() !== null;
  const kelolaTerbuka = kelola.useOpen() !== null;

  const muat = useCallback(async () => {
    setDaftar(await kerjaFetch<DaftarTampilan>(path));
  }, [path]);

  useEffect(() => {
    if (preview) return;
    let alive = true;
    // The bar is an extra on a screen that works without it: a failure leaves it out silently.
    void kerjaFetch<DaftarTampilan>(path).then((data) => { if (alive) setDaftar(data); }).catch(() => undefined);
    return () => { alive = false; };
  }, [path, preview]);

  const aktif = useMemo(() => daftar?.items.find((item) => item.tersedia && samaPenyaring(item.penyaring, penyaring))?.id ?? null, [daftar, penyaring]);
  const items = daftar?.items ?? [];
  const penuh = daftar !== null && items.length >= daftar.batas;

  if (daftar === null) return null;

  return (
    <div className="mb-3">
      <div className="flex flex-wrap items-center gap-2">
        {items.length > 0 ? <Bookmark className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
        <ul className="flex flex-wrap items-center gap-2" aria-label="Tampilan tersimpan">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-pressed={item.id === aktif}
                className={`min-h-9 rounded-full px-3 py-1.5 text-sm font-semibold ${item.id === aktif
                  ? "bg-brand-primary-pale text-brand-primary-deep"
                  : "border border-border bg-surface-raised text-muted-foreground hover:bg-muted"}`}
                onClick={() => onPakai(item.penyaring)}
              >
                {item.nama}
                {item.tersedia ? null : <span className="ml-1 text-xs font-normal">(perlu diperbarui)</span>}
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className={`${secondaryButton} min-h-9`} onClick={() => simpan.open("1")} disabled={penuh}>
          <BookmarkPlus className="h-4 w-4" aria-hidden="true" />Simpan tampilan
        </button>
        {items.length > 0 ? (
          <button type="button" className={`${secondaryButton} min-h-9`} onClick={() => kelola.open("1")}>
            <Settings2 className="h-4 w-4" aria-hidden="true" />Atur
          </button>
        ) : null}
      </div>
      {penuh ? <p className="mt-2 text-sm text-muted-foreground">Sudah ada {daftar.batas} tampilan di sini. Hapus salah satu lewat Atur untuk menyimpan yang baru.</p> : null}
      <ErrorNote message={galat} />

      {simpanTerbuka ? (
        <SimpanDialog
          path={path}
          penyaring={penyaring}
          tersimpan={items}
          onSelesai={() => { simpan.close(); void muat().catch((failure: unknown) => setGalat(errorMessage(failure))); }}
        />
      ) : null}
      {kelolaTerbuka && items.length > 0 ? (
        <KelolaDialog path={path} items={items} onUbah={setDaftar} onTutup={() => kelola.close()} />
      ) : null}
    </div>
  );
}

/** §21.1: names what is on screen now, or saves it over a tampilan that is already there. */
function SimpanDialog({ path, penyaring, tersimpan, onSelesai }: {
  path: string;
  penyaring: Penyaring;
  tersimpan: Tampilan[];
  onSelesai: () => void;
}) {
  const [nama, setNama] = useState("");
  const [ganti, setGanti] = useState("");
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const target = tersimpan.find((item) => item.id === ganti);

  const kirim = async () => {
    setSibuk(true);
    setGalat(null);
    try {
      if (target) await kerjaFetch(`/tampilan/${target.id}`, { method: "PATCH", body: { penyaring } });
      else await kerjaFetch(path, { method: "POST", body: { nama, penyaring } });
      onSelesai();
    } catch (failure) {
      setGalat(errorMessage(failure, "Tampilan belum dapat disimpan."));
      setSibuk(false);
    }
  };

  return (
    <DetailDialog title="Simpan tampilan" description="Penyaring yang sedang dipakai di layar ini disimpan dengan nama. Isinya selalu kartu terbaru, bukan hasil hari ini." onClose={onSelesai}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => { event.preventDefault(); void kirim(); }}
      >
        <Field label="Nama tampilan">
          <input
            className="sq-admin-input"
            value={nama}
            maxLength={60}
            disabled={Boolean(target)}
            onChange={(event) => setNama(event.target.value)}
            placeholder="Misalnya: Tugas pekan ini"
          />
        </Field>
        {tersimpan.length > 0 ? (
          <Field label="Atau perbarui tampilan yang sudah ada" helper="Namanya tetap; penyaringnya diganti dengan yang di layar.">
            <select className="sq-admin-input" value={ganti} onChange={(event) => setGanti(event.target.value)}>
              <option value="">Simpan sebagai tampilan baru</option>
              {tersimpan.map((item) => <option key={item.id} value={item.id}>{item.nama}</option>)}
            </select>
          </Field>
        ) : null}
        <ErrorNote message={galat} />
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryButton} onClick={onSelesai} disabled={sibuk}>Batal</button>
          <button type="submit" className={primaryButton} disabled={sibuk || (!target && nama.trim() === "")}>{sibuk ? "Menyimpan" : "Simpan"}</button>
        </div>
      </form>
    </DetailDialog>
  );
}

/** §21.3: rename, reorder and delete, all with buttons so a keyboard reaches everything. */
function KelolaDialog({ path, items, onUbah, onTutup }: {
  path: string;
  items: Tampilan[];
  onUbah: (daftar: DaftarTampilan) => void;
  onTutup: () => void;
}) {
  const [sibuk, setSibuk] = useState<string | null>(null);
  const [galat, setGalat] = useState<string | null>(null);
  const [ubah, setUbah] = useState<{ id: string; nama: string } | null>(null);

  const jalankan = async (kunci: string, run: () => Promise<unknown>) => {
    setSibuk(kunci);
    setGalat(null);
    try {
      await run();
      onUbah(await kerjaFetch<DaftarTampilan>(path));
    } catch (failure) {
      setGalat(errorMessage(failure, "Perubahan belum tersimpan."));
    } finally {
      setSibuk(null);
    }
  };

  const pindah = (indeks: number, arah: -1 | 1) => {
    const ids = items.map((item) => item.id);
    const lain = indeks + arah;
    const a = ids[indeks];
    const b = ids[lain];
    if (a === undefined || b === undefined) return;
    ids[indeks] = b;
    ids[lain] = a;
    void jalankan(`urut-${a}`, () => kerjaFetch(`${path}/urutan`, { method: "PUT", body: { ids } }));
  };

  return (
    <DetailDialog title="Atur tampilan tersimpan" description="Urutan, nama, dan penghapusan. Tampilan ini milik Anda sendiri; rekan seruang tidak melihatnya." onClose={onTutup}>
      <ErrorNote message={galat} />
      <ul className="flex flex-col gap-2">
        {items.map((item, indeks) => (
          <li key={item.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface-raised px-3 py-2">
            {ubah?.id === item.id ? (
              <form
                className="flex w-full flex-wrap items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const nama = ubah.nama;
                  void jalankan(`nama-${item.id}`, () => kerjaFetch(`/tampilan/${item.id}`, { method: "PATCH", body: { nama } }).then(() => setUbah(null)));
                }}
              >
                <input
                  className="sq-admin-input w-full sm:flex-1"
                  aria-label={`Nama tampilan ${item.nama}`}
                  value={ubah.nama}
                  maxLength={60}
                  autoFocus
                  onChange={(event) => setUbah({ id: item.id, nama: event.target.value })}
                />
                <button type="submit" className={`${secondaryButton} min-h-9`} disabled={sibuk !== null || ubah.nama.trim() === ""}>Simpan nama</button>
                <button type="button" className={`${secondaryButton} min-h-9`} onClick={() => setUbah(null)} disabled={sibuk !== null}><X className="h-4 w-4" aria-hidden="true" />Batal</button>
              </form>
            ) : (
              <>
                <span className="flex-1 text-sm font-semibold">
                  {item.nama}
                  {item.tersedia ? null : <span className="ml-2 text-xs font-normal text-muted-foreground">Penyaringnya sudah tidak ada; simpan ulang dari layar.</span>}
                </span>
                <button type="button" className={`${secondaryButton} min-h-9`} aria-label={`Naikkan ${item.nama}`} onClick={() => pindah(indeks, -1)} disabled={indeks === 0 || sibuk !== null}><ArrowUp className="h-4 w-4" aria-hidden="true" /></button>
                <button type="button" className={`${secondaryButton} min-h-9`} aria-label={`Turunkan ${item.nama}`} onClick={() => pindah(indeks, 1)} disabled={indeks === items.length - 1 || sibuk !== null}><ArrowDown className="h-4 w-4" aria-hidden="true" /></button>
                <button type="button" className={`${secondaryButton} min-h-9`} onClick={() => setUbah({ id: item.id, nama: item.nama })} disabled={sibuk !== null}>Ubah nama</button>
                <button
                  type="button"
                  className={`${dangerButton} min-h-9`}
                  aria-label={`Hapus ${item.nama}`}
                  onClick={() => void jalankan(`hapus-${item.id}`, () => kerjaFetch(`/tampilan/${item.id}`, { method: "DELETE" }))}
                  disabled={sibuk !== null}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />Hapus
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-4 flex justify-end">
        <button type="button" className={primaryButton} onClick={onTutup}>Selesai</button>
      </div>
    </DetailDialog>
  );
}
