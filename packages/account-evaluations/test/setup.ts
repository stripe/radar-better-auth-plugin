import { expect, vi } from "vitest";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import {
  accountEvaluations,
  type AccountEvaluationsConfig,
  type AccountEvaluationsClient,
} from "../src/index.js";

export const password = "correct-horse-battery-staple";

export function setup(
  config: Partial<AccountEvaluationsConfig> = {},
  authOptions: Partial<BetterAuthOptions> = {},
) {
  const db: Record<string, Array<Record<string, unknown>>> = {
    user: [],
    session: [],
    account: [],
    verification: [],
    twoFactor: [],
  };
  let score = 20;
  const client = {
    evaluate: vi
      .fn<AccountEvaluationsClient["evaluate"]>()
      .mockImplementation(async ({ activity }) => ({
        id: "acctevl_test123",
        signal:
          activity === "registration"
            ? "user_multi_accounting"
            : "user_account_sharing",
        score,
        riskLevel:
          score >= 75 ? "highest" : score >= 65 ? "elevated" : "normal",
      })),
    reportDecision: vi
      .fn<AccountEvaluationsClient["reportDecision"]>()
      .mockResolvedValue(undefined),
  };
  const auth = betterAuth({
    baseURL: "http://localhost:3000",
    secret: "test-only-secret-with-at-least-32-characters",
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
    ...authOptions,
    plugins: [
      ...(authOptions.plugins ?? []),
      accountEvaluations({ client, ...config } as AccountEvaluationsConfig),
    ],
  });
  async function request(
    path: string,
    body: object,
    radar: string | null = "rse_test123",
    additionalHeaders: Record<string, string> = {},
  ) {
    return auth.handler(
      new Request(`http://localhost:3000/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          ...(radar !== null ? { "x-stripe-radar-session": radar } : {}),
          ...additionalHeaders,
        },
        body: JSON.stringify(body),
      }),
    );
  }
  const signup = (
    email = "user@example.com",
    radar: string | null = "rse_test123",
  ) => request("/sign-up/email", { name: "Test User", email, password }, radar);
  const login = (pw = password) =>
    request("/sign-in/email", { email: "user@example.com", password: pw });
  return {
    auth,
    db,
    client,
    request,
    async postJSON(...args: Parameters<typeof request>) {
      const response = await request(...args);
      expect(response.ok, await response.clone().text()).toBe(true);
      return response.json();
    },
    signup,
    login,
    setScore: (value: number) => {
      score = value;
    },
  };
}

export function sessionCookies(response: Response) {
  expect(response.status).toBe(200);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  expect(cookie).not.toBe("");
  return cookie;
}
