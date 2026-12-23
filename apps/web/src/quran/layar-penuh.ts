import { useCallback, useEffect, useRef, useState } from "react";

/** How long the controls stay up once shown, and on the way in, when there is a hint to read. */
const LAMA_TAMPAK_MS = 3000;
const LAMA_PETUNJUK_MS = 5000;

/** Two taps this close in time and place are one double tap. */
export const JEDA_KETUK_MS = 300;
const JARAK_KETUK_PX = 40;

export type Ketukan = { x: number; y: number; saat: number };

/** Counted here rather than left to `dblclick`, which Safari on an iPhone does not send for taps. */
export function ketukGanda(sebelum: Ketukan | null, kini: Ketukan): boolean {
  return (
    !!sebelum &&
    kini.saat - sebelum.saat <= JEDA_KETUK_MS &&
    Math.hypot(kini.x - sebelum.x, kini.y - sebelum.y) <= JARAK_KETUK_PX
  );
}

/**
 * Full screen for the mushaf (QURAN-IMPL-001 §8.4).
 *
 * `penuh` is the reader's choice and lives here, not in the browser: Safari on an iPhone has no
 * full-screen API for a page at all, and a browser may refuse the request. The mushaf then still
 * drops its header, toolbar and footer, which is most of the gain. Where the API exists it is
 * asked too, and leaving it any way the browser offers (Esc, the back gesture) leaves `penuh`.
 *
 * The controls come up on the way in and after that only on a double tap (`alih`), never because a
 * page was turned: a reader turning pages does not want a bar over the text each time.
 */
export function useLayarPenuh() {
  const [penuh, setPenuh] = useState(false);
  const [tampak, setTampak] = useState(true);
  const [petunjuk, setPetunjuk] = useState(false);
  const jam = useRef<number | undefined>(undefined);

  /** Show the controls, and hide them again once nothing has happened for a while. */
  const tunjuk = useCallback((lama = LAMA_TAMPAK_MS) => {
    setTampak(true);
    window.clearTimeout(jam.current);
    jam.current = window.setTimeout(() => setTampak(false), lama);
  }, []);

  const sembunyi = useCallback(() => {
    window.clearTimeout(jam.current);
    setTampak(false);
  }, []);

  const alih = useCallback(() => {
    if (tampak) return sembunyi();
    setPetunjuk(false);
    tunjuk();
  }, [tampak, sembunyi, tunjuk]);

  useEffect(() => {
    const ikuti = () => {
      if (!document.fullscreenElement) setPenuh(false);
    };
    document.addEventListener("fullscreenchange", ikuti);
    return () => {
      document.removeEventListener("fullscreenchange", ikuti);
      window.clearTimeout(jam.current);
    };
  }, []);

  const masuk = useCallback(() => {
    setPenuh(true);
    setPetunjuk(true);
    tunjuk(LAMA_PETUNJUK_MS);
    void document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => undefined);
  }, [tunjuk]);

  const keluar = useCallback(() => {
    setPenuh(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, []);

  return { penuh, tampak, petunjuk, tunjuk, sembunyi, alih, masuk, keluar };
}
