import assert from "node:assert/strict";
import { test } from "node:test";
import { resort } from "../scripts/resort";
import { db } from "../src/lib/supabase";
import { seal } from "../src/lib/secret";
import { FakeDb } from "./fake-db";

test("operator re-sort uses the saved mailbox policy and keeps a club grant rules-only", async (t) => {
  const campus = "tester@vitstudent.ac.in";
  const club = "tester@community.example";
  const oldSecret = process.env.AUTH_SECRET;
  const oldSharedKey = process.env.GEMINI_API_KEY;
  t.after(() => {
    if (oldSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = oldSecret;
    if (oldSharedKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = oldSharedKey;
  });
  process.env.AUTH_SECRET = "resort-test-secret";
  process.env.GEMINI_API_KEY = "shared-test-key";
  t.mock.method(console, "log", () => {});
  const storage = new FakeDb({
    users: [
      { email: campus, name: "Sample Student 26BCE0001", refresh_token: "vit-token" },
      { email: club, name: "Sample Student 26BCE0001", refresh_token: "club-token", ai_consent: true, gemini_key_enc: seal("club-key") },
    ],
    emails: [
      ...[campus, club].map((email) => ({
        id: "same-id", user_email: email, priority: "noise", sorted_by: "rules", user_corrected: false,
      })),
      { id: "manual", user_email: club, priority: "priority", sorted_by: "manual", user_corrected: false },
    ],
  });
  const reads: string[] = [];
  const deps = {
    db: storage as unknown as typeof db,
    getAccessToken: async (token: string) => token,
    getMessage: async (token: string, id: string) => {
      reads.push(token);
      assert.equal(id, "same-id");
      return {
        id, threadId: id, subject: "CAT-1 exam schedule released", fromName: "Office",
        fromAddress: "office@vit.ac.in", receivedAt: new Date(), snippet: "", body: "", unread: false,
      };
    },
    classifyWithAI: t.mock.fn(async () => {
      throw new Error("Personal mail and campus mail without consent must skip AI");
    }),
  };

  await resort(["--ai=40", "--apply"], deps);

  assert.deepEqual(reads, ["vit-token", "club-token"]);
  assert.equal(deps.classifyWithAI.mock.callCount(), 0);
  assert.deepEqual(storage.rows("emails").map(({ category, priority, sorted_by }) => [category, priority, sorted_by]), [
    ["exam", "very_important", "rules"],
    ["other", "later", "rules"],
    [undefined, "priority", "manual"],
  ]);
});

