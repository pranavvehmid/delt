import "server-only";
import { z } from "zod";
import { openToken, seal } from "./secret";

const TAG = "delt-gmail-external:";
const externalGrant = z.object({
  clientId: z.string().min(1),
  owner: z.email(),
  email: z.email(),
  refreshToken: z.string().min(1),
});

export function sealExternalGrant(grant: z.infer<typeof externalGrant>) {
  return seal(TAG + JSON.stringify(externalGrant.parse(grant)));
}

export function openGmailGrant(stored: string) {
  const plain = openToken(stored);
  if (!plain) return null;
  if (!plain.startsWith(TAG)) return { issuer: "campus" as const, refreshToken: plain };
  try {
    const grant = externalGrant.parse(JSON.parse(plain.slice(TAG.length)));
    return { issuer: "external" as const, ...grant };
  } catch {
    return null;
  }
}
