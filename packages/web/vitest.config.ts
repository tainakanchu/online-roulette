import { defineConfig } from "vitest/config";

export default defineConfig({
  // models.test.ts が glb を data URL として読む
  assetsInclude: ["**/*.glb"],
  test: {
    environment: "node",
    include: ["src/**/__tests__/**/*.test.ts"],
    // 球の物理を何百回も計算するテストがある。混んだ CI で計算が遅いだけなのに落ちないよう、余裕を持たせる
    testTimeout: 60_000,
  },
});
