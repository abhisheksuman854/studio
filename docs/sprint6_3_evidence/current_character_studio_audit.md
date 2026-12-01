# Current Character Studio Audit — Sprint 6.3

**Repository:** `/Users/abhisheksuman/Documents/GitHub/studio`  
**Branch & HEAD:** `main` @ `d384ae3751308b48ba732cd9aea73e03a2d25878`  
**Database Characters (`data/studio.db`):**
- `1`: `Aria Dev` (`AURAVO_LOCAL_VECTOR_V1`, `/api/media/images/char_aria_dev_1794907355086.png`)
- `2`: `Priya (Candidate 2 Experimental)` (`SDXL_LIGHTNING`, `/api/media/images/char_priya_candidate2_sprint613.png`)

## 1. Existing API Contracts
- `GET /api/characters?brandId=...` — list brand characters
- `GET /api/characters/:id` — get single character
- `POST /api/characters/preview-portrait` — local SDXL preview (gated by `SDXL` admission)
- `POST /api/characters/generate-entity` — persist character (uses SDXL if available, falls back to `AURAVO_LOCAL_VECTOR_V1`)
- `PATCH /api/characters/:id` — update character metadata (`name`, `description`, `appearance`, `clothingStyle`, `personality`, `voiceStyle`, `visualPrompt`, `negativePrompt`)
- `DELETE /api/characters/:id` — delete character
- `GET /api/characters/:id/identity` — identity tokens
- `GET /api/characters/archetypes` & `POST /api/characters/archetypes/adopt`

## 2. Observed UX Problems in `web/main.tsx` (`CharactersStudio`)
1. **No Library Search/Filter:** Saved characters have no search input, model filter, or sort control.
2. **Crowded Cards & No Delete Confirmation:** Small `100x130` thumbnails, no selected state, no creation date, and 1-click `✕` delete without confirmation.
3. **Read-Only Detail Modal:** Users cannot edit character metadata (`PATCH /api/characters/:id`) or reopen a character into the workspace.
4. **Missing Video Studio Handoff:** Cards only offer Motion Studio handoff (`onAnimateCharacter`), not direct Video Studio handoff (`onCreateVideo`).
5. **No Side-by-Side Comparison:** Users cannot compare two saved characters' portraits, prompts, seeds, and identity traits side by side.
6. **Incomplete Error/Missing-Asset States:** `loadData()` lacks loading/error tracking and `<img>` elements lack `onError` missing-asset handling; empty preview copy assumes SDXL is always runnable.
