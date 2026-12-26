import express from "express";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";

const __dirname = dirname(fileURLToPath(import.meta.url));

const app = express();
const PORT = 3134;

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET");
  next();
});

const FEED_URLS = {
  "sky-news":
    "https://linear417-gb-hls1-prd-ak.cdn.skycdp.com/100e/Content/HLS_001_1080_30/Live/channel(skynews)/index_1080-30.m3u8",
  "al-jazeera": "https://live-hls-apps-aje-fa.getaj.net/AJE/index.m3u8",
  cgtn: "https://english-livebkali.cgtn.com/live/encgtn.m3u8"
};

// The proxy only fetches from the channels' own hosts, so it can't be used to
// reach anything else. If a channel moves to a new host, update FEED_URLS.
const ALLOWED_HOSTS = new Set(
  Object.values(FEED_URLS).map((feedUrl) => new URL(feedUrl).host)
);

function isAllowed(url) {
  try {
    const { protocol, host } = new URL(url);
    return protocol === "https:" && ALLOWED_HOSTS.has(host);
  } catch {
    return false;
  }
}

function rewritePlaylist(body, baseUrl) {
  return body
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_, u) => {
          const absolute = new URL(u, baseUrl).toString();
          return `URI="/api/proxy?url=${encodeURIComponent(absolute)}"`;
        });
      }
      const absolute = new URL(trimmed, baseUrl).toString();
      return `/api/proxy?url=${encodeURIComponent(absolute)}`;
    })
    .join("\n");
}

app.get("/api/hls/:slug/playlist.m3u8", async (req, res) => {
  try {
    const manifestUrl = FEED_URLS[req.params.slug];
    if (!manifestUrl) return res.status(404).send("unknown feed");
    const r = await fetch(manifestUrl);
    const text = await r.text();
    res.set("Content-Type", "application/vnd.apple.mpegurl");
    res.send(rewritePlaylist(text, manifestUrl));
  } catch (err) {
    console.error("playlist error:", err.message);
    res.status(500).send(err.message);
  }
});

app.get("/api/proxy", async (req, res) => {
  try {
    const url = req.query.url;
    if (!url) return res.status(400).send("missing url");
    if (!isAllowed(url)) return res.status(403).send("url not allowed");

    const r = await fetch(url);
    const contentType = r.headers.get("content-type") || "";
    const isPlaylist =
      contentType.includes("mpegurl") || url.split("?")[0].endsWith(".m3u8");

    if (isPlaylist) {
      const text = await r.text();
      res.set("Content-Type", "application/vnd.apple.mpegurl");
      return res.send(rewritePlaylist(text, url));
    }

    res.set("Content-Type", contentType || "application/octet-stream");
    const len = r.headers.get("content-length");
    if (len) res.set("Content-Length", len);
    Readable.fromWeb(r.body).pipe(res);
  } catch (err) {
    console.error("proxy error:", err.message);
    res.status(500).send(err.message);
  }
});

app.use(express.static(join(__dirname, "dist")));

app.get("*", (req, res) => {
  res.sendFile(join(__dirname, "dist", "index.html"));
});

app.listen(PORT, () => {
  console.log(`Live News Feeds on http://localhost:${PORT}`);
});
