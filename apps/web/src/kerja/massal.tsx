import { Archive, ArrowRight, Check, CircleCheck, CopyPlus, ListChecks, Tag, Users, X } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";

import { errorMessage, kerjaFetch, kerjaMassal, type JenisSelesai, type Papan, type TindakanMassal } from "@/kerja/api";
import { JENIS_SELESAI } from "@/kerja/format";
import { Avatar, Field, LabelChip, Link, primaryButton, secondaryButton } from "@/kerja/ui";

/**
 * KERJA-IMPL-002 §8, D-15 — pilih-banyak (multi-select) and the bulk action bar. Modelled on the
 * Timwok 1.0.0 task UI reviewed on 2026-12-03 (the comparator in KERJA-001 Lampiran A): a "Pilih"
 * toggle turns cards into checkboxes, a bar at the foot shows the count and the actions, and each
 * action opens a bottom-sheet (centred from sm). The server re-checks every card (§10), so a card
 * the viewer may not change is skipped and only counted — the bar reports "N diubah · M dilewati".
 *
 * On a board the bar offers the full set (tugaskan, pindahkan, beri label, tutup, arsipkan). On
 * Tugas Saya the cards span rooms and boards, so only the board-independent actions (tutup,
 * arsipkan) show — the others need one board's columns, labels or members. (DRAFT, D-15 scope.)
 *
 * §6.4: on a board the penanggung jawab also gets "Jadikan paket", which copies the chosen cards
 * into a paket tugas of the room. It sits next to the count, not among the five actions, because
 * it makes something new instead of changing the cards.
 */

// ── selection state ─────────────────────────────────────────────

export interface Pilihan {
  mode: boolean;
  masuk: () => void;
  keluar: () => void;
  ids: string[];
  ada: (id: string) => boolean;
  alih: (id: string) => void;
  kosongkan: () => void;
}

/** One place holds whether we are selecting and which cards are picked. */
export function usePilihan(): Pilihan {
  const [mode, setMode] = useState(false);
  const [set, setSet] = useState<ReadonlySet<string>>(() => new Set());
  const alih = useCallback((id: string) => {
    setSet((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const kosongkan = useCallback(() => setSet(new Set()), []);
  return {
    mode,
    masuk: () => setMode(true),
    keluar: () => { setMode(false); setSet(new Set()); },
    ids: [...set],
    ada: (id: string) => set.has(id),
    alih,
    kosongkan,
  };
}

/** The "Pilih" / "Selesai" toolbar toggle. Turns solid while selecting. */
export function PilihToggle({ mode, onToggle }: { mode: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={mode}
      className={`inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-bold ${
        mode ? "border-brand-primary bg-brand-primary-pale text-brand-primary-deep" : "border-border bg-surface-raised text-brand-primary-deep"
      }`}
    >
      <ListChecks className="h-4 w-4" aria-hidden="true" />
      {mode ? "Selesai" : "Pilih"}
    </button>
  );
}

/** A small checkbox box drawn on a card while selecting. */
export function PilihKotak({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
        checked ? "border-brand-primary bg-brand-primary text-brand-foreground" : "border-border bg-surface-raised"
      }`}
    >
      {checked ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : null}
    </span>
  );
}

// ── the bar ─────────────────────────────────────────────────────

type LembarAktif = null | "tugaskan" | "pindahkan" | "label" | "tutup" | "paket";

export interface Tautan {
  href: string;
  teks: string;
}

export function BilahMassal({
  kartu,
  papan,
  onSelesai,
  onBatal,
}: {
  kartu: string[];
  /** Present on a board → full action set; absent (Tugas Saya) → tutup + arsipkan only. */
  papan?: Papan | null;
  /** After an action changed ≥1 card: reload the list. `tautan` leads to what the action made. */
  onSelesai: (hasil: string, tautan?: Tautan) => void;
  /** Clear the selection without changing anything. */
  onBatal: () => void;
}) {
  const [lembar, setLembar] = useState<LembarAktif>(null);
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const count = kartu.length;

  const anggota = (papan?.anggota ?? []).filter((member) => member.peran !== "peninjau");

  const jalankan = useCallback(async (body: TindakanMassal) => {
    setSibuk(true);
    setGalat(null);
    try {
      const hasil = await kerjaMassal(body);
      setLembar(null);
      const ringkas = `${hasil.diubah} kartu diubah${hasil.dilewati > 0 ? ` · ${hasil.dilewati} dilewati` : ""}`;
      onSelesai(ringkas);
    } catch (failure) {
      setGalat(errorMessage(failure, "Aksi massal belum bisa dijalankan."));
    } finally {
      setSibuk(false);
    }
  }, [onSelesai]);

  const jadikanPaket = useCallback(async (nama: string) => {
    if (!papan) return;
    setSibuk(true);
    setGalat(null);
    try {
      const hasil = await kerjaFetch<{ id: string; kartu: number; dilewati: number }>(`/ruang/${papan.ruang.id}/cetakan/dari-kartu`, { method: "POST", body: { nama, kartu } });
      setLembar(null);
      onSelesai(
        `Paket tugas "${nama}" dibuat dari ${hasil.kartu} kartu${hasil.dilewati > 0 ? ` · ${hasil.dilewati} dilewati` : ""}.`,
        { href: `/ruang/${papan.ruang.id}/cetakan?cetakan=${hasil.id}`, teks: "Buka paket" },
      );
    } catch (failure) {
      setGalat(errorMessage(failure, "Paket tugas belum bisa dibuat."));
    } finally {
      setSibuk(false);
    }
  }, [kartu, onSelesai, papan]);

  if (count === 0) return null;
  // §9: making a cetakan is the penanggung jawab's, also through this door.
  const bolehPaket = papan?.ruang.peranSaya === "pj" && papan.ruang.status === "aktif";

  return (
    <>
      <div className="fixed inset-x-0 bottom-0 z-40 px-3 pb-3 pt-2 sm:px-6 lg:px-8">
        {/* Actions that run straight from the bar (Arsipkan) have no sheet to carry their error. */}
        {galat && lembar === null ? <p role="alert" className="mx-auto mb-2 max-w-3xl rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger-ink">{galat}</p> : null}
        {/* Phones: with the full board set the count takes its own row and the five actions share the
            next one, so nothing scrolls out of reach; the two-action set (Tugas Saya) stays on one row. */}
        <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-1 rounded-2xl bg-brand-primary px-2 py-2 text-brand-foreground shadow-[var(--shadow-raised)]">
          <button
            type="button"
            onClick={onBatal}
            aria-label="Batalkan pilihan"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl hover:bg-black/10 sm:h-9 sm:w-9"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="shrink-0 px-1 text-sm font-bold tabular-nums">{count} dipilih</span>
          {bolehPaket ? (
            <button
              type="button"
              onClick={() => { setGalat(null); setLembar("paket"); }}
              disabled={sibuk}
              aria-label="Jadikan paket tugas"
              className="ml-auto inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-white/40 px-2.5 text-xs font-bold hover:bg-black/10 disabled:opacity-50 sm:ml-1 sm:min-h-9"
            >
              <CopyPlus className="h-4 w-4" aria-hidden="true" />
              Jadikan paket
            </button>
          ) : null}
          <div className={`flex items-stretch gap-0.5 sm:ml-auto sm:w-auto sm:items-center ${papan ? "w-full" : "ml-auto"}`}>
            {papan ? (
              <>
                <AksiBtn icon={<Users className="h-4 w-4" />} label="Tugaskan" onClick={() => setLembar("tugaskan")} disabled={sibuk} />
                <AksiBtn icon={<ArrowRight className="h-4 w-4" />} label="Pindahkan" onClick={() => setLembar("pindahkan")} disabled={sibuk} />
                <AksiBtn icon={<Tag className="h-4 w-4" />} label="Label" onClick={() => setLembar("label")} disabled={sibuk} />
              </>
            ) : null}
            <AksiBtn icon={<CircleCheck className="h-4 w-4" />} label="Tutup" onClick={() => setLembar("tutup")} disabled={sibuk} />
            <AksiBtn icon={<Archive className="h-4 w-4" />} label="Arsipkan" onClick={() => void jalankan({ tindakan: "arsipkan", kartu })} disabled={sibuk} />
          </div>
        </div>
      </div>

      {lembar === "tugaskan" && papan ? (
        <OrangLembar
          anggota={anggota}
          count={count}
          sibuk={sibuk}
          galat={galat}
          onBatal={() => setLembar(null)}
          onJalankan={(orang) => void jalankan({ tindakan: "tugaskan", kartu, orang })}
        />
      ) : null}

      {lembar === "pindahkan" && papan ? (
        <PilihLembar
          judul={`Pindahkan ${count} kartu`}
          galat={galat}
          onBatal={() => setLembar(null)}
          pilihan={papan.kolom.map((kolom) => ({ id: kolom.id, nama: kolom.nama }))}
          sibuk={sibuk}
          onPilih={(kolomId) => void jalankan({ tindakan: "pindahkan", kartu, kolom_id: kolomId })}
        />
      ) : null}

      {lembar === "label" && papan ? (
        <LabelLembar
          label={papan.label}
          count={count}
          sibuk={sibuk}
          galat={galat}
          onBatal={() => setLembar(null)}
          onJalankan={(label) => void jalankan({ tindakan: "beri_label", kartu, label })}
        />
      ) : null}

      {lembar === "paket" && papan ? (
        <PaketLembar count={count} sibuk={sibuk} galat={galat} onBatal={() => setLembar(null)} onJalankan={(nama) => void jadikanPaket(nama)} />
      ) : null}

      {lembar === "tutup" ? (
        <TutupLembar
          count={count}
          sibuk={sibuk}
          galat={galat}
          onBatal={() => setLembar(null)}
          onJalankan={(jenis) => void jalankan({ tindakan: "tutup", kartu, jenis })}
        />
      ) : null}
    </>
  );
}

function AksiBtn({ icon, label, onClick, disabled }: { icon: ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex min-h-11 min-w-[3.25rem] flex-1 flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-xl px-0.5 py-1 text-[10px] font-bold hover:bg-black/10 min-[360px]:text-[11px] disabled:opacity-50 sm:min-h-9 sm:min-w-0 sm:flex-none sm:flex-row sm:gap-1.5 sm:px-2.5 sm:py-1.5 sm:text-xs"
    >
      {icon}
      {label}
    </button>
  );
}

// ── sheets ──────────────────────────────────────────────────────

/** Bottom-sheet on phones, centred card from sm — the SQ pattern used by ReasonDialog. */
export function Lembar({ judul, galat, onBatal, children }: { judul: string; galat: string | null; onBatal: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={judul}>
      <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-surface-raised p-5 shadow-[var(--shadow-raised)] sm:rounded-2xl">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-brand-heading">{judul}</h2>
          <button type="button" onClick={onBatal} aria-label="Tutup" className="-mr-2 inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {children}
        {galat ? <p role="alert" className="mt-3 rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger-ink">{galat}</p> : null}
      </div>
    </div>
  );
}

/** A plain one-tap choice list (used for Pindahkan). */
function PilihLembar({ judul, galat, onBatal, pilihan, onPilih, sibuk }: {
  judul: string;
  galat: string | null;
  onBatal: () => void;
  pilihan: Array<{ id: string; nama: string }>;
  onPilih: (id: string) => void;
  sibuk: boolean;
}) {
  return (
    <Lembar judul={judul} galat={galat} onBatal={onBatal}>
      <div className="flex flex-col gap-2">
        {pilihan.map((item) => (
          <button
            key={item.id}
            type="button"
            disabled={sibuk}
            onClick={() => onPilih(item.id)}
            className="w-full rounded-xl bg-muted/60 px-4 py-3 text-left text-sm font-semibold text-foreground hover:bg-brand-primary-pale hover:text-brand-primary-deep disabled:opacity-50"
          >
            {item.nama}
          </button>
        ))}
      </div>
    </Lembar>
  );
}

function TutupLembar({ count, sibuk, galat, onBatal, onJalankan }: {
  count: number;
  sibuk: boolean;
  galat: string | null;
  onBatal: () => void;
  onJalankan: (jenis: JenisSelesai) => void;
}) {
  const jenisList: JenisSelesai[] = ["tuntas", "batal", "ditunda"];
  return (
    <Lembar judul={`Tutup ${count} kartu`} galat={galat} onBatal={onBatal}>
      <p className="mb-3 text-sm text-muted-foreground">Kartu yang sudah tertutup dilewati; hanya yang masih terbuka berubah.</p>
      <div className="flex flex-col gap-2">
        {jenisList.map((jenis) => (
          <button
            key={jenis}
            type="button"
            disabled={sibuk}
            onClick={() => onJalankan(jenis)}
            className="w-full rounded-xl bg-muted/60 px-4 py-3 text-left text-sm font-semibold text-foreground hover:bg-brand-primary-pale hover:text-brand-primary-deep disabled:opacity-50"
          >
            {JENIS_SELESAI[jenis]}
          </button>
        ))}
      </div>
    </Lembar>
  );
}

function OrangLembar({ anggota, count, sibuk, galat, onBatal, onJalankan }: {
  anggota: Array<{ id: string; nama: string; aktif: boolean }>;
  count: number;
  sibuk: boolean;
  galat: string | null;
  onBatal: () => void;
  onJalankan: (orang: string[]) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (id: string) => setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  return (
    <Lembar judul={`Tugaskan ${count} kartu`} galat={galat} onBatal={onBatal}>
      <p className="mb-3 text-sm text-muted-foreground">Orang yang dipilih ditambahkan sebagai penanggung jawab; yang sudah ada tidak digandakan.</p>
      {anggota.length === 0 ? (
        <p className="rounded-xl bg-muted/60 px-4 py-3 text-sm text-muted-foreground">Belum ada anggota yang bisa ditugaskan di papan ini.</p>
      ) : (
        <ul className="flex max-h-[45vh] flex-col gap-1 overflow-y-auto">
          {anggota.map((person) => {
            const on = picked.includes(person.id);
            return (
              <li key={person.id}>
                <button
                  type="button"
                  onClick={() => toggle(person.id)}
                  aria-pressed={on}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium ${on ? "bg-brand-primary-pale text-brand-primary-deep" : "hover:bg-muted/60"}`}
                >
                  <PilihKotak checked={on} />
                  <Avatar orang={{ id: person.id, nama: person.nama, aktif: person.aktif }} />
                  <span className="min-w-0 flex-1 truncate">{person.nama}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" className={secondaryButton} onClick={onBatal} disabled={sibuk}>Batal</button>
        <button type="button" className={primaryButton} disabled={sibuk || picked.length === 0} onClick={() => onJalankan(picked)}>Tugaskan</button>
      </div>
    </Lembar>
  );
}

function LabelLembar({ label, count, sibuk, galat, onBatal, onJalankan }: {
  label: Papan["label"];
  count: number;
  sibuk: boolean;
  galat: string | null;
  onBatal: () => void;
  onJalankan: (label: string[]) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (id: string) => setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  return (
    <Lembar judul={`Beri label ke ${count} kartu`} galat={galat} onBatal={onBatal}>
      <p className="mb-3 text-sm text-muted-foreground">Label ditambahkan; label yang sudah ada pada kartu tidak digandakan.</p>
      {label.length === 0 ? (
        <p className="rounded-xl bg-muted/60 px-4 py-3 text-sm text-muted-foreground">Papan ini belum punya label.</p>
      ) : (
        <ul className="flex max-h-[45vh] flex-wrap gap-2 overflow-y-auto">
          {label.map((item) => {
            const on = picked.includes(item.id);
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => toggle(item.id)}
                  aria-pressed={on}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-1.5 py-1 ${on ? "border-brand-primary bg-brand-primary-pale" : "border-border bg-surface-raised"}`}
                >
                  <PilihKotak checked={on} />
                  <LabelChip label={item} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" className={secondaryButton} onClick={onBatal} disabled={sibuk}>Batal</button>
        <button type="button" className={primaryButton} disabled={sibuk || picked.length === 0} onClick={() => onJalankan(picked)}>Beri label</button>
      </div>
    </Lembar>
  );
}

/** §6.4: the chosen cards become a paket tugas; only its name is asked. */
function PaketLembar({ count, sibuk, galat, onBatal, onJalankan }: {
  count: number;
  sibuk: boolean;
  galat: string | null;
  onBatal: () => void;
  onJalankan: (nama: string) => void;
}) {
  const [nama, setNama] = useState("");
  return (
    <Lembar judul="Jadikan paket tugas" galat={galat} onBatal={onBatal}>
      <p className="mb-3 text-sm leading-6 text-muted-foreground">
        {count} kartu terpilih disalin menjadi paket tugas ruang ini. Judul, uraian, label, penanggung jawab, dan ceklis ikut; tenggat dihitung ulang dari kartu yang tenggatnya paling awal. Lampiran dan komentar tidak ikut, dan kartu aslinya tidak berubah.
      </p>
      <form onSubmit={(event) => { event.preventDefault(); if (nama.trim() !== "" && !sibuk) onJalankan(nama.trim()); }}>
        <Field label="Nama paket">
          <input className="sq-admin-input" maxLength={120} value={nama} onChange={(event) => setNama(event.target.value)} placeholder="Misalnya: Persiapan ujian semester" />
        </Field>
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className={secondaryButton} onClick={onBatal} disabled={sibuk}>Batal</button>
          <button type="submit" className={primaryButton} disabled={sibuk || nama.trim() === ""}>Buat paket</button>
        </div>
      </form>
    </Lembar>
  );
}

/** A short success line the pages show after an action, with an optional link to what it made. */
export function FlashNote({ message, tautan }: { message: string | null; tautan?: Tautan }) {
  if (!message) return null;
  return (
    <p role="status" className="mb-3 rounded-xl bg-success-soft px-3 py-2 text-sm font-medium text-success-ink">
      {message}
      {tautan ? <> <Link href={tautan.href} className="font-bold underline">{tautan.teks}</Link></> : null}
    </p>
  );
}
