import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    testTimeout: 30000,
    // Integration tests run serially to share the test DB safely
    forks: { singleFork: true },
  },
});
