import { defineConfig } from "vitest/config";

export default defineConfig({
  // models.test.ts が glb を data URL として読む
  assetsInclude: ["**/*.glb"],
  test: {
    environment: "node",
    include: ["src/**/__tests__/**/*.test.ts"],
  },
});
