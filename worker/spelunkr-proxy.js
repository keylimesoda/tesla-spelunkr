// Standalone Cloudflare Worker CORS + Range proxy for tesla-spelunkr.
// Use this if hosting the static frontend on GitHub Pages instead of Cloudflare Pages.
// Routes:
//   /broadcast/<path>          -> https://spelunkr.tv/broadcast/<path>
//   /audio/<path>              -> https://audio.spelunkr.tv/bumps/<path>
//   /media/<identifier>/<file> -> https://archive.org/download/<identifier>/<file>
//   /yt/search?q=...           -> https://www.youtube.com/results?search_query=...
//   /yt/media?u=<url>          -> https://*.googlevideo.com/... (Range passthrough)

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, If-Range, Cache-Control",
  "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges, Content-Type, ETag",
  "Access-Control-Max-Age": "86400",
};

function hasPathTraversal(rawPath) {
  try {
    const decoded = decodeURIComponent(rawPath);
    return decoded.includes("..") || decoded.includes("\\") || decoded.startsWith("/");
  } catch {
    return true;
  }
}

const YT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function isYouTubeMediaHost(hostname) {
  const h = hostname.toLowerCase();
  return (
    h === "googlevideo.com" ||
    h.endsWith(".googlevideo.com") ||
    h === "youtube.com" ||
    h.endsWith(".youtube.com")
  );
}

// Mirrors handleYtRoute in functions/api/[[path]].ts — keep the two in sync.
async function handleYt(request, url, tail) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405, headers: CORS_HEADERS });
  }

  if (tail === "search") {
    const q = (url.searchParams.get("q") ?? "").trim();
    if (!q || q.length > 200) {
      return new Response("Bad Request", { status: 400, headers: CORS_HEADERS });
    }
    const upstream = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=en&gl=US`,
      {
        method: request.method,
        headers: {
          "User-Agent": YT_UA,
          "Accept-Language": "en-US,en;q=0.9",
          Cookie: "***",
        },
        redirect: "follow",
      },
    );
    const headers = new Headers(CORS_HEADERS);
    headers.set("Content-Type", upstream.headers.get("Content-Type") ?? "text/html; charset=utf-8");
    headers.set("Cache-Control", "private, max-age=60");
    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  }

  if (tail === "media") {
    const raw = url.searchParams.get("u");
    if (!raw) return new Response("Bad Request", { status: 400, headers: CORS_HEADERS });
    let target;
    try {
      target = new URL(raw);
    } catch {
      return new Response("Bad Request", { status: 400, headers: CORS_HEADERS });
    }
    if (target.protocol !== "https:" || !isYouTubeMediaHost(target.hostname)) {
      return new Response("Bad Request", { status: 400, headers: CORS_HEADERS });
    }
    const headers = new Headers();
    const range = request.headers.get("Range");
    if (range) headers.set("Range", range);
    const ifRange = request.headers.get("If-Range");
    if (ifRange) headers.set("If-Range", ifRange);
    headers.set("User-Agent", YT_UA);
    headers.set("Origin", "https://www.youtube.com");
    const upstream = await fetch(target.toString(), {
      method: request.method,
      headers,
      redirect: "follow",
    });
    const outHeaders = new Headers(CORS_HEADERS);
    for (const h of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified"]) {
      const v = upstream.headers.get(h);
      if (v) outHeaders.set(h, v);
    }
    outHeaders.set("Cache-Control", "private, no-store");
    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: outHeaders,
    });
  }

  return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const trimmed = url.pathname.replace(/^\/(api\/)?/, "");
    const slash = trimmed.indexOf("/");
    if (slash <= 0) {
      return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
    }

    const route = trimmed.slice(0, slash);
    const tail = trimmed.slice(slash + 1);
    if (!tail || hasPathTraversal(tail)) {
      return new Response("Bad Request", { status: 400, headers: CORS_HEADERS });
    }

    if (route === "yt") {
      return handleYt(request, url, tail);
    }

    let upstreamUrl;
    let cacheControl = "public, max-age=3600";
    let cfCacheTtl;

    if (route === "broadcast") {
      if (!/^[A-Za-z0-9._/-]+$/.test(tail)) {
        return new Response("Bad Request", { status: 400, headers: CORS_HEADERS });
      }
      upstreamUrl = `https://spelunkr.tv/broadcast/${tail}`;
      const isLineup = tail === "lineup.json";
      cacheControl = isLineup ? "public, max-age=60" : "public, max-age=86400, immutable";
      cfCacheTtl = isLineup ? 60 : 86400;
    } else if (route === "audio") {
      upstreamUrl = `https://audio.spelunkr.tv/bumps/${tail}`;
      cacheControl = "public, max-age=86400";
      cfCacheTtl = 86400;
    } else if (route === "media" && tail.includes("/")) {
      upstreamUrl = `https://archive.org/download/${tail}`;
      cacheControl = "public, max-age=21600";
    } else {
      return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
    }

    const headers = new Headers();
    const range = request.headers.get("Range");
    if (range) headers.set("Range", range);
    const ifRange = request.headers.get("If-Range");
    if (ifRange) headers.set("If-Range", ifRange);
    headers.set("User-Agent", "tesla-spelunkr/1.0 (+https://github.com/keylimesoda/tesla-spelunkr)");

    const init = {
      method: request.method,
      headers,
      redirect: "follow",
      ...(cfCacheTtl !== undefined ? { cf: { cacheEverything: true, cacheTtl: cfCacheTtl } } : {}),
    };

    const upstream = await fetch(upstreamUrl, init);
    const outHeaders = new Headers(CORS_HEADERS);
    for (const h of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified"]) {
      const v = upstream.headers.get(h);
      if (v) outHeaders.set(h, v);
    }
    outHeaders.set("Cache-Control", cacheControl);

    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: outHeaders,
    });
  },
};
