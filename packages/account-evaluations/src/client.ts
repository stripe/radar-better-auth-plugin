import type { BetterAuthClientPlugin } from "better-auth/client";
import type { accountEvaluations } from "./index.js";
import { RADAR_SESSION_HEADER, browserCollectionPaths } from "./shared.js";

export { RADAR_SESSION_HEADER } from "./shared.js";

const RADAR_SCRIPT_URL = "https://js.stripe.com/endive/radar.js";

function isCollectionDestination(url: URL | string, baseURL?: string) {
  if (!baseURL) return false;
  try {
    const origin = globalThis.location?.origin;
    const base = new URL(baseURL, origin);
    const target = new URL(url, origin);
    const prefix = base.pathname.replace(/\/$/, "");
    return (
      target.origin === base.origin &&
      browserCollectionPaths.some((path) => target.pathname === prefix + path)
    );
  } catch {
    // A relative URL without a browser origin has no known destination.
    return false;
  }
}

type RadarFactory = (publishableKey: string) => {
  createRadarSession(): Promise<{
    radarSession?: { id: string };
    error?: unknown;
  }>;
};

let radarScriptPromise: Promise<RadarFactory> | undefined;

async function loadRadar(): Promise<RadarFactory> {
  const loadError = () =>
    new Error("Radar.js could not load. Please try again.");
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw loadError();
  }

  const browser = window as Window & { Radar?: RadarFactory };
  if (typeof browser.Radar === "function") return browser.Radar;

  radarScriptPromise ??= new Promise<RadarFactory>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${RADAR_SCRIPT_URL}"]`,
    );
    const script = existing ?? document.createElement("script");
    const finish = () => {
      script.removeEventListener("load", finish);
      script.removeEventListener("error", finish);
      if (typeof browser.Radar === "function") {
        resolve(browser.Radar);
      } else {
        script.remove();
        reject(loadError());
      }
    };
    script.addEventListener("load", finish);
    script.addEventListener("error", finish);
    if (!existing) {
      script.src = RADAR_SCRIPT_URL;
      script.async = true;
      document.head.appendChild(script);
    }
  }).finally(() => {
    radarScriptPromise = undefined;
  });
  return radarScriptPromise;
}

export type AccountEvaluationsClientOptions = (
  | {
      /** Loads Radar.js for Radar collection. */
      publishableKey: string;
      createRadarSession?: never;
    }
  | {
      /** Custom Radar collector. */
      createRadarSession: () => Promise<string | undefined>;
      publishableKey?: never;
    }
) & {
  /** Preload one browser session. Default: true. */
  preload?: boolean;
  /** Collection timeout. Default: 10 seconds. */
  timeoutMs?: number;
};

export function accountEvaluationsClient(
  options: AccountEvaluationsClientOptions,
) {
  const timeoutMs = options.timeoutMs ?? 10_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0)
    throw new Error("timeoutMs must be a positive integer.");
  if (
    !options.createRadarSession &&
    !options.publishableKey?.startsWith("pk_")
  ) {
    throw new Error("A Stripe publishableKey is required.");
  }
  let radar: ReturnType<RadarFactory> | undefined;
  const createRadarSession =
    options.createRadarSession ??
    (async () => {
      if (!radar) {
        const Radar = await loadRadar();
        radar ??= Radar(options.publishableKey!);
      }
      const { radarSession, error } = await radar.createRadarSession();
      if (error || !radarSession)
        throw new Error("Device verification failed. Please try again.");
      return radarSession.id;
    });

  async function collectRadarSession() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const session = await Promise.race([
        createRadarSession(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error("Device verification timed out. Please try again."),
              ),
            timeoutMs,
          );
        }),
      ]);
      if (!session || !/^rse_[a-zA-Z0-9_]{1,250}$/.test(session))
        throw new Error("Device verification failed. Please try again.");
      return session;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  let preloadedSession: Promise<string> | undefined;
  if (options.preload !== false && typeof window !== "undefined") {
    preloadedSession = collectRadarSession();
    void preloadedSession.catch(() => {
      preloadedSession = undefined;
    });
  }

  return {
    id: "account-evaluations",
    $InferServerPlugin: {} as ReturnType<typeof accountEvaluations>,
    fetchPlugins: [
      {
        id: "account-evaluations-radar-session",
        name: "Account Evaluations Radar Session",
        hooks: {
          async onRequest(ctx) {
            if (
              ctx.method.toUpperCase() !== "POST" ||
              !isCollectionDestination(ctx.url, ctx.baseURL)
            )
              return;
            // Discard caller tokens to avoid reuse.
            const headers = new Headers(ctx.headers);
            headers.delete(RADAR_SESSION_HEADER);
            try {
              const pending = preloadedSession ?? collectRadarSession();
              preloadedSession = undefined;
              headers.set(RADAR_SESSION_HEADER, await pending);
              // Fetch may forward custom headers when following an HTTP redirect.
              return {
                ...ctx,
                headers,
                redirect: ctx.redirect === "manual" ? "manual" : "error",
              };
            } catch {
              // The server derives sessionless details from the request.
            }
            return { ...ctx, headers };
          },
        },
      },
    ],
  } satisfies BetterAuthClientPlugin;
}
