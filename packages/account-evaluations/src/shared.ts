export const RADAR_SESSION_HEADER = "x-stripe-radar-session";
const twoFactorPaths = [
  "/two-factor/verify-totp",
  "/two-factor/verify-otp",
  "/two-factor/verify-backup-code",
] as const;

const browserProtectedPaths = [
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
  "/siwe/verify",
  "/passkey/verify-registration",
  "/passkey/verify-authentication",
  ...twoFactorPaths,
] as const;

export const browserCollectionPaths = [
  ...browserProtectedPaths,
  // Starts the OIDC redirect but never creates a user or session itself.
  "/sign-in/sso",
] as const;

export function isTwoFactorVerification(path: string | undefined) {
  return twoFactorPaths.some((entry) => entry === path);
}

export function isOAuthCallback(path: string | undefined) {
  return (
    path === "/oauth-proxy-callback" ||
    path === "/sso/callback" ||
    (!!path &&
      (/^\/callback\/[^/]+(?:\/oauth-proxy)?$/.test(path) ||
        /^\/sso\/callback\/[^/]+$/.test(path)))
  );
}

const protectedPaths = [
  ...browserProtectedPaths,
  "/verify-email",
  "/magic-link/verify",
  "/device/token",
  "/electron/token",
] as const;

export function isProtectedPath(path: string | undefined) {
  return (
    protectedPaths.some((entry) => entry === path) ||
    isOAuthCallback(path) ||
    (!!path && /^\/sso\/saml2\/sp\/acs\/[^/]+$/.test(path))
  );
}
