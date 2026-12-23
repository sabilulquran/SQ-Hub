import { useCallback, useEffect, useRef, useState } from "react";

/** How long the controls stay up after the last movement. */
const LAMA_TAMPAK_MS = 3000;

/**
 * Full screen for the mushaf (QURAN-IMPL-001 §8.4).
 *
 * `penuh` is the reader's choice and lives here, not in the browser: Safari on an iPhone has no
 * full-screen API for a page at all, and a browser may refuse the request. The mushaf then still
 * drops its header, toolbar and footer, which is most of the gain. Where the API exists it is
 * asked too, and leaving it any way the browser offers (Esc, the back gesture) leaves `penuh`.
 */
export function useLayarPenuh() {
  const [penuh, setPenuh] = useState(false);
  const [tampak, setTampak] = useState(true);
  const jam = useRef<number | undefined>(undefined);

  /** Show the controls, and hide them again once nothing has happened for a while. */
  const tunjuk = useCallback(() => {
    setTampak(true);
    window.clearTimeout(jam.current);
    jam.current = window.setTimeout(() => setTampak(false), LAMA_TAMPAK_MS);
  }, []);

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
    tunjuk();
    void document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => undefined);
  }, [tunjuk]);

  const keluar = useCallback(() => {
    setPenuh(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, []);

  return { penuh, tampak, tunjuk, masuk, keluar };
}
