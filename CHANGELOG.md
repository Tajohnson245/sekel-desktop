# Changelog

All notable changes to the Sekel desktop app are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> **Versioning note.** Entries `[1.0.0]` through `[1.3.0]` below reflect an earlier monorepo-wide versioning scheme (`v<X.Y.Z>` tags). The desktop app is now versioned independently under `desktop/v<X.Y.Z>` — see GitHub Releases for the auto-generated notes covering `desktop/v1.0.0` through `desktop/v1.0.6`. Going forward, every release branch must prepend a section here under the new version before triggering Bump Version.

> **Authoring note.** The `## [X.Y.Z]` section becomes the **end-user release notes** — the desktop auto-update modal mirrors the matching section from this file to R2 and renders it as markdown. Write entries for the user, not for engineers: lead with the user-visible behaviour, skip ticket numbers and file paths, and save the engineering-jargon version for the GitHub Release page (which still uses GitHub's auto-generated PR list).
>
> **Format guideline (read me, this matters).** Until every user has installed v1.0.9 or later, the auto-update modal in their installed version uses the old `parseBullets()` renderer — it splits on newlines and treats each non-empty line as a `<li>` without parsing markdown. Anything fancier than a flat list shows `###` and `**` markers literally to those users. Write each release as a **flat bullet list with a bold lead-in**, no Keep-a-Changelog `### Added/Changed/Fixed` subheadings, no nested lists. Example: `- **Cleaner update notifications.** When a new version is ready…`. Old modals show `**Cleaner update notifications.** When a new version is ready…` (stray asterisks but readable); new modals render the bold properly. See `docs/features/desktop/in-progress/update-notes-format.md` for the full background.

## [2.5.0] - 2026-12-03

- **A heads-up when sync starts.** After Sekel first syncs your library, a short note says what syncs between your devices and where to turn it off. Dismiss it once and it won't come back on your other devices.

## [2.4.0] - 2026-12-03

- **Your library on every device.** Cloud sync is now on: sign in to Sekel on another computer or at app.sekel.io and your decks, cards and study progress come with you. Changes show up on your other devices when you switch to them, or within a couple of minutes. Settings → Backup → Cloud sync shows how it's going.
- **Turn sync off on this computer.** Settings → Backup → Sync this device. While it's off, changes you make here stay on this computer and upload when you turn it back on.

## [2.3.0] - 2026-12-03

- **Sign in with Google.** Choose "Continue with Google" on the sign-in screen. Sekel opens your browser so you can pick your Google account, then signs you in. If your Google account uses the same email as your Sekel account, it's the same account.
- **See how you sign in.** Settings → Account now lists your sign-in methods. If you only use Google, you can set a password there to sign in with your email too.
- **Daily usage counts.** Sekel now sends one small summary a day: how many decks and cards you have, and how many reviews and minutes of study you did. It never includes deck names, card content or your answers. Turn it off any time in Settings → Account → Daily usage counts. Our privacy policy has the details.

## [2.2.0] - 2026-12-03

- **Sign in with the code from your email.** Sign-up and password-reset emails now include a code. If the link in the email doesn't open Sekel, type the code into the app instead.
- **Clearer sign-up.** If you sign up with an email that already has a Sekel account, the app now tells you so and points you to log in or reset your password, instead of waiting for an email that never arrives.
- **Fits narrow windows.** Make the Sekel window narrow and it switches to a compact layout with tabs along the bottom.
- **Small PDFs load reliably.** Very small PDF files no longer fail to read right after Sekel starts.

## [2.1.1] - 2026-11-30

- **Security updates.** Updated the auto-updater, the app runtime and several libraries Sekel uses to read documents and spreadsheets, closing known security issues.
- **Safer Anki imports on every computer.** Media files in an imported deck can no longer point outside the import folder on Mac or Linux, matching Windows.

## [2.1.0] - 2026-11-30

- **Your memory is measured honestly now.** Every deck uses the four Again / Hard / Good / Easy buttons, so the scheduler learns what you actually forgot (the old one-button "SM-2" option quietly marked every card as remembered). The timer no longer grades a card for you, and same-session scores are labelled "session accuracy" instead of "retention".
- **Space grades Good after the answer is shown**, just like Anki. You can turn this off in Settings → Study.
- **Start studying in one click.** The Dashboard and Study page share one "Review N cards · ~M min" button, plus a "Quick 5" session of your 20 most urgent cards for busy days.
- **Every session ends with a recap**: what you reviewed, your weakest area, what's due tomorrow, and a one-click pass over the cards you missed.
- **Fix bad cards without leaving the session.** Press E to edit, S to suspend, B to bury until tomorrow and F to flag, with Undo for each. Cards you keep forgetting are spotted and you're offered to rewrite, split or suspend them.
- **Choose your memory target.** A slider in Settings → Study (80–95%) shows how many reviews a day each target costs. Statistics now compares your true retention with that target and shows a 30-day forecast that includes overdue cards.
- **Scheduling that learns from you.** After about 400 reviews, Sekel can fit the FSRS scheduler to your own review history and shows how much better it predicts your recall.
- **"Why?" after a miss.** When you press Again, ask for a hint, then a short explanation, then the passage your card came from. Explanations say clearly when they go beyond your own material.
- **New question bank.** Generate exam-style multiple-choice questions from your documents and practise them in Tutor mode (instant explanations), Timed mode or as a Pretest before you study. A missed question can become a card in one click.
- **AI cards you can trust.** Generated cards show where they came from (press O while studying), get flagged when they're too long, duplicated or not found in your source, and wait for your review in a faster drafts screen with batch accept.
- **Press Ctrl+K (⌘K on Mac) for a command palette** that opens any page, deck, setting or card. Press ? for every keyboard shortcut.
- **Gentler streaks and reminders.** Streak freezes cover the odd missed day, a week view shows your progress, and Sekel never shows you a lost streak. Reminders vary their wording, pause during study and send fewer if you're ignoring them.
- **Focus tools.** Set a goal for today's session, get an optional break reminder every 25 minutes of active study, and press Z for distraction-free full-screen focus mode.
- **Sure or unsure?** Optionally tell Sekel how confident you are before revealing an answer. Confident mistakes get a closer look and a quick re-check, and Statistics shows how well your confidence matches your recall.
- **A friendlier start.** New users pick when and where they'll study, get a 3-step tour, and can start right away from a sample deck, an Anki import or their own documents.
- **Cloud sync between your computers.** Your decks, cards and reviews sync across devices. A quiet indicator in the sidebar shows whether you're synced, offline or need to retry. This is turning on gradually.
- **Fully translated** into German, Spanish, French and Chinese, including the Dashboard.
- **More reliable studying.** Learning cards now graduate properly, Undo really removes the last review, a session can't double-count a rating, countdowns follow your local calendar day, and Anki imports keep their correct schedule.
- **Security improvements.** AI features now run through Sekel's servers, so no keys ship inside the app. Sign-in links are harder to hijack, file imports are confined to safe locations, and two people sharing a computer no longer see each other's data.

## [2.0.0] - 2026-07-11

- **Your study plan's numbers now reflect reality.** Coverage, weekly workload, days-until-exam, and peak study time update as things change — move your exam date and the plan updates on its own, no rebuilding needed. Projected workload also eases off over time instead of climbing to unrealistic numbers.
- **New cards are capped across your whole plan, not per deck.** A plan set to 20 new cards a day now means 20 total across your decks — before, a multi-deck plan could hand you several times that. Reviews are unaffected, and Focused / Sekel Intelligence sessions still surface everything you're struggling on.
- **System Coverage tells the truth.** A system you've never studied now reads "Not started" instead of a misleading "On track," and a finished one reads "Covered" instead of "No data." Yield labels were recalibrated too, so cards spread sensibly across high / medium / low instead of nearly everything showing high-yield.
- **Imported and AI-generated cards get sorted automatically.** Cards you bring in from Anki or generate with AI are now classified into your exam blueprint on their own, so plan coverage includes them without a manual step.
- **Subject-exam (NBME shelf) coverage now works.** Shelf exams show System Coverage that used to come up blank.
- **Switching your primary exam cleans up the old plan** instead of leaving it active and hidden in the background.
- **Deck statistics and cross-deck study refinements.** Improvements to the deck stats view and the Review All experience across your decks.


## [1.1.0] - 2026-05-12

### Added
- **Desktop notifications at each step of AI card generation.** Get a system notification when your upload finishes parsing, when document analysis completes, and when card generation is done — so you don't have to babysit the window. Click the notification to jump back to Sekel.
- **Clearer action buttons on generated cards.** The Add / Draft / Delete actions after card generation are now labeled buttons with a visual hierarchy (filled teal for Add, outlined for Draft, filled rose for Delete) instead of three tiny icons. Much harder to miss.
- **Resizable cards.** Cards can now be resized between the following sizes (Compact, Default, Large, Full-Width) allowing for you to see content clearly while Visual Card setting is toggled.

### Changed
- **AI generation skips exam-administration trivia.** When you upload a comprehensive study guide or PDF book, Sekel no longer wastes cards on questions like "How long is the NAPLEX?" or "What does NAPLEX stand for?" — it focuses on the actual subject content you're studying.


## [1.0.9] - 2026-05-09

### Changed
- **Cleaner update notifications.** When a new version is ready, the "Update available" prompt now shows a properly formatted summary of what's new — with sections, lists, and clickable links — instead of a wall of PR titles. Links open in your default browser.

## [1.0.8] - 2026-05-09

### Added
- **NAPLEX content blueprint** — NABP's North American Pharmacist Licensure Examination (May 2025 outline) seeded as a new exam. 5 domains with explicit weights (25/25/40/5/5), 54 leaf topics covering every sub-subdomain. The 3-level outline (`domain.subdomain_letter.sub_subdomain_number`) folds into the existing 2-level system→topic schema by encoding the subdomain letter into `topic_key` (e.g. `A.1`, `B.2`) — no migration required. Seeded into both Supabase and local SQLite; existing users pick it up on their next launch via the per-exam_key seed gate. (SEKEL-124)
- **Auto-seed blueprints in release CI** — `release.yml`'s `deploy-server` job now runs `npx tsx scripts/seed-blueprints-supabase.ts` against prod after migrations succeed. Idempotent upsert; eliminates the dev/prod blueprint drift that had silently accumulated since SEKEL-106 (only the developer's local Supabase project ever got the seeds, prod stayed empty). Reuses existing `VITE_SUPABASE_PROJECT_URL` and `SUPABASE_SERVICE_ROLE_KEY` GitHub secrets — no new secrets required. (SEKEL-124)
- **Sekel logo in app header** — replaced the `<h1>SEKEL</h1>` wordmark with the actual app icon at 36px (30px under 760px viewports). (SEKEL-123)

### Changed
- **Exam picker uses a grid layout** — switched from a vertical column to an auto-fill grid (`minmax(220px, 1fr)`) so the 13 exam options fit in 2–3 columns instead of a long scroll. Same component is used by the deck-selection step, which inherits the same improvement. (SEKEL-123)

### Fixed
- **Modals fit under the navbar at any zoom level** — `.modal-overlay` is now anchored at `top: var(--header-height)` with `overflow: hidden` and `box-sizing: border-box`; `.modal` uses `max-height: 100%` against the overlay's content box instead of a `100vh` calc. The previous calc could let the modal escape behind the navbar when the user zoomed in via Ctrl+. New `--header-height` CSS variable on `:root` is the single source of truth for both the header and the modal offset. (SEKEL-123)
- **Blueprint seeder accepts the actual env-var name used in this repo** — `_seed.ts` falls back to `VITE_SUPABASE_PROJECT_URL` when `SUPABASE_URL` isn't set. Aligns the seeder with the convention used by every other Supabase consumer (electron-vite config, the desktop client, GitHub workflow secrets). (SEKEL-124)
- **Restored `scripts/seed-blueprints-supabase.ts`** — runner script was deleted in the 2026-04-21 cleanup commit (which removed `apps/community/`, `apps/survey/`, and `.circleci/`), but every blueprint file's docstring and the `create_blueprint_tables` migration still referenced it. Restored verbatim from the original commit (`0ae6f2b`). (SEKEL-124)

## [1.0.7] - 2026-05-08

### Added
- **Sentry observability** — Sentry Electron SDK initialised in main, preload, and renderer processes, tagged with `environment` (production/development) and `release` (app version). User context set on auth so events can be traced to a submitter without joining tables. (SEKEL-120)
- **Feedback form triage** — feedback form now captures a feedback `type` (bug / feature_request / question / other), a short `summary` (≤120 chars), and the app version automatically. OS is detected from `process.platform` rather than typed by the user. Submission failures are captured to Sentry with `feature: feedback` tag. (SEKEL-121)
- **Feedback → Discord pipeline** — every feedback INSERT fires a Supabase Edge Function (`feedback-discord`) that posts a color-coded embed to a Discord channel. Embed includes summary, type, areas, OS, app version, full description, desired fix, screenshot (inline), submitter email (looked up via service role), and a sequential `Feedback-NNN` ticket ID. Auth is via shared `x-webhook-secret` header. (SEKEL-122)
- **Sequential feedback IDs** — `ticket_number bigserial` column on `public.feedback` produces human-friendly `Feedback-001`-style IDs surfaced in Discord and reusable for any future triage workflow. (SEKEL-122)
- **Server-side release deploy in CI** — `release.yml` now runs a `deploy-server` job before the matrix build that applies pending prod migrations and redeploys edge functions. The matrix build is gated via `needs:` so a release never ships a client without the matching schema. Required GitHub secrets: `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROD_DB_PASSWORD`. (SEKEL-122)
- **Repo conventions captured in `CLAUDE.md`** — full development & release flow, branch naming, server-vs-client drift caveat, and Feedback-NNN convention recorded so they survive across sessions. (SEKEL-122)
- **Env-specific Supabase npm scripts** — `link:dev|prod`, `db:push:dev|prod`, `secrets:list|set:dev|prod`, `functions:deploy:dev|prod` — no more passing `--project-ref` by hand for routine deploys. (SEKEL-122)

### Changed
- **GitHub Workflows skill** rewritten to enforce the actual repo branch convention `SEKEL-<NNN>-<description>` instead of the generic `feature/`, `fix/`, etc. type prefixes. `release-checklist.md` rewritten as Sekel-specific (cut from dev, Bump Version on the release branch, back-merge to dev, delete). (SEKEL-122)
- **Feedback form copy** reworded for clarity; SEKEL casing standardised. (SEKEL-121)

### Fixed
- **`db:push:dev|prod` npm scripts** now use `link + db push --linked` instead of passing `--project-ref` to `db push` (the CLI rejects that flag on this subcommand). (SEKEL-122)

## [1.3.0] - 2026-03-11

### Added
- Stylescape design token CSS layer (`packages/components/src/components.css`) with full INK surface palette, teal/amber/rose/violet accent system, Outfit/DM Mono/DM Serif Display typography, spacing scale, and backward-compat aliases
- Per-component CSS files for all shared UI components: Button, Input, Select, Modal, Loader, Icons
- Per-component CSS files for all shared chart components: RetentionTrendChart, RatingDistributionChart, LapseStatsChart, ReviewHeatmap
- `style` and `./style` export added to `@sekel/components` package.json for explicit CSS consumers

### Changed
- Desktop app `index.css` `:root` block fully replaced with Stylescape tokens; backward-compat aliases keep unmigrated component files working
- Desktop logo switches from blue→cyan gradient to DM Serif Display in plain fog color
- Nav hover/active state changes from hardcoded blue to `var(--teal-soft)` / `var(--teal)`
- Rating buttons rewritten to ROSE/AMBER/TEAL/VIOLET `data-rating` attribute system — removes hardcoded hex colors and `--rating-color` inline style pattern
- `Auth.css` danger states migrated from `color-mix()` / hardcoded red to `var(--rose)` / `var(--rose-soft)`
- `Dashboard.css` heatmap cells migrated from `var(--primary)` to `var(--teal)` opacity steps; orphan vars (`--card`, `--foreground`, `--muted-foreground`) replaced with Stylescape equivalents
- `StudySession.css` analytics chart background and lapse rate display updated to Stylescape tokens
- Desktop `index.html` CSP updated to allow Google Fonts; preconnect and font link tags added
- `RatingButtons.tsx` updated to emit `data-rating` attribute instead of inline `--rating-color` custom property

## [1.2.0] - 2026-03-11

### Added
- Marketing site mobile responsiveness across all sections

## [1.1.0] - 2026-02-28

### Added
- Resend waitlist API integration
- `/privacy` and `/terms` legal pages
- Footer links updated

### Fixed
- Vercel build: lazy Resend init, turbo `passThroughEnv`, zod v4 email validation
- Navbar display in light mode

## [1.0.0] - 2026-02-01

### Added
- Initial monorepo setup with Turborepo and npm workspaces
- `@sekel/desktop` — Electron + Vite + React app with FSRS-based flashcard study sessions
- `@sekel/web` — Next.js marketing site
- `@sekel/db` — Shared Supabase client package
- Supabase authentication (login, signup, protected routes)
- Deck management (create, edit, delete decks and cards)
- AI card generation via OpenAI SDK
- Image occlusion editor
- Study session with spaced repetition (ts-fsrs)
- Session analytics: retention trend, rating distribution, lapse stats, review heatmap
- Rich text card editor (Quill)
- Draft tray for unsaved cards
- Theme provider (dark/light mode)

[Unreleased]: https://github.com/Tajohnson245/sekel-desktop/compare/v1.3.0...HEAD
[1.3.0]: https://github.com/Tajohnson245/sekel-desktop/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/Tajohnson245/sekel-desktop/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/Tajohnson245/sekel-desktop/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/Tajohnson245/sekel-desktop/releases/tag/v1.0.0
