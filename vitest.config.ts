import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["packages/*/src/**/*.test.ts", "packages/*/test/**/*.test.ts", "scripts/**/*.test.ts"],
          exclude: ["**/*.corpus.test.ts", "**/dist/**", "**/node_modules/**"],
          environment: "node",
        },
      },
      {
        test: {
          name: "corpus",
          include: ["packages/testkit/**/*.corpus.test.ts"],
          exclude: ["**/dist/**", "**/node_modules/**"],
          environment: "node",
          testTimeout: 120_000,
        },
      },
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary", "lcov"],
      include: ["packages/core/src/**/*.ts", "packages/engine/src/**/*.ts"],
      exclude: ["**/*.test.ts", "**/dist/**"],
    },
  },
});
