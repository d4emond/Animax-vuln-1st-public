import { NextRequest } from "next/server";
import { isMaxPath, parseAllowedUrl, parseReferer, videoProxyUrl } from "@/lib/hosts";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const PASS_HEADERS = [
  "content-type",
  "content-length",
  "content-range",
  "accept-ranges",
  "last-modified",
  "etag",
];

const ACCESS_ERROR = "Энэ видео холбоост хүчинтэй тоглуулах зөвшөөрөл шаардлагатай.";

function error(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}

async function fetchUpstream(
  start: URL,
  referer: string | null,
  range: string | null
) {
  let current = start;
  let isMaxPlaylist = isMaxPath(start.pathname);

  for (let i = 0; i < 6; i++) {
    const headers = new Headers({
      "User-Agent": USER_AGENT,
      Accept: "*/*",
    });
    if (referer && !isMaxPlaylist) headers.set("Referer", referer);
    if (range && !isMaxPlaylist) headers.set("Range", range);

    const response = await fetch(current, {
      headers,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(30000),
    });

    const location = response.headers.get("location");

    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      const next = parseAllowedUrl(new URL(location, current).href);
      if (!next) throw new Error("Redirect to a disallowed host");
      current = next;
      isMaxPlaylist ||= isMaxPath(current.pathname);
      continue;
    }

    return { response, current, isMaxPlaylist };
  }

  throw new Error("Too many redirects");
}

function rewritePlaylist(body: string, base: URL, referer: string | null) {
  const rewrite = (value: string) => {
    const absolute = parseAllowedUrl(new URL(value, base).href);
    if (!absolute) throw new Error("Playlist references a disallowed host");
    return videoProxyUrl(absolute.href, referer);
  };

  return body
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      if (trimmed.startsWith("#")) {
        return line.replace(
          /URI="([^"]+)"/g,
          (_, uri: string) => `URI="${rewrite(uri)}"`
        );
      }

      return rewrite(trimmed);
    })
    .join("\n");
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const url = parseAllowedUrl(params.get("url"));
  if (!url) return error("Зөвшөөрөгдөөгүй эсвэл буруу URL");

  const direct = isMaxPath(url.pathname) || params.get("direct") === "1";
  const referer = direct ? null : parseReferer(params.get("referer"));
  if (!direct && !referer) return error("Referer URL буруу байна");

  try {
    const { response, current, isMaxPlaylist } = await fetchUpstream(
      url,
      referer,
      request.headers.get("range")
    );

    if (response.status !== 200 && response.status !== 206) {
      await response.body?.cancel();
      if ((direct || isMaxPlaylist) && (response.status === 401 || response.status === 403)) {
        return error(ACCESS_ERROR, 403);
      }
      return Response.json(
        {
          error: "Видео сервер хүсэлтийг зөвшөөрсөнгүй",
          upstreamStatus: response.status,
        },
        { status: 502 }
      );
    }

    const type = response.headers.get("content-type") || "";
    const isPlaylist =
      isMaxPlaylist || /\.m3u8$/i.test(current.pathname) || /mpegurl/i.test(type);

    if (isPlaylist) {
      const playlist = (await response.text()).trimStart();
      if (!/^#EXTM3U(?:\r?\n|$)/.test(playlist)) {
        if ((direct || isMaxPlaylist) && /^Secure token (?:missing|invalid|expired)[.!]?\s*$/i.test(playlist)) {
          return error(ACCESS_ERROR, 403);
        }
        return error("Видео сервер HLS жагсаалт буцаасангүй", 502);
      }

      const body = rewritePlaylist(playlist, current, isMaxPlaylist ? null : referer);

      return new Response(body, {
        headers: {
          "Content-Type": "application/vnd.apple.mpegurl",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (!response.body) return error("Видео өгөгдөл ирсэнгүй", 502);

    const headers = new Headers({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });

    for (const name of PASS_HEADERS) {
      const value = response.headers.get(name);
      if (value) headers.set(name, value);
    }

    if (!headers.has("content-type")) headers.set("content-type", "video/mp4");
    if (!headers.has("accept-ranges")) headers.set("accept-ranges", "bytes");

    return new Response(response.body, { status: response.status, headers });
  } catch (err) {
    console.error("Video proxy error:", err);
    return error("Видео сервертэй холбогдож чадсангүй", 502);
  }
}
