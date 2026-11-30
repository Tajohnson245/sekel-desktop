# Curated, Source-Linked AI Cards

---

**Status:** `In Review`
**Target Version:** `desktop/vX.X.X` | TBD
**Branch:** `SEKEL-165-curated-drafts` (stacked on `SEKEL-164-command-palette`)
**Created:** 2026-11-29
**Last Updated:** 2026-11-29
**Shipped:** —

---

## Overview

AI flashcards are about as good as hand-made ones once someone curates them, and a flood when nobody does: in a peer-reviewed med-ed study the best configuration still hallucinated in ~4.8% of cards and ~21.5% needed density edits, and users describe being "flooded with low-yield cards". This change makes curation the default path: every generated card becomes a draft, the review screen scales to real batches, cheap quality flags point at the cards that need work, and every card keeps a link to the source passage it came from (NotebookLM-style citations), visible in review, after the reveal in study, and in the leech prompt.

## What changed

1. **Drafts review that scales** — the 5-draft cap (a product rule from the first import, not a tier limit) is gone. `components/Drafts/DraftReview.tsx`: checkboxes, batch Accept selected / Reject selected / Accept all shown, "Flagged only" filter, keys `J`/`K`/`↑`/`↓` move, `A` accept, `X` reject (Undo toast), `E` inline edit, `Space` select, `O` source, `Shift+A` accept all shown. Used by `/drafts` and in place after each generation run.
2. **Quality flags** (`lib/draftQuality.ts`, pure): long answer (> 20 words), list (≥ 3 items), possible duplicate (trigram Jaccard ≥ 0.8 vs the target deck or an earlier draft), answer leaked in question, not found in source. Flagged drafts sort first; list answers get one-click **Split into cloze** (one overlapping-cloze card per item).
3. **Source-linked cards** — `ipc/ai.ts` stamps `chunkId` on every generated card; `lib/sourceLink.ts` picks a ≤ 600-char excerpt around the card's key terms (offsets into the chunk, slide number for PPTX, document from the `--- File: … ---` markers), and checks grounding (≥ 50% of the answer's key terms in the excerpt). Stored on `card_drafts` and carried to `notes` on accept: `source_doc_name`, `source_ref` (JSON `{page?, slide?, chunk?, start?, end?}`), `source_excerpt`; drafts also keep `format`. Study: a **Source** chip after the reveal (`O`) opens a popover with the excerpt and the answer's new terms highlighted; the leech prompt has "Show source".
4. **Small default** — 20 cards per batch (was 100, max 500 → max 100), shown with a hint on the upload page and in the settings panel, plus **Generate N more** (asks the model to skip questions already generated).
5. **Image input mismatch** — verified: the main process still has a GPT-4o Vision path for images, but image upload was removed from the drop zone on purpose (66c8f9a). Image cards are made with Visual Cards (image occlusion). Fixed the docs (`product-overview.md`) and the stale "Images" in non-English `ai.subtitle` / `ai.formats`; the skip toast is now translated and points to Visual Cards. No OCR built.

Also: marker-only chunks (a lone `--- File: x ---` line or bare heading) are no longer sent for generation — the proof run showed the model inventing cards for them.

## Data

- Local SQLite migration **29**: `notes.source_doc_name/source_ref/source_excerpt`, `card_drafts.format/source_doc_name/source_ref/source_excerpt` (all nullable).
- Sync spec (`main/sync/tables.ts`) + Supabase migration `20261129150000_source_linked_cards.sql`: additive nullable columns, a 600-char check on the excerpt, `sync_push_v1` re-created with the same signature (older clients' pushes keep stored values via `coalesce`). **Not pushed.**
- IPC: `db:saveDrafts`, `db:deleteDrafts`, `db:acceptDrafts`, `db:fetchNoteSource` (validated in `ipc/validation.ts`).

## Not done / follow-ups

- PDF page numbers: pdf-parse output has no page boundaries; `source_ref.page` is supported but only slides are filled today.
- `.apkg` / `.spkg` export does not carry the source columns.
- Per-card image upload in the old generator list was dropped with that list; images can be added after accepting (card editor).
