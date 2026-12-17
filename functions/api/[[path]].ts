// Cloudflare Pages Function: same-origin passthrough for Spelunkr.tv schedules,
// bump audio, and Internet Archive Range-seekable MP4 streams.
// Allowlisted strictly to spelunkr.tv/broadcast, audio.spelunkr.tv/bumps, and archive.org/download.

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, If-Range, Cache-Control",
  "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges, Content-Type, ETag",
  "Access-Control-Max-Age": "86400",
};

function badRequest(message: string, status = 400): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

function hasPathTraversal(rawPath: string): boolean {
  try {
    const decoded = decodeURIComponent(rawPath);
    return decoded.includes("..") || decoded.includes("\\") || decoded.startsWith("/");
  } catch {
    return true;
  }
}

export async function onRequest(context: { request: Request }): Promise<Response> {
  const { request } = context;

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return badRequest("Method not allowed", 405);
  }

  const url = new URL(request.url);
  const apiPrefix = "/api/";
  if (!url.pathname.startsWith(apiPrefix)) {
    return badRequest("Invalid API route", 404);
  }

  const rest = url.pathname.slice(apiPrefix.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) {
    return badRequest("Missing route segment", 404);
  }

  const route = rest.slice(0, slash);
  const tail = rest.slice(slash + 1);
  if (!tail || hasPathTraversal(tail)) {
    return badRequest("Invalid path", 400);
  }

  let upstreamUrl: string;
  let cacheControl = "public, max-age=3600";
  let cfCacheTtl: number | undefined;

  if (route === "broadcast") {
    if (!/^[A-Za-z0-9._/-]+$/.test(tail)) {
      return badRequest("Invalid broadcast path", 400);
    }
    upstreamUrl = `https://spelunkr.tv/broadcast/${tail}`;
    const isLineup = tail === "lineup.json";
    cacheControl = isLineup ? "public, max-age=60" : "public, max-age=86400, immutable";
    cfCacheTtl = isLineup ? 60 : 86400;
  } else if (route === "audio") {
    upstreamUrl = `https://audio.spelunkr.tv/bumps/${tail}`;
    cacheControl = "public, max-age=86400";
    cfCacheTtl = 86400;
  } else if (route === "media") {
    // Expect "<identifier>/<filename>"
    if (!tail.includes("/")) {
      return badRequest("Media path must be <identifier>/<filename>", 400);
    }
    upstreamUrl = `https://archive.org/download/${tail}`;
    cacheControl = "public, max-age=21600";
  } else {
    return badRequest("Unknown API route", 404);
  }

  const upstreamHeaders = new Headers();
  const range = request.headers.get("Range");
  if (range) upstreamHeaders.set("Range", range);
  const ifRange = request.headers.get("If-Range");
  if (ifRange) upstreamHeaders.set("If-Range", ifRange);
  upstreamHeaders.set("User-Agent", "tesla-spelunkr/1.0 (+https://github.com/keylimesoda/tesla-spelunkr)");

  const fetchInit: RequestInit & { cf?: Record<string, unknown> } = {
    method: request.method,
    headers: upstreamHeaders,
    redirect: "follow",
  };
  if (cfCacheTtl !== undefined) {
    fetchInit.cf = { cacheEverything: true, cacheTtl: cfCacheTtl };
  }

  const upstream = await fetch(upstreamUrl, fetchInit);

  const responseHeaders = new Headers(CORS_HEADERS);
  for (const header of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified"]) {
    const val = upstream.headers.get(header);
    if (val) responseHeaders.set(header, val);
  }
  responseHeaders.set("Cache-Control", cacheControl);

  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}
