# Auravo Studio — Product Sprint 6.1.4 Qualification Report

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.1.4`  
**Status:** `PORTRAIT_ACCEPTED_ANIMATION_QUALITY_NOT_ACHIEVED`  
**Baseline HEAD:** `d384ae3751308b48ba732cd9aea73e03a2d25878` (`main`)  
**Monetary Cost:** ₹0 / $0.00 (no new model downloads, no new package installations)

---

## 1. Executive Summary

- **Portrait Qualification:** **PASSED.** Existing local SDXL candidate `docs/sprint6_1_4_evidence/candidates/candidate_2_seed505.png` (1024x1024, neutral closed-mouth expression, natural skin pores/freckles, relaxed upper eyelids, medium 85mm head-and-shoulders framing) scored **91/100** with zero critical anatomical defects and clean Apple Vision landmark detection (`boundingBox: [170.40, 194.03, 693.82, 693.82]`).
- **Natural Blink Visual Gate:** **FAILED.** Running `LivingCharacterEngine` (`server/scripts/generate_facial_motion.py`) on `candidate_2_seed505.png` confirmed that 2D `grid_sample` + contour eyelid compositing cannot produce a natural photorealistic blink on a high-resolution neutral portrait without neural inpainting. Because the blink gate failed, **Stage F (Video Studio integration) was intentionally skipped**.

---

## 2. Environment & Zero-Cost Verification

- **Python Runtime:** `/Users/abhisheksuman/.pyenv/shims/python3` (Python 3.10.6, PyTorch 2.3.1, Pillow, NumPy). Default `/usr/bin/python3` and `/opt/homebrew/bin/python3` lack `torch` and `PIL`.
- **Stage B (New SDXL Generation) Feasibility:** Not executable under the zero-download / zero-install constraint:
  - `/Users/abhisheksuman/.local/share/auravo/venvs/phase2a/bin/python` does not exist.
  - `/Users/abhisheksuman/.local/share/auravo/models/phase2b/cache` does not exist.
  - `~/.cache/huggingface/hub/` is empty.
  - `python3 -c "import diffusers"` fails (`ModuleNotFoundError: No module named 'diffusers'`).
- **Model License Classification:** Existing local SDXL-Lightning and SDXL Base portrait assets are classified under **CreativeML Open RAIL++-M** (not Apache-2.0).

---

## 3. Stage A & Stage C — Portrait Audit & Qualification Rubric

Evaluated existing local portraits and candidates:
- `data/storage/images/char_aria_dev_1794907355086.png`: 2D vector illustration (unsuitable for photorealistic facial animation).
- `docs/sprint6_1_2_evidence/candidates/candidate_1_seed101.png`, `candidate_1_seed404.png`, `candidate_4_seed707.png`: Extreme close-up macro crops (forehead/chin cropped, too tight for head/neck motion).
- `docs/sprint6_1_2_evidence/candidates/candidate_2_seed202.png`, `candidate_3_seed606.png`: Open-mouth toothy smile (fails neutral closed-mouth requirement).
- `docs/sprint6_1_2_evidence/candidates/candidate_3_seed303.png`: Neutral closed-mouth, clean studio grey backdrop, slightly smaller face (~145px inter-ocular distance).
- **`docs/sprint6_1_4_evidence/candidates/candidate_2_seed505.png` (Selected, 91/100):**
  - Human photorealism (25%): 23/25
  - Eye & eyelid anatomy (20%): 18/20
  - Nose, lips & proportions (15%): 14/15
  - Skin texture & lighting (15%): 14/15
  - Hair realism (10%): 9/10
  - Neutral-expression suitability (15%): 13/15
  - **Total:** **91/100** (passes `>= 80/100` threshold, zero critical defects).

---

## 4. Stage D — Natural Blink Experiment & Root-Cause Failure Analysis

Executed a 60-frame, 24fps (2.5s) natural blink sequence and keyframe inspection (`blink_l = blink_r` at `0.0`, `0.5`, `1.0`, `0.5`, `0.0`) on `candidate_2_seed505.png` using `LivingCharacterEngine`.

**Observed Visual Failures** (see `docs/sprint6_1_4_evidence/blink_candidate2_seed505_eye_closeup_strip.png` and `blink_candidate2_seed505_03_closed.png`):
1. **Eyebrow Texture Smearing:** In `server/scripts/generate_facial_motion.py`, `y_skin_top = y_skin_bot - max(e_h * 1.1, 20.0)` samples upward from `y_skin_bot`. Because `candidate_2_seed505.png` has a large face (`e_h` ~45px), the sampling strip reaches into the dark eyebrows, dragging thick black eyebrow hair bands across the closed upper eyelids.
2. **Hard Compositing Seam:** A visible crease arc remains along `y_skin_bot` in both half-closed (`b=0.5`) and fully-closed (`b=1.0`) frames.
3. **Lower Inner-Rim Artifact:** A pale ~1px rim remains visible along the lower eyelid contact edge at `b=1.0`.

**Architectural Conclusion:** Pure 2D spatial grid warping (`torch.nn.functional.grid_sample`) cannot synthesize occluded upper-eyelid skin texture that does not exist cleanly between the lash line and eyebrow. Achieving natural photorealistic facial animation requires a neural portrait-animation / generative inpainting model (as investigated in Sprint 6.2.0) rather than further 2D warping parameter tuning.

---

## 5. Stage E — Archived Evidence

All new evidence files are archived in `docs/sprint6_1_4_evidence/` alongside `manifest_qualification.json`:
- `docs/sprint6_1_4_evidence/blink_candidate2_seed505_eye_closeup_strip.png`
- `docs/sprint6_1_4_evidence/blink_candidate2_seed505_01_open.png`
- `docs/sprint6_1_4_evidence/blink_candidate2_seed505_02_closing.png`
- `docs/sprint6_1_4_evidence/blink_candidate2_seed505_03_closed.png`
- `docs/sprint6_1_4_evidence/blink_candidate2_seed505_04_reopen.png`
- `docs/sprint6_1_4_evidence/blink_candidate2_seed505.mp4`
- `docs/sprint6_1_4_evidence/manifest_qualification.json`

---

## 6. Stage G — Regression Tests, TypeScript Audit & Database Integrity

- **Regression Suites (`npx tsx --test`):** **46/46 passed** across:
  - `server/test/character_studio_sprint1.test.ts` (7/7)
  - `server/test/kinetic_portraiture_sprint5_8.test.ts` (9/9)
  - `server/test/product_experience_sprint4.test.ts` (9/9)
  - `server/test/video_studio_sprint3.test.ts` (17/17 + suite totals = 46/46)
- **Legacy Living Character Test (`server/test/living_character_timeline_sprint6_1.test.ts`):** **Failed (0/1)** at line 65 (`AssertionError: Priya reference image must exist on disk`). `git log --all --oneline -- data/storage/images/char_priya_1795024716537.png` confirms that this local asset was never committed to git.
- **TypeScript (`npm run typecheck`):** 3 pre-existing errors confirmed via `git blame` to originate in `HEAD` (`d384ae3`):
  1. `server/providers/living_character.ts:363` (`TS2353`: `'cached'` not in return type)
  2. `server/video_studio.ts:267` (`TS2345`: `mediaType` `"image"` not assignable to `KineticSceneConfig`)
  3. `server/video_studio.ts:351` (`TS2322`: `mediaType` `"image"` not assignable to `KineticSceneConfig[]`)
- **Database Integrity (`data/studio.db`):** `PRAGMA integrity_check` = `ok`; `PRAGMA foreign_key_check` = 0 violations.
