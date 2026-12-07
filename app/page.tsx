"use client";

import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import type HlsType from "hls.js";
import { isMaxPath, parseAllowedUrl, parseReferer, videoProxyUrl } from "@/lib/hosts";

type VideoOption = {
  key: string;
  label: string;
  url: string;
};

type Playback =
  | { kind: "remote"; url: string; referer: string | null }
  | { kind: "local"; file: File };

const DEFAULT_REFERER = "https://animax.mn/";
const DIRECT_PLAYBACK_ERROR = "Видео тоглуулахад алдаа гарлаа. URL болон тоглуулах зөвшөөрлөө шалгана уу.";
const ACCESS_ERROR = "Энэ видео холбоост хүчинтэй тоглуулах зөвшөөрөл шаардлагатай.";

function cleanUrl(value: string): string {
  return value.trim().replace(/(https?)\\:/gi, "$1:").replace(/\\\//g, "/");
}

function extractUrl(text: string): string {
  const input = cleanUrl(text);
  const markdown = input.match(/\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\s*\)/i);
  return markdown?.[1] ?? input.match(/https?:\/\/[^\s"'<>]+/i)?.[0] ?? "";
}

function isMedia(url: string): boolean {
  const parsed = parseAllowedUrl(url);
  return parsed !== null && /\.(mp4|m3u8|max)$/i.test(parsed.pathname);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getVideoOptions(data: any): VideoOption[] {
  const sources = [
    data,
    data?.data,
    data?.episode,
    data?.data?.episode,
  ].filter(Boolean);

  const fields = [
    { key: "vid1", label: "480p" },
    { key: "vid2", label: "720p" },
    { key: "vid3", label: "1080p" },
    { key: "vid4", label: "1440p" },
    { key: "vid5", label: "2160p" },
    { key: "download_link", label: "MP4 татах холбоос" },
  ];

  const options: VideoOption[] = [];
  const seen = new Set<string>();

  for (const source of sources) {
    for (const field of fields) {
      const value = source[field.key];
      if (typeof value !== "string" || !value.trim()) continue;

      const url = cleanUrl(value);
      if (!isMedia(url) || seen.has(url)) continue;

      seen.add(url);
      options.push({ key: field.key, label: field.label, url });
    }
  }

  return options;
}

export default function Home() {
  const [input, setInput] = useState("");
  const [referer, setReferer] = useState(DEFAULT_REFERER);
  const [options, setOptions] = useState<VideoOption[]>([]);
  const [playback, setPlayback] = useState<Playback | null>(null);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const [theatreUrl, setTheatreUrl] = useState("");

  const videoRef = useRef<HTMLVideoElement>(null);
  const remotePlayback = playback?.kind === "remote" ? playback : null;

  // Restore saved inputs after hydration (localStorage is client-only).
  useEffect(() => {
    try {
      /* eslint-disable react-hooks/set-state-in-effect */
      setInput(localStorage.getItem("rp.input") || "");
      setReferer(localStorage.getItem("rp.referer") || DEFAULT_REFERER);
    } catch {}
  }, []);

  // Attach the selected source to the <video>, using hls.js for playlists.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playback) return;

    function clearSource(element: HTMLVideoElement) {
      element.removeAttribute("src");
      element.load();
    }

    if (playback.kind === "local") {
      // Let the browser identify the media from its bytes.
      const objectUrl = URL.createObjectURL(playback.file.slice());
      video.src = objectUrl;
      return () => {
        clearSource(video);
        URL.revokeObjectURL(objectUrl);
      };
    }

    let cancelled = false;
    let hls: HlsType | undefined;
    let triedMediaRecovery = false;
    const path = new URL(playback.url).pathname;
    const requestReferer = isMaxPath(path) ? null : playback.referer;
    const src = videoProxyUrl(playback.url, requestReferer);
    const isHls = /\.(m3u8|max)$/i.test(path);

    async function attach(el: HTMLVideoElement) {
      const supportsNativeHls = el.canPlayType("application/vnd.apple.mpegurl");
      if (isHls && (requestReferer === null || !supportsNativeHls)) {
        const { default: Hls } = await import("hls.js");
        if (cancelled) return;

        if (!Hls.isSupported()) {
          if (supportsNativeHls) {
            el.src = src;
          } else {
            setStatus("Энэ браузер HLS дэмжихгүй байна.");
          }
          return;
        }

        const player = new Hls();
        hls = player;

        player.on(Hls.Events.ERROR, (_, err) => {
          if (cancelled || !err.fatal) return;

          if (err.type === Hls.ErrorTypes.MEDIA_ERROR && !triedMediaRecovery) {
            triedMediaRecovery = true;
            player.recoverMediaError();
            return;
          }

          const directError = err.response?.code === 403 ? ACCESS_ERROR : DIRECT_PLAYBACK_ERROR;
          setStatus(requestReferer === null ? directError : "HLS тоглуулахад алдаа гарлаа. URL болон Referer-ээ шалгана уу.");
          hls = undefined;
          player.destroy();
        });

        player.loadSource(src);
        player.attachMedia(el);
      } else {
        el.src = src;
      }
    }

    attach(video).catch(() => {
      if (!cancelled) setStatus("Видео тоглуулагчийг эхлүүлж чадсангүй.");
    });

    return () => {
      cancelled = true;
      hls?.destroy();
      clearSource(video);
    };
  }, [playback]);

  async function convert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;

    setStatus("");
    setOptions([]);
    setPlayback(null);
    setTheatreUrl("");

    const url = extractUrl(input);

    if (!url) {
      setStatus("Playmax эсвэл Animax холбоос оруулна уу.");
      return;
    }

    const parsed = parseAllowedUrl(url);
    const playmax = parsed && /^(www\.)?playmax\.mn$/i.test(parsed.hostname) ? parsed : null;
    const playmaxHash = playmax?.hash ?? "";
    const theatreMatch = playmaxHash.match(/^#\/theatre\/watch\/(\d+)\/?(?:\?.*)?$/);
    const movieId = theatreMatch?.[1] ?? playmax?.pathname.match(/^\/api\/m\/movie\/(\d+)\/?$/)?.[1];
    const directMax = parsed !== null && isMaxPath(parsed.pathname);
    const directPlayback = directMax || Boolean(movieId);
    const playbackReferer = directPlayback ? null : parseReferer(cleanUrl(referer));
    if (!directPlayback && !playbackReferer) {
      setStatus("Зөв Referer холбоос оруулна уу (http:// эсвэл https://).");
      return;
    }

    try {
      if (!directMax) localStorage.setItem("rp.input", input);
      localStorage.setItem("rp.referer", referer);
    } catch {}

    if (isMedia(url)) {
      setOptions([{ key: "direct", label: "Шууд холбоос", url }]);
      setPlayback({ kind: "remote", url, referer: playbackReferer });
      return;
    }

    const episodeId = playmaxHash.match(/\/watch\/\d+\/(\d+)/)?.[1];
    const apiParams = movieId
      ? new URLSearchParams({ movieId })
      : episodeId ? new URLSearchParams({ episodeId }) : null;

    if (!apiParams) {
      setStatus(
        "Холбоос буруу байна. Жишээ: https://playmax.mn/#/watch/5587/43666"
      );
      return;
    }

    if (movieId) {
      const watchHash = theatreMatch ? playmaxHash : `#/theatre/watch/${movieId}`;
      setTheatreUrl(`https://playmax.mn/${watchHash}`);
    }
    setLoading(true);

    try {
      const response = await fetch(`/api/playmax?${apiParams}`, { cache: "no-store" });
      const data = await response.json().catch(() => null);

      if (!response.ok || !data) {
        throw new Error(
          data?.error || `API алдаа: HTTP ${response.status}`
        );
      }

      const found = getVideoOptions(data);

      if (found.length === 0) {
        throw new Error("Видео холбоос олдсонгүй.");
      }

      setOptions(found);
      setPlayback({ kind: "remote", url: found[0].url, referer: playbackReferer });
      setStatus(`${found.length} видео сонголт олдлоо.`);
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "Тодорхойгүй алдаа гарлаа."
      );
    } finally {
      setLoading(false);
    }
  }

  function openLocalVideo(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || loading) return;

    if (!/\.max$/i.test(file.name) || file.size === 0) {
      setStatus("Хоосон биш .max файл сонгоно уу.");
      return;
    }

    setStatus("");
    setOptions([]);
    setTheatreUrl("");
    setPlayback({ kind: "local", file });
  }

  return (
    <>
      <a className="skip-link" href="#main-content">Үндсэн хэсэг рүү очих</a>
      <header className="site-header">
        <div className="site-header-inner">
          <span className="brand-mark" aria-hidden="true">
            <span className="play-glyph" />
          </span>
          <span className="brand-name" lang="en">Referer Player</span>
        </div>
      </header>

      <main className="workspace" id="main-content" tabIndex={-1}>
        <header className="workspace-intro">
          <h1>Видео тоглуулагч</h1>
          <p>Playmax кино, ангийн холбоос эсвэл Playmax, Animax-ийн MP4, HLS, .max холбоос оруулна уу.</p>
        </header>

        <div className="workspace-grid">
          <section className="panel source-panel" aria-labelledby="source-title">
            <h2 id="source-title">Видео эх сурвалж</h2>
            <form className="source-form" onSubmit={convert} noValidate>
              <div className="field">
                <label htmlFor="video-link">Видео холбоос</label>
                <textarea
                  id="video-link"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="https://playmax.mn/#/watch/…"
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  rows={3}
                />
              </div>

              <div className="field">
                <label htmlFor="referer">Referer</label>
                <input
                  id="referer"
                  type="url"
                  value={referer}
                  onChange={(e) => setReferer(e.target.value)}
                  placeholder={DEFAULT_REFERER}
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>

              <button className="button button-primary" type="submit" disabled={loading}>
                <span className="play-glyph" aria-hidden="true" />
                {loading ? "Хайж байна..." : "Тоглуулах"}
              </button>
            </form>
            <div className="field local-source">
              <label htmlFor="local-video">Төхөөрөмжөөс .max файл нээх</label>
              <input
                id="local-video"
                type="file"
                accept=".max"
                onChange={openLocalVideo}
                disabled={loading}
              />
            </div>
            <p className="feedback" role="status">{status}</p>
            {theatreUrl && (
              <a className="button button-secondary" href={theatreUrl} target="_blank" rel="noreferrer">
                Playmax дээр нээх
              </a>
            )}
          </section>

          <section className="panel player-panel" aria-labelledby="player-title">
            <div className="player-header">
              <h2 id="player-title">Тоглуулагч</h2>
              {playback?.kind === "local" && <span className="file-name">{playback.file.name}</span>}
              {remotePlayback && options.length > 1 && (
                <div className="quality-field">
                  <label htmlFor="quality">Видео чанар</label>
                  <select
                    id="quality"
                    value={remotePlayback.url}
                    onChange={(e) => {
                      setStatus("");
                      setPlayback({ ...remotePlayback, url: e.target.value });
                    }}
                  >
                    {options.map((option) => (
                      <option key={option.url} value={option.url}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="screen">
              {playback ? (
                <video
                  ref={videoRef}
                  controls
                  playsInline
                  preload="metadata"
                  aria-label="Видео тоглуулагч"
                  onError={() =>
                    setStatus(
                      playback.kind === "local"
                        ? "Энэ .max файлыг браузер тоглуулж чадсангүй."
                        : playback.referer === null || isMaxPath(new URL(playback.url).pathname)
                          ? DIRECT_PLAYBACK_ERROR
                          : "Видео тоглуулахад алдаа гарлаа. URL болон Referer-ээ шалгана уу."
                    )
                  }
                />
              ) : (
                <div className="empty-screen">
                  <span className="empty-mark" aria-hidden="true">
                    <span className="play-glyph" />
                  </span>
                  <p>Видео энд харагдана</p>
                </div>
              )}
            </div>

            {remotePlayback && (
              <div className="player-actions">
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={() =>
                    navigator.clipboard
                      .writeText(remotePlayback.url)
                      .then(() => setStatus("Холбоос хууллаа."))
                      .catch(() => setStatus("Хуулах боломжгүй байна."))
                  }
                >
                  <span className="copy-glyph" aria-hidden="true" />
                  Видео холбоос хуулах
                </button>
              </div>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
