# Releasing inbox stars (#242)

The production alias was inspected on 6 December 2026. It pointed to `dpl_Y8Qh3JwpaLUNrefSUw86zKHvzAF8` (`delt-k3p09aj57-ffcs2.vercel.app`). Vercel recorded Git commit `a33195d3003355e9b479697c427c4a56cfdaed06`. The mailbox-linking pilot was disabled. Confirm the alias, target project and Git metadata again before release.

1. Check out the tested [release commit bf6b458](https://github.com/pranavvehmid/delt/commit/bf6b458bd17d844a2bf1823d7901b4d9b6a22f8f) from `codex/242-live-pins`. It contains #242 on the live single-mailbox baseline. Its production build and 25 focused phone, tablet and desktop browser cases passed. If the live baseline has changed, reconcile and test a new candidate before promotion.
2. Get explicit approval for the release commit, target Supabase project, migration and production promotion. Keep the previous deployment URL for rollback.
3. In the approved database, run `supabase/migrations/2026-12-04-email-stars.sql` in a transaction. Verify `public.emails.starred` is boolean, required and defaults to false, and `emails_user_starred_idx` exists with the starred predicate. Existing rows receive false. Re-running preserves saved stars.
4. From the tested checkout linked to the production Vercel project, run `npx vercel deploy --prod`. Inspect the production alias and commit. Keep the pilot settings as deployed.
5. In an authorized mailbox, star a reference from its inbox row, reload, read it, find it in Starred, then restore its original star and read state. Check Needs you and the dated inbox for duplicates. Record the result or the access blocker without recording mailbox contents.
6. If the new app fails, restore the previous production deployment using Vercel rollback. Leave the additive column and index in place to preserve saved references.
