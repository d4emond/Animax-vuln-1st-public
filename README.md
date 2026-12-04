# Projector

A self-hosted video player — your own private screening room. Point it at a source
you host or are allowed to play, and it plays in the browser with real controls.

- Paste a direct **MP4** or **HLS (`.m3u8`)** link that you host, or open a **local
  file** from your device (nothing is uploaded — local files play straight from the browser).
- HLS streams get automatic quality levels (Auto + per-resolution) via `hls.js`.
- Custom control bar: scrub with buffered indicator and hover time, volume, playback
  speed, subtitles (`.vtt`), Picture-in-Picture, and fullscreen.
- Keyboard shortcuts: Space/K play, ←/→ 5s, J/L 10s, ↑/↓ volume, 0–9 jump, M mute,
  C captions, F fullscreen, `?` for the full list.
- Your reel (library of links) is remembered in the browser; local files last for the session.

There is no proxy and no host allowlist: the browser fetches your sources directly, so a
remote source must be reachable and send the right CORS headers for your domain.

```bash
npm install
npm run dev
```

Built with Next.js (App Router) and `hls.js`. Deploys to Vercel as-is.
