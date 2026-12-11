import { ArrowDown, ArrowUp, Bookmark, BookmarkPlus, ChevronDown, Settings2, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DetailDialog } from "@/components/DetailDialog";
import { useDismiss } from "@/components/useDismiss";
import { errorMessage, kerjaFetch, type DaftarTampilan, type Penyaring, type Tampilan } from "@/kerja/api";
import { popupParam } from "@/kerja/popup";
import { samaPenyaring } from "@/kerja/format";
import { dangerButton, ErrorNote, Field, primaryButton, secondaryButton } from "@/kerja/ui";

const simpan = popupParam("simpan-tampilan");
const kelola = popupParam("kelola-tampilan");

/**
 * KERJA-IMPL-002 §8, §21 (D-16): the saved-view picker on Tugas Saya and on a board.
 *
 * A tampilan is the person's own named filter. The picker names the one on screen, if any, and
 * opens the rest; choosing one puts its filter on the screen. Saving and managing open as pop-ups
 * (`?simpan-tampilan=1`, `?kelola-tampilan=1`), so the list underneath never moves
 * (sq-core-app-shell.md).
 *
 * KERJA-DESIGN-001 L4: this was a row of chips above the list, which wrapped onto three lines on
 * a phone and pushed the work down the screen. One button holds the same thing and sits in the
 * head, beside the Papan / Kalender switch.
 *
 * The filter itself lives in the page that owns the screen; this picker only reads it and gives it
 * back. A tampilan whose filter no longer resolves (`tersedia: false`) stays in the list, marked,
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
  const [buka, setBuka] = useState(false);
  const rootRef = useRef<HTMLDetailsElement>(null);
  const triggerRef = useRef<HTMLElement>(null);
  const tutup = useCallback(() => setBuka(false), []);
  useDismiss(buka, tutup, rootRef, triggerRef);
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

  const aktifNama = items.find((item) => item.id === aktif)?.nama;

  // A native disclosure, not a hand-built menu: the list stays in the document whether it is open
  // or shut, so a screen reader and the tests both see it, and Space/Enter work without handlers.
  return (
    <details className="relative" ref={rootRef} open={buka} onToggle={(event) => setBuka(event.currentTarget.open)}>
      <summary ref={triggerRef} className={`${secondaryButton} min-h-9 max-w-56 list-none [&::-webkit-details-marker]:hidden`}>
        <Bookmark className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">{aktifNama ?? "Tampilan"}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${buka ? "rotate-180" : ""}`} aria-hidden="true" />
      </summary>
      <div className="absolute left-0 z-40 mt-1 w-72 rounded-2xl border border-border bg-surface-raised p-1.5 shadow-[var(--shadow-raised)]">
        <ul aria-label="Tampilan tersimpan">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-pressed={item.id === aktif}
                className={`flex min-h-10 w-full items-center gap-2 rounded-xl px-3 text-left text-sm ${item.id === aktif ? "bg-brand-primary-pale font-bold text-brand-primary-deep" : "font-semibold text-foreground hover:bg-muted"}`}
                onClick={() => { setBuka(false); onPakai(item.penyaring); }}
              >
                <span className="min-w-0 flex-1 truncate">{item.nama}</span>
                {item.tersedia ? null : <span className="shrink-0 text-xs font-normal text-muted-foreground">(perlu diperbarui)</span>}
              </button>
            </li>
          ))}
        </ul>
        {items.length > 0 ? <div className="my-1 h-px bg-border/70" aria-hidden="true" /> : null}
        <button type="button" className="flex min-h-10 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-50" onClick={() => { setBuka(false); simpan.open("1"); }} disabled={penuh}>
          <BookmarkPlus className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />Simpan tampilan
        </button>
        {items.length > 0 ? (
          <button type="button" className="flex min-h-10 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-semibold text-foreground hover:bg-muted" onClick={() => { setBuka(false); kelola.open("1"); }}>
            <Settings2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />Atur
          </button>
        ) : null}
        {penuh ? <p className="px-3 py-2 text-xs text-muted-foreground">Sudah ada {daftar.batas} tampilan di sini. Hapus salah satu lewat Atur untuk menyimpan yang baru.</p> : null}
      </div>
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
    </details>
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
