import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import { VitePWA } from "vite-plugin-pwa";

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
        workbox: {
          // License texts under /licenses are static files, not app routes.
          navigateFallbackDenylist: [/\/licenses\//],
          globPatterns: [
            "**/*.{js,css,html,ico,png,svg,mp3,webp,hdr}",
            "assets/jolt-physics.wasm-*.wasm",
            "models/thoroughbred.glb",
          ],
        },
      }),
  ],
  build: {
    outDir: mode === "benchmark" ? "dist/benchmark" : "dist",
    // Keep each executable chunk below the service worker's 2 MiB precache limit.
    rolldownOptions:
      mode === "benchmark"
        ? { input: "renderer-benchmark.html" }
        : {
            output: {
              // three core only; addons under examples/jsm stay with the scenes that use them.
              codeSplitting: { groups: [{ name: "three", test: /[\\/]node_modules[\\/]three[\\/]build[\\/]/ }] },
            },
          },
    sourcemap: true,
  },
}));
