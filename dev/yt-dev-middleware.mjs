// Dev-only mirror of the /api/yt routes in functions/api/[[path]].ts so
// `npm run dev` behaves like the Cloudflare Pages deployment.
// Keep the two implementations in sync (routes: search, media).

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

function sendJson(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Length", String(body.length));
  res.end(body);
}

export function ytDevMiddleware(req, res, next) {
  const u = new URL(req.url, "http://localhost");
  if (!u.pathname.startsWith("/api/yt/")) return next();
  const tail = u.pathname.slice("/api/yt/".length);
  const method = req.method === "HEAD" ? "HEAD" : "GET";

  (async () => {
    try {
      if (method !== "GET") return sendJson(res, 405, { error: "Method not allowed" });

      if (tail === "search") {
        const q = (u.searchParams.get("q") ?? "").trim();
        if (!q || q.length > 200) return sendJson(res, 400, { error: "Missing or oversized query" });
        const upstream = await fetch(
          `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=en&gl=US`,
          {
            method: "GET",
            headers: {
              "User-Agent": YT_UA,
              "Accept-Language": "en-US,en;q=0.9",
              Cookie: "***",
            },
            redirect: "follow",
          },
        );
        res.statusCode = upstream.status;
        res.setHeader("Content-Type", upstream.headers.get("Content-Type") ?? "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "private, max-age=60");
        if (method === "HEAD") return res.end();
        return res.end(Buffer.from(await upstream.arrayBuffer()));
      }

      if (tail === "media") {
        const raw = u.searchParams.get("u");
        if (!raw) return sendJson(res, 400, { error: "Missing u parameter" });
        let target;
        try {
          target = new URL(raw);
        } catch {
          return sendJson(res, 400, { error: "Invalid u parameter" });
        }
        if (target.protocol !== "https:" || !isYouTubeMediaHost(target.hostname)) {
          return sendJson(res, 400, { error: "u must be an https YouTube/Googlevideo URL" });
        }
        const headers = { "User-Agent": YT_UA, Origin: "https://www.youtube.com" };
        if (req.headers.range) headers.Range = req.headers.range;
        if (req.headers["if-range"]) headers["If-Range"] = req.headers["if-range"];
        const upstream = await fetch(target.toString(), { method: "GET", headers, redirect: "follow" });

        res.statusCode = upstream.status;
        for (const h of ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
          const v = upstream.headers.get(h);
          if (v) res.setHeader(h, v);
        }
        res.setHeader("Cache-Control", "private, no-store");
        if (method === "HEAD") return res.end();
        if (!upstream.body) return res.end();
        const reader = upstream.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!res.write(Buffer.from(value))) {
            await new Promise((r) => res.once("drain", r));
          }
        }
        return res.end();
      }

      return sendJson(res, 404, { error: "Unknown YouTube route" });
    } catch (err) {
      return sendJson(res, 502, { error: String((err && err.message) || err) });
    }
  })();
}