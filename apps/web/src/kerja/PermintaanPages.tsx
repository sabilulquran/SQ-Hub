import { ArrowLeft, DoorOpen, Inbox, Paperclip, Send } from "lucide-react";
import { useState, type FormEvent } from "react";

import {
  kerjaFetch, kerjaUpload, permintaanLampiranUrl,
  type IsianPintu, type Permintaan, type PermintaanRingkas, type PintuTerbuka, type StatusPengaju,
} from "@/kerja/api";
import { formatTanggal } from "@/kerja/format";
import { ErrorNote, Field, Link, PageHeader, Panel, primaryButton, secondaryButton, StateCard, useLoad } from "@/kerja/ui";

/**
 * KERJA-IMPL-003 §11: the three screens a requester sees. Nothing here renders a room, a board,
 * a column or a person id, because the server never sends one — these screens read exactly the
 * §6.1 shape and have no other source.
 */

const STATUS: Record<StatusPengaju, { label: string; kelas: string }> = {
  diajukan: { label: "Diajukan", kelas: "bg-muted text-muted-foreground" },
  diterima: { label: "Diterima", kelas: "bg-cat-task-soft text-cat-task" },
  dikerjakan: { label: "Sedang dikerjakan", kelas: "bg-cat-task-soft text-cat-task" },
  // Owner decision 14 December 2026 (D-13): a state of its own, because "selesai" would say a
  // postponed request is finished and "diterima" leaves the requester waiting for news.
  ditunda: { label: "Ditunda", kelas: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200" },
  selesai: { label: "Selesai", kelas: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" },
};

function StatusChip({ status }: { status: StatusPengaju }) {
  const tone = STATUS[status];
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-medium ${tone.kelas}`}>{tone.label}</span>;
}

// ---------------------------------------------------------------- Ajukan permintaan

export function AjukanPage({ preview }: { preview?: { pintu: PintuTerbuka[] } }) {
  const { state } = useLoad(() => (preview ? Promise.resolve(preview) : kerjaFetch<{ pintu: PintuTerbuka[] }>("/permintaan/pintu")), "pintu", preview);
  const [dipilih, setDipilih] = useState<PintuTerbuka | null>(null);

  if (state.status !== "ready") return <Muat state={state} />;
  const pintu = state.data.pintu;
  if (dipilih) return <FormulirPintu pintu={dipilih} onBatal={() => setDipilih(null)} />;

  const perRuang = new Map<string, PintuTerbuka[]>();
  for (const door of pintu) perRuang.set(door.ruangNama, [...(perRuang.get(door.ruangNama) ?? []), door]);

  return (
    <>
      <PageHeader icon={DoorOpen} title="Ajukan permintaan" eyebrow="Kerja SQ">
        <p className="mt-1 text-sm text-muted-foreground">Kirim permintaan ke unit lain. Anda akan bisa mengikuti perjalanannya di Permintaan saya.</p>
      </PageHeader>
      {pintu.length === 0 ? (
        <Panel>
          <p className="text-sm text-muted-foreground">Belum ada unit yang membuka permintaan. Kalau Anda perlu sesuatu dari unit lain, hubungi mereka seperti biasa dulu.</p>
        </Panel>
      ) : (
        <div className="flex flex-col gap-6">
          {[...perRuang.entries()].map(([ruang, pintuRuang]) => (
            <section key={ruang}>
              <h2 className="mb-2 text-sm font-semibold text-brand-heading">{ruang}</h2>
              <ul className="grid gap-3 sm:grid-cols-2">
                {pintuRuang.map((door) => (
                  <li key={door.id}>
                    <button
                      type="button"
                      onClick={() => setDipilih(door)}
                      className="w-full rounded-xl border border-border bg-surface-raised p-4 text-left transition hover:border-cat-task focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cat-task"
                    >
                      <span className="block font-medium text-brand-heading">{door.nama}</span>
                      {door.isian.length > 0 ? (
                        <span className="mt-1 block text-xs text-muted-foreground">{door.isian.length} isian</span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}

function FormulirPintu({ pintu, onBatal }: { pintu: PintuTerbuka; onBatal: () => void }) {
  const [judul, setJudul] = useState("");
  const [uraian, setUraian] = useState(teksDari(pintu.uraianBaku));
  const [dimintaPada, setDimintaPada] = useState("");
  const [isian, setIsian] = useState<Record<string, string | string[]>>({});
  const [berkas, setBerkas] = useState<File[]>([]);
  const [galat, setGalat] = useState<string | null>(null);
  const [kirim, setKirim] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setGalat(null);
    setKirim(true);
    try {
      const body = { judul, uraian: `<p>${escapeHtml(uraian)}</p>`, dimintaPada: dimintaPada || null, isian };
      const hasil = await kerjaFetch<{ id: string }>(`/permintaan/pintu/${pintu.id}`, { method: "POST", body });
      // Attachments go after the card exists: there is nothing to hang them on before that, and
      // a failed upload must not cost the request itself.
      for (const file of berkas) await kerjaUpload(`/permintaan/${hasil.id}/lampiran`, file);
      window.location.assign(`/permintaan/${hasil.id}`);
    } catch (error) {
      setGalat(error instanceof Error ? error.message : "Permintaan gagal dikirim.");
      setKirim(false);
    }
  }

  return (
    <>
      <PageHeader icon={DoorOpen} title={pintu.nama} eyebrow={pintu.ruangNama} />
      <Panel>
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <Field label="Judul permintaan">
            <input className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm" value={judul} onChange={(event) => setJudul(event.target.value)} maxLength={200} required />
          </Field>
          <Field label="Keterangan">
            <textarea className="min-h-32 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm" value={uraian} onChange={(event) => setUraian(event.target.value)} />
          </Field>
          <Field label="Diminta selesai (boleh dikosongkan)">
            <input type="date" className="rounded-lg border border-border bg-surface px-3 py-2 text-sm" value={dimintaPada} onChange={(event) => setDimintaPada(event.target.value)} />
          </Field>
          {pintu.isian.map((field) => (
            <IsianInput key={field.id} isian={field} nilai={isian[field.id]} onChange={(nilai) => setIsian((prev) => ({ ...prev, [field.id]: nilai }))} />
          ))}
          <Field label="Lampiran (boleh dikosongkan)">
            <input type="file" multiple className="text-sm" onChange={(event) => setBerkas([...(event.target.files ?? [])])} />
          </Field>
          <ErrorNote message={galat} />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primaryButton} disabled={kirim}>
              <Send className="h-4 w-4" aria-hidden="true" />
              {kirim ? "Mengirim…" : "Kirim permintaan"}
            </button>
            <button type="button" className={secondaryButton} onClick={onBatal}>Pilih pintu lain</button>
          </div>
        </form>
      </Panel>
    </>
  );
}

function IsianInput({ isian, nilai, onChange }: { isian: IsianPintu; nilai: string | string[] | undefined; onChange: (nilai: string | string[]) => void }) {
  const label = isian.wajib ? `${isian.nama} (wajib)` : isian.nama;
  const kelas = "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm";
  if (isian.jenis === "pilihan_ganda") {
    const dipilih = Array.isArray(nilai) ? nilai : [];
    return (
      <Field label={label}>
        <div className="flex flex-col gap-1.5">
          {(isian.pilihan ?? []).map((pilihan) => (
            <label key={pilihan} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={dipilih.includes(pilihan)}
                onChange={(event) => onChange(event.target.checked ? [...dipilih, pilihan] : dipilih.filter((item) => item !== pilihan))}
              />
              {pilihan}
            </label>
          ))}
        </div>
      </Field>
    );
  }
  if (isian.jenis === "pilihan") {
    return (
      <Field label={label}>
        <select className={kelas} value={typeof nilai === "string" ? nilai : ""} onChange={(event) => onChange(event.target.value)} required={isian.wajib}>
          <option value="">Pilih…</option>
          {(isian.pilihan ?? []).map((pilihan) => <option key={pilihan} value={pilihan}>{pilihan}</option>)}
        </select>
      </Field>
    );
  }
  const type = isian.jenis === "tanggal" ? "date" : isian.jenis === "angka" || isian.jenis === "uang" ? "number" : "text";
  return (
    <Field label={isian.jenis === "uang" ? `${label} — rupiah` : label}>
      <input type={type} className={kelas} value={typeof nilai === "string" ? nilai : ""} onChange={(event) => onChange(event.target.value)} required={isian.wajib} />
    </Field>
  );
}

// ---------------------------------------------------------------- Permintaan saya

export function PermintaanListPage({ preview }: { preview?: { permintaan: PermintaanRingkas[] } }) {
  const { state } = useLoad(() => (preview ? Promise.resolve(preview) : kerjaFetch<{ permintaan: PermintaanRingkas[] }>("/permintaan")), "permintaan", preview);
  if (state.status !== "ready") return <Muat state={state} />;
  const items = state.data.permintaan;
  return (
    <>
      <PageHeader
        icon={Inbox}
        title="Permintaan saya"
        eyebrow="Kerja SQ"
        actions={<Link href="/ajukan" className={primaryButton}>Ajukan permintaan</Link>}
      />
      {items.length === 0 ? (
        <Panel><p className="text-sm text-muted-foreground">Anda belum mengirim permintaan ke unit lain.</p></Panel>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li key={item.id}>
              <Link href={`/permintaan/${item.id}`} className="flex items-start justify-between gap-3 rounded-xl border border-border bg-surface-raised p-4 transition hover:border-cat-task">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-brand-heading">{item.judul}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{item.pintu.ruangNama} · {item.pintu.nama}</span>
                </span>
                <StatusChip status={item.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Satu permintaan

export function PermintaanPage({ kartuId, preview }: { kartuId: string; preview?: Permintaan }) {
  const { state, reload } = useLoad(() => (preview ? Promise.resolve(preview) : kerjaFetch<Permintaan>(`/permintaan/${kartuId}`)), kartuId, preview);
  const [isi, setIsi] = useState("");
  const [galat, setGalat] = useState<string | null>(null);

  if (state.status !== "ready") return <Muat state={state} />;
  const data = state.data;
  const terkunci = data.selesai !== null || data.diarsipkan;

  async function kirimKomentar(event: FormEvent) {
    event.preventDefault();
    setGalat(null);
    try {
      await kerjaFetch(`/permintaan/${kartuId}/komentar`, { method: "POST", body: { isi: `<p>${escapeHtml(isi)}</p>` } });
      setIsi("");
      await reload();
    } catch (error) {
      setGalat(error instanceof Error ? error.message : "Komentar gagal dikirim.");
    }
  }

  async function batalkan() {
    setGalat(null);
    try {
      await kerjaFetch(`/permintaan/${kartuId}/batal`, { method: "POST" });
      await reload();
    } catch (error) {
      setGalat(error instanceof Error ? error.message : "Permintaan gagal dibatalkan.");
    }
  }

  return (
    <>
      <Link href="/permintaan" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Permintaan saya
      </Link>
      <PageHeader icon={Inbox} title={data.judul} eyebrow={`${data.pintu.ruangNama} · ${data.pintu.nama}`} actions={<StatusChip status={data.status} />} />

      <div className="flex flex-col gap-4">
        {data.selesai ? (
          <Panel>
            <h2 className="mb-1 text-sm font-semibold text-brand-heading">
              {data.selesai.jenis === "batal" ? "Permintaan ditolak" : data.selesai.jenis === "ditunda" ? "Permintaan ditunda" : "Permintaan selesai"}
            </h2>
            {data.selesai.alasan ? <p className="text-sm text-foreground">{data.selesai.alasan}</p> : null}
            {data.selesai.pada ? <p className="mt-1 text-xs text-muted-foreground">{formatTanggal(data.selesai.pada)}</p> : null}
          </Panel>
        ) : null}

        <Panel>
          <dl className="grid gap-3 sm:grid-cols-2">
            {/* diminta_pada is a date column: asking for a time would invent 07.00 from the UTC shift. */}
            {data.dimintaPada ? <Keterangan label="Diminta selesai" nilai={formatTanggal(data.dimintaPada, false)} /> : null}
            {data.penanggungJawab.length > 0 ? (
              <Keterangan label="Ditangani" nilai={data.penanggungJawab.map((person) => person.nama).join(", ")} />
            ) : null}
            {data.isian.map((field) => (
              <Keterangan key={field.nama} label={field.nama} nilai={Array.isArray(field.nilai) ? field.nilai.join(", ") : field.nilai ?? "—"} />
            ))}
          </dl>
          {data.uraian ? <div className="mt-4 text-sm text-foreground [&_p]:mb-2" dangerouslySetInnerHTML={{ __html: data.uraian }} /> : null}
        </Panel>

        {data.lampiran.length > 0 ? (
          <Panel>
            <h2 className="mb-2 text-sm font-semibold text-brand-heading">Lampiran</h2>
            <ul className="flex flex-col gap-1.5">
              {data.lampiran.map((file) => (
                <li key={file.id} className="flex items-center gap-2 text-sm">
                  <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <a className="truncate underline underline-offset-2" href={permintaanLampiranUrl(file.id, true)}>{file.nama}</a>
                  {file.milikSaya ? <span className="shrink-0 text-xs text-muted-foreground">dari Anda</span> : null}
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}

        <Panel>
          <h2 className="mb-2 text-sm font-semibold text-brand-heading">Percakapan</h2>
          {data.komentar.length === 0 ? (
            <p className="text-sm text-muted-foreground">Belum ada percakapan.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {data.komentar.map((comment) => (
                <li key={comment.id} className={comment.indukId ? "ml-6" : ""}>
                  <p className="text-xs text-muted-foreground">{comment.penulisNama} · {formatTanggal(comment.dibuatPada)}</p>
                  <div className="mt-0.5 text-sm text-foreground [&_p]:mb-1" dangerouslySetInnerHTML={{ __html: comment.isi }} />
                </li>
              ))}
            </ul>
          )}
          {terkunci ? null : (
            <form className="mt-4 flex flex-col gap-2" onSubmit={kirimKomentar}>
              <textarea
                className="min-h-20 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
                placeholder="Tulis pesan untuk unit yang menangani…"
                value={isi}
                onChange={(event) => setIsi(event.target.value)}
                required
              />
              <div><button type="submit" className={primaryButton}>Kirim</button></div>
            </form>
          )}
        </Panel>

        <ErrorNote message={galat} />
        {data.bolehBatal ? (
          <div>
            <button type="button" className={secondaryButton} onClick={batalkan}>Batalkan permintaan</button>
            <p className="mt-1 text-xs text-muted-foreground">Selama belum mulai ditangani, Anda masih bisa menariknya kembali.</p>
          </div>
        ) : null}
      </div>
    </>
  );
}

/** The two states every page here shares, so each one says the same thing on a bad day. */
function Muat({ state }: { state: { status: "loading" } | { status: "error"; message: string } }) {
  return state.status === "loading"
    ? <StateCard kind="loading" title="Memuat" />
    : <StateCard kind="error" title="Belum dapat dimuat" body={state.message} />;
}

function Keterangan({ label, nilai }: { label: string; nilai: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm text-foreground">{nilai}</dd>
    </div>
  );
}

/** The server sanitises again; this only keeps the composer from sending markup by accident. */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char] ?? char);
}

function teksDari(html: string): string {
  return html.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}
