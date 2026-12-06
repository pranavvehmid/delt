# Mailbox sorting for issue #262

- Goal — sort personal and club Gmail separately from VIT mail, then support connecting and switching accounts.
- Context — #308 proposes an External pilot and mailbox-specific signals. #79 tracks Google restricted-scope verification.
- Requirements — derive policy from the authenticated mailbox, preserve VIT sorting and corrections, and use the same policy across sync and consented AI.
- Acceptance — test precedence, mailbox isolation and all sync modes. Verify account linking, switching and VIT sign-in before closing #262.
- Non-goals for the sorting PR — OAuth changes, retroactive bulk relabeling and unvalidated scoring weights.
- Risks — External OAuth configuration, access to test accounts, and assessment authorization for public rollout.
