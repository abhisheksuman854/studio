# Auravo Studio — Product Sprint 6.1.3 Delivery Report
## Natural Facial Animation Refinement & Video Studio Integration

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.1.3`  
**Repository:** `/Users/abhisheksuman/Documents/GitHub/studio`  
**Branch:** `main`  
**Git HEAD:** `d384ae3751308b48ba732cd9aea73e03a2d25878`  
**Source Character:** `Priya (Candidate 2 Experimental)` (`docs/sprint6_1_2_evidence/candidates/candidate_2_seed202.png`, SHA-256 `88f5d9a13e360a290ed4bd4c4d3631fee7797e06eeb8172221fa241034289baa`)  
**Final Status:** **`PARTIALLY_ACCEPTED`**

---

## 1. Executive Summary

Sprint 6.1.3 audited Candidate 2 (`candidate_2_seed202.png`) and the existing 2D `grid_sample` facial animation pipeline (`server/scripts/generate_facial_motion.py`, `server/providers/living_character.ts`), fixed four critical mathematical and runtime defects, generated a continuous **7.0-second (210 frames @ 30 fps)** facial sequence, and verified end-to-end **Video Studio** integration in a real Chrome CDP browser session at **`₹0.00` / `$0.00` monetary cost**.

While blink closure, gaze circularity, tooth preservation, temporal smoothness (`max_diff = 0.78`), and exact neutral restoration (`L1 = 0.000000`) improved substantially over the baseline, tight eye close-ups still reveal a subtle upper-crease arc and ~1px lower-lid rim artifact inherent to 2D `grid_sample` compositing without neural synthesis. Accordingly, the sprint is reported honestly as **`PARTIALLY_ACCEPTED`**.

---

## 2. Initial Root-Cause Findings (Stage A)

Inspecting `server/scripts/generate_facial_motion.py` and rendering baseline frames on Candidate 2 revealed four root causes:
1. **PyTorch MPS Bicubic Crash:** `F.grid_sample(..., mode="bicubic")` raised `RuntimeError: MPS: Unsupported Bicubic interpolation` on PyTorch 2.3.1 MPS.
2. **Broken Box-Based Blink & Sclera Seam:** Using a rectangular bounding box (`min_y + 0.15*e_h` to `max_y - 0.15*e_h`) pulled upper eyelashes across the middle of the eyeball while leaving the upper sclera/iris exposed (`blink_full_eyes.png` in baseline), and any `disp` discontinuity across `y_contact` caused bicubic interpolation to sample white sclera along the seam.
3. **Iris Edge Squashing During Gaze:** Attenuating `socket_envelope` inside the iris radius pinched the lower-left iris edge into a D-shape.
4. **Over-Aggressive Smile on Already-Smiling Candidate 2:** Candidate 2 already has an open-mouth toothy smile in neutral; applying a 9px+ corner lift risked warping teeth and nasolabial folds.

---

## 3. Exact Implementation Changes

1. [`server/scripts/generate_facial_motion.py`](file:///Users/abhisheksuman/Documents/GitHub/studio/server/scripts/generate_facial_motion.py):
   - Forced CPU execution for `F.grid_sample(..., mode="bicubic")` to eliminate the MPS crash (~51.5s for 210 frames at 1024x1024, 514.2 MB peak RSS).
   - Replaced box-based blink with **contour-accurate upper-eyelid unfolding & anti-aliased compositing** over the eye aperture using the 6 Apple Vision eye landmarks.
   - Centered the rigid iris disk (`r_iris = 0.28 * e_w`) and masked strictly inside the anatomical eyelid contour for circular gaze preservation.
   - Calibrated `gentle_smile` corner lift (`0.0085 * face_size`) to preserve existing teeth/lip boundaries while coordinating cheek and Duchenne lower-lid elevation.
   - Updated `render_interaction_sequence()` to a **7.0-second** progression (`0–1s` neutral + micro-drift, `1–2s` complete blink, `2–3s` gaze shift, `3–5s` smile warm-up & hold, `5–6s` relax to neutral, `6–7s` neutral hold settling to `L1 = 0.0` at frame 209).
2. [`server/providers/living_character.ts`](file:///Users/abhisheksuman/Documents/GitHub/studio/server/providers/living_character.ts):
   - Added pyenv Python fallback resolution (`~/.pyenv/shims/python3` / Python 3.10.6) when `AURAVO_PYTHON_BIN` or `phase2a` venv is absent.

---

## 4. Evidence Inventory (`docs/sprint6_1_3_evidence/`)

All hashes and paths are recorded in [`docs/sprint6_1_3_evidence/manifest.json`](file:///Users/abhisheksuman/Documents/GitHub/studio/docs/sprint6_1_3_evidence/manifest.json):

| Artifact | Relative Path | Notes |
| :--- | :--- | :--- |
| Source Portrait | `docs/sprint6_1_3_evidence/01_candidate2_source_portrait.png` | Candidate 2, Seed 202 (1024x1024) |
| Facial Close-up | `docs/sprint6_1_3_evidence/02_candidate2_facial_closeup.png` | Eyes, nose, lips, and skin pore detail |
| Blink Sequence | `docs/sprint6_1_3_evidence/03_blink_sequence_comparison.png` | Neutral, Closing, Closed, Reopened |
| Gaze Transition | `docs/sprint6_1_3_evidence/04_gaze_transition_frames.png` | Center, Shift, Peak Gaze, Return |
| Smile Progression | `docs/sprint6_1_3_evidence/05_smile_progression_frames.png` | Neutral, Smile Peak, Relaxing, Neutral End |
| Contact Sheet | `docs/sprint6_1_3_evidence/06_chronological_contact_sheet.png` | 8-frame chronological 7.0s overview |
| Temporal Stability | `docs/sprint6_1_3_evidence/07_temporal_stability_comparison.png` | Late neutral settle (`max_diff = 0.78`) |
| Original vs Final | `docs/sprint6_1_3_evidence/08_original_vs_final_comparison.png` | `L1 = 0.000000` exact match |
| Master Sequence MP4 | `docs/sprint6_1_3_evidence/sprint6_1_3_candidate2_natural_sequence.mp4` | 7.0s, 30 fps, 1024x1024, H.264 |
| Browser Screenshots | `docs/sprint6_1_3_evidence/browser/01_dashboard.png`, `02_video_studio.png`, `03_projects.png` | Real Chrome CDP UI verification |

---

## 5. Video Studio Integration & Browser Acceptance (Stages D & E)

- **Experimental Character:** Created `Priya (Candidate 2 Experimental)` (ID `2`) using `/api/media/images/char_priya_candidate2_sprint613.png`, preserving canonical `Aria Dev` (ID `1`).
- **Live Browser Workflow (`http://localhost:4000`):**
  - Generated 7.0s `cohesive_sequence` living clip via `POST /api/videos/living/generate-clip`.
  - Rendered single-scene preview (`POST /api/videos/kinetic/preview-scene`) with `mediaType: 'living_character'` and `cameraPreset: 'push_in'`.
  - Exported full Video Studio timeline (`POST /api/videos/kinetic/compose-timeline`) to `data/storage/videos/kinetic_priya__candidate_2_experimenta_1796106074571.mp4` (`1080x1920`, H.264, `7.0s`, `1,946,396` bytes).
  - Verified UI state in `02_video_studio.png`: `LIVING_CHARACTER` (`7s • 1024x1024 • ID #2`) selected and ready.

---

## 6. Performance, Regression Tests & Zero-Cost Audit

- **Performance (M3 Pro 18GB):** 210 frames (1024x1024) rendered in **51.48s** on CPU (`0.245s/frame`), peak RSS **514.2 MB**.
- **Tests:**
  - `server/test/kinetic_portraiture_sprint5_8.test.ts`: **9/9 subtests PASS** (parent PASS).
  - `server/test/product_experience_sprint4.test.ts`: **9/9 subtests PASS** (parent PASS).
  - *Pre-existing failures:* `kinetic_portraiture_sprint5_9.test.ts`, `living_characters_sprint6_0.test.ts`, and `living_character_timeline_sprint6_1.test.ts` fail on missing legacy `data/storage/images/char_priya_1795024716537.png`; `tsc --noEmit` has 3 pre-existing errors (`living_character.ts:363`, `video_studio.ts:267/351`).
- **Zero-Cost & Licences:** `$0.00` spent. Uses local SDXL-Lightning (`Open RAIL++-M`), PyTorch (`BSD-3`), Pillow (`HPND`), FFmpeg (`GPL`/`LGPL`), and Apple Vision (`macOS SDK`).
- **Git & DB State:** `HEAD` = `d384ae3751308b48ba732cd9aea73e03a2d25878`; `data/studio.db` `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check` = 0 violations.

---

## 7. Remaining Limitations
1. 2D `grid_sample` skin-layer compositing leaves a faint upper eyelid crease arc and ~1px lower inner-rim edge in tight blink close-ups (`03_blink_sequence_comparison.png`).
2. Candidate 2 already smiles with teeth in the neutral frame, limiting additional smile range without tooth distortion.
3. No lip-sync or >15° 3D head rotation is possible without a neural portrait/talking-head engine.
