/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "jsdom",
  moduleNameMapper: {
    "^@tainakanchu/roulette-core$": "<rootDir>/../core/src/index.ts",
    "^@/(.*)$": "<rootDir>/src/$1",
  },
  testMatch: ["**/__tests__/**/*.test.ts"],
  // r187's CommonJS entry delegates to ESM. Jest (CommonJS) needs to transform that build.
  transformIgnorePatterns: ["/node_modules/(?!three/|\\.pnpm/three@)"],
  transform: {
    "^.+/three/(?:build/.+|examples/jsm/utils/BufferGeometryUtils)\\.js$": "<rootDir>/tools/jest-three.cjs",
    "^.+\\.tsx?$": [
      "ts-jest",
      {
        tsconfig: "tsconfig.test.json",
      },
    ],
  },
  extensionsToTreatAsEsm: [".ts", ".tsx"],
};
