import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import { VitePWA } from "vite-plugin-pwa";
import { stripGlslPlugin } from "./tools/stripGlsl.ts";

// jolt-physics' Emscripten build imports node:module only when running under Node.
// Give the browser build an inert stub instead of Vite's externalized shim (and its warning).
const joltNodeModuleStub = (): Plugin => ({
  name: "jolt-node-module-stub",
  enforce: "pre",
  resolveId(id, importer) {
    if (id === "node:module" && importer?.includes("jolt-physics")) return "\0jolt-node-module";
  },
  load(id) {
    if (id === "\0jolt-node-module") {
      return 'export function createRequire() { throw new Error("node:module is unavailable in the browser"); }';
    }
  },
});

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    joltNodeModuleStub(),
    stripGlslPlugin(),
    mode !== "benchmark" &&
      VitePWA({
        registerType: "autoUpdate",
        manifest: {
          name: "ルーレットアプリ",
          short_name: "ルーレット",
          description: "シンプルなルーレットアプリケーション",
          theme_color: "#ffffff",
          background_color: "#ffffff",
          display: "standalone",
          icons: [
            {
              src: "pwa-192x192.png",
              sizes: "192x192",
              type: "image/png",
            },
            {
              src: "pwa-512x512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "any maskable",
            },
          ],
        },
        integration: {
          // Also precache the chunks named in index.html: all that the page needs to start, however they are split.
          beforeBuildServiceWorker: ({ workbox }) => {
            const page = readFileSync(`${workbox.globDirectory}/index.html`, "utf8");
            workbox.globPatterns!.push(...page.match(/assets\/[\w.-]+/g)!);
          },
        },
        workbox: {
          // Pages come from the first route below, not straight from the precache.
          navigateFallback: null,
          directoryIndex: null,
          // Precache only the app shell, so that visitors who never open the race don't download it.
          // Its chunks, models and textures are cached when they are used. The very first visit starts without the
          // worker, so a race opened then works offline after it was opened once more.
          globPatterns: ["index.html", "registerSW.js", "*.{ico,png,svg}", "sounds/*.mp3"],
          runtimeCaching: [
            {
              // The race chunks of an older page left the server with the next deploy, so take the page from the server
              // too. The precached one is for when the network is missing or slow.
              // License texts under /licenses are static files, not app routes.
              urlPattern: ({ request, url }) => request.mode === "navigate" && !url.pathname.startsWith("/licenses/"),
              // NetworkFirst would keep a copy of the page for every address, and those outlive their chunks.
              handler: async ({ request }) => {
                const page = fetch(request);
                const slow = new Promise<undefined>(resolve => setTimeout(resolve, 3000));
                const newest = await Promise.race([page.catch(() => undefined), slow]);
                return newest ?? (await caches.match("index.html", { ignoreSearch: true })) ?? page;
              },
            },
            {
              // Hashed names never change content.
              urlPattern: ({ sameOrigin, url }) => sameOrigin && url.pathname.startsWith("/assets/"),
              handler: "CacheFirst",
              options: {
                cacheName: "race-assets",
                // Room for a few deploys' worth of chunks and models before the oldest are dropped.
                expiration: { maxEntries: 60, maxAgeSeconds: 30 * 24 * 60 * 60, purgeOnQuotaError: true },
              },
            },
            {
              // These names are not hashed. Ask the server each time, or new code could draw with old pictures.
              urlPattern: ({ sameOrigin, url }) => sameOrigin && /^\/(models|textures)\//.test(url.pathname),
              handler: "NetworkFirst",
              options: {
                cacheName: "race-media",
                networkTimeoutSeconds: 3,
                cacheableResponse: { statuses: [200] },
                expiration: { maxEntries: 60, maxAgeSeconds: 30 * 24 * 60 * 60, purgeOnQuotaError: true },
              },
            },
          ],
        },
      }),
  ],
  build: {
    outDir: mode === "benchmark" ? "dist/benchmark" : "dist",
    // three is its own chunk so that it stays cached across deploys that only change the app.
    rolldownOptions:
      mode === "benchmark"
        ? { input: "renderer-benchmark.html" }
        : {
            input: ["index.html", "news-dance.html"],
            output: {
              // three core only; addons under examples/jsm stay with the scenes that use them.
              codeSplitting: { groups: [{ name: "three", test: /[\\/]node_modules[\\/]three[\\/]build[\\/]/ }] },
            },
          },
    sourcemap: true,
  },
}));
