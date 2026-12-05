# Personal Gmail pilot (#262)

- Goal — link, switch and remove an approved personal or club mailbox from a VIT session.
- Context — mailbox scoring is live. A separate External Testing project is needed for real OAuth.
- Requirements — verify Google identity, retain the issuing client with each grant, and check mailbox ownership for every operation.
- Scope — enforce rules-only sorting for personal mail, including the operator re-sort.
- Non-goals — public launch, new scopes, Google Cloud changes or a production rollout.
- Acceptance — exercise two inboxes, concurrent tabs, offline data, rejected authorization and selected-mailbox deletion.
- Risk — live verification depends on approved inboxes and staging OAuth credentials.
