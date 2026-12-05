import { test } from "node:test";
import assert from "node:assert/strict";
import { mailboxPolicy } from "../src/lib/mailbox-policy";
import { classifyByRules } from "../src/lib/rules";
import { classifyWithAI } from "../src/lib/classify";

const gmailDomain = "gmail.com";
const now = Date.parse("2026-12-05T08:00:00Z");
const mail = (subject: string, body = "", fromAddress = "sender@example.com") => ({
  id: "1", threadId: "1", fromName: "Sender", fromAddress, subject, body, snippet: "", unread: true,
  receivedAt: new Date(now),
});

test("mailbox selection matches exact VIT domains case-insensitively", () => {
  for (const email of ["student@VITSTUDENT.AC.IN", "staff@Vit.Ac.In"]) assert.equal(mailboxPolicy(email), "vit");
  for (const email of [`member@${gmailDomain}`, "club@community.example", "member@sub.vit.ac.in", "member@vit.ac.in.example", "member@evil@vit.ac.in"]) {
    assert.equal(mailboxPolicy(email), "personal");
  }
  const exam = mail("CAT-1 exam schedule released", "", "office@vit.ac.in");
  assert.equal(classifyByRules(exam, [], undefined, now, mailboxPolicy("student@vitstudent.ac.in")).category, "exam");
  assert.equal(classifyByRules(exam, [], undefined, now, mailboxPolicy(`account@${gmailDomain}`)).priority, "later");
});

test("personal rules apply the classification matrix in precedence order", () => {
  const cases = [
    ["Please confirm the venue", "Please reply by tomorrow.", "very_important", "deadline", true],
    ["Please approve the quote", "Please approve by 25 December 2026.", "priority", "deadline", true],
    ["Could you review the plan?", "", "priority", "request", false],
    ["Please reply", "Please reply by 3 December 2026.", "later", "other", false],
    ["Please respond", "No response required. Deadline was 3 December 2026.", "later", "other", false],
    ["Re: Dinner plans", "See you on 7 December 2026.", "later", "correspondence", false],
    ["Re: Old plans", "Thanks!\nOn Friday someone wrote:\nPlease confirm by tomorrow.", "later", "correspondence", false],
    ["Security alert: new sign-in", "Our special offer ends tomorrow.", "priority", "account", false],
    ["Package delivered", "Use our promo code next time.", "later", "delivery", false],
    ["Payment receipt", "Manage email preferences.", "later", "receipt", false],
    ["Order confirmation", "Please confirm by tomorrow to prevent cancellation.", "very_important", "deadline", true],
    ["Application update", "", "priority", "decision", false],
    ["Flash sale ends tomorrow", "Please pay by tomorrow.", "noise", "promotion", false],
    ["Monthly newsletter", "Please reply by tomorrow.", "later", "newsletter", false],
  ] as const;
  for (const [subject, body, priority, category, dated] of cases) {
    const result = classifyByRules(mail(subject, body), [], undefined, now, "personal");
    assert.deepEqual([result.priority, result.category, !!result.deadline], [priority, category, dated], subject);
  }

  const promo = mail("Flash sale", "", "sales@example.com");
  const corrections = [{ from: promo.fromAddress, subject: promo.subject, priority: "priority" as const }];
  assert.equal(classifyByRules(promo, corrections, undefined, now, "personal").priority, "priority");
});

test("AI uses the mailbox policy and rejects categories outside it", async (t) => {
  const requests: { systemInstruction: { parts: { text: string }[] }; generationConfig: { responseSchema: { properties: { category: { enum: string[] } } } } }[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as (typeof requests)[number];
    requests.push(body);
    const answer = { priority: "later", category: "exam", summary: "Example", deadline: null, reason: "Example" };
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] });
  });
  const item = mail("A note", "", "office@vit.ac.in");
  await assert.rejects(classifyWithAI(item, [], undefined, "fake", "personal"), /wrong mailbox category/);
  assert.equal((await classifyWithAI(item, [], undefined, "fake", "vit")).category, "exam");
  assert.match(requests[0].systemInstruction.parts[0].text, /personal Gmail inbox/);
  assert.ok(!requests[0].generationConfig.responseSchema.properties.category.enum.includes("exam"));
  assert.match(requests[1].systemInstruction.parts[0].text, /college inbox/);
});
