import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)).replace(/[\\/]$/, "") } },
  test: {
    include: ["lib/**/*.test.ts", "evals/**/*.test.ts"],
    testTimeout: 30_000,
    // The integration tests share one database.
    fileParallelism: false,
  },
});
