// Cloudflare Worker with Static Assets entry point for tesla-spelunkr.
// Serves /api/broadcast/*, /api/audio/*, and /api/media/* (preserving HTTP Range),
// and delegates all frontend + WASM static assets to env.ASSETS.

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

async function handleApi(request, url) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405, headers: CORS_HEADERS });
  }

  const rest = url.pathname.slice("/api/".length);
  const slash = rest.indexOf("/");
  if (slash <= 0) {
    return new Response("Not Found", { status: 404, headers: CORS_HEADERS });
  }

  const route = rest.slice(0, slash);
  const tail = rest.slice(slash + 1);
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
    redirect: route === "media" ? "manual" : "follow",
    ...(route === "media"
      ? { cache: "no-store" }
      : cfCacheTtl !== undefined
        ? { cf: { cacheEverything: true, cacheTtl: cfCacheTtl } }
        : {}),
  };

  let upstream = await fetch(upstreamUrl, init);
  if (route === "media") {
    let targetUrl = upstreamUrl;
    for (let hops = 0; hops < 5 && [301, 302, 303, 307, 308].includes(upstream.status); hops++) {
      const loc = upstream.headers.get("Location");
      if (!loc) break;
      try {
        await upstream.body?.cancel();
      } catch {
        // Best effort.
      }
      targetUrl = new URL(loc, targetUrl).toString();
      upstream = await fetch(targetUrl, init);
    }
  }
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
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return handleApi(request, url);
    }
    return env.ASSETS.fetch(request);
  },
};
