# Decisions

One line each: what, and why. Newest first.

- 2026-12-06 For #242, a star saves one reference in the selected DELT mailbox. The three newest matching starred messages appear above Needs you in All. Starred shows every saved reference, newest received first, with the same pile, unread and text filters. Reading or marking a message done keeps its star. Removing a star puts the next eligible reference in its place. Gmail labels and sorter priorities keep their existing meaning.
- 2026-12-05 For #262, keep the VIT session as owner and choose the mailbox per tab. Check ownership for every scoped operation. Exclude pilot pages and inbox data from offline storage.
- 2026-12-05 For #262, enforce rules-only personal sorting in the sync planner, operator re-sort and Gemini entry point. The operator needs saved campus consent to ask Gemini.
- 2026-12-05 For #79, keep the Internal VIT OAuth project and use separate External testing and production projects. Base OAuth headroom on Google Auth Platform counts and keep personal mail rules-only pending an approved processing setup.
- 2026-12-05 For #262, use the saved mailbox address to select a deterministic classification policy. Keep the existing VIT rules and use a precedence table for personal mail while the proposed pilot weights await evaluation.

- 2026-11-07 Glyph needs 4 full mails (not 5) visible at 1366x657: its outlined cards are ~100px by design; squashing them would break the look.
- 2026-11-07 On laptops, Glyph's filter chips drop their counts to fit one line; counts stay in day headings and "Unread only".
- 2026-11-07 The empty laptop pane shows a "Today" overview rather than auto-opening a mail, so nothing is marked read without a click.
- 2026-11-07 Grid uses one red focal point per screen (the active tab bar); the top bar keeps a plain hairline.
- 2026-11-07 Google's sign-in button keeps Google's own shape in every look (brand rules).
- 2026-11-07 Loading placeholders pulse opacity (GPU) instead of a moving gradient (repaints every frame).

- 2026-11-06 Grid font is Saira (variable, wdth 50–125, wght 100–900, SIL OFL 1.1, `src/app/fonts/saira/OFL.txt`). F1's Formula1 Display is proprietary; Saira's squared wide capitals are the closest free match found so far. To be re-checked side by side once F1 references arrive.
- 2026-11-06 No F1 or team logos anywhere; Grid recreates the style, not the marks.
- 2026-11-06 Opening a mail and switching tabs don't use View Transitions; closing a mail does. A page snapshot forces React to render synchronously first (90–170ms at 4x slowdown).
- 2026-11-06 The mail's own iframe is created 300ms after the panel opens, so building that document doesn't drop frames during the slide.
- 2026-11-06 Attachments are found by Gmail part number, not attachment id (ids change on every fetch). Images and PDFs are sent inline; everything else (SVG and HTML included) downloads with nosniff and a sandbox policy.
- 2026-11-06 Attachments over 4.4MB open in Gmail: Vercel's response limit is 4.5MB.
- 2026-11-06 Dark mail recolours element by element (light backgrounds to the theme's dark, text lifted to 4.5:1, hue kept) instead of inverting the frame; inversion broke grey text and dark mails.
- 2026-11-06 A plain `<a href>` doesn't trigger "Load images"; only pictures, backgrounds and stylesheets load remote content.
- 2026-11-06 Grid's timing tower: P1 is always LEADER; other rows show how long they've waited.
- 2026-11-06 The Grid entrance plays once per page load (`html.settled`); replaying it on every filter cost frames.
- 2026-11-06 Laptop (≥1000px): one fixed top bar across the window; list column `clamp(380px, 32vw, 520px)`; bar 64px.
- 2026-11-05 One spacing scale (4px steps) and one type scale; browser tests reject anything off them.
- 2026-11-05 Every font ships with the app (no Google Fonts requests), so builds and privacy don't depend on a CDN.
- 2026-11-05 Mail bodies are never stored; they're read live from Gmail when opened.
