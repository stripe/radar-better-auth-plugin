export const RADAR_SESSION_HEADER = "x-stripe-radar-session";

export const MAX_ID_LENGTH = 50;
export const MAX_CONTACT_EMAIL_LENGTH = 5_000;

export function radarSessionId(value: unknown) {
  if (typeof value !== "string") return;
  const id = value.slice(0, MAX_ID_LENGTH);
  return /^rse_[a-zA-Z0-9_]+$/.test(id) ? id : undefined;
}
