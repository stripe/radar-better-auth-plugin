export const RADAR_SESSION_HEADER = "x-stripe-radar-session";
export const protectedPaths = [
  "/sign-up/email",
  "/sign-in/email",
  "/sign-in/social",
  // For Google One Tap. Note that while this is a 'callback' with respect to the Google one tap flow,
  // it is a signup/signin path (not an oauth callback) with respect to our flow!
  "/one-tap/callback",
] as const;

export function isSocialCallback(path: string | undefined) {
  return (
    path === "/oauth-proxy-callback" ||
    (!!path && /^\/callback\/[^/]+(?:\/oauth-proxy)?$/.test(path))
  );
}

export function isProtectedPath(path: string | undefined) {
  return (
    protectedPaths.some((entry) => entry === path) || isSocialCallback(path)
  );
}
