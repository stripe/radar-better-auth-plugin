import { expect, it } from "vitest";
import {
  anonymous,
  emailOTP,
  magicLink,
  phoneNumber,
  twoFactor,
  username,
} from "better-auth/plugins";
import { setup, password, sessionCookies } from "./setup.js";

const email = "user@example.com";
const phone = "+14155550123";
const customer = { resolveCustomer: async () => "cus_test" };
const ip = "203.0.113.4";
const ipHeaders = { "x-forwarded-for": ip };

it("bounds oversized fallback headers before evaluation", async () => {
  const app = setup(customer);
  const limit = "a".repeat(5000);
  await app.postJSON(
    "/sign-up/email",
    { name: "Test", email, password },
    null,
    {
      ...ipHeaders,
      "user-agent": limit + "x",
      referer: limit + "y",
    },
  );
  expect(app.client.evaluate).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      clientDetails: { data: { ip, user_agent: limit, referrer: limit } },
    }),
  );
});

it("blocks username and phone password sign-ins without adding a session", async () => {
  let code = "";
  const app = setup(customer, {
    plugins: [
      username(),
      phoneNumber({
        sendOTP: (otp) => {
          code = otp.code;
        },
      }),
    ],
  });
  const cookie = sessionCookies(
    await app.request("/sign-up/email", {
      name: "User",
      username: "testuser",
      email,
      password,
    }),
  );
  app.client.evaluate.mockClear();
  await app.postJSON("/phone-number/send-otp", { phoneNumber: phone });
  await app.postJSON(
    "/phone-number/verify",
    { phoneNumber: phone, code, updatePhoneNumber: true },
    null,
    { cookie },
  );
  expect(app.client.evaluate).not.toHaveBeenCalled();
  app.setScore(80);
  for (const [path, body] of [
    ["/sign-in/username", { username: "testuser", password }],
    ["/sign-in/phone-number", { phoneNumber: phone, password }],
  ] as const) {
    const response = await app.request(path, body);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: "ACCOUNT_EVALUATION_BLOCKED",
    });
    expect(app.client.reportDecision).toHaveBeenLastCalledWith(
      expect.objectContaining({
        customerId: "cus_test",
        activity: "login",
        status: "blocked",
      }),
    );
  }
  expect(app.db.session).toHaveLength(1);
});

it("reports registration when phone verification creates a user without signing in", async () => {
  let code = "";
  const app = setup(
    {},
    {
      plugins: [
        phoneNumber({
          sendOTP: (otp) => {
            code = otp.code;
          },
          signUpOnVerification: { getTempEmail: () => email },
        }),
      ],
    },
  );
  await app.postJSON("/phone-number/send-otp", { phoneNumber: phone });
  await app.postJSON("/phone-number/verify", {
    phoneNumber: phone,
    code,
    disableSession: true,
  });
  expect(app.db.session).toHaveLength(0);
  expect(app.client.reportDecision).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      contactEmail: email,
      activity: "registration",
      status: "allowed",
    }),
  );
});

it("blocks anonymous signup before creating a user or session", async () => {
  const app = setup({}, { plugins: [anonymous()] });
  app.setScore(80);
  expect((await app.request("/sign-in/anonymous", {})).status).toBe(403);
  expect(app.client.reportDecision).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ activity: "registration", status: "blocked" }),
  );
  expect(app.db.user).toHaveLength(0);
  expect(app.db.session).toHaveLength(0);
});

it.each([true, false])(
  "scores email OTP verification only when it signs in (auto sign-in: %s)",
  async (autoSignInAfterVerification) => {
    let otp = "";
    const app = setup(customer, {
      emailVerification: { autoSignInAfterVerification },
      plugins: [
        emailOTP({
          sendVerificationOTP: async (message) => {
            otp = message.otp;
          },
        }),
      ],
    });
    expect((await app.signup()).ok).toBe(true);
    app.client.evaluate.mockClear();
    await app.postJSON("/email-otp/send-verification-otp", {
      email,
      type: "email-verification",
    });
    await app.postJSON("/email-otp/verify-email", { email, otp });
    expect(app.client.evaluate).toHaveBeenCalledTimes(
      autoSignInAfterVerification ? 1 : 0,
    );
    app.client.evaluate.mockClear();

    await app.postJSON("/email-otp/send-verification-otp", {
      email,
      type: "sign-in",
    });
    await app.postJSON("/sign-in/email-otp", { email, otp });
    expect(app.client.evaluate).toHaveBeenCalledExactlyOnceWith({
      activity: "login",
      customerId: "cus_test",
      clientDetails: { radar_session: "rse_test123" },
    });
  },
);

it("reports the actual session created by an email verification link", async () => {
  let link = "";
  const app = setup(customer, {
    emailVerification: {
      autoSignInAfterVerification: true,
      sendOnSignUp: true,
      sendVerificationEmail: async ({ url }) => {
        link = url;
      },
    },
  });
  expect((await app.signup()).ok).toBe(true);
  app.client.reportDecision.mockClear();
  const response = await app.auth.handler(
    new Request(link, { headers: ipHeaders }),
  );
  expect(response.status).toBe(302);
  expect(app.client.reportDecision).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ activity: "login", status: "allowed" }),
  );
});

it.each([20, 80])(
  "enforces magic-link signup on the browser redirect (score %i)",
  async (score) => {
    let link = "";
    const app = setup(
      {},
      {
        plugins: [
          magicLink({
            sendMagicLink: async ({ url }) => {
              link = url;
            },
          }),
        ],
      },
    );
    await app.postJSON("/sign-in/magic-link", {
      email,
      callbackURL: "/welcome",
    });
    app.setScore(score);
    const response = await app.auth.handler(
      new Request(link, { headers: ipHeaders }),
    );
    const blocked = score === 80;
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain(
      blocked ? "error=ACCOUNT_EVALUATION_BLOCKED" : "/welcome",
    );
    expect(app.client.evaluate).toHaveBeenCalledExactlyOnceWith({
      activity: "registration",
      contactEmail: email,
      clientDetails: { data: { ip } },
    });
    expect(app.client.reportDecision).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        activity: "registration",
        status: blocked ? "blocked" : "allowed",
      }),
    );
    expect(app.db.user).toHaveLength(blocked ? 0 : 1);
    expect(app.db.session).toHaveLength(blocked ? 0 : 1);
  },
);

it("scores both login steps and reports only the completed session", async () => {
  let otp = "";
  const app = setup(customer, {
    plugins: [
      twoFactor({
        otpOptions: {
          sendOTP: async (message) => {
            otp = message.otp;
          },
        },
      }),
    ],
  });
  const signupCookie = sessionCookies(await app.signup());
  await app.postJSON("/two-factor/enable", { password, method: "otp" }, null, {
    cookie: signupCookie,
  });
  app.client.evaluate.mockClear();
  app.client.reportDecision.mockClear();

  const challenge = await app.login();
  expect(await challenge.json()).toMatchObject({ twoFactorRedirect: true });
  expect(app.client.evaluate).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ activity: "login" }),
  );
  expect(app.client.reportDecision).not.toHaveBeenCalled();
  const cookie = sessionCookies(challenge);
  await app.postJSON("/two-factor/send-otp", {}, null, { cookie });
  const verified = await app.request(
    "/two-factor/verify-otp",
    { code: otp, trustDevice: true },
    "rse_verified",
    { cookie },
  );
  expect(await verified.json()).toMatchObject({ token: expect.any(String) });
  expect(app.client.evaluate).toHaveBeenCalledTimes(2);
  expect(app.client.reportDecision).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ activity: "login", status: "allowed" }),
  );
});
