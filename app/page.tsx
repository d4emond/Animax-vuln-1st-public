"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type HlsType from "hls.js";
import { formatTime, guessTitle, isHlsUrl, isProbablyMediaUrl } from "@/lib/media";

type Source = {
  id: string;
  title: string;
  url: string; // remote URL, or an object URL for a local file
  remote: boolean; // true = persistable; false = local file (this session only)
  hls: boolean;
  subtitle?: string; // optional .vtt URL / object URL
};

type Level = { index: number; height: number; name: string };

const STORE = "projector.library.v1";

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

export default function Home() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const hideTimer = useRef<number | null>(null);

  const [library, setLibrary] = useState<Source[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);

  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [captionsOn, setCaptionsOn] = useState(false);

  const [levels, setLevels] = useState<Level[]>([]);
  const [currentLevel, setCurrentLevel] = useState(-1); // -1 = auto

  const [controlsVisible, setControlsVisible] = useState(true);
  const [menu, setMenu] = useState<null | "quality" | "speed">(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [notice, setNotice] = useState("");

  const current = useMemo(
    () => library.find((s) => s.id === currentId) ?? null,
    [library, currentId]
  );

  // ---- persistence (only remote sources survive a reload) ----
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORE);
      if (raw) {
        const saved = JSON.parse(raw) as Source[];
        if (Array.isArray(saved)) {
          setLibrary(saved.filter((s) => s && s.remote && s.url));
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORE,
        JSON.stringify(library.filter((s) => s.remote))
      );
    } catch {}
  }, [library]);

  // ---- attach source to the <video>, via hls.js for playlists ----
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !current) return;

    let cancelled = false;
    setLevels([]);
    setCurrentLevel(-1);
    setNotice("");

    async function attach(el: HTMLVideoElement, src: Source) {
      const nativeHls = el.canPlayType("application/vnd.apple.mpegurl");

      if (src.hls && !nativeHls) {
        const { default: Hls } = await import("hls.js");
        if (cancelled) return;
        if (!Hls.isSupported()) {
          setNotice("This browser can't play HLS streams.");
          return;
        }
        const hls = new Hls({ enableWorker: true });
        hlsRef.current = hls;

        hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
          const lv: Level[] = data.levels.map((l, i) => ({
            index: i,
            height: l.height || 0,
            name: l.height ? `${l.height}p` : `Track ${i + 1}`,
          }));
          setLevels(lv);
        });
        hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
          setCurrentLevel(hls.autoLevelEnabled ? -1 : data.level);
        });
        hls.on(Hls.Events.ERROR, (_e, err) => {
          if (!err.fatal) return;
          if (err.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
          else if (err.type === Hls.ErrorTypes.MEDIA_ERROR)
            hls.recoverMediaError();
          else {
            setNotice("Playback error — check the link is reachable (and CORS-enabled).");
            hls.destroy();
          }
        });

        hls.loadSource(src.url);
        hls.attachMedia(el);
      } else {
        el.src = src.url;
      }
    }

    attach(video, current);

    return () => {
      cancelled = true;
      hlsRef.current?.destroy();
      hlsRef.current = null;
      video.removeAttribute("src");
      video.load();
    };
  }, [current]);

  // keep element volume/rate in sync with state
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = volume;
    v.muted = muted;
    v.playbackRate = rate;
  }, [volume, muted, rate]);

  // reflect caption toggle onto the text track
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !v.textTracks.length) return;
    for (let i = 0; i < v.textTracks.length; i++) {
      v.textTracks[i].mode = captionsOn ? "showing" : "hidden";
    }
  }, [captionsOn, current]);

  // fullscreen state
  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // ---- control helpers ----
  const play = useCallback(() => videoRef.current?.play().catch(() => {}), []);
  const pause = useCallback(() => videoRef.current?.pause(), []);
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) play();
    else pause();
  }, [play, pause]);

  const seekBy = useCallback((delta: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    v.currentTime = Math.min(Math.max(0, v.currentTime + delta), v.duration);
  }, []);

  const seekTo = useCallback((frac: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    v.currentTime = Math.min(Math.max(0, frac), 1) * v.duration;
  }, []);

  const changeVolume = useCallback((delta: number) => {
    setMuted(false);
    setVolume((x) => Math.min(1, Math.max(0, Math.round((x + delta) * 20) / 20)));
  }, []);

  const toggleFullscreen = useCallback(() => {
    const el = screenRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen();
    else el.requestFullscreen?.();
  }, []);

  const togglePip = useCallback(async () => {
    const v = videoRef.current;
    if (!v) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v.requestPictureInPicture();
    } catch {}
  }, []);

  const wake = useCallback(() => {
    setControlsVisible(true);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setControlsVisible(false);
        setMenu(null);
      }
    }, 2600);
  }, []);

  // ---- keyboard shortcuts ----
  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.isContentEditable)
      )
        return;

      switch (e.key) {
        case " ":
        case "k":
          e.preventDefault();
          togglePlay();
          break;
        case "ArrowLeft":
          e.preventDefault();
          seekBy(-5);
          break;
        case "ArrowRight":
          e.preventDefault();
          seekBy(5);
          break;
        case "j":
          seekBy(-10);
          break;
        case "l":
          seekBy(10);
          break;
        case "ArrowUp":
          e.preventDefault();
          changeVolume(0.05);
          break;
        case "ArrowDown":
          e.preventDefault();
          changeVolume(-0.05);
          break;
        case "m":
          setMuted((x) => !x);
          break;
        case "f":
          toggleFullscreen();
          break;
        case "c":
          setCaptionsOn((x) => !x);
          break;
        case "?":
          setHelpOpen((x) => !x);
          break;
        default:
          if (/^[0-9]$/.test(e.key)) seekTo(Number(e.key) / 10);
      }
      wake();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, togglePlay, seekBy, seekTo, changeVolume, toggleFullscreen, wake]);

  // ---- library actions ----
  const selectSource = useCallback((id: string) => {
    setCurrentId(id);
    setControlsVisible(true);
  }, []);

  const addSource = useCallback(
    (src: Source) => {
      setLibrary((list) => [...list, src]);
      setCurrentId(src.id);
      setAddOpen(false);
    },
    []
  );

  const removeSource = useCallback(
    (id: string) => {
      setLibrary((list) => {
        const victim = list.find((s) => s.id === id);
        if (victim && !victim.remote) URL.revokeObjectURL(victim.url);
        return list.filter((s) => s.id !== id);
      });
      setCurrentId((cur) => (cur === id ? null : cur));
    },
    []
  );

  const progress = duration > 0 ? time / duration : 0;
  const bufferedFrac = duration > 0 ? buffered / duration : 0;
  const needsCors = Boolean(current?.subtitle && current.remote);

  return (
    <div className="room">
      <div className="room-glow" aria-hidden />

      <header className="bar">
        <div className="mark">
          <span className={`lamp ${playing ? "on" : ""}`} aria-hidden />
          <span className="wordmark">Projector</span>
        </div>
        <div className="bar-actions">
          <button className="ghost" onClick={() => setHelpOpen(true)}>
            Shortcuts
          </button>
          <button className="solid" onClick={() => setAddOpen(true)}>
            Add source
          </button>
        </div>
      </header>

      <main className="stage">
        <div
          ref={screenRef}
          className={`screen ${playing ? "lit" : ""} ${
            controlsVisible || !playing ? "awake" : "resting"
          }`}
          onMouseMove={wake}
          onMouseLeave={() => playing && setControlsVisible(false)}
          onDoubleClick={toggleFullscreen}
        >
          <video
            ref={videoRef}
            className="video"
            playsInline
            crossOrigin={needsCors ? "anonymous" : undefined}
            onClick={() => current && togglePlay()}
            onPlay={() => {
              setPlaying(true);
              wake();
            }}
            onPause={() => {
              setPlaying(false);
              setControlsVisible(true);
            }}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onDurationChange={(e) => setDuration(e.currentTarget.duration || 0)}
            onProgress={(e) => {
              const v = e.currentTarget;
              if (v.buffered.length)
                setBuffered(v.buffered.end(v.buffered.length - 1));
            }}
            onVolumeChange={(e) => {
              setVolume(e.currentTarget.volume);
              setMuted(e.currentTarget.muted);
            }}
            onError={() =>
              current &&
              setNotice(
                "Can't play this source. Check the link, format, and that the host allows your domain (CORS)."
              )
            }
          >
            {current?.subtitle && (
              <track
                key={current.id}
                kind="subtitles"
                src={current.subtitle}
                default
              />
            )}
          </video>

          {!current && <IdleScreen onAdd={() => setAddOpen(true)} />}

          {current && !playing && (
            <button
              className="big-play"
              onClick={togglePlay}
              aria-label="Play"
            >
              <PlayIcon />
            </button>
          )}

          {notice && current && <div className="notice">{notice}</div>}

          {current && (
            <div className={`controls ${menu ? "menu-open" : ""}`}>
              <div
                className="scrubber"
                onMouseMove={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  const frac = (e.clientX - r.left) / r.width;
                  setHover({ x: frac, t: frac * duration });
                }}
                onMouseLeave={() => setHover(null)}
                onPointerDown={(e) => {
                  (e.target as Element).setPointerCapture?.(e.pointerId);
                  setScrubbing(true);
                  const r = e.currentTarget.getBoundingClientRect();
                  seekTo((e.clientX - r.left) / r.width);
                }}
                onPointerMove={(e) => {
                  if (!scrubbing) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  seekTo((e.clientX - r.left) / r.width);
                }}
                onPointerUp={() => setScrubbing(false)}
              >
                <div className="track">
                  <div
                    className="track-buffer"
                    style={{ width: `${bufferedFrac * 100}%` }}
                  />
                  <div
                    className="track-fill"
                    style={{ width: `${progress * 100}%` }}
                  >
                    <span className="knob" />
                  </div>
                </div>
                {hover && duration > 0 && (
                  <span
                    className="scrub-time"
                    style={{ left: `${hover.x * 100}%` }}
                  >
                    {formatTime(hover.t)}
                  </span>
                )}
              </div>

              <div className="control-row">
                <button className="ctl" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"}>
                  {playing ? <PauseIcon /> : <PlayIcon small />}
                </button>
                <button className="ctl" onClick={() => seekBy(-10)} aria-label="Back 10 seconds">
                  <BackIcon />
                </button>
                <button className="ctl" onClick={() => seekBy(10)} aria-label="Forward 10 seconds">
                  <FwdIcon />
                </button>

                <div className="volume">
                  <button
                    className="ctl"
                    onClick={() => setMuted((x) => !x)}
                    aria-label={muted ? "Unmute" : "Mute"}
                  >
                    <VolumeIcon muted={muted || volume === 0} />
                  </button>
                  <input
                    className="vol-range"
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={muted ? 0 : volume}
                    onChange={(e) => {
                      setMuted(false);
                      setVolume(Number(e.target.value));
                    }}
                    aria-label="Volume"
                  />
                </div>

                <div className="time">
                  <span className="t-now">{formatTime(time)}</span>
                  <span className="t-sep">/</span>
                  <span className="t-end">{formatTime(duration)}</span>
                </div>

                <div className="spacer" />

                {current.subtitle && (
                  <button
                    className={`ctl ${captionsOn ? "active" : ""}`}
                    onClick={() => setCaptionsOn((x) => !x)}
                    aria-label="Toggle subtitles"
                  >
                    <CcIcon />
                  </button>
                )}

                <div className="menu-wrap">
                  <button
                    className={`ctl text ${menu === "speed" ? "active" : ""}`}
                    onClick={() => setMenu((m) => (m === "speed" ? null : "speed"))}
                  >
                    {rate}×
                  </button>
                  {menu === "speed" && (
                    <div className="popover">
                      {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
                        <button
                          key={r}
                          className={r === rate ? "sel" : ""}
                          onClick={() => {
                            setRate(r);
                            setMenu(null);
                          }}
                        >
                          {r}×
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {levels.length > 0 && (
                  <div className="menu-wrap">
                    <button
                      className={`ctl text ${menu === "quality" ? "active" : ""}`}
                      onClick={() =>
                        setMenu((m) => (m === "quality" ? null : "quality"))
                      }
                    >
                      {currentLevel === -1
                        ? "Auto"
                        : levels.find((l) => l.index === currentLevel)?.name ??
                          "Auto"}
                    </button>
                    {menu === "quality" && (
                      <div className="popover">
                        <button
                          className={currentLevel === -1 ? "sel" : ""}
                          onClick={() => {
                            if (hlsRef.current) hlsRef.current.currentLevel = -1;
                            setCurrentLevel(-1);
                            setMenu(null);
                          }}
                        >
                          Auto
                        </button>
                        {levels
                          .slice()
                          .sort((a, b) => b.height - a.height)
                          .map((l) => (
                            <button
                              key={l.index}
                              className={l.index === currentLevel ? "sel" : ""}
                              onClick={() => {
                                if (hlsRef.current)
                                  hlsRef.current.currentLevel = l.index;
                                setCurrentLevel(l.index);
                                setMenu(null);
                              }}
                            >
                              {l.name}
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                )}

                {typeof document !== "undefined" &&
                  "pictureInPictureEnabled" in document && (
                    <button className="ctl" onClick={togglePip} aria-label="Picture in picture">
                      <PipIcon />
                    </button>
                  )}

                <button
                  className="ctl"
                  onClick={toggleFullscreen}
                  aria-label="Fullscreen"
                >
                  {fullscreen ? <ExitFsIcon /> : <FsIcon />}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="nowline">
          {current ? (
            <>
              <span className="np">Now playing</span>
              <span className="np-title">{current.title}</span>
              <span className="np-kind">{current.hls ? "HLS" : current.remote ? "MP4" : "LOCAL"}</span>
            </>
          ) : (
            <span className="np">Nothing loaded yet</span>
          )}
        </div>

        <section className="reel">
          <div className="reel-head">
            <h2>Your reel</h2>
            <span className="reel-count">{library.length}</span>
          </div>

          {library.length === 0 ? (
            <div className="reel-empty">
              <p>Your reel is empty. Add a direct video link or a file from this device to start it.</p>
              <button className="solid" onClick={() => setAddOpen(true)}>
                Add source
              </button>
            </div>
          ) : (
            <ol className="strip">
              {library.map((s, i) => (
                <li
                  key={s.id}
                  className={`cell ${s.id === currentId ? "active" : ""}`}
                >
                  <button className="cell-main" onClick={() => selectSource(s.id)}>
                    <span className="cell-no">{String(i + 1).padStart(2, "0")}</span>
                    <span className="cell-body">
                      <span className="cell-title">{s.title}</span>
                      <span className="cell-meta">
                        {s.hls ? "HLS stream" : s.remote ? "MP4 link" : "Local file"}
                        {s.id === currentId && playing ? " · playing" : ""}
                      </span>
                    </span>
                  </button>
                  <button
                    className="cell-x"
                    onClick={() => removeSource(s.id)}
                    aria-label={`Remove ${s.title}`}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>
      </main>

      <footer className="foot">
        Self-hosted player. Point it at sources you own or are allowed to play.
      </footer>

      {addOpen && (
        <AddDialog onClose={() => setAddOpen(false)} onAdd={addSource} />
      )}
      {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} />}
    </div>
  );
}

/* ---------------- Idle screen ---------------- */

function IdleScreen({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="idle">
      <div className="idle-lamp" aria-hidden />
      <div className="idle-body">
        <p className="idle-kicker">Screening room ready</p>
        <h1 className="idle-title">Bring your own video</h1>
        <p className="idle-sub">
          Paste a direct MP4 or HLS (.m3u8) link you host, or open a file from
          this device. It plays here — nothing is uploaded.
        </p>
        <button className="solid big" onClick={onAdd}>
          Add a source
        </button>
      </div>
    </div>
  );
}

/* ---------------- Add dialog ---------------- */

function AddDialog({
  onClose,
  onAdd,
}: {
  onClose: () => void;
  onAdd: (s: Source) => void;
}) {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [subUrl, setSubUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [subFile, setSubFile] = useState<File | null>(null);
  const [err, setErr] = useState("");

  const submit = () => {
    setErr("");
    if (file) {
      const objUrl = URL.createObjectURL(file);
      onAdd({
        id: uid(),
        title: title.trim() || file.name.replace(/\.[^.]+$/, ""),
        url: objUrl,
        remote: false,
        hls: isHlsUrl(file.name),
        subtitle: subFile ? URL.createObjectURL(subFile) : undefined,
      });
      return;
    }
    const clean = url.trim();
    if (!isProbablyMediaUrl(clean)) {
      setErr("Enter a full http(s) link to a video, or choose a file.");
      return;
    }
    onAdd({
      id: uid(),
      title: title.trim() || guessTitle(clean),
      url: clean,
      remote: true,
      hls: isHlsUrl(clean),
      subtitle: subUrl.trim() || undefined,
    });
  };

  return (
    <div className="scrim" onClick={onClose}>
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Add source"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog-head">
          <h2>Add a source</h2>
          <button className="icon-x" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <label className="field">
          <span>Video link</span>
          <input
            autoFocus
            type="url"
            placeholder="https://your-host.example/clip.m3u8"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
        </label>

        <label className="field">
          <span>Subtitle link (.vtt, optional)</span>
          <input
            type="url"
            placeholder="https://your-host.example/subs.vtt"
            value={subUrl}
            onChange={(e) => setSubUrl(e.target.value)}
          />
        </label>

        <div className="or">
          <span>or open from this device</span>
        </div>

        <div className="file-row">
          <label className="file-btn">
            <input
              type="file"
              accept="video/*,.m3u8,.mkv"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            {file ? file.name : "Choose video file"}
          </label>
          <label className="file-btn sub">
            <input
              type="file"
              accept=".vtt,text/vtt"
              onChange={(e) => setSubFile(e.target.files?.[0] ?? null)}
            />
            {subFile ? subFile.name : "Subtitle (.vtt)"}
          </label>
        </div>

        <label className="field">
          <span>Title (optional)</span>
          <input
            type="text"
            placeholder="What is this?"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

        {err && <p className="dialog-err">{err}</p>}

        <div className="dialog-foot">
          <button className="ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="solid" onClick={submit}>
            Add to reel
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Help dialog ---------------- */

function HelpDialog({ onClose }: { onClose: () => void }) {
  const keys: [string, string][] = [
    ["Space / K", "Play or pause"],
    ["← / →", "Back / forward 5s"],
    ["J / L", "Back / forward 10s"],
    ["↑ / ↓", "Volume up / down"],
    ["0–9", "Jump to 0–90%"],
    ["M", "Mute"],
    ["C", "Subtitles"],
    ["F", "Fullscreen"],
    ["?", "This list"],
  ];
  return (
    <div className="scrim" onClick={onClose}>
      <div
        className="dialog narrow"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog-head">
          <h2>Keyboard shortcuts</h2>
          <button className="icon-x" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <dl className="keys">
          {keys.map(([k, v]) => (
            <div key={k} className="key-row">
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

/* ---------------- Icons ---------------- */

function PlayIcon({ small }: { small?: boolean }) {
  const s = small ? 16 : 30;
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M8 5.5v13a1 1 0 0 0 1.52.86l10.5-6.5a1 1 0 0 0 0-1.72L9.52 4.64A1 1 0 0 0 8 5.5Z" />
    </svg>
  );
}
function PauseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="14" y="5" width="4" height="14" rx="1" />
    </svg>
  );
}
function BackIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M11 17 6 12l5-5" />
      <path d="M18 17l-5-5 5-5" />
    </svg>
  );
}
function FwdIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m13 17 5-5-5-5" />
      <path d="m6 17 5-5-5-5" />
    </svg>
  );
}
function VolumeIcon({ muted }: { muted: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M11 5 6 9H3v6h3l5 4V5Z" fill="currentColor" stroke="none" />
      {muted ? (
        <path d="m22 9-6 6M16 9l6 6" />
      ) : (
        <>
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M18.5 6a9 9 0 0 1 0 12" />
        </>
      )}
    </svg>
  );
}
function CcIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M10 10a2 2 0 0 0-2 2 2 2 0 0 0 2 2M16 10a2 2 0 0 0-2 2 2 2 0 0 0 2 2" strokeLinecap="round" />
    </svg>
  );
}
function PipIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden>
      <rect x="3" y="4" width="18" height="15" rx="2.5" />
      <rect x="11" y="11" width="8" height="6" rx="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}
function FsIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 9V5a1 1 0 0 1 1-1h4M20 9V5a1 1 0 0 0-1-1h-4M4 15v4a1 1 0 0 0 1 1h4M20 15v4a1 1 0 0 1-1 1h-4" />
    </svg>
  );
}
function ExitFsIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M9 4v4a1 1 0 0 1-1 1H4M15 4v4a1 1 0 0 0 1 1h4M9 20v-4a1 1 0 0 0-1-1H4M15 20v-4a1 1 0 0 1 1-1h4" />
    </svg>
  );
}
