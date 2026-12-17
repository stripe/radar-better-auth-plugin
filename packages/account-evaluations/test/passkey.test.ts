import { expect, it, vi } from "vitest";
import { passkey } from "@better-auth/passkey";
import { checkFlow, json, sessionCookies, setup } from "./setup.js";

const credentialId = "test-credential";
const response = { id: credentialId, response: {} };

vi.mock("@simplewebauthn/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@simplewebauthn/server")>()),
  // Substitute the authenticator proof, retaining Better Auth's ceremony and storage.
  verifyRegistrationResponse: async () => ({
    verified: true,
    registrationInfo: {
      aaguid: "test-aaguid",
      credentialDeviceType: "singleDevice",
      credentialBackedUp: false,
      credential: {
        id: credentialId,
        publicKey: new Uint8Array([1]),
        counter: 0,
      },
    },
  }),
  verifyAuthenticationResponse: async () => ({
    verified: true,
    authenticationInfo: { newCounter: 1 },
  }),
}));

function fixture() {
  return setup(
    { resolveCustomer: async (user) => (user.id ? "cus_test" : undefined) },
    {
      plugins: [
        passkey({
          rpID: "localhost",
          registration: {
            requireSession: false,
            resolveUser: async () => ({
              id: "pending-user",
              name: "Passkey User",
            }),
            afterVerification: async ({ ctx, user }) => {
              if (ctx.context.session?.user) return;
              const created = await ctx.context.internalAdapter.createUser(
                {
                  name: user.name,
                  email: "passkey@example.com",
                  emailVerified: true,
                },
                { method: "passkey" },
              );
              return { userId: created.id };
            },
          },
        }),
      ],
    },
    ["passkey"],
  );
}

async function prepareRegistration(
  auth: ReturnType<typeof fixture>,
  loginCookie?: string,
) {
  const options = await auth.request(
    "/passkey/generate-register-options",
    undefined,
    null,
    loginCookie ? { cookie: loginCookie } : {},
  );
  const cookie = [loginCookie, sessionCookies(options)]
    .filter(Boolean)
    .join("; ");
  return (createSession: boolean) =>
    auth.request(
      "/passkey/verify-registration",
      { response, createSession },
      "rse_test123",
      { cookie },
    );
}

it.each([
  { createSession: false, blocked: false },
  { createSession: false, blocked: true },
  { createSession: true, blocked: false },
  { createSession: true, blocked: true },
])(
  "enforces passkey signup (createSession: $createSession, blocked: $blocked)",
  async ({ createSession, blocked }) => {
    const auth = fixture();
    const register = await prepareRegistration(auth);
    await checkFlow(
      {
        fixture: auth,
        activity: "registration",
        attempt: () => register(createSession),
        sessions: createSession ? 1 : 0,
      },
      blocked,
    );
    expect(auth.db.passkey).toHaveLength(blocked ? 0 : 1);
  },
);

it.each([false, true])(
  "enforces passkey authentication (blocked: %s)",
  async (blocked) => {
    const auth = fixture();
    const register = await prepareRegistration(auth);
    await json(await register(false));

    const cookie = sessionCookies(
      await auth.request("/passkey/generate-authenticate-options"),
    );
    await checkFlow(
      {
        fixture: auth,
        attempt: () =>
          auth.request(
            "/passkey/verify-authentication",
            { response },
            "rse_test123",
            { cookie },
          ),
      },
      blocked,
    );
  },
);

it("does not evaluate passkey enrollment for an existing session", async () => {
  const auth = fixture();
  const register = await prepareRegistration(
    auth,
    sessionCookies(await auth.signup()),
  );
  auth.client.evaluate.mockClear();
  await json(await register(true));
  expect(auth.db.passkey).toHaveLength(1);
  expect(auth.client.evaluate).not.toHaveBeenCalled();
});
