// Standalone Cloudflare Worker CORS + Range proxy for tesla-spelunkr.
// Use this if hosting the static frontend on GitHub Pages instead of Cloudflare Pages.
// Routes:
//   /broadcast/<path>          -> https://spelunkr.tv/broadcast/<path>
//   /audio/<path>              -> https://audio.spelunkr.tv/bumps/<path>
//   /media/<identifier>/<file> -> https://archive.org/download/<identifier>/<file>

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
