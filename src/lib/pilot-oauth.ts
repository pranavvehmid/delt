import "server-only";
import * as oauth from "oauth4webapi";
import { z } from "zod";
import { GMAIL_SCOPE, GOOGLE_SCOPES, type PilotConfig } from "./google-config";
import { open, seal } from "./secret";

const provider: oauth.AuthorizationServer = {
  issuer: "https://accounts.google.com",
  authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  token_endpoint: "https://oauth2.googleapis.com/token",
  jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
};
export const FLOW_SECONDS = 10 * 60;
const flow = z.object({
  state: z.string(),
  expectedMailbox: z.email().nullable(),
  owner: z.email(),
  clientId: z.string(),
  verifier: z.string(),
  nonce: z.string(),
  until: z.number(),
});
export const flowCookie = (state: string) => "delt-pilot-" + state;
export const validState = (state: string | null): state is string => /^[A-Za-z0-9_-]{43}$/.test(state ?? "");

export async function startPilotOAuth(config: PilotConfig, owner: string, expectedMailbox: string | null = null) {
  const state = oauth.generateRandomState();
  const verifier = oauth.generateRandomCodeVerifier();
  const nonce = oauth.generateRandomNonce();
  const target = new URL(provider.authorization_endpoint!);
  target.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirect.href,
    response_type: "code",
    scope: GOOGLE_SCOPES,
    access_type: "offline",
    prompt: "select_account consent",
    state,
    nonce,
    code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
  }).toString();
  const cookie = seal(JSON.stringify({ state, expectedMailbox, owner, clientId: config.clientId, verifier, nonce, until: Date.now() + FLOW_SECONDS * 1000 }));
  return { state, target, cookie };
}

export async function finishPilotOAuth(config: PilotConfig, owner: string, params: URLSearchParams, cookie: string | undefined) {
  const state = params.get("state");
  if (!validState(state) || !cookie || params.getAll("state").length !== 1 || params.getAll("code").length !== 1) return null;
  const opened = open(cookie);
  if (!opened) return null;
  const saved = flow.parse(JSON.parse(opened));
  if (saved.state !== state || saved.owner !== owner || saved.clientId !== config.clientId || saved.until <= Date.now()) return null;

  const client = { client_id: config.clientId, id_token_signed_response_alg: "RS256" };
  const callback = oauth.validateAuthResponse(provider, client, params, state);
  const response = await oauth.authorizationCodeGrantRequest(
    provider, client, oauth.ClientSecretPost(config.clientSecret), callback, config.redirect.href, saved.verifier,
    { signal: AbortSignal.timeout(10_000) },
  );
  const token = await oauth.processAuthorizationCodeResponse(provider, client, response, { expectedNonce: saved.nonce, requireIdToken: true });
  await oauth.validateApplicationLevelSignature(provider, response, { signal: AbortSignal.timeout(10_000) });
  const identity = oauth.getValidatedIdTokenClaims(token);
  const email = typeof identity?.email === "string" ? identity.email.toLowerCase() : null;
  if (!email || identity?.email_verified !== true || !identity.sub || (saved.expectedMailbox && email !== saved.expectedMailbox) || !config.accounts.get(owner)?.has(email) ||
      !token.refresh_token || !token.scope?.split(/\s+/).includes(GMAIL_SCOPE)) return null;
  return { email, subject: identity.sub, name: typeof identity.name === "string" ? identity.name : null, refreshToken: token.refresh_token };
}
