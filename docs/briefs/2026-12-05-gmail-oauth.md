# External Gmail OAuth readiness (#79)

- Goal — Document the verified Google OAuth path and external launch blockers.
- Context — #262 needs a personal Gmail pilot while Internal VIT sync stays live.
- Requirements — Map Gmail calls to scopes, document the admin steps and explain how to measure OAuth headroom.
- Non-goals — Changing production auth, buying an assessment or implementing account linking.
- Acceptance — A maintainer can verify pilot readiness and track console usage, and can identify the evidence needed for public launch.
- Risks — OAuth project changes can disrupt VIT refresh or revocation. Personal Gmail requires rules-only handling until processing is approved.
