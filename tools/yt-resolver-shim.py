#!/usr/bin/env python3
"""yt-resolver-shim — the home half of ArchiveTV's YouTube request line.

A tiny stdlib-only HTTP service wrapping native yt-dlp, so the Tesla console
can resolve streams from a residential IP (YouTube bot-walls datacenter IPs;
see yt-dlp-wasm's README). Routes:

  GET /health              -> {"ok": true, "ytdlp": "<version>"}
  GET /resolve/<videoId>   -> yt-dlp -J info dict (http(s) formats with URLs)
  GET /search?q=...&limit= -> scraped results page (ytInitialData walk)
  GET /media?u=<url>       -> Range passthrough for googlevideo stream URLs

Usage:
  python3 yt-resolver-shim.py [--port 8099] [--host 127.0.0.1]
  YTDLP_BIN=/path/to/yt-dlp python3 yt-resolver-shim.py

Expose it to the car with whatever you already trust (Tailscale, Cloudflare
Tunnel, port forward + TLS). The shim has no auth of its own — do not put it
on the open internet.
"""

import argparse
import gzip
import http.client
import http.server
import json
import os
import re
import shutil
import socketserver
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

YTDLP_BIN = os.environ.get("YTDLP_BIN") or shutil.which("yt-dlp") or "yt-dlp"
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{6,20}$")
SEARCH_RENDERERS = ("videoRenderer", "compactVideoRenderer", "gridVideoRenderer")

# Fields forwarded from yt-dlp format dicts (keeps responses small).
FORMAT_KEYS = (
    "format_id", "url", "ext", "vcodec", "acodec", "height", "width", "fps",
    "tbr", "abr", "filesize", "quality", "resolution", "protocol",
    "audio_channels", "audio_sample_rate", "dynamic_range",
)


def log(msg):
    print(f"[shim] {msg}", file=sys.stderr, flush=True)


def ytdlp_version():
    try:
        out = subprocess.run([YTDLP_BIN, "--version"], capture_output=True, text=True, timeout=15)
        return out.stdout.strip() or "unknown"
    except Exception:
        return "missing"


def http_get(url, headers=None, timeout=30):
    h = {"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9", "Accept-Encoding": "identity"}
    if headers:
        h.update(headers)
    req = urllib.request.Request(url, headers=h)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        data = r.read()
        if r.headers.get("Content-Encoding") == "gzip":
            data = gzip.decompress(data)
        return r.status, data


def extract_json_object(text, marker):
    """First balanced JSON object after `marker` (string/escape aware)."""
    idx = text.find(marker)
    if idx < 0:
        return None
    start = text.find("{", idx + len(marker))
    if start < 0:
        return None
    depth = 0
    in_str = False
    esc = False
    i = start
    n = len(text)
    while i < n:
        c = text[i]
        if in_str:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                in_str = False
        else:
            if c == '"':
                in_str = True
            elif c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    try:
                        return json.loads(text[start:i + 1])
                    except ValueError:
                        return None
        i += 1
    return None


def text_of(node):
    if not isinstance(node, dict):
        return ""
    if isinstance(node.get("simpleText"), str):
        return node["simpleText"]
    runs = node.get("runs")
    if isinstance(runs, list):
        return "".join(str(r.get("text", "")) for r in runs if isinstance(r, dict))
    return ""


def scrape_search(query, limit):
    url = (
        "https://www.youtube.com/results?search_query="
        + urllib.parse.quote(query)
        + "&hl=en&gl=US"
    )
    _, body = http_get(url, headers={"Cookie": "***"})
    html = body.decode("utf-8", "replace")
    blob = extract_json_object(html, "var ytInitialData = ")
    if blob is None:
        raise ValueError("ytInitialData not found (layout change or bot wall)")

    out = []
    seen = set()

    def visit(node):
        if len(out) >= limit:
            return
        if isinstance(node, list):
            for item in node:
                visit(item)
            return
        if not isinstance(node, dict):
            return
        for key in SEARCH_RENDERERS:
            vr = node.get(key)
            if isinstance(vr, dict):
                vid = vr.get("videoId")
                title = text_of(vr.get("title"))
                if isinstance(vid, str) and title and vid not in seen:
                    seen.add(vid)
                    thumbs = vr.get("thumbnail") or {}
                    tl = thumbs.get("thumbnails") if isinstance(thumbs, dict) else None
                    thumb = tl[-1].get("url", "") if isinstance(tl, list) and tl else ""
                    out.append({
                        "id": vid,
                        "title": title,
                        "author": text_of(vr.get("ownerText") or vr.get("longBylineText") or vr.get("shortBylineText")),
                        "durationText": text_of(vr.get("lengthText")),
                        "viewsText": text_of(vr.get("viewCountText")),
                        "publishedText": text_of(vr.get("publishedTimeText")),
                        "thumbnail": thumb or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                    })
                    if len(out) >= limit:
                        return
        for value in node.values():
            visit(value)

    visit(blob)
    return out


def resolve_video(video_id):
    url = "https://www.youtube.com/watch?v=" + urllib.parse.quote(video_id) + "&hl=en&gl=US"
    proc = subprocess.run(
        [YTDLP_BIN, "-J", "--no-playlist", "--no-warnings", "--socket-timeout", "30", "--", url],
        capture_output=True, text=True, timeout=120,
    )
    if proc.returncode != 0:
        err = (proc.stderr or "").strip().splitlines()
        raise RuntimeError(err[-1] if err else f"yt-dlp exited {proc.returncode}")
    info = json.loads(proc.stdout)
    formats = []
    for f in info.get("formats") or []:
        if not isinstance(f, dict):
            continue
        u = f.get("url")
        proto = str(f.get("protocol") or "")
        if isinstance(u, str) and u and proto.lower() in ("https", "http"):
            formats.append({k: f.get(k) for k in FORMAT_KEYS if k in f})
    return {
        "id": info.get("id", video_id),
        "title": info.get("title", ""),
        "uploader": info.get("uploader", ""),
        "duration": info.get("duration"),
        "thumbnail": info.get("thumbnail", ""),
        "formats": formats,
    }


def is_media_host(hostname):
    h = hostname.lower()
    return (
        h == "googlevideo.com" or h.endswith(".googlevideo.com")
        or h == "youtube.com" or h.endswith(".youtube.com")
        or h == "ytimg.com" or h.endswith(".ytimg.com")
    )


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "yt-resolver-shim/1.0"

    def log_message(self, format, *args):  # route through our logger
        log(format % args)

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Range, If-Range, Content-Type")
        self.send_header("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges")
        self.send_header("Access-Control-Max-Age", "86400")

    def _json(self, obj, status=200):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path in ("/health", "/healthz"):
            return self._json({"ok": True, "ytdlp": ytdlp_version()})

        if path.startswith("/resolve/"):
            video_id = path[len("/resolve/"):]
            if not VIDEO_ID_RE.match(video_id):
                return self._json({"error": "invalid video id"}, 400)
            try:
                return self._json(resolve_video(video_id))
            except subprocess.TimeoutExpired:
                return self._json({"error": "yt-dlp timed out"}, 504)
            except Exception as e:  # noqa: BLE001 — report to the console
                log(f"resolve failed: {e!r}")
                return self._json({"error": str(e)}, 502)
            return None

        if path == "/search":
            q = (qs.get("q") or [""])[0].strip()
            try:
                limit = max(1, min(50, int((qs.get("limit") or ["25"])[0])))
            except ValueError:
                limit = 25
            if not q or len(q) > 200:
                return self._json({"error": "missing or oversized q"}, 400)
            try:
                return self._json({"results": scrape_search(q, limit)})
            except Exception as e:  # noqa: BLE001
                log(f"search failed: {e!r}")
                return self._json({"error": str(e)}, 502)
            return None

        if path == "/media":
            return self.proxy_media(qs)

        return self._json({"error": "not found"}, 404)

    def do_HEAD(self):
        self.do_GET()

    def proxy_media(self, qs):
        raw = (qs.get("u") or [""])[0]
        if not raw:
            return self._json({"error": "missing u parameter"}, 400)
        try:
            target = urllib.parse.urlsplit(raw)
        except ValueError:
            return self._json({"error": "invalid u parameter"}, 400)
        if target.scheme != "https" or not is_media_host(target.netloc):
            return self._json({"error": "u must be an https YouTube/Googlevideo URL"}, 400)

        conn = None
        try:
            headers = {"User-Agent": UA, "Origin": "https://www.youtube.com"}
            rng = self.headers.get("Range")
            if rng:
                headers["Range"] = rng
            if_range = self.headers.get("If-Range")
            if if_range:
                headers["If-Range"] = if_range
            path = target.path + (("?" + target.query) if target.query else "")
            # googlevideo intermittently 403s under request bursts (the same URL
            # flips 403<->206 within minutes). Retry a couple of times before
            # passing the failure through, so playback survives a flap.
            resp = body = None
            for attempt in range(3):
                conn = http.client.HTTPSConnection(target.netloc, timeout=30)
                try:
                    conn.request("GET", path, headers=headers)
                    resp = conn.getresponse()
                    body = resp.read()
                finally:
                    conn.close()
                    conn = None
                if resp.status != 403 or attempt == 2:
                    break
                log(f"media proxy: upstream 403, retrying ({attempt + 1}/2) after 2.5s")
                time.sleep(2.5)

            self.send_response(resp.status)
            self._cors()
            for h in ("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified"):
                v = resp.getheader(h)
                if v:
                    self.send_header(h, v)
            self.send_header("Cache-Control", "private, no-store")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)
        except Exception as e:  # noqa: BLE001
            log(f"media proxy failed: {e!r}")
            if not self.wfile.closed:
                try:
                    self._json({"error": f"media proxy failed: {e}"}, 502)
                except Exception:
                    pass
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass
        return None


class ThreadingServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    ap = argparse.ArgumentParser(description="yt-dlp resolver shim for ArchiveTV")
    ap.add_argument("--port", type=int, default=8099)
    ap.add_argument("--host", default="127.0.0.1",
                    help="bind address (0.0.0.0 only on trusted networks/tunnels)")
    args = ap.parse_args()

    if not shutil.which(YTDLP_BIN) and not os.path.isabs(YTDLP_BIN):
        print(f"error: yt-dlp not found (set YTDLP_BIN or install it: pipx install yt-dlp)", file=sys.stderr)
        sys.exit(1)

    server = ThreadingServer((args.host, args.port), Handler)
    log(f"yt-dlp: {ytdlp_version()} | listening on http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()