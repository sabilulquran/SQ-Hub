import { HandHeart } from "lucide-react";
import { useState } from "react";

import { errorMessage, kerjaFetch, type Apresiasi, type JenisApresiasi } from "@/kerja/api";
import { teksPemberi } from "@/kerja/format";
import { useViewerId } from "@/kerja/ui";

/**
 * KERJA-IMPL-002 §8, §20: apresiasi on a card, a comment, an attachment or a pengumuman. The server
 * says whether this viewer may give (`bisaSaya`) and decides who receives it; the button only names
 * the object. Pressing again takes it back.
 *
 * Nothing is drawn when there is nothing to show and nothing to do: a peninjau, or the author of
 * the object, on something nobody has appreciated yet. `ringkas` is the icon-and-count form for a
 * row that has no room for words.
 */
export function TombolApresiasi({ jenis, id, nilai: awal, untuk, ringkas = false }: {
  jenis: JenisApresiasi;
  id: string;
  /** Absent from a list or an API that does not carry apresiasi. */
  nilai: Apresiasi | undefined;
  /** Who receives it, for the button's accessible name. */
  untuk?: string;
  ringkas?: boolean;
}) {
  const sayaId = useViewerId();
  // What the server answered last, kept only while the parent still shows the value it replaced.
  const [ganti, setGanti] = useState<{ dasar: Apresiasi; kini: Apresiasi } | null>(null);
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  if (!awal) return null;
  const nilai = ganti && ganti.dasar === awal ? ganti.kini : awal;
  if (!nilai.bisaSaya && nilai.jumlah === 0) return null;

  const dari = teksPemberi(nilai, sayaId);
  const tekan = async () => {
    // Not `disabled`: a disabled button drops keyboard focus in the middle of the press.
    if (sibuk) return;
    setSibuk(true);
    setGalat(null);
    try {
      const kini = await kerjaFetch<Apresiasi>(`/apresiasi/${jenis}/${id}`, { method: nilai.olehSaya ? "DELETE" : "PUT" });
      setGanti({ dasar: awal, kini });
    } catch (failure) {
      setGalat(errorMessage(failure, "Apresiasi belum bisa disimpan."));
    } finally {
      setSibuk(false);
    }
  };
  const nama = nilai.olehSaya ? "Tarik apresiasi Anda" : untuk ? `Beri apresiasi untuk ${untuk}` : "Beri apresiasi";

  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      {nilai.bisaSaya ? (
        <button
          type="button"
          aria-pressed={nilai.olehSaya}
          aria-label={nama}
          title={ringkas ? nama : undefined}
          aria-busy={sibuk}
          onClick={() => void tekan()}
          className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors ${nilai.olehSaya ? "bg-brand-primary-pale text-brand-primary-deep" : "text-brand-primary-deep hover:bg-muted"}`}
        >
          <HandHeart className="h-4 w-4" aria-hidden="true" />
          {ringkas ? null : <span>Apresiasi</span>}
          {nilai.jumlah > 0 ? <span className="tabular-nums">{nilai.jumlah}</span> : null}
        </button>
      ) : (
        <span className="inline-flex min-h-9 shrink-0 items-center gap-1.5 px-2 text-xs font-semibold text-muted-foreground">
          <HandHeart className="h-4 w-4" aria-hidden="true" />
          <span className="tabular-nums">{nilai.jumlah}</span>
          <span className="sr-only">apresiasi</span>
        </span>
      )}
      {dari ? <span className={ringkas ? "sr-only" : "text-xs font-normal text-muted-foreground"}>dari {dari}</span> : null}
      {galat ? <span role="alert" className="text-xs font-normal text-destructive">{galat}</span> : null}
    </span>
  );
}
