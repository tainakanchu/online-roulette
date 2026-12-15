import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import { VitePWA } from "vite-plugin-pwa";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    mode !== "benchmark" && VitePWA({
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
        globPatterns: ["**/*.{js,css,html,ico,png,svg,mp3,webp,hdr}", "assets/jolt-physics.wasm-*.wasm", "models/thoroughbred.glb"],
      },
    }),
  ],
  build: {
    outDir: mode === "benchmark" ? "dist/benchmark" : "dist",
    // Keep each executable chunk below the service worker's 2 MiB precache limit.
    rollupOptions: mode === "benchmark" ? { input: "renderer-benchmark.html" } : {
      output: { manualChunks: { three: ["three"] } },
    },
    sourcemap: true,
  },
}));
