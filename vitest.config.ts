import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Test against workspace sources, not built dist/.
    alias: {
      "@mcp-skeleton/core": fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url)),
      // The chat app's "@/..." imports, so route handlers can be tested directly.
      "@/": fileURLToPath(new URL("./apps/chat/src/", import.meta.url)),
    },
  },
  test: {
    include: ["packages/*/tests/**/*.test.ts", "servers/*/tests/**/*.test.ts", "apps/*/tests/**/*.test.ts"],
  },
});
