import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";

import { errorMessage, kerjaFetch } from "@/kerja/api";
import { ErrorNote, PageHeader, StateCard, useLoad, useWaTersedia } from "@/kerja/ui";

export interface Preferensi {
  waPengingat: boolean;
  waPenugasan: boolean;
}

const SAKELAR: Array<{ kunci: keyof Preferensi; medan: string; judul: string; uraian: string }> = [
  {
    kunci: "waPengingat",
    medan: "wa_pengingat",
    judul: "Pengingat tenggat lewat WhatsApp",
    uraian: "Sehari sebelum dan satu jam sebelum tenggat kartu Anda, dan pengumuman ruang yang dikirim lewat WhatsApp.",
  },
  {
    kunci: "waPenugasan",
    medan: "wa_penugasan",
    judul: "Pemberitahuan penugasan lewat WhatsApp",
    uraian: "Saat seseorang menugaskan Anda pada sebuah kartu.",
  },
];

/**
 * KERJA-IMPL-002 §8 "Preferensi saya": sakelar milik orang, bukan milik ruang (§4.2). Mematikan
 * salah satunya tidak menghentikan apa pun di dalam aplikasi — pemberitahuan di Kerja SQ tetap
 * datang seperti biasa (§14 nomor 11).
 */
export function PreferensiPage({ preview }: { preview?: Preferensi }) {
  const { state } = useLoad<Preferensi>(() => kerjaFetch<Preferensi>("/preferensi"), "preferensi", preview);
  const waTersedia = useWaTersedia();
  const [ubahan, setUbahan] = useState<Partial<Preferensi>>({});
  const [sibuk, setSibuk] = useState<keyof Preferensi | null>(null);
  const [galat, setGalat] = useState<string | null>(null);

  if (state.status === "loading") return <StateCard kind="loading" title="Memuat preferensi" />;
  if (state.status === "error") return <StateCard kind="error" title="Preferensi belum dapat dimuat" body={state.message} />;
  const nilai: Preferensi = { ...state.data, ...ubahan };

  const ubah = async (kunci: keyof Preferensi, medan: string, aktif: boolean) => {
    const sebelum = nilai[kunci];
    setUbahan((prev) => ({ ...prev, [kunci]: aktif }));
    setSibuk(kunci);
    setGalat(null);
    try {
      await kerjaFetch("/preferensi", { method: "PATCH", body: { [medan]: aktif } });
    } catch (failure) {
      // Put the switch back where it was: it never moved on the server.
      setUbahan((prev) => ({ ...prev, [kunci]: sebelum }));
      setGalat(errorMessage(failure, "Preferensi belum tersimpan."));
    } finally {
      setSibuk(null);
    }
  };

  return (
    <>
      <PageHeader icon={SlidersHorizontal} title="Preferensi saya" />
      <p className="mb-4 max-w-prose text-sm leading-6 text-muted-foreground">
        Sakelar ini hanya mengatur WhatsApp. Pemberitahuan di dalam Kerja SQ tetap datang seperti biasa, dan isi kartu tidak pernah dikirim lewat WhatsApp — hanya judul, tenggat, dan tautannya.
      </p>
      {waTersedia ? null : (
        // §7.1: say it plainly rather than let someone set a switch that changes nothing today.
        <p className="mb-4 rounded-2xl bg-muted px-4 py-3 text-sm leading-6">
          <strong className="font-semibold">WhatsApp belum aktif.</strong> Pengiriman lewat WhatsApp belum menyala, jadi sakelar ini belum mengubah apa pun. Pilihan Anda tersimpan dan akan berlaku begitu pengirimannya menyala.
        </p>
      )}
      <ErrorNote message={galat} />
      <ul className="space-y-2">
        {SAKELAR.map((item) => (
          <li key={item.kunci}>
            <label className="flex items-start gap-3 rounded-2xl border border-border/70 bg-surface-raised p-4">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4"
                checked={nilai[item.kunci]}
                disabled={sibuk !== null}
                onChange={(event) => void ubah(item.kunci, item.medan, event.target.checked)}
              />
              <span className="min-w-0">
                <span className="block font-semibold text-foreground">{item.judul}</span>
                <span className="block text-sm leading-6 text-muted-foreground">{item.uraian}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </>
  );
}
