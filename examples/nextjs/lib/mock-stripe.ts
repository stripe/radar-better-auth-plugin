import { createHash, randomUUID } from "node:crypto";
import type { AccountEvaluationsClient } from "@stripe/radar-better-auth";

function mockScore(email: string) {
  if (email.includes("high_scoring_email")) return 80;
  if (email.includes("elevated_scoring_email")) return 65;
  return 20;
}

/** Keep the fixture score in a bounded, deterministic local Customer ID. */
export async function resolveMockCustomer(user: { email: string }) {
  const hash = createHash("sha256")
    .update(user.email)
    .digest("hex")
    .slice(0, 32);
  return `cus_mock${mockScore(user.email)}${hash}`;
}

/** Local score fixtures. */
export const mockStripe: AccountEvaluationsClient = {
  async evaluate({ customerId, contactEmail, activity }) {
    const score = contactEmail
      ? mockScore(contactEmail)
      : Number(customerId?.match(/^cus_mock(80|65|20)/)?.[1] ?? 20);
    return {
      id: `acctevl_mock${randomUUID().replaceAll("-", "")}`,
      signal:
        activity === "registration"
          ? "user_multi_accounting"
          : "user_account_sharing",
      score,
      riskLevel: score >= 75 ? "highest" : score >= 65 ? "elevated" : "normal",
    };
  },
  async reportDecision() {
    // onDecision logs mock outcomes.
  },
};
