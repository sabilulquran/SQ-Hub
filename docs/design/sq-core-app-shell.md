# SQ Suite app shell

**Status:** ACCEPTED by the Product Owner on 2026-10-16. Every application in SQ Suite follows it (the SQ Hub platform's own pages, HCIS, Aset SQ, and future applications).

**Terms (ADR-0014, 2026-11-16):** "SQ Core" was the earlier name for the ecosystem now called SQ Suite; this file keeps its name `sq-core-app-shell.md` because file names do not change. In the rules below "SQ Hub" keeps its meaning: the launcher row and links labelled "SQ Hub" lead to the landing page and launcher at `hub.sabilulquran.or.id`, and "SQ Hub" in the migration tables means the SQ Hub platform's own web pages (the landing page, Akun SQ, Admin SQ). The launcher row reads the same in every application: title "SQ Hub", subtitle "Beranda semua aplikasi Anda". The shared top bar of ADR-0014 D5 is the target this shell grows into.

**Part of:** [SQ Suite design system, direction C](sq-core-design-system-c.md), which covers colour, type, logo and components. This document covers the **shell**: where account, app switching, the way back to SQ Hub, and admin areas live.

**Mockup:** "SQ Core Design System Mockup", artboards 5a–5e (private design canvas; the canvas keeps its original title).

## Why

After the direction C rollout (2026-10-16) the apps shared colours but not structure:

- Aset SQ put a profile card and Keluar at the bottom of its sidebar, covering the last menu items, and had no way back to SQ Hub.
- HCIS showed the account twice, once at the top right and once as a card at the bottom left.
- HCIS reached its admin area through a "Administrasi HCIS" link next to the avatar, and returned from it through a different control in a different place.

## Anatomy (desktop, 1024 px and wider)

```
┌───────────────────────────────────────────────────────────────────────┐
│ [1 Logo app] [2 Ruang pegawai | Administrasi]      [3 🔔] [4 ⋮⋮⋮] [5 Akun ▾] │  header 64 px
├──────────────┬────────────────────────────────────────────────────────┤
│ 6 Sidebar    │ Breadcrumb                                             │
│   navigation │ Page title                                             │
│   only       │ Page content                                           │
└──────────────┴────────────────────────────────────────────────────────┘
```

| # | Element | Rule |
| --- | --- | --- |
| 1 | **App logo** | Star mark, app name, and gold wordmark (`BrandLockup`). Links to the app's home. |
| 2 | **Space switcher** ("Pindah ruang") | Segmented control directly right of the logo: `Ruang pegawai` / `Administrasi`. Shown only to users with admin rights in that app, and only in apps that have an admin area. It is **the only** way into and out of admin. The selected segment shows where you are. |
| 3 | **Notifications** | Bell icon button with a dot for unread items. Scoped to this app. |
| 4 | **App launcher** | 3×3 dot icon. The panel lists **SQ Hub first** ("Beranda semua aplikasi Anda"), then the user's apps as a 3-column icon grid in their category colours, with the current app marked. It is the same in every app, so the way back to SQ Hub never disappears. |
| 5 | **Account menu** | Avatar + name + role, opening a menu with: identity block (name, masked NIP, unit, role badges), **Akun SQ** (profile, security, sessions; opens SQ Hub `/account`), **Tampilan** (Terang · Gelap · Sistem), **Bantuan**, then **Keluar** (danger tone, separated). This is the **only** place for account, role and sign-out. |
| 6 | **Sidebar** | 248 px, below the header, scrolls independently. **Navigation only:** grouped links with small uppercase group labels, category dots, counts as badges. No profile card, Keluar button, app description or info boxes. |

### Launcher list (HUB-IMPL-022)

- The list comes from SQ Hub: the same rows as Hub's own launcher (active application + active Application Access grant, ordered by name), without SQ Hub itself. Apps fetch it on their backend through `POST /internal/v1/application-access/launcher` with their existing machine client and pass it to the browser on a same-origin route. The browser never calls SQ Hub across origins and no cookie is shared across subdomains.
- Outside SQ Hub, the SQ Hub row links to `https://hub.sabilulquran.or.id` and "Lihat semua aplikasi" to `https://hub.sabilulquran.or.id/apps`. The current app's tile is marked "Di sini" and is shown even when the list is unavailable, empty or leaves it out.
- Icons and category colours per application key are listed in [HUB-IMPL-022 §6](../specs/HUB-IMPL-022-shared-app-launcher-list.md#6-key--icon-and-category-colour); apps copy that table.
- Kirim SQ follows this from HUB-IMPL-022. Since 11 December 2026 it also follows the rest of this document: header order, the account menu as the only place for account, theme and sign-out, the 248 px sidebar and the phone bottom bar.

Fixed order on the right of the header: **Notifications → Launcher → Account**. Apps may add a search field to the left of notifications. They must not add other controls there.

### Admin area

- Uses the same shell, logo, header and launcher. Only the sidebar contents and the selected segment change.
- The breadcrumb starts with "Administrasi".
- The account menu shows the admin role badge (for example "Administrator HCIS").
- Do not add "Kembali ke ruang pegawai" links in pages or the sidebar; the switcher is the way back.

### Apps without an admin area

Aset SQ and SQ Hub's ordinary users get the same header without the switcher (artboard 5e). Platform administration in SQ Hub follows the admin-area rules and uses the switcher once its Admin Center is reached from the Hub shell.

## Wajib untuk aplikasi baru

Tiga hal di bawah ini berlaku untuk **setiap** aplikasi web SQ Suite, termasuk aplikasi yang baru
dibuat dan aplikasi di repositori lain (Kesiswaan SQ, HCIS). Keduanya diperiksa otomatis di
repositori SQ-Hub oleh `apps/web/src/app-shell.test.ts`; repositori lain menyimpan pemeriksaan
serupa miliknya sendiri. Daftar periksa pembuatan aplikasi baru:
[`docs/development/daftar-periksa-aplikasi-baru.md`](../development/daftar-periksa-aplikasi-baru.md).

1. **Peluncur (`AppLauncher`) dan menu akun (`AccountMenu`) ada di baris kanan header**, berurutan
   Notifikasi → Peluncur → Menu akun. Aplikasi tidak membuat menu akun sendiri dan tidak menaruh
   tombol Keluar di tempat lain.
2. **Keduanya tampil di semua keadaan layar, bukan hanya saat sesi sah**: saat memuat ("Memeriksa
   akses …"), saat akses ditolak, dan saat aplikasi gagal dibuka. Peluncur tidak bergantung pada
   hasil pemeriksaan akses sama sekali. Menu akun boleh absen hanya bila benar-benar tidak ada
   sesi (belum masuk).

3. **Navigasi: sidebar di desktop, bilah bawah di ponsel** (keputusan owner 22 Desember 2026).
   Sidebar 248 px yang menyempit jadi rel ikon 56 px antara 768 dan 1023 px, dan bilah mengambang
   di bawah 768 px dengan **paling banyak lima slot**, yang kelima "Lainnya" membuka lembar berisi
   sisanya. Komponen bersamanya ada di `apps/web/src/components/ShellNav.tsx`
   (`ShellSidebar`, `ShellBottomNav`), yang menerima tujuannya sebagai props.

Owner menetapkan nomor 3 setelah melihat Portal Organ: "kalau bisa ini jadi syarat untuk semua
aplikasi biar ngga kaya website biasa". Sebuah aplikasi yang tujuannya hanya dicapai lewat tautan
di dalam halaman terbaca seperti situs biasa, bukan seperti aplikasi — dan di ponsel, tanpa bilah
bawah, tujuan yang tidak sedang terbuka praktis tidak ada.

**Urutan sidebar dan urutan bilah bawah boleh berbeda, dan sering memang harus.** Sidebar dibaca
sambil diam, jadi urutannya logis. Bilah bawah dijangkau ibu jari dan hanya punya lima slot, jadi
yang paling sering dipakai — dan yang meminta pengguna berbuat sesuatu — naik ke depan.

**Bilah bawah tidak boleh menutupi isi terakhir halaman.** Ia mengambang di atas halaman, jadi
`<main>` diberi ruang bawah tambahan di ponsel (`pb-32 md:pb-12` pada rangka yang ada).

### Yang dikecualikan dari nomor 3

Dua hal, dan keduanya ditulis namanya di `app-shell.test.ts` beserta alasannya:

- **Portal publik tanpa sesi**, seperti halaman depan Kesiswaan SQ dan portal kandidat Karir SQ.
  Pengunjungnya bukan pegawai dan tidak punya tujuan untuk dinavigasi; sidebar di sana hanya
  mengambil ruang.
- **Layar yang memang tunggal**, seperti halaman masuk, halaman cek kartu, dan pembaca mushaf
  Al-Qur'an. Isinya *adalah* halamannya. Memberi Al-Qur'an sidebar 248 px berarti mengambil
  seperempat layar dari mushafnya untuk dua tautan; tautannya cukup di header.

Pengecualian adalah keputusan, bukan kemudahan. Yang tidak boleh adalah melewatinya diam-diam.

**Layar tolak menyebut akun yang sedang dipakai** — nama tampilan, dan username bila ada — lalu
cara pindah akun (keluar lewat menu akun, masuk lagi). Jangan menampilkan NIP atau NIK di sana.
Alasannya nyata: pada 18 Desember 2026 pemilik membuka Kerja dan mengira akunnya ditolak keliru,
padahal sesi Kerja yang terbentuk milik akun lain yang memang tidak punya akses — dua akun hidup
berdampingan di satu peramban (cookie SSO milik yang satu, cookie sesi aplikasi milik yang lain).
Penolakannya benar; yang salah adalah layar yang tidak pernah menyebut akun mana yang ditolak dan
tidak menyediakan jalan keluar darinya.

Supaya identitas itu tersedia walau akses ditolak, setiap aplikasi menyediakan satu rute
`GET /api/<aplikasi>/sesi` yang hanya membaca cookie sesi — tanpa pemeriksaan Application Access —
dan menjawab `{ displayName, username }` saja. 401 bila tidak ada sesi.

Bila sebuah layar memang sah tanpa peluncur dan menu akun (misalnya halaman depan publik tanpa
sesi, atau portal lain dengan jenis akun yang berbeda), tulis pengecualiannya secara eksplisit
beserta alasannya di dalam uji itu, jangan dilewati diam-diam.

## Phones (below 768 px)

| Element | Rule |
| --- | --- |
| Header | 56 px: compact logo, notifications, launcher, avatar. No switcher in the header. |
| Bottom navigation | Floating rounded bar with at most 5 destinations. The last one is **Lainnya**. Wajib sejak 22 Des 2026; lihat "Wajib untuk aplikasi baru" nomor 3. |
| Lainnya sheet | Bottom sheet: **Pindah ruang** at the top (when allowed), then every remaining menu item. |
| Account | Tapping the avatar opens the account menu as a bottom sheet with the same items as desktop. |
| Admin on phones | Switching to Administrasi swaps the bottom navigation to admin destinations (for example Ringkasan, Pegawai, Kehadiran, Cuti, Lainnya). |

Between 768 and 1023 px the sidebar collapses to an icon rail (56 px) with labels in tooltips. The header stays as on desktop.

## Detail views open as a pop-up

**Owner decision 2026-11-13.** Opening the detail of one item (a card, a row, a person, a request, an application) or a form to edit it **never changes the page layout**. The list or board behind stays exactly where it was; the detail appears on top of it.

| Width | Form |
| --- | --- |
| 768 px and wider | Centred dialog over a dimmed backdrop. Width up to 720 px (up to 960 px for wide content such as tables), height up to 90 % of the window, with its own scroll. |
| Below 768 px | Full-screen sheet with a close button in its header; short content may use a bottom sheet instead. |

Behaviour:

- `role="dialog"` with `aria-modal="true"` and a label from the dialog's title.
- Focus moves into the dialog on open and returns to the element that opened it on close.
- Escape, the close button and a click on the backdrop close it. The page behind does not scroll while it is open.
- The open item is in the URL (for example `?kartu=<id>`), so a link opens the same dialog and the browser's Back closes it.
- A dialog does not open a second dialog on top of itself for the same purpose. Confirmations inside it (for example "Alasan") may stack once.

Still allowed in place: editing a single field inline, dropdown menus and popovers, and short confirmations (which are dialogs already).

## Not allowed

- A side panel or inline expansion that squeezes, shifts or reflows the page to show an item's detail or edit form (use the pop-up above).
- Profile cards, avatars or Keluar buttons inside the sidebar.
- Info or explanation boxes in the sidebar.
- Admin entry or exit controls anywhere except the space switcher.
- An app without the launcher, which is the way back to SQ Hub.
- A launcher or an account menu that disappears while access is being checked or after it is
  refused ("Wajib untuk aplikasi baru" above).
- A refusal screen that does not say which account was refused.
- A second, app-specific account menu.

## States and accessibility

- The switcher is a real tab list (`role="tablist"`). Both segments are links to the space's home, so they work without JavaScript and in new tabs.
- Launcher and account menu are menus that close on Escape and on outside click, and return focus to their button.
- All header controls are at least 40 × 40 px. Phone touch targets are at least 44 px.
- Dark mode uses the same structure with direction C dark tokens.

## Rollout

| App | Change |
| --- | --- |
| SQ Hub | Add the sidebar; keep the header. Show the account menu items above. The switcher appears for platform administrators once Admin Center uses this shell. |
| HCIS | Remove the sidebar profile card and the header "Administrasi HCIS" link. Add the switcher. Make employee and admin shells one shell with two sidebars. |
| Aset SQ | Remove the sidebar profile card, Keluar button and "Aset SQ" info box. Add the header with notifications, launcher and account menu. |

### Detail views as pop-ups

| App | Screen | Status |
| --- | --- | --- |
| SQ Hub | Kerja card (`?kartu=<id>`) | Follows the rule. |
| SQ Hub | Admin Center: Registry aplikasi (`?aplikasi=<key>`, `?aplikasi=baru`), Akses aplikasi, Peran HCIS, Pegawai masuk & keluar and Admin Platform (`?orang=<username>`), Organ Yayasan member (`?anggota=<id>`) | Follows the rule since 2026-11-13. The URL carries the Akun SQ username, never the raw OIDC subject. Still in place by design: the "Tambah anggota" column on Organ Yayasan (a create form beside the list, not an item's detail). |

Each app ships this as one PR referencing this document, with light and dark screenshots of desktop, the admin area (where present), and 390 px with the Lainnya sheet open.
