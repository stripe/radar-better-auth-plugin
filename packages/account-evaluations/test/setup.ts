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
  models: string[] = [],
) {
  const db: Record<string, Array<Record<string, unknown>>> = {
    user: [],
    session: [],
    account: [],
    verification: [],
    ...Object.fromEntries(models.map((name) => [name, []])),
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
    body?: object,
    radar: string | null = "rse_test123",
    additionalHeaders: Record<string, string> = {},
  ) {
    return auth.handler(
      new Request(`http://localhost:3000/api/auth${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          ...(body === undefined
            ? {}
            : {
                "content-type":
                  body instanceof URLSearchParams
                    ? "application/x-www-form-urlencoded"
                    : "application/json",
              }),
          origin: "http://localhost:3000",
          ...(radar !== null ? { "x-stripe-radar-session": radar } : {}),
          ...additionalHeaders,
        },
        body: body instanceof URLSearchParams ? body : JSON.stringify(body),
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
    signup,
    login,
    setScore: (value: number) => {
      score = value;
    },
  };
}

type Fixture = ReturnType<typeof setup>;
export type Flow = {
  fixture: Fixture;
  attempt: () => Promise<Response>;
  activity?: "registration" | "login";
  evidence?: object;
  allowedStatus?: number;
  blockedStatus?: number;
  allowedLocation?: string;
  sessions?: number;
  tokenField?: string;
};

export async function checkFlow(flow: Flow, blocked: boolean) {
  const {
    fixture: { db, client, setScore },
    activity = "login",
    evidence = { radar_session: "rse_test123" },
  } = flow;
  const userCount = db.user!.length;
  const sessionCount = db.session!.length;
  client.evaluate.mockClear();
  client.reportDecision.mockClear();
  setScore(blocked ? 80 : 20);
  const response = await flow.attempt();
  const expectedStatus = blocked
    ? (flow.blockedStatus ?? 403)
    : (flow.allowedStatus ?? 200);
  expect(response.status, await response.clone().text()).toBe(expectedStatus);
  if (blocked && expectedStatus === 302)
    expect(response.headers.get("location")).toContain("error=");
  if (!blocked && flow.allowedLocation) {
    expect(response.headers.get("location")).toBe(flow.allowedLocation);
  }
  if (!blocked && flow.tokenField) {
    expect(await response.json()).toHaveProperty(
      flow.tokenField,
      expect.any(String),
    );
  }
  const account =
    activity === "login"
      ? { customerId: "cus_test" }
      : { contactEmail: expect.any(String) };
  expect(client.evaluate).toHaveBeenCalledExactlyOnceWith({
    ...account,
    activity,
    clientDetails: evidence,
  });
  expect(client.reportDecision).toHaveBeenCalledExactlyOnceWith({
    ...account,
    activity,
    evaluationId: "acctevl_test123",
    status: blocked ? "blocked" : "allowed",
  });
  expect(db.user).toHaveLength(
    userCount + (!blocked && activity === "registration" ? 1 : 0),
  );
  expect(db.session).toHaveLength(
    sessionCount + (blocked ? 0 : (flow.sessions ?? 1)),
  );
}

export function authPath(url: string) {
  const { pathname, search } = new URL(url);
  return pathname.replace(/^\/api\/auth/, "") + search;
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

export async function json<T = unknown>(response: Response): Promise<T> {
  expect(response.ok, await response.clone().text()).toBe(true);
  return response.json() as Promise<T>;
}
