# Drafts
> Review queue for AI-generated cards: every card is checked, edited or rejected before it enters the study library.

---

## Overview

Drafts is the inbox for AI-generated flashcards. Every generation run saves its cards as drafts (nothing goes straight into a deck). The review screen shows them with quality flags and the source passage each card came from; the user accepts the good ones into a deck, edits or splits the rest, and rejects what isn't worth keeping. Since SEKEL-165 (curated drafts) there is no cap and the review is built for batches.

## Architecture

```
apps/desktop/src/components/Drafts/
├── DraftsPage.tsx            — /drafts route: all drafts, Clear All
├── DraftReviewContainer.tsx  — wires the review to the DB (deck choice, accept,
│                               reject + undo, edit, split, classification)
└── DraftReview.tsx           — the review list: checkboxes, keyboard flow,
                                flags, filter, inline edit, source panel
apps/desktop/src/components/AIStudy/AICardGenerator.tsx
                              — saves each run as drafts and reviews that run
                                in place, with "Generate more"
apps/desktop/src/components/Source/SourcePanel.tsx
                              — document name, page/slide, excerpt with the
                                answer's key terms highlighted
apps/desktop/src/hooks/useDrafts.ts
                              — useDrafts, useSaveDraft(s), useUpdateDraft,
                                useDeleteDrafts, useAcceptDrafts
apps/desktop/src/lib/draftQuality.ts — quality flags + split-into-cloze (pure)
apps/desktop/src/lib/sourceLink.ts   — excerpt picking + grounding check (pure)
apps/desktop/src/main/db/draftService.ts
                              — saveDrafts / deleteDrafts / acceptDrafts /
                                fetchNoteSource (one transaction each)
```

`card_drafts` (SQLite, synced): `id`, `user_id`, `front`, `back`, `source` (generation summary), `format`, `source_doc_name`, `source_ref`, `source_excerpt`, `created_at`, `updated_at`. Accepting a draft creates a note (Basic note type, one card) that keeps `format` and the three source columns (`notes.source_*`, local migration 29).

## Review screen

- Toolbar: select-all checkbox, target deck (with "+ New deck…"), "N to review / N selected", **Flagged only (n)**, **Accept selected / Reject selected** or **Accept all shown**, and (in the generator) **Generate N more**.
- Keys: `J`/`K` or `↑`/`↓` move, `A` accept, `X` reject, `E` edit inline (Ctrl+Enter save, Esc cancel), `Space` select, `O` show source, `Shift+A` accept all shown. Inert while typing or while a modal is open.
- Rejected drafts are deleted with an **Undo** toast (restores them with their ids and creation time).
- Flagged drafts are listed first; flags are chips with a tooltip.

## Quality flags (`lib/draftQuality.ts`)

| Flag | Rule |
|---|---|
| Long answer — split into cloze? | answer > 20 words |
| List — consider one card per item | `<li>` / bullet lines / inline "a, b and c" with ≥ 3 short items |
| Possible duplicate | trigram Jaccard ≥ 0.8 on the question vs the target deck's cards or an earlier draft |
| Answer leaked in question | the answer text, or every key term of a short answer, appears in the question |
| Not found in source | generated from a document, but < 50% of the answer's key terms appear in the source excerpt (or no excerpt matched) |

Multiple-choice, compare/contrast and true/false drafts skip the length, list and leak checks (their answers are structured by design). **Split into cloze** turns a list answer into one overlapping-cloze card per item.

## Key Decisions

1. **No capacity limit.** The old 5-draft cap was meant to keep the queue short, but it made review tedious enough that people skipped it, and it fought the generator. Batch actions, keys and flags keep the queue moving instead.
2. **Drafts are per-user, not per-deck** — the deck is chosen at accept time.
3. **No auto-promotion** — AI output never enters a deck without a human accepting it.
4. **Flags inform, never block** — they sort and label; the user decides.
