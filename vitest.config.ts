import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "tests/integration/*.test.ts"],
    // Let Vitest substitute provider proofs while running the real auth handlers.
    server: {
      deps: {
        inline: ["better-auth", "@better-auth/passkey", "@better-auth/sso"],
      },
    },
  },
});
