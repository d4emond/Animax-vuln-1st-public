# Referer Player

Next.js app that plays Playmax / Animax videos through a Referer-aware proxy.

- Paste a Playmax episode link (`https://playmax.mn/#/watch/5587/43666`) to get 480p–2160p options,
  or paste a direct `cdnN.animax.mn` / `cdnN.playmax.mn` `.mp4`, `.m3u8`, or `.max` link.
- A Playmax Theatre watch link resolves through `/api/m/movie/<id>` and displays the qualities returned by Playmax. The player links to the official watch page for movies that require playback on Playmax.
- Remote `.max` links are played as HLS. Use a link issued for direct playback by the provider if access is restricted.
- Optional custom Referer (defaults to `https://animax.mn/`).
- `/api/video` proxies the media with Range support and rewrites HLS playlists. Only Animax/Playmax hosts are allowed.

```bash
npm install
npm run dev
```
