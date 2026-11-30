# Personalized FSRS Parameters
> Fits the 21 FSRS-6 parameters to each user's own review history, and schedules with them only when they predict that user's recall better than the defaults.

---

**Status:** `In Progress`
**Target Version:** TBD
**Branch:** `SEKEL-170-fsrs-personalization`
**Created:** 2026-11-29
**Last Updated:** 2026-11-29
**Shipped:** —

---

## Overview

Sekel schedules with ts-fsrs (FSRS-6, 21 parameters). The defaults are fitted on many people's reviews; the open-spaced-repetition srs-benchmark shows parameters fitted to one person's history predict that person's recall better, and Anki optimizes per preset and suggests re-optimizing periodically. Settings → Study now has a **Personalize scheduling** card under the memory target: status, **Optimize now** with progress, defaults vs personalized scores, **Reset to defaults**. The study-session chip reads `FSRS · personalized · 90% target` while personalized parameters are in use, and the memory-target workload preview simulates with them.

## Architecture

- `apps/desktop/src/lib/fsrsPersonalization.ts` (pure, shared by main and renderer)
  - `buildTrainingSet(rows)`: per-card histories from the `reviews` table. Drops Anki manual/rescheduled entries (review_type 4/5). Starts each history at the card's last review from New. Skips cards never seen New. Elapsed days are measured with ts-fsrs `dateDiffInDays`, the same way the scheduler measures them. Same-day reviews stay in with deltaT 0 (short-term stability).
  - `eligibility`: at least 400 reviews, 50 cards and 200 long-term reviews; otherwise reports what is missing.
  - `holdoutCutoff` / `historiesBefore`: the newest 20% of long-term reviews are held out.
  - `evaluateParameters`: log loss and RMSE (bins) computed by replaying histories through ts-fsrs. A test checks it matches fsrs-rs's `evaluate` to within 0.01 log loss.
  - `shouldAdopt`: adopt only when holdout log loss is lower and RMSE (bins) is no more than 5% worse.
  - Saved-value parsing; `shouldAutoReoptimize` (30 days + 25% more reviews).
- `apps/desktop/src/main/fsrs/optimizerCore.ts`: fit on the training split with `@open-spaced-repetition/binding` (`computeParameters`, FSRS-6, short-term on), score defaults vs the fit on the holdout, and refit on the full history if adopted.
- `apps/desktop/src/main/fsrs/optimizerProcess.ts`: Electron `utilityProcess` entry. It is bundled as `dist/main/fsrsOptimizer.js` (second input in `electron.vite.config.ts`).
- `apps/desktop/src/main/fsrs/service.ts`: reads the reviews, forks the utility process, and runs one job at a time. `src/ipc/fsrs.ts` registers `fsrs:status`, `fsrs:optimize` (progress events on `fsrs:progress`) and `fsrs:setActiveWeights`.
- Renderer:
  - `stores/uiPrefsStore.ts`: `personalizedFsrs`, persisted in `user_profiles.ui_state.fsrs_params` (synced JSON, no new column). Reset removes the key.
  - `lib/fsrs.ts`: `setPersonalizedWeights`, and `createScheduler({ w })`.
  - `hooks/useFsrsPersonalization.ts`
  - `components/Profile/sections/PersonalizeSchedulingSetting.tsx`
  - `components/Study/FsrsAutoReoptimize.tsx`: monthly background refit with an in-app toast.

Saved shape (`ui_state.fsrs_params`): `{ version: 1, w: number[21], created_at, review_count, card_count, metrics: { default, personalized: { log_loss, rmse_bins }, holdout_reviews }, checked_at? }`.

## Key Decisions

1. **fsrs-rs via `@open-spaced-repetition/binding` (napi-rs), not a TypeScript optimizer.**
   - It is the reference optimizer that Anki uses.
   - It ships prebuilt for win32-x64, darwin-arm64/x64 and linux-x64.
   - N-API is ABI-stable, so it needs no electron-rebuild. It was verified loading in Electron 40's main process and in a utility process.
   - It fits about 1,500 reviews in well under a second.
2. **Utility process.** The fit never runs on the main process, and a native crash can't take the app down.
3. **Holdout evaluation in ts-fsrs.** The scores come from the same model that schedules, on reviews the fit never saw.
4. **Packaging.**
   - `forge.config.js` `afterCopy` now copies an optional dependency only when it is a platform package matching the target `os`/`cpu`. This copies the native binding and skips its WASI fallbacks.
   - `asar.unpack: '**/*.node'` already unpacks the addon.
   - `release.yml` installs `binding-darwin-x64` explicitly for the cross-arch macOS x64 build.

## Known Limitations / Future Work

- Parameters are global, not per deck/preset.
- Desired-retention optimization (CMRR) and learning-step recommendations (`computeOptimalSteps`) are not exposed.
- The binding is a public beta (`0.6.3`, pinned exactly). Re-test before bumping it.

---

## Changelog

<!-- append-only; maintained by post-task hook — do not edit manually -->

| Date | Description |
|------|-------------|
