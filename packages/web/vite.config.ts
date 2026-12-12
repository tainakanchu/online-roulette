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
        // Rapier embeds its WASM in the lazy race chunk, including for offline races.
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        globPatterns: ["**/*.{js,css,html,ico,png,svg,mp3,webp,hdr}", "assets/jolt-physics.wasm-*.wasm", "models/{thoroughbred,jockey-silks}.glb"],
      },
    }),
  ],
  build: {
    outDir: mode === "benchmark" ? "dist/benchmark" : "dist",
    rollupOptions: mode === "benchmark" ? { input: "renderer-benchmark.html" } : undefined,
    sourcemap: true,
  },
}));
