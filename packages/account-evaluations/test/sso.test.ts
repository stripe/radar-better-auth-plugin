import { KeyObject } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { sso } from "@better-auth/sso";
import { X509CertificateGenerator } from "@peculiar/x509";
import { IdentityProvider, ServiceProvider, setSchemaValidator } from "samlify";
import { authPath, checkFlow, json, sessionCookies, setup } from "./setup.js";

const fixtureOrigin = "http://localhost:3000";
const idpOrigin = "https://idp.example.test";
const discoveryEndpoint = idpOrigin + "/.well-known/openid-configuration";
const providerId = "test-idp";
const callbackURL = fixtureOrigin + "/welcome";
const userEmail = "sso-user@example.com";
const resolveCustomer = async (user: { id?: string }) =>
  user.id ? "cus_test" : undefined;

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["provider-specific", "/sso/callback/test-idp"],
  ["shared", "/sso/callback"],
])(
  "evaluates signup and login through the %s OIDC callback",
  async (_, path) => {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      switch (String(input)) {
        case discoveryEndpoint:
          return Response.json({
            issuer: idpOrigin,
            authorization_endpoint: idpOrigin + "/authorize",
            token_endpoint: idpOrigin + "/token",
            userinfo_endpoint: idpOrigin + "/userinfo",
            jwks_uri: idpOrigin + "/jwks",
          });
        case idpOrigin + "/token":
          return Response.json({
            access_token: "test-access-token",
            token_type: "Bearer",
          });
        case idpOrigin + "/userinfo":
          return Response.json({
            sub: "test-user",
            email: userEmail,
            name: "Test User",
          });
        default:
          throw new Error("Unexpected OIDC provider request: " + String(input));
      }
    });
    const fixture = setup(
      { resolveCustomer },
      {
        trustedOrigins: [idpOrigin],
        plugins: [
          sso({
            ...(path === "/sso/callback"
              ? { redirectURI: fixtureOrigin + "/api/auth" + path }
              : {}),
            defaultSSO: [
              {
                providerId,
                domain: "example.com",
                oidcConfig: {
                  issuer: idpOrigin,
                  discoveryEndpoint,
                  clientId: "test-client",
                  clientSecret: "test-client-secret",
                  authorizationEndpoint: idpOrigin + "/authorize",
                  tokenEndpoint: idpOrigin + "/token",
                  userInfoEndpoint: idpOrigin + "/userinfo",
                  jwksEndpoint: idpOrigin + "/jwks",
                  pkce: true,
                },
              },
            ],
          }),
        ],
      },
      ["ssoProvider"],
    );

    const attempt = async () => {
      const start = await fixture.request("/sign-in/sso", {
        providerId,
        callbackURL,
      });
      const { url } = await json<{ url: string }>(start.clone());
      const providerURL = new URL(url);
      const callback = new URL(providerURL.searchParams.get("redirect_uri")!);
      expect(authPath(callback.href)).toBe(path);
      callback.searchParams.set("code", "test-code");
      callback.searchParams.set(
        "state",
        providerURL.searchParams.get("state")!,
      );
      return fixture.request(authPath(callback.href), undefined, null, {
        cookie: sessionCookies(start),
      });
    };

    const flow = {
      fixture,
      attempt,
      allowedStatus: 302,
      blockedStatus: 302,
      allowedLocation: callbackURL,
    } as const;
    await checkFlow({ ...flow, activity: "registration" }, true);
    await checkFlow({ ...flow, activity: "registration" }, false);
    await checkFlow(flow, true);
    await checkFlow(flow, false);
  },
);

it("evaluates SAML ACS signup and login using callback IP evidence", async () => {
  const issuer = fixtureOrigin + "/saml";
  const entryPoint = idpOrigin + "/saml";
  const acsPath = "/sso/saml2/sp/acs/" + providerId;
  const postBinding = "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST";
  const redirectBinding = "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect";
  const identifierFormat =
    "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress";
  const signingAlgorithm = {
    name: "RSASSA-PKCS1-v1_5",
    hash: "SHA-256",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
  };
  const keys = await crypto.subtle.generateKey(signingAlgorithm, true, [
    "sign",
    "verify",
  ]);
  const certificate = await X509CertificateGenerator.createSelfSigned({
    name: "CN=SAML test identity provider",
    signingAlgorithm,
    keys,
  });
  const cert = certificate.toString("pem");
  const privateKey = KeyObject.from(keys.privateKey).export({
    type: "pkcs8",
    format: "pem",
  });
  // Use a locally signed fixture. Only the external XML schema validator is substituted.
  setSchemaValidator({ validate: async () => "success" });
  const idp = IdentityProvider({
    entityID: idpOrigin,
    singleSignOnService: [{ Binding: redirectBinding, Location: entryPoint }],
    nameIDFormat: [identifierFormat],
    signingCert: cert,
    privateKey,
  });
  const sp = ServiceProvider({
    entityID: issuer,
    assertionConsumerService: [
      { Binding: postBinding, Location: fixtureOrigin + "/api/auth" + acsPath },
    ],
    nameIDFormat: [identifierFormat],
    wantAssertionsSigned: true,
  });
  const fixture = setup(
    { resolveCustomer },
    {
      plugins: [
        sso({
          defaultSSO: [
            {
              providerId,
              domain: "example.com",
              samlConfig: {
                issuer,
                entryPoint,
                cert,
                identifierFormat,
                wantAssertionsSigned: true,
                idpMetadata: { entityID: idpOrigin },
              },
            },
          ],
        }),
      ],
    },
    ["ssoProvider"],
  );

  const ip = "203.0.113.4";
  const attempt = async () => {
    const start = await fixture.request("/sign-in/sso", {
      providerId,
      callbackURL,
    });
    const { url } = await json<{ url: string }>(start);
    const query = Object.fromEntries(new URL(url).searchParams);
    const { extract } = await idp.parseLoginRequest(sp, "redirect", { query });
    const assertion = await idp.createLoginResponse(sp, { extract }, "post", {
      email: userEmail,
    });
    return fixture.request(
      acsPath,
      new URLSearchParams({
        SAMLResponse: assertion.context,
        RelayState: query.RelayState!,
      }),
      null,
      { "x-forwarded-for": ip, origin: idpOrigin },
    );
  };
  const flow = {
    fixture,
    attempt,
    allowedStatus: 302,
    blockedStatus: 302,
    allowedLocation: callbackURL,
    evidence: { data: { ip } },
  } as const;
  await checkFlow({ ...flow, activity: "registration" }, true);
  await checkFlow({ ...flow, activity: "registration" }, false);
  await checkFlow(flow, true);
  await checkFlow(flow, false);
});
