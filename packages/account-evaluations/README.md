# @stripe/radar-better-auth

Stripe [Account Evaluations](https://docs.stripe.com/radar/customer-account-evaluations) for Better Auth signup and sign-in.

## Install

Requires Node.js 22.13+ and Better Auth 1.7.x (1.7.7 or later). Use a secret key and publishable key from the same Stripe account that has access to the Account Evaluations API.

```sh
npm install @stripe/radar-better-auth
```

## Configure

Server:

```ts
import { betterAuth } from "better-auth";
import { accountEvaluations } from "@stripe/radar-better-auth";

export const auth = betterAuth({
  database, // Your Better Auth database adapter.
  emailAndPassword: { enabled: true },
  plugins: [
    accountEvaluations({
      stripe: { secretKey: process.env.STRIPE_SECRET_KEY! },
      resolveCustomer: async (user) => yourCustomerResolutionFn(user),
    }),
  ],
});
```

Client:

```ts
import { createAuthClient } from "better-auth/react";
import { accountEvaluationsClient } from "@stripe/radar-better-auth/client";

export const authClient = createAuthClient({
  plugins: [
    accountEvaluationsClient({
      publishableKey: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!,
    }),
  ],
});

await authClient.signUp.email({ email, name, password });
await authClient.signIn.email({ email, password });
```

Use your existing Better Auth handler.

If you use Better Auth's `twoFactor()` plugin, list it before `accountEvaluations()` in the server's `plugins` array so Radar can see whether Better Auth is still waiting for a second factor before reporting a successful login.

The client loads [Radar.js](https://docs.stripe.com/radar/radar-session#radar-js) automatically. If your auth page already loads Stripe.js, pass a custom `createRadarSession` callback that returns the session ID from your existing Stripe.js instance.

## Customer setup

To evaluate logins, your app must create and store a Stripe Customer ID for each user. Implement `yourCustomerResolutionFn` in the example above to return that user's Customer ID, or `undefined` if none exists. Signup can be evaluated using email alone.

Some plugins supply a generated email, for example for anonymous, phone, or wallet signup. When a Customer is unavailable, Radar receives the email Better Auth supplies. A generated address does not carry the same signal as a real contact email.

## Supported flows

The plugin evaluates these Better Auth 1.7.7 routes when they create a user or issue a new login session. Paths are relative to your configured Better Auth base path. Enable the corresponding Better Auth features and plugins in your app.

| Flow                                                      | Protected paths                                                                                               |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Password and email verification                           | `/sign-up/email`, `/sign-in/email`, `/sign-in/username`, `/sign-in/phone-number`, `/verify-email`             |
| Phone and email codes                                     | `/phone-number/verify`, `/sign-in/email-otp`, `/email-otp/verify-email`                                       |
| Anonymous, magic link, and Sign-In with Ethereum          | `/sign-in/anonymous`, `/magic-link/verify`, `/siwe/verify`                                                    |
| Social and Generic OAuth, Google One Tap, and OAuth Proxy | `/sign-in/social`, `/callback/:id`, `/one-tap/callback`, `/callback/:id/oauth-proxy`, `/oauth-proxy-callback` |
| Enterprise SSO                                            | `/sso/callback/:providerId`, `/sso/callback`, `/sso/saml2/sp/acs/:providerId`                                 |
| Passkeys                                                  | `/passkey/verify-registration`, `/passkey/verify-authentication`                                              |
| Two-factor sign-in                                        | `/two-factor/verify-totp`, `/two-factor/verify-otp`, `/two-factor/verify-backup-code`                         |
| Device authorization and Electron                         | `/device/token`, `/electron/token`                                                                            |

For passkey signup without an existing session, create the Better Auth user through its internal adapter in `registration.afterVerification` so the Radar user creation hook runs. This also covers signup that registers a passkey without issuing a session.

Sending a code or link does not trigger an evaluation. Contact verification is evaluated only when it creates a user or session. Creating a passkey for an already signed-in user and rotating an existing session as part of two-factor enrollment do not count as new logins. Admin provisioning, impersonation, reuse of an existing session (including via a one-time token), and custom endpoints are outside this list.

## Behavior

Signup checks for multiple-account abuse. Login checks for account sharing.

Attempts with risk scores of 75 or higher are blocked. Set `blockThreshold` to change that cutoff or `mode: "monitor"` to evaluate without blocking. If you're in monitor mode, you can check your Stripe Radar dashboard to analyze the results before moving to enforcement.

For redirect-based social OAuth and OIDC SSO, the client attaches the Radar Session to the initiating request (`/sign-in/social` or `/sign-in/sso`), and the server carries the evidence through Better Auth's OAuth state. Email links, SAML, and native token exchanges can use IP-based evidence from the request that completes the flow.

If a Radar session header is absent or malformed, the plugin uses IP-based fallback when available. Configure Better Auth's IP header settings for your deployment and ensure the trusted proxy sets or overwrites those headers. If no usable device evidence remains, the configured failure policy applies.

If a risk check cannot complete, normal authentication continues (`failureMode: "open"`, the default). Set `failureMode: "closed"` to reject those attempts.

## License

Licensed under the [MIT License](LICENSE).
