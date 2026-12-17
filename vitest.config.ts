import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "tests/integration/*.test.ts"],
    // Let Vitest mock the Google token verifier imported by One Tap.
    server: { deps: { inline: ["better-auth"] } },
  },
});
