import { expect, it } from "vitest";
import {
  anonymous,
  deviceAuthorization,
  emailOTP,
  magicLink,
  phoneNumber,
  siwe,
  twoFactor,
  username,
} from "better-auth/plugins";
import { electron } from "@better-auth/electron";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { generateCodeChallenge } from "better-auth/oauth2";
import {
  setup,
  password,
  authPath,
  checkFlow,
  json,
  sessionCookies,
  type Flow,
} from "./setup.js";

const email = "user@example.com";
const phone = "+14155550123";
const headers = { "x-forwarded-for": "203.0.113.4" };
const config = { resolveCustomer: async () => "cus_test" };
const cases: Record<string, () => Promise<Flow>> = {
  "/sign-in/username": async () => {
    const fixture = setup(config, { plugins: [username()] });
    await json(
      await fixture.request("/sign-up/email", {
        name: "User",
        email,
        username: "testuser",
        password,
      }),
    );
    return {
      fixture,
      attempt: () =>
        fixture.request("/sign-in/username", {
          username: "testuser",
          password,
        }),
    };
  },
  "/sign-in/phone-number": async () => {
    const { fixture, otp } = phoneFixture();
    const cookie = sessionCookies(await fixture.signup());
    await otp();
    await json(
      await fixture.request(
        "/phone-number/verify",
        { phoneNumber: phone, code: otp.code, updatePhoneNumber: true },
        null,
        { cookie },
      ),
    );
    return {
      fixture,
      attempt: () =>
        fixture.request("/sign-in/phone-number", {
          phoneNumber: phone,
          password,
        }),
    };
  },
  "/phone-number/verify": async () => {
    const { fixture, otp } = phoneFixture();
    await otp();
    return {
      fixture,
      activity: "registration",
      attempt: () =>
        fixture.request("/phone-number/verify", {
          phoneNumber: phone,
          code: otp.code,
        }),
    };
  },
  "/sign-in/anonymous": async () => {
    const fixture = setup({}, { plugins: [anonymous()] });
    return {
      fixture,
      activity: "registration",
      attempt: () => fixture.request("/sign-in/anonymous", {}),
    };
  },
  "/sign-in/email-otp": async () => {
    const { fixture, send } = emailOTPFixture();
    const otp = await send("sign-in");
    return {
      fixture,
      activity: "registration",
      attempt: () => fixture.request("/sign-in/email-otp", { email, otp }),
    };
  },
  "/email-otp/verify-email": async () => {
    const { fixture, send } = emailOTPFixture(true);
    await json(await fixture.signup());
    const otp = await send("email-verification");
    return {
      fixture,
      attempt: () => fixture.request("/email-otp/verify-email", { email, otp }),
    };
  },
  "/verify-email": async () => {
    let path = "";
    const fixture = setup(config, {
      emailVerification: {
        autoSignInAfterVerification: true,
        sendOnSignUp: true,
        sendVerificationEmail: async ({ url }) => {
          path = authPath(url);
        },
      },
    });
    await json(await fixture.signup());
    return {
      fixture,
      attempt: () => fixture.request(path, undefined, null, headers),
      allowedStatus: 302,
      evidence: { data: { ip: headers["x-forwarded-for"] } },
    };
  },
  "/magic-link/verify": async () => {
    let path = "";
    const fixture = setup(
      {},
      {
        plugins: [
          magicLink({
            sendMagicLink: async ({ url }) => {
              path = authPath(url);
            },
          }),
        ],
      },
    );
    await json(
      await fixture.request("/sign-in/magic-link", { email, callbackURL: "/" }),
    );
    return {
      fixture,
      activity: "registration",
      attempt: () => fixture.request(path, undefined, null, headers),
      evidence: { data: { ip: headers["x-forwarded-for"] } },
      allowedStatus: 302,
      blockedStatus: 302,
    };
  },
  "/siwe/verify": async () => {
    const fixture = setup(
      {},
      {
        plugins: [
          siwe({
            domain: "localhost:3000",
            getNonce: async () => "exampleNonce",
            verifyMessage: async ({ signature }) =>
              signature === "fixture-signature",
          }),
        ],
      },
      ["walletAddress"],
    );
    const { nonce } = await json<{ nonce: string }>(
      await fixture.request("/siwe/nonce", {}),
    );
    const message = [
      "localhost:3000 wants you to sign in with your Ethereum account:",
      "0x0000000000000000000000000000000000000001",
      "",
      "",
      "URI: http://localhost:3000",
      "Version: 1",
      "Chain ID: 1",
      `Nonce: ${nonce}`,
      `Issued At: ${new Date().toISOString()}`,
    ].join("\n");
    return {
      fixture,
      activity: "registration",
      attempt: () =>
        fixture.request("/siwe/verify", {
          message,
          signature: "fixture-signature",
        }),
    };
  },
  "/device/token": async () => {
    const fixture = setup(config, { plugins: [deviceAuthorization()] }, [
      "deviceCode",
    ]);
    const cookie = sessionCookies(await fixture.signup());
    const client_id = "test-client";
    const { device_code, user_code } = await json<{
      device_code: string;
      user_code: string;
    }>(await fixture.request("/device/code", { client_id }));
    await json(
      await fixture.request(`/device?user_code=${user_code}`, undefined, null, {
        cookie,
      }),
    );
    await json(
      await fixture.request("/device/approve", { userCode: user_code }, null, {
        cookie,
      }),
    );
    return {
      fixture,
      tokenField: "access_token",
      attempt: () =>
        fixture.request(
          "/device/token",
          {
            client_id,
            device_code,
            grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          },
          null,
          headers,
        ),
      evidence: { data: { ip: headers["x-forwarded-for"] } },
    };
  },
  "/electron/token": async () => {
    const fixture = setup(config, { plugins: [electron()] });
    const cookie = sessionCookies(await fixture.signup());
    const code_verifier = "local-test-pkce-verifier".repeat(2);
    const state = "local-test-state";
    const query = new URLSearchParams({
      client_id: "electron",
      state,
      code_challenge: await generateCodeChallenge(code_verifier),
    });
    const { electron_authorization_code: token } = await json<{
      electron_authorization_code: string;
    }>(
      await fixture.request(`/electron/transfer-user?${query}`, {}, null, {
        cookie,
      }),
    );
    return {
      fixture,
      tokenField: "token",
      attempt: () =>
        fixture.request(
          "/electron/token",
          { token, state, code_verifier },
          null,
          headers,
        ),
      evidence: { data: { ip: headers["x-forwarded-for"] } },
    };
  },
};

for (const [path, prepare] of Object.entries(cases)) {
  it.each([false, true])(
    `${path} enforces Radar (blocked: %s)`,
    async (blocked) => {
      await checkFlow(await prepare(), blocked);
    },
  );
}

for (const method of ["totp", "otp", "backup-code"] as const) {
  it.each([false, true])(
    `/two-factor/verify-${method} enforces Radar (blocked: %s)`,
    async (blocked) => {
      let otp = "";
      const fixture = setup(
        config,
        {
          plugins: [
            twoFactor({
              otpOptions: {
                sendOTP: async ({ otp: value }) => {
                  otp = value;
                },
              },
            }),
          ],
        },
        ["twoFactor"],
      );

      let cookie = sessionCookies(await fixture.signup());
      const { totpURI, backupCodes } = await json<{
        totpURI?: string;
        backupCodes: string[];
      }>(
        await fixture.request(
          "/two-factor/enable",
          { password, ...(method === "otp" ? { method } : {}) },
          null,
          { cookie },
        ),
      );
      let code: () => string | Promise<string>;
      if (method === "otp") {
        code = async () => {
          await json(
            await fixture.request("/two-factor/send-otp", {}, null, { cookie }),
          );
          return otp;
        };
      } else {
        const secret = new URL(totpURI!).searchParams.get("secret")!;
        const totp = () =>
          createOTP(new TextDecoder().decode(base32.decode(secret))).totp();
        await json(
          await fixture.request(
            "/two-factor/verify-totp",
            { code: await totp() },
            null,
            { cookie },
          ),
        );
        code = method === "totp" ? totp : () => backupCodes[0]!;
      }
      expect(fixture.client.evaluate).toHaveBeenCalledTimes(1); // Signup only; enrollment rotates the existing session.
      fixture.client.reportDecision.mockClear();

      const challenge = await fixture.login();
      expect(await json(challenge.clone())).toMatchObject({
        twoFactorRedirect: true,
      });
      expect(fixture.client.reportDecision).not.toHaveBeenCalled();
      cookie = sessionCookies(challenge);
      const factor = await code();
      await checkFlow(
        {
          fixture,
          attempt: () =>
            fixture.request(
              `/two-factor/verify-${method}`,
              { code: factor },
              "rse_test123",
              { cookie },
            ),
        },
        blocked,
      );
    },
  );
}

it("does not evaluate email and phone verification when they only update contact details", async () => {
  const { fixture, send } = emailOTPFixture();
  await json(await fixture.signup());
  const otp = await send("email-verification");
  fixture.client.evaluate.mockClear();
  expect(
    await json(
      await fixture.request("/email-otp/verify-email", { email, otp }),
    ),
  ).toMatchObject({ token: null });
  expect(fixture.client.evaluate).not.toHaveBeenCalled();

  const phoneSetup = phoneFixture();
  const cookie = sessionCookies(await phoneSetup.fixture.signup());
  await phoneSetup.otp();
  phoneSetup.fixture.client.evaluate.mockClear();
  await json(
    await phoneSetup.fixture.request(
      "/phone-number/verify",
      {
        phoneNumber: phone,
        code: phoneSetup.otp.code,
        updatePhoneNumber: true,
      },
      null,
      { cookie },
    ),
  );
  expect(phoneSetup.fixture.client.evaluate).not.toHaveBeenCalled();
});

function phoneFixture() {
  const otp = Object.assign(
    async () => {
      await json(
        await fixture.request("/phone-number/send-otp", { phoneNumber: phone }),
      );
    },
    { code: "" },
  );
  const fixture = setup(
    { resolveCustomer: async (user) => (user.id ? "cus_test" : undefined) },
    {
      plugins: [
        phoneNumber({
          sendOTP: ({ code }) => {
            otp.code = code;
          },
          signUpOnVerification: { getTempEmail: () => "phone@example.com" },
        }),
      ],
    },
  );
  return { fixture, otp };
}

function emailOTPFixture(autoSignInAfterVerification = false) {
  let otp = "";
  const fixture = setup(autoSignInAfterVerification ? config : {}, {
    emailVerification: { autoSignInAfterVerification },
    plugins: [
      emailOTP({
        sendVerificationOTP: async ({ otp: value }) => {
          otp = value;
        },
      }),
    ],
  });
  async function send(type: "sign-in" | "email-verification") {
    await json(
      await fixture.request("/email-otp/send-verification-otp", {
        email,
        type,
      }),
    );
    return otp;
  }
  return { fixture, send };
}
