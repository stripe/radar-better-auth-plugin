"use client";

import { createAuthClient } from "better-auth/react";
import { accountEvaluationsClient } from "@stripe/radar-better-auth/client";

function makeAuthClient(mock: boolean) {
  return createAuthClient({
    plugins: [
      accountEvaluationsClient(
        mock
          ? {
              createRadarSession: async () =>
                `rse_mock${crypto.randomUUID().replaceAll("-", "")}`,
            }
          : {
              publishableKey: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!,
            },
      ),
    ],
  });
}

const browserClients = new Map<boolean, ReturnType<typeof makeAuthClient>>();

export function getAuthClient(mock: boolean) {
  if (typeof window === "undefined") return makeAuthClient(mock);

  let client = browserClients.get(mock);
  if (!client) {
    client = makeAuthClient(mock);
    browserClients.set(mock, client);
  }
  return client;
}
