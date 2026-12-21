import { defineConfig } from "vite";
import { ytDevMiddleware } from "./dev/yt-dev-middleware.mjs";

export default defineConfig({
  base: "./",
  plugins: [
    {
      name: "yt-request-line-dev-api",
      configureServer(server) {
        server.middlewares.use(ytDevMiddleware);
      },
    },
  ],
  server: {
    proxy: {
      "/api/broadcast": {
        target: "https://spelunkr.tv",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/broadcast/, "/broadcast"),
      },
      "/api/audio": {
        target: "https://audio.spelunkr.tv",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/audio/, "/bumps"),
      },
      "/api/media": {
        target: "https://archive.org",
        changeOrigin: true,
        followRedirects: true,
        rewrite: (path) => path.replace(/^\/api\/media/, "/download"),
      },
    },
  },
});
