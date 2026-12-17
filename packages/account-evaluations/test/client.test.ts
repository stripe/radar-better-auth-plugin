import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuthClient } from "better-auth/client";
import {
  accountEvaluationsClient,
  type AccountEvaluationsClientOptions,
} from "../src/client.js";

const signup = {
  name: "Test",
  email: "test@example.com",
  password: "test-password-123",
};
const createRadarSession = vi.fn();
const Radar = vi.fn((_key: string) => ({ createRadarSession }));

function stubBrowser({ loaded = true } = {}) {
  const browser: { Radar?: typeof Radar } = loaded ? { Radar } : {};
  function makeScript() {
    return Object.assign(new EventTarget(), {
      src: "",
      async: false,
      remove: vi.fn(() => querySelector.mockReturnValue(null)),
    });
  }
  const querySelector = vi.fn<() => ReturnType<typeof makeScript> | null>(
    () => null,
  );
  const createElement = vi.fn(makeScript);
  const appendChild = vi.fn((script: ReturnType<typeof makeScript>) => {
    querySelector.mockReturnValue(script);
  });
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", {
    querySelector,
    createElement,
    head: { appendChild },
  });
  return { browser, makeScript, querySelector, createElement, appendChild };
}

function setup(
  options: AccountEvaluationsClientOptions = {
    publishableKey: "pk_test_placeholder",
  },
) {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => Response.json({ ok: true }));
  const client = createAuthClient({
    baseURL: "http://localhost:3000",
    fetchOptions: { customFetchImpl: fetcher },
    plugins: [accountEvaluationsClient(options)],
  });
  return { client, fetcher };
}

beforeEach(() => {
  vi.clearAllMocks();
  createRadarSession.mockReset();
  createRadarSession.mockResolvedValue({ radarSession: { id: "rse_default" } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("publishable-key client configuration", () => {
  it("collects fresh Radar Sessions for social redirects and ID-token sign-in", async () => {
    stubBrowser();
    const { client, fetcher } = setup();
    await client.signIn.social({ provider: "google", callbackURL: "/welcome" });
    await client.signIn.social({
      provider: "google",
      idToken: { token: "test-token" },
    });
    expect(createRadarSession).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetcher.mock.calls) {
      expect(String(url)).toMatch(/\/sign-in\/social$/);
      expect(new Headers(init?.headers).get("x-stripe-radar-session")).toBe(
        "rse_default",
      );
    }
  });

  it("attaches a Radar Session to the Google One Tap POST", async () => {
    stubBrowser();
    const { client, fetcher } = setup();
    await client.$fetch("/one-tap/callback", {
      method: "POST",
      body: { idToken: "test-token" },
    });
    expect(createRadarSession).toHaveBeenCalledOnce();
    expect(
      new Headers(fetcher.mock.calls[0]?.[1]?.headers).get(
        "x-stripe-radar-session",
      ),
    ).toBe("rse_default");
  });

  it.each([
    "/sign-in/username",
    "/sign-in/phone-number",
    "/sign-in/anonymous",
    "/sign-in/email-otp",
    "/phone-number/verify",
    "/email-otp/verify-email",
    "/siwe/verify",
    "/passkey/verify-registration",
    "/passkey/verify-authentication",
    "/two-factor/verify-totp",
    "/two-factor/verify-otp",
    "/two-factor/verify-backup-code",
    "/sign-in/sso",
  ])("attaches a Radar Session to POST %s", async (path) => {
    stubBrowser();
    const { client, fetcher } = setup({
      publishableKey: "pk_test_placeholder",
      preload: false,
    });
    await client.$fetch(path, { method: "POST", body: {} });
    expect(createRadarSession).toHaveBeenCalledOnce();
    expect(
      new Headers(fetcher.mock.calls[0]?.[1]?.headers).get(
        "x-stripe-radar-session",
      ),
    ).toBe("rse_default");
  });

  it.each([
    ["POST", "/sign-in/magic-link"],
    ["POST", "/device/code"],
    ["GET", "/magic-link/verify"],
    ["GET", "/verify-email"],
    ["GET", "/sso/callback/test-idp"],
  ])("skips collection for %s %s", async (method, path) => {
    stubBrowser();
    const { client, fetcher } = setup({
      publishableKey: "pk_test_placeholder",
      preload: false,
    });
    await client.$fetch(path, { method });
    expect(createRadarSession).not.toHaveBeenCalled();
    expect(
      new Headers(fetcher.mock.calls[0]?.[1]?.headers).get(
        "x-stripe-radar-session",
      ),
    ).toBeNull();
  });

  it("skips collection during SSR and forwards protected requests", async () => {
    const { client, fetcher } = setup();
    expect((await client.signUp.email(signup)).error).toBeNull();
    expect(Radar).not.toHaveBeenCalled();
    expect(
      new Headers(fetcher.mock.calls[0]?.[1]?.headers).get(
        "x-stripe-radar-session",
      ),
    ).toBeNull();
  });

  it("reuses an existing Radar.js instance for fresh signup and login sessions", async () => {
    const { appendChild } = stubBrowser();
    const { client, fetcher } = setup({
      publishableKey: "pk_test_placeholder",
      preload: false,
    });
    createRadarSession
      .mockResolvedValueOnce({ radarSession: { id: "rse_signup" } })
      .mockResolvedValueOnce({ radarSession: { id: "rse_login" } });
    await client.signUp.email(signup);
    await client.signIn.email({
      email: signup.email,
      password: signup.password,
    });
    expect(Radar).toHaveBeenCalledExactlyOnceWith("pk_test_placeholder");
    expect(appendChild).not.toHaveBeenCalled();
    expect(createRadarSession).toHaveBeenCalledTimes(2);
    const authCalls = fetcher.mock.calls.filter(([url]) =>
      /sign-(up|in)\/email$/.test(String(url)),
    );
    expect(
      authCalls.map(([, init]) =>
        new Headers(init?.headers).get("x-stripe-radar-session"),
      ),
    ).toEqual(["rse_signup", "rse_login"]);
  });

  it("preloads a Radar Session in the browser and consumes it on the first auth request", async () => {
    stubBrowser();
    createRadarSession.mockResolvedValueOnce({
      radarSession: { id: "rse_preloaded" },
    });
    const { client, fetcher } = setup();
    await vi.waitFor(() => expect(createRadarSession).toHaveBeenCalledOnce());

    await client.signUp.email(signup);

    expect(Radar).toHaveBeenCalledExactlyOnceWith("pk_test_placeholder");
    expect(createRadarSession).toHaveBeenCalledOnce();
    const authCall = fetcher.mock.calls.find(([url]) =>
      String(url).endsWith("/sign-up/email"),
    );
    expect(
      new Headers(authCall?.[1]?.headers).get("x-stripe-radar-session"),
    ).toBe("rse_preloaded");

    await client.signIn.email({
      email: signup.email,
      password: signup.password,
    });
    expect(createRadarSession).toHaveBeenCalledTimes(2);
    expect(
      new Headers(fetcher.mock.calls[1]?.[1]?.headers).get(
        "x-stripe-radar-session",
      ),
    ).toBe("rse_default");
  });

  it.each(["failure", "timeout"])(
    "retries collection after a preload %s",
    async (outcome) => {
      vi.useFakeTimers();
      vi.stubGlobal("window", {});
      const collect = vi
        .fn<() => Promise<string | undefined>>()
        .mockImplementationOnce(() =>
          outcome === "failure"
            ? Promise.reject(new Error("collection failed"))
            : new Promise(() => {}),
        )
        .mockResolvedValue("rse_retry");
      const { client, fetcher } = setup({
        createRadarSession: collect,
        timeoutMs: 5,
      });
      await vi.runAllTimersAsync();
      expect(collect).toHaveBeenCalledOnce();

      expect((await client.signUp.email(signup)).error).toBeNull();
      expect(collect).toHaveBeenCalledTimes(2);
      expect(
        new Headers(fetcher.mock.calls[0]?.[1]?.headers).get(
          "x-stripe-radar-session",
        ),
      ).toBe("rse_retry");
    },
  );

  it("can disable browser preloading", async () => {
    const { appendChild } = stubBrowser({ loaded: false });
    const { client } = setup({
      publishableKey: "pk_test_placeholder",
      preload: false,
    });
    await client.getSession();
    expect(appendChild).not.toHaveBeenCalled();
    expect(Radar).not.toHaveBeenCalled();
  });

  it("loads Radar.js once for concurrent clients", async () => {
    const { appendChild, browser } = stubBrowser({ loaded: false });
    const first = setup();
    const second = setup({ publishableKey: "pk_test_other" });
    expect(appendChild).toHaveBeenCalledOnce();
    const script = appendChild.mock.calls[0]![0];
    expect(script.src).toBe("https://js.stripe.com/endive/radar.js");
    browser.Radar = Radar;
    script.dispatchEvent(new Event("load"));

    const clients = [first, second];
    await Promise.all(clients.map(({ client }) => client.signUp.email(signup)));
    expect(Radar.mock.calls).toEqual([
      ["pk_test_placeholder"],
      ["pk_test_other"],
    ]);
    for (const { fetcher } of clients) {
      expect(
        new Headers(fetcher.mock.calls[0]?.[1]?.headers).get(
          "x-stripe-radar-session",
        ),
      ).toBe("rse_default");
    }
  });

  it("waits for an existing Radar.js script to finish loading", async () => {
    const { appendChild, browser, makeScript, querySelector } = stubBrowser({
      loaded: false,
    });
    const script = makeScript();
    querySelector.mockReturnValue(script);
    const { client } = setup();
    expect(appendChild).not.toHaveBeenCalled();
    expect(Radar).not.toHaveBeenCalled();
    browser.Radar = Radar;
    script.dispatchEvent(new Event("load"));
    await client.signUp.email(signup);
    expect(createRadarSession).toHaveBeenCalledOnce();
  });

  it.each(["error", "load"])(
    "falls back without a session when a script %s event leaves Radar unavailable and retries",
    async (event) => {
      const { appendChild, browser } = stubBrowser({ loaded: false });
      const { client, fetcher } = setup({
        publishableKey: "pk_test_placeholder",
        preload: false,
      });
      const first = client.signUp.email(signup);
      await vi.waitFor(() => expect(appendChild).toHaveBeenCalledOnce());
      const failed = appendChild.mock.calls[0]![0];
      failed.dispatchEvent(new Event(event));
      expect((await first).error).toBeNull();
      expect(failed.remove).toHaveBeenCalledOnce();
      expect(
        new Headers(fetcher.mock.calls[0]?.[1]?.headers).get(
          "x-stripe-radar-session",
        ),
      ).toBeNull();
      const retry = client.signUp.email(signup);
      await vi.waitFor(() => expect(appendChild).toHaveBeenCalledTimes(2));
      browser.Radar = Radar;
      appendChild.mock.calls[1]![0].dispatchEvent(new Event("load"));
      expect((await retry).error).toBeNull();
      expect(
        new Headers(fetcher.mock.calls[1]?.[1]?.headers).get(
          "x-stripe-radar-session",
        ),
      ).toBe("rse_default");
    },
  );

  it("continues without a session when Radar.js cannot create one", async () => {
    stubBrowser();
    const { client, fetcher } = setup();
    createRadarSession.mockResolvedValueOnce({
      error: { message: "collection failed" },
    });
    expect((await client.signUp.email(signup)).error).toBeNull();
    expect(
      new Headers(fetcher.mock.calls[0]?.[1]?.headers).get(
        "x-stripe-radar-session",
      ),
    ).toBeNull();
  });

  it("never loads Radar.js when a custom collector is provided", async () => {
    const { appendChild } = stubBrowser({ loaded: false });
    const { client, fetcher } = setup({
      createRadarSession: async () => "rse_mock",
    });
    await client.signUp.email(signup);
    expect(appendChild).not.toHaveBeenCalled();
    expect(
      new Headers(fetcher.mock.calls[0]?.[1]?.headers).get(
        "x-stripe-radar-session",
      ),
    ).toBe("rse_mock");
  });

  it.each(["", "sk_test_wrong"])(
    "rejects an invalid publishable key",
    (publishableKey) => {
      expect(() => accountEvaluationsClient({ publishableKey })).toThrow(
        "publishableKey",
      );
    },
  );
});
