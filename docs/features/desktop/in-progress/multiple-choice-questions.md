# Multiple Choice Questions — Question Bank Mode

---

**Status:** `In Progress`
**Target Version:** `desktop/vX.X.X` | TBD
**Branch:** `SEKEL-128-multiple-choice-questions` (MC flashcard format), `SEKEL-172-question-bank-mode` (question bank)
**Created:** 2026-05-11
**Last Updated:** 2026-11-29
**Shipped:** —

---

## Overview

Heavy exam-prep users work question-bank-first: medical students do UWorld blocks and unsuspend AnKing cards for the questions they miss; certification candidates aim for 85–90% on practice tests before booking the exam. SEKEL-128 added a "Multiple choice" *flashcard* format (options on the front, answer on the back). SEKEL-172 adds a real **question bank**: exam-style MCQs with an explanation and a rationale for every option, generated from the learner's own documents, curated like card drafts, and answered in three modes — **Tutor** (feedback after each answer), **Timed** (exam conditions, review at the end) and **Pretest** (guess first, before studying). A miss can become a card, or unsuspend a related one. Statistics shows practice accuracy over time, by system and deck, share of the bank seen, and a readiness hint against a common 85% target.

Evidence: retrieval practice g≈0.50–0.69 (Rowland 2014); multiple-choice tests with corrective feedback produce learning and avoid lure-learning (Butler & Roediger 2008; Kang et al. 2007 — feedback is what matters); prequestions / pretesting improve later learning (meta-analysis g≈0.54).

## Architecture

```
apps/desktop/
  src/main/db/migrations.ts            questions + question_attempts (+ sync capture triggers)
  src/main/db/questionService.ts       drafts → bank, attempts (correctness from stored answer),
                                       block pools, bank summary, attempt history, related cards
  src/ipc/questions.ts                 questions:* handlers + input validation
  src/main/ai/generateMcq.ts           main-process client for ai-proxy /generate-mcq (batching)
  supabase/functions/_shared/generateMcq.ts   request rules, server-built prompt, strict validation, shuffle
  supabase/functions/ai-proxy/index.ts route POST /generate-mcq (same auth + daily allowance)
  supabase/migrations/20261129210000_question_bank.sql   server tables + sync functions (+ hello.tables)
  src/main/sync/{tables,outbox,engine,types}.ts          gated sync of the new tables
  src/lib/questionSession.ts           pure block engine (tutor / exam / pretest)
  src/lib/questionQuality.ts           review flags for AI question drafts
  src/lib/questionStats.ts             accuracy by day / system / deck, % seen, readiness
  src/lib/questionDrafts.ts            generated → drafts with source link; miss → card template
  src/hooks/useQuestions.ts            React Query hooks
  src/components/Questions/            QuestionBankPage, QuestionBlock, QuestionPlayer,
                                       QuestionResults, MissToCard, QuestionDraftReview(+Container)
  src/components/Statistics/QuestionBankStatsCard.tsx
  src/components/AIStudy/{DocumentsPage,AICardGenerator}.tsx   "Questions (MCQ)" option
packages/db/src/types.ts               Question, QuestionInsert, QuestionAttempt, QuestionAttemptInsert
```

Flow: Generate page → "Questions (MCQ)" (alone or alongside card formats) → `questions:generate` → ai-proxy `/generate-mcq` (≤10 questions per request, the run split into batches over the chunks) → drafts saved with source excerpt → curated review in place (or Question bank → Drafts tab) → accepted into a deck's bank → Question bank page builds a block (decks, systems, pool, count, mode) → attempts recorded → Statistics.

Navigation: sidebar **Question bank** (`/questions`, after Study) and command palette ("question bank", "qbank", "mcq", "practice test", "pretest").

## Key Decisions

1. **Own table, not a note type.** A question is answered, not scheduled: it has 4–5 choices, one correct index, per-choice rationales, attempts and modes, and no FSRS state. Forcing that into `notes.fields` would leak into card counts, the study queue and Anki export. `questions` (status `draft` | `active`, `deck_id` set when active, source columns as on notes) + `question_attempts` (chosen_index — null when a timed block ran out — correct, time_ms, mode, block_id).
2. **Correctness is decided in main** from the stored `correct_index`, never taken from the renderer.
3. **Sync is gated on server capability.** The two tables are in the sync spec (`gated: true`), with capture triggers like every synced table. `sync_hello_v1` now returns `tables`; a client only pushes a gated table once hello lists it. Against an older server (no `tables`) those outbox entries simply wait — not pushed, not counted as pending, never parked — because an older `sync_push_v1` would otherwise accept the batch and silently drop the unknown keys. Older clients are unaffected by the new server tables (they skip unknown tables in a pull).
4. **Server-built prompt, strict JSON** — the SEKEL-171 `/explain-card` pattern. The client sends passages, a count, locale, depth, the exam's system keys and stems to avoid; never a prompt, model or token limit. Each question is validated on its own (4–5 non-identical options, index in range, rationale per option, explanation, chunk id / system from the request); bad ones are dropped and counted, a reply with none usable is an error. Options are **shuffled server-side** (and the client re-validates): in testing the model put the answer first every time.
5. **Item-writing rules** from the NBME guide in the prompt (one best answer, no "all/none of the above", no negative stems, homogeneous distractors). The review flags catch what slips through: answer not in source, duplicate options (a reordering of the same words is *not* a duplicate — swapped-term distractors are fair), all/none of the above, answer in the stem, longest-option-is-correct cue, near-duplicate stems (vs. other drafts and the bank).
6. **Modes.** Tutor: feedback, explanation, per-option rationale and the source passage right after each answer. Timed: seconds-per-question × count (default 90 s), answers changeable and questions revisitable via the navigator, nothing marked until Finish / time-up, unanswered = wrong, then a review screen. Pretest: unseen questions only, framed "Guess first — pretesting boosts later learning"; pretest attempts don't count towards readiness.
7. **Miss → card.** "Find related cards" searches the user's notes for the question's key terms (correct-answer terms weighted; reuses the SEKEL-164 note search) and offers **Unsuspend** on suspended hits (the AnKing workflow). "Make this a card" drafts a Basic card into the curated drafts: Q = the tested concept, A = the correct option + a one-line rationale, with the question's source link.
8. **Readiness is framed as a target, not a prediction**: practice accuracy over the last 100 tutor/exam answers (min 20) vs. a common 85% target.
9. **Hidden pages don't take keys.** The Generate page stays mounted (hidden) so a run survives navigation; its card and question reviews now ignore keys while hidden (found in the proof run: they swallowed the block's A–E keys).

## Deploy

- **ai-proxy**: deployed to **dev** (`nrmfdiaaybilseqqvzam`) with JWT verification; purely additive route. Prod: ships with the release's deploy-server job.
- **Migration** `20261129210000_question_bank.sql`: **not pushed** (dev has migration drift). Until it is, question-bank rows stay local and wait in the outbox; nothing breaks. Push with the next release (or `npm run db:push` on dev once drift is resolved). It re-creates `sync_push_v1` from the latest version (SEKEL-168) — keep that ordering if another sync migration lands first.

## Known Limitations / Future Work

- No inline editing of question drafts (accept / reject only); no manual question authoring yet.
- System tagging comes from the model choosing among the primary exam's system keys; questions generated without an exam profile have no system.
- Pretest isn't yet linked from a deck/chapter ("pretest this chapter" before studying it); it draws unseen questions from the chosen decks/systems.
- Readiness uses a fixed 85% target; per-exam targets (e.g. AWS 72% pass vs. 85–90% practice) could come from the exam blueprint.
- Question drafts appear in the bank's Drafts tab and the generator's review, not inside the cards' Drafts page (which links to them).

---

## Changelog

<!-- append-only; maintained by post-task hook — do not edit manually -->

| Date | Description |
|------|-------------|
| 2026-05-11 | Doc created. apps/desktop/src/App.tsx,apps/desktop/src/components/Card/CardViewer.css,apps/desktop/src/components/Profile/sections/PreferencesTab.tsx,apps/desktop/src/index.css,apps/desktop/src/locales/de/translation.json,apps/desktop/src/locales/en/translation.json,apps/desktop/src/locales/es/translation.json,apps/desktop/src/locales/fr/translation.json |
| 2026-05-11 | apps/desktop/src/components/AIStudy/AICardGenerator.tsx,apps/desktop/src/ipc/ai.ts,apps/desktop/src/locales/de/translation.json,apps/desktop/src/locales/en/translation.json,apps/desktop/src/locales/es/translation.json,apps/desktop/src/locales/fr/translation.json,apps/desktop/src/locales/zh/translation.json,apps/desktop/src/types/electron.d.ts |
| 2026-05-11 | apps/desktop/src/components/AIStudy/AICardGenerator.tsx,apps/desktop/src/ipc/ai.ts,apps/desktop/src/locales/de/translation.json,apps/desktop/src/locales/en/translation.json,apps/desktop/src/locales/es/translation.json,apps/desktop/src/locales/fr/translation.json,apps/desktop/src/locales/zh/translation.json,apps/desktop/src/types/electron.d.ts |
| 2026-05-11 | apps/desktop/src/components/AIStudy/AICardGenerator.tsx,apps/desktop/src/components/Card/CardList.css,apps/desktop/src/ipc/ai.ts,apps/desktop/src/locales/de/translation.json,apps/desktop/src/locales/en/translation.json,apps/desktop/src/locales/es/translation.json,apps/desktop/src/locales/fr/translation.json,apps/desktop/src/locales/zh/translation.json |
| 2026-05-11 | apps/desktop/src/components/AIStudy/AICardGenerator.tsx,apps/desktop/src/components/Card/CardList.css,apps/desktop/src/index.css,apps/desktop/src/ipc/ai.ts,apps/desktop/src/locales/de/translation.json,apps/desktop/src/locales/en/translation.json,apps/desktop/src/locales/es/translation.json,apps/desktop/src/locales/fr/translation.json |
| 2026-05-11 | apps/desktop/src/components/AIStudy/AICardGenerator.css,apps/desktop/src/components/AIStudy/AICardGenerator.tsx,apps/desktop/src/components/Card/CardList.css,apps/desktop/src/index.css,apps/desktop/src/ipc/ai.ts,apps/desktop/src/locales/de/translation.json,apps/desktop/src/locales/en/translation.json,apps/desktop/src/locales/es/translation.json |
| 2026-11-29 | SEKEL-172: question bank mode — questions/question_attempts tables with gated sync, ai-proxy /generate-mcq, curated MCQ review, Tutor / Timed / Pretest blocks, miss → card, Statistics card. |
