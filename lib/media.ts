// Small helpers for a self-hosted player. No network, no host allowlist —
// the browser plays whatever source you point it at.

export function isHlsUrl(url: string): boolean {
  return /\.m3u8(\?|#|$)/i.test(url);
}

/** A human time code. Shows hours only when the clip is long enough to need them. */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** A readable title guessed from a URL's filename, used when you don't type one. */
export function guessTitle(url: string): string {
  try {
    const u = new URL(url);
    const last = u.pathname.split("/").filter(Boolean).pop() || u.hostname;
    const name = decodeURIComponent(last).replace(
      /\.(mp4|m3u8|webm|mkv|mov|m4v|ogg)$/i,
      ""
    );
    return name || u.hostname;
  } catch {
    return url;
  }
}

export function isProbablyMediaUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}
