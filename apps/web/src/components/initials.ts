/** Initials for an avatar: first and last word of a name. Used by every app's account menu. */
export function initials(nama: string): string {
  const words = nama.replace(/[^\p{L}\s]/gu, "").trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "?") + (words.length > 1 ? words[words.length - 1]![0] : "")).toUpperCase();
}
