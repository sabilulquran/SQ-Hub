# SQ Suite design system — direction C

**Terms (ADR-0014, 2026-11-16):** "SQ Core" was the earlier name for the ecosystem now called SQ Suite. This file keeps its name `sq-core-design-system-c.md`, and the mockup keeps its original title. Where this document lists "SQ Hub" beside HCIS and Aset SQ as a surface, it means the SQ Hub platform's own web pages (the landing page and launcher, Akun SQ, Admin SQ).

**Status:** ACCEPTED by the Product Owner on 2026-10-16 for Akun SQ, SQ Hub, HCIS, and Aset SQ. This document records the visual decisions. Rollout happens per surface, starting with the Akun SQ login.

**Source:** owner-reviewed mockup "SQ Core Design System Mockup" (private design canvas, 2026-10-16). It covers the foundation, components, login, and the desktop and mobile shell, each in light and dark.

Mulai dari [cek antarmuka](#cek-antarmuka), lalu gunakan [shell aplikasi](sq-core-app-shell.md) dan [satu langkah per layar](sq-step-flow.md) untuk pola rinci.

## Cek antarmuka

1. **Rancang.** Di spesifikasi, catat pengguna, tugas utama, dan rute, termasuk detail, pengaturan, dialog, dan langkah formulir. Pakai pola SQ yang tersedia dan jelaskan bila perlu pola baru. Uji satu alur utuh di HP dan desktop sebelum mengulang polanya di halaman lain.
2. **Bangun.** Beri tiap layar satu aksi utama yang mudah ditemukan. Gunakan teks, badge, dan ikon yang membantu tugas pengguna. Untuk menu yang bertumpuk atau terpotong di HP, pakai pemilih bagian yang menampilkan semua tujuan sesuai hak akses.
3. **Uji sebelum merge.** Cocokkan inventaris aplikasi baru dengan router dan uji rute terdampak pada 320, sekitar 390, dan 1440 px memakai data sintetis. Coba aksi utama, tautan langsung, dan Kembali. Cek fokus keyboard, label, luapan, serta kondisi kosong, memuat, dan galat. Jika ada paginasi, tekan Berikutnya dan cek rentang serta isi tabel. Catat rute, ukuran layar, kondisi data, hasil, dan alasan pengecualian di PR. Lampirkan bukti browser.

Diadaptasi dari [Unslop oleh Damir Sokolovsky](https://heydamir.design/unslop), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Decisions

- **Direction C, multi-accent.** Teal stays the primary brand and action colour. Each service category has its own accent for icons, labels, and markers only.
- **Dark mode** is supported everywhere. It follows the device setting, and apps may offer Light, Dark, or Follow system.
- **Typeface:** Inter for all text. It ships with each surface: the login theme bundles `resources/fonts/inter-latin-wght.woff2` (SIL OFL 1.1). Do not rely on a system font. Do not let PatternFly's Red Hat faces reach titles.
- **Logo:**
  - The full foundation logo ("Islamic Tahfizh School Sabilul Qur'an") appears on sign-in, landing pages, and print. Use `logo-white.png` on dark backgrounds.
  - Inside apps, use the eight-point star mark with the app name in heavy dark sans and "SABILUL QUR'AN" in condensed gold, echoing the original wordmark.
  - The app name in the lockup drops "SQ", because the gold wordmark below already says Sabilul Qur'an (Product Owner, 2026-10-16): **Hub**, **Aset**, **Karir**, **HCIS**. The full product name ("SQ Hub", "Aset SQ", "Karir SQ") stays in page titles, the app launcher, documents, and the lockup's accessible label. "Akun SQ" is the account name, not an app lockup, and keeps its wording.
- **Shape:** 12 px radius for controls, 16 px for cards, 24 px for sign-in panels. Controls are 44 px high, or 48 px on phones.
- **Wording:** user-facing text says "Akun SQ" (never "SQ Identity") and "kata sandi" (never "password").

## Colour roles

| Role | Light | Dark |
| --- | --- | --- |
| Background | `#F7F7F5` | `#0F1418` |
| Surface | `#FFFFFF` | `#161D22` |
| Line | `#E2E4E2` | `#2A343B` |
| Text | `#161E25` | `#E8EDEF` |
| Muted text | `#5B6873` | `#9AA7B0` |
| Primary (buttons, links, active nav) | `#0B7A79`, white text | `#2BB3B1`, `#04201F` text |
| Category: attendance | `#0B7A79` on `#DDF3F2` | `#6FD3CF` on `#12393A` |
| Category: leave | `#2563A8` on `#DCE8F7` | `#8DB8EE` on `#16283F` |
| Category: pay | `#8A6300` on `#FBEFC9` | `#F0CD5E` on `#3A2F0F` |
| Category: assets and services | `#6D4AB8` on `#EAE3F7` | `#BBA6EE` on `#2A2142` |
| Category: tasks | `#C2531F` on `#FDEEE6` | `#E5763F` on `#2A1A12` |
| Success | `#1E7A4C` on `#E6F4EC` | `#7FD3A3` on `#12301F` |
| Warning | `#B26A00` on `#FFF3D6` | `#F2C766` on `#3A2C0B` |
| Danger | `#C0362C` on `#FCEBEA` | `#E0574C` on `#3D1716` |
| Info | `#1F5F99` on `#E8F1FA` | `#8DB8EE` on `#142A40` |

## Rules for category colours

1. Action buttons are always the primary teal, in every app.
2. Category colours are used only for icons, labels, and markers of a service type.
3. Use one category colour per card.
4. Status colours (success, warning, danger, info) are separate and never stand in for a category.
