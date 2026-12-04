"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type HlsType from "hls.js";
import { parseAllowedUrl, parseReferer } from "@/lib/hosts";

type VideoOption = {
  key: string;
  label: string;
  url: string;
};

type Playback = {
  url: string;
  referer: string;
};

const DEFAULT_REFERER = "https://animax.mn/";

function cleanUrl(value: string): string {
  return value.trim().replace(/(https?)\\:/gi, "$1:").replace(/\\\//g, "/");
}

function extractUrl(text: string): string {
  const input = cleanUrl(text);
  const markdown = input.match(/\]\((https?:\/\/[^)\s]+)\)/i);
  return markdown?.[1] ?? input.match(/https?:\/\/[^\s"'<>]+/i)?.[0] ?? "";
}

function isMedia(url: string): boolean {
  const parsed = parseAllowedUrl(url);
  return parsed !== null && /\.(mp4|m3u8)$/i.test(parsed.pathname);
}

function getPlaymaxHash(url: string): string {
  const parsed = parseAllowedUrl(url);
  if (!parsed || !/^(www\.)?playmax\.mn$/i.test(parsed.hostname)) return "";
  return parsed.hash;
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

function proxied(url: string, referer: string) {
  const params = new URLSearchParams({ url, referer });
  return `/api/video?${params.toString()}`;
}

export default function Home() {
  const [input, setInput] = useState("");
  const [referer, setReferer] = useState(DEFAULT_REFERER);
  const [options, setOptions] = useState<VideoOption[]>([]);
  const [playback, setPlayback] = useState<Playback | null>(null);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);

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

    let cancelled = false;
    let hls: HlsType | undefined;
    let triedMediaRecovery = false;
    const src = proxied(playback.url, playback.referer);
    const isHls = /\.m3u8$/i.test(new URL(playback.url).pathname);

    async function attach(el: HTMLVideoElement) {
      if (isHls && !el.canPlayType("application/vnd.apple.mpegurl")) {
        const { default: Hls } = await import("hls.js");
        if (cancelled) return;

        if (!Hls.isSupported()) {
          setStatus("Энэ браузер HLS дэмжихгүй байна.");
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

          setStatus("HLS тоглуулахад алдаа гарлаа. URL болон Referer-ээ шалгана уу.");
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
      video.removeAttribute("src");
      video.load();
    };
  }, [playback]);

  async function convert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;

    setStatus("");
    setOptions([]);
    setPlayback(null);

    const url = extractUrl(input);

    if (!url) {
      setStatus("Playmax эсвэл Animax холбоос оруулна уу.");
      return;
    }

    const playmaxHash = getPlaymaxHash(url);
    if (/^#\/theatre\/watch\/\d+\/?(?:\?|$)/.test(playmaxHash)) {
      setStatus(
        "Энэ нь Playmax Театрын холбоос. Тоглуулахад Playmax-аас зөвшөөрсөн видео эх сурвалж хэрэгтэй."
      );
      return;
    }

    const playbackReferer = parseReferer(cleanUrl(referer));
    if (!playbackReferer) {
      setStatus("Зөв Referer холбоос оруулна уу (http:// эсвэл https://).");
      return;
    }

    try {
      localStorage.setItem("rp.input", input);
      localStorage.setItem("rp.referer", referer);
    } catch {}

    if (isMedia(url)) {
      setOptions([{ key: "direct", label: "Шууд холбоос", url }]);
      setPlayback({ url, referer: playbackReferer });
      return;
    }

    const episodeId = playmaxHash.match(/\/watch\/\d+\/(\d+)/)?.[1];

    if (!episodeId) {
      setStatus(
        "Холбоос буруу байна. Жишээ: https://playmax.mn/#/watch/5587/43666"
      );
      return;
    }

    setLoading(true);

    try {
      const response = await fetch(
        `/api/playmax?episodeId=${encodeURIComponent(episodeId)}`,
        { cache: "no-store" }
      );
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
      setPlayback({ url: found[0].url, referer: playbackReferer });
      setStatus(`${found.length} видео сонголт олдлоо.`);
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "Тодорхойгүй алдаа гарлаа."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="container">
      <section className="panel">
        <div className="eyebrow">REFERER PLAYER</div>
        <h1>Referer Player</h1>
        <p className="description">
          Playmax ангийн холбоос, эсвэл Animax .mp4 / .m3u8 холбоос оруулна уу.
        </p>

        <form onSubmit={convert} noValidate>
          <label htmlFor="video-link">Видео холбоос</label>
          <textarea
            id="video-link"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="https://playmax.mn/#/watch/5587/43666"
            rows={3}
          />

          <label htmlFor="referer">Referer (заавал биш)</label>
          <input
            id="referer"
            type="url"
            value={referer}
            onChange={(e) => setReferer(e.target.value)}
            placeholder={DEFAULT_REFERER}
          />

          <div className="buttons">
            <button className="primary" type="submit" disabled={loading}>
              {loading ? "Хайж байна..." : "Тоглуулах"}
            </button>
          </div>
        </form>

        {status && (
          <p className="hint" role="status">
            {status}
          </p>
        )}

        {playback && (
          <div>
            {options.length > 1 && (
              <>
                <label htmlFor="quality">Видео чанар</label>
                <select
                  id="quality"
                  value={playback.url}
                  onChange={(e) => {
                    setStatus("");
                    setPlayback({ ...playback, url: e.target.value });
                  }}
                >
                  {options.map((option) => (
                    <option key={option.url} value={option.url}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </>
            )}

            <video
              ref={videoRef}
              controls
              playsInline
              preload="metadata"
              onError={() =>
                setStatus(
                  "Видео тоглуулахад алдаа гарлаа. URL болон Referer-ээ шалгана уу."
                )
              }
            />

            <div className="buttons">
              <button
                className="secondary"
                onClick={() =>
                  navigator.clipboard
                    .writeText(playback.url)
                    .then(() => setStatus("Холбоос хууллаа."))
                    .catch(() => setStatus("Хуулах боломжгүй байна."))
                }
              >
                Видео холбоос хуулах
              </button>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
