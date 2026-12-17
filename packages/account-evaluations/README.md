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

The client loads [Radar.js](https://docs.stripe.com/radar/radar-session#radar-js) automatically. If your auth page already loads Stripe.js, pass a custom `createRadarSession` callback that returns the session ID from your existing Stripe.js instance.

## Customer setup

To evaluate logins, your app must create and store a Stripe Customer ID for each user. Implement `yourCustomerResolutionFn` in the example above to return that user's Customer ID, or `undefined` if none exists. Signup can be evaluated using email alone.

## Supported flows

Coverage includes passwords, verification codes, magic links, anonymous sign-in, Sign-In with Ethereum, social OAuth, enterprise SSO, passkeys, two-factor verification, and device and Electron token exchanges. See the [route matcher](https://github.com/stripe/radar-better-auth-plugin/blob/main/packages/account-evaluations/src/shared.ts) for exact paths.

- List `twoFactor()` before `accountEvaluations()` so Radar can detect when a sign-in still needs a second factor.
- For passkey signup, create the user through Better Auth's internal adapter in `registration.afterVerification` so Radar can evaluate signup even without a new session.

## Behavior

Signup checks for multiple-account abuse. Login checks for account sharing.

Attempts with risk scores of 75 or higher are blocked. Set `blockThreshold` to change that cutoff or `mode: "monitor"` to evaluate without blocking. If you're in monitor mode, you can check your Stripe Radar dashboard to analyze the results before moving to enforcement.

Absent or malformed Radar session headers use IP-based fallback when available. If no usable device evidence remains, the configured failure policy applies.

If a risk check cannot complete, normal authentication continues (`failureMode: "open"`, the default). Set `failureMode: "closed"` to reject those attempts.

## License

Licensed under the [MIT License](LICENSE).
