import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test, type TestContext } from "node:test";
import { GMAIL_SCOPE, pilotConfig } from "../src/lib/google-config";
import { finishPilotOAuth, startPilotOAuth } from "../src/lib/pilot-oauth";
import { openGmailGrant, sealExternalGrant } from "../src/lib/google-grant";
import { getAccessToken, resetTokenCache, revokeGoogleToken } from "../src/lib/gmail";
import { seal } from "../src/lib/secret";

const owner = "test.student@vitstudent.ac.in";
const otherOwner = "other.student@vitstudent.ac.in";
const club = "club@community.example";
const personal = "peer@community.example";
const externalId = "external-client";
const vars = {
  DELT_GMAIL_PILOT: "1",
  DELT_GMAIL_PILOT_CLIENT_ID: externalId,
  DELT_GMAIL_PILOT_CLIENT_SECRET: "external-secret",
  DELT_GMAIL_PILOT_REDIRECT: "https://delt-staging.example/api/mailboxes/callback",
  DELT_GMAIL_PILOT_ACCOUNTS: JSON.stringify({ [owner]: [club, personal] }),
  AUTH_GOOGLE_ID: "campus-client",
  AUTH_GOOGLE_SECRET: "campus-secret",
  AUTH_SECRET: "pilot-test-secret",
  ALLOWED_DOMAINS: "vitstudent.ac.in,vit.ac.in",
};

function configure(t: TestContext) {
  const previous = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
  Object.assign(process.env, vars);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const config = pilotConfig();
  assert.ok(config);
  return config;
}

test("the pilot is opt-in and rejects incomplete or ambiguous configuration", (t) => {
  configure(t);
  for (const [key, value] of Object.entries({
    DELT_GMAIL_PILOT: "0",
    DELT_GMAIL_PILOT_CLIENT_ID: vars.AUTH_GOOGLE_ID,
    DELT_GMAIL_PILOT_CLIENT_SECRET: "",
    DELT_GMAIL_PILOT_REDIRECT: "https://delt-staging.example/api/auth/callback/google",
    DELT_GMAIL_PILOT_ACCOUNTS: JSON.stringify({ [owner]: [club], [otherOwner]: [club] }),
  })) {
    process.env[key] = value;
    assert.equal(pilotConfig(), null, key);
    process.env[key] = vars[key as keyof typeof vars];
  }
});

test("OAuth connects the verified allowed Google identity and binds the flow to its tab", async (t) => {
  const config = configure(t);
  const flow = await startPilotOAuth(config, owner);
  const reconnect = await startPilotOAuth(config, owner, club);
  assert.notEqual(flow.state, reconnect.state);
  const callback = (state: string) => new URLSearchParams({ state, code: "example-code", email: "ignore@community.example" });
  const params = callback(flow.state);
  assert.equal(await finishPilotOAuth(config, otherOwner, params, flow.cookie), null);
  assert.equal(await finishPilotOAuth(config, owner, params, reconnect.cookie), null);
  assert.equal(await finishPilotOAuth(config, owner, params, undefined), null);

  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const signingKey = { ...publicKey.export({ format: "jwk" }), kid: "pilot-test", alg: "RS256" };
  let active = flow;
  let identity = { email: club.toUpperCase(), email_verified: true, aud: externalId };
  let scope = GMAIL_SCOPE;
  let refresh: string | undefined = "new-external-refresh";
  const fetch = t.mock.method(globalThis, "fetch", async (url: URL | string, init?: RequestInit) => {
    if (String(url).endsWith("/certs")) return Response.json({ keys: [signingKey] });
    assert.equal(String(url), "https://oauth2.googleapis.com/token");
    const body = new URLSearchParams(String(init?.body));
    assert.equal(body.get("client_id"), externalId);
    assert.equal(body.get("client_secret"), vars.DELT_GMAIL_PILOT_CLIENT_SECRET);
    assert.equal(body.get("redirect_uri"), config.redirect.href);
    const { calculatePKCECodeChallenge } = await import("oauth4webapi");
    assert.equal(await calculatePKCECodeChallenge(body.get("code_verifier")!), active.target.searchParams.get("code_challenge"));
    const now = Math.floor(Date.now() / 1000);
    const jwt = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const signed = jwt({ alg: "RS256", kid: "pilot-test" }) + "." + jwt({
      iss: "https://accounts.google.com", sub: "provider-subject", iat: now, exp: now + 300,
      nonce: active.target.searchParams.get("nonce"), ...identity,
    });
    return Response.json({
      access_token: "access", token_type: "Bearer", scope, refresh_token: refresh,
      id_token: signed + "." + sign("RSA-SHA256", Buffer.from(signed), privateKey).toString("base64url"),
    });
  });
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(await finishPilotOAuth(config, owner, params, flow.cookie), {
    email: club, subject: "provider-subject", name: null, refreshToken: refresh,
  });
  identity = { ...identity, email_verified: false };
  assert.equal(await finishPilotOAuth(config, owner, params, flow.cookie), null);
  identity = { ...identity, email_verified: true, email: "unapproved@community.example" };
  assert.equal(await finishPilotOAuth(config, owner, params, flow.cookie), null);
  identity = { ...identity, email: personal };
  active = reconnect;
  assert.equal(await finishPilotOAuth(config, owner, callback(reconnect.state), reconnect.cookie), null);
  active = flow;
  scope = "openid email profile";
  assert.equal(await finishPilotOAuth(config, owner, params, flow.cookie), null);
  scope = GMAIL_SCOPE;
  refresh = undefined;
  assert.equal(await finishPilotOAuth(config, owner, params, flow.cookie), null);
  identity = { ...identity, aud: vars.AUTH_GOOGLE_ID };
  await assert.rejects(finishPilotOAuth(config, owner, params, flow.cookie));
});

test("campus and pilot refresh use their issuing clients, and revoke only the selected grant", async (t) => {
  configure(t);
  resetTokenCache();
  const campus = seal("campus-token");
  const external = sealExternalGrant({ clientId: externalId, owner, email: club, refreshToken: "external-token" });
  assert.doesNotMatch(external, /external-token|external-client/);
  assert.equal(openGmailGrant(external)?.issuer, "external");
  const requests: { endpoint: string; body: URLSearchParams }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const body = new URLSearchParams(String(init.body));
    requests.push({ endpoint: new URL(url).pathname, body });
    return Response.json({ access_token: body.get("client_id") + "-access" });
  });
  assert.equal(await getAccessToken(campus), "campus-client-access");
  assert.equal(await getAccessToken(external), "external-client-access");
  assert.deepEqual(requests.map(({ body }) => [body.get("client_id"), body.get("refresh_token")]), [
    ["campus-client", "campus-token"], ["external-client", "external-token"],
  ]);
  process.env.DELT_GMAIL_PILOT_CLIENT_ID = "replacement-client";
  await assert.rejects(getAccessToken(external));
  process.env.DELT_GMAIL_PILOT = "0";
  await assert.rejects(getAccessToken(external));
  assert.equal(requests.length, 2, "closed even when a pilot access token was cached");
  assert.equal(await revokeGoogleToken(external), true);
  assert.deepEqual(requests.slice(2).map(({ endpoint, body }) => [endpoint, body.get("token")]), [["/revoke", "external-token"]]);
  assert.equal(await getAccessToken(campus), "campus-client-access");
  assert.equal(requests.length, 3);
});
