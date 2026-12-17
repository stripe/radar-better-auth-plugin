export const RADAR_SESSION_HEADER = "x-stripe-radar-session";
export const browserCollectionPaths = [
  "/sign-up/email",
  "/sign-in/email",
  "/sign-in/social",
  "/one-tap/callback",
  "/sign-in/username",
  "/sign-in/phone-number",
  "/sign-in/anonymous",
  "/sign-in/email-otp",
  "/phone-number/verify",
  "/email-otp/verify-email",
] as const;

export function isSocialCallback(path: string | undefined) {
  return (
    path === "/oauth-proxy-callback" ||
    (!!path && /^\/callback\/[^/]+(?:\/oauth-proxy)?$/.test(path))
  );
}

export function isProtectedPath(path: string | undefined) {
  return (
    browserCollectionPaths.some((entry) => entry === path) ||
    path === "/verify-email" ||
    path === "/magic-link/verify" ||
    isSocialCallback(path)
  );
}
