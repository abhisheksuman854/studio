# Phase C3 — Editorial Asset Discovery & Narration Readiness

**Project:** `/Users/abhisheksuman/Documents/GitHub/shorts-automation`  
**Status:** Discovery & Verification Only (zero downloads, zero installs, zero renders, zero account connections)  
**Free Disk Space:** ~1.3 GiB  

---

## 1. Visual Asset Candidates (Best 2 per Scene)

> **Verification Note:** Pexels web pages return HTTP `403` to automated `fetch` requests (Cloudflare), and new Pexels API key issuance is paused. Canonical Pexels video URLs, creators, and durations below were verified via web search metadata. Exact downloadable MP4 file sizes (`720p`/`1080p` selection) and frame-by-frame visual checks must be confirmed during manual browser download in the next approved step before rendering.

### Scene 1 — Quiet Indian railway platform before sunrise
* **Candidate 1 (Strongest):** [Nighttime Train Arrival at Busy Station (`29639910`)](https://www.pexels.com/video/nighttime-train-arrival-at-busy-station-29639910/)
  * **Creator:** Pexels Contributor (verify exact handle on download page)
  * **Duration:** `10s`
  * **Licence:** Pexels License (free commercial use; no attribution required; cannot sell unaltered standalone clips)
  * **Editorial & Cropping Notes:** Authentic Indian railway station at night (`Indian Railway Station with Passing Trains`); note that it is a *busy* arrival rather than an empty platform — verify framing & 9:16 crop suitability on download.
* **Candidate 2:** [Nighttime Train Passing Through Station (`29640243`)](https://www.pexels.com/video/nighttime-train-passing-through-station-29640243/)
  * **Creator / Duration:** Verify on Pexels page (metadata not indexed in search snippet)
  * **Licence:** Pexels License
  * **Editorial & Cropping Notes:** Dim nighttime station atmosphere; confirm Indian railway setting vs generic station before selecting.

### Scene 2 — Indian roadside tea stall or steaming chai in early-morning street
* **Candidate 1 (Strongest):** [Street Vendor Preparing Traditional Kolkata Chai (`32355849`)](https://www.pexels.com/video/street-vendor-preparing-traditional-kolkata-chai-32355849/)
  * **Creator:** Verify on Pexels page
  * **Duration:** `11s`
  * **Licence:** Pexels License (free commercial use)
  * **Editorial & Cropping Notes:** Authentic Indian roadside chai preparation; listed as 4K source — **must select 720p/1080p (`<= 20 MB`) download option** on Pexels rather than 4K.
* **Candidate 2:** [Street Food Vendor Making Traditional Indian Tea (`31139725`)](https://www.pexels.com/video/street-food-vendor-making-traditional-indian-tea-31139725/)
  * **Alternative:** [Traditional Indian Chai Preparation at Street Stall (`40764703`)](https://www.pexels.com/video/traditional-indian-chai-preparation-at-street-stall-40764703/)
  * **Licence:** Pexels License (free commercial use)
  * **Editorial & Cropping Notes:** Authentic street-stall chai boiling/pouring; confirm no distracting shop signage or watermarked banners in frame.

### Scene 3 — Person studying or writing in a notebook under a warm desk lamp
* **Candidate 1 (Strongest):** [Young Student Studying at Night (`31948458`)](https://www.pexels.com/video/young-student-studying-at-night-31948458/)
  * **Creator:** Nishant Das
  * **Duration:** `7s`
  * **Licence:** Pexels License (free commercial use)
  * **Editorial & Cropping Notes:** Young adult studying intently in a dark room under warm lamp light — strong emotional fit for effort and determination. Verify horizontal vs vertical framing so subject stays centered in 1080×1920 crop.
* **Candidate 2:** [Hand Writing in Notebook on a Desk (`34993447`)](https://www.pexels.com/video/hand-writing-in-notebook-on-a-desk-34993447/)
  * **Creator:** Jakub Zerdzicki
  * **Duration:** `15s`
  * **Aspect Ratio:** Vertical `9:16`
  * **Licence:** Pexels License (free commercial use)
  * **Editorial & Cropping Notes:** Native vertical `9:16` close-up of hand writing in a notebook at night; zero subject loss when cropping.

### Scene 4 — Sunrise entering a modest home through a window
* **Candidate 1 (Strongest):** [Sunlight Streaming Through Sheer Curtains (`35434114`)](https://www.pexels.com/video/sunlight-streaming-through-sheer-curtains-35434114/)
  * **Creator:** Ivett M
  * **Duration:** `9s`
  * **Licence:** Pexels License (free commercial use)
  * **Editorial & Cropping Notes:** Warm, peaceful morning light filtering through sheer window curtains; avoids tourist landscapes and logos. Verify room aesthetic feels modest/natural.
* **Candidate 2:** [The Ray of Sun Through the Window Blinds (`8056003`)](https://www.pexels.com/video/the-ray-of-sun-through-the-window-blinds-8056003/)
  * **Creator:** Hanna Pad
  * **Duration:** `10s`
  * **Licence:** Pexels License (free commercial use)
  * **Editorial & Cropping Notes:** Warm morning sun rays casting shadow patterns through window blinds.

---

## 2. Licence & Commercial-Use Evidence (Visuals)
* **Pexels License:** Grants worldwide, royalty-free permission to use, modify, and distribute videos for **commercial purposes** (including monetized YouTube Shorts) with **no attribution required** (though crediting the creator is good practice).
* **Restrictions:** Cannot sell unaltered standalone copies of the video or use them to build a competing stock-media platform.
* **Scenes with zero acceptable candidates:** None — all 4 scenes have strong Pexels candidates, subject to manual 720p/1080p download inspection.

---

## 3. Narration Engine & Voice Licensing Audit

| Engine / Voice | Code Licence | Model / Voicepack Licence | Training Dataset & Provenance | Commercial YouTube Monetization | Attribution / Obligations | Languages & Voices | Model Size & Disk Est. |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Piper `en_US-ljspeech-medium`** | `rhasspy/piper` (MIT, bundles GPL `espeak-ng`); `OHF-Voice/piper1-gpl` (**GPL-3.0-or-later**) | MIT metadata in `rhasspy/piper-voices` | **LJSpeech** (`keithito.com/LJ-Speech-Dataset/`) — **Public Domain** (LibriVox recordings) | **CLEARED** (GPL-3.0 engine permits commercial use of synthesized audio; dataset is Public Domain) | None required for LJSpeech; keep engine licence notice if redistributing software | `en_US` (1 female speaker, 22,050 Hz) | **63.5 MB** `.onnx` (+ ~120 MB `piper-tts` / `espeak-ng`) |
| **Piper `en_US-ljspeech-high`** | Same as above (**GPL-3.0-or-later** for `piper1-gpl`) | MIT metadata | **LJSpeech** — **Public Domain** | **CLEARED** | None required | `en_US` (1 female speaker, 22,050 Hz) | **114 MB** `.onnx` (+ ~120 MB runtime) |
| **Piper `en_US-libritts-high`** | Same as above (**GPL-3.0-or-later**) | MIT metadata | **LibriTTS** (`openslr.org/60/`) — **CC BY 4.0** (LibriVox audiobooks) | **CLEARED with Attribution** | **CC BY 4.0 requires attribution** in video description | `en_US` (904 speakers, 22,050 Hz) | **137 MB** `.onnx` (+ ~120 MB runtime) |
| **Kokoro-82M (`hexgrad/Kokoro-82M`) — English** | **Apache-2.0** (`kokoro` Python pkg, uses `misaki` + `espeak-ng`) | **Apache-2.0** (`kokoro-v1_0.pth`) | Aggregated public-domain, synthetic, and CC-BY datasets (`af_heart`, `af_bella` Grade A/A-) | **Mostly cleared for Grade A English**, but per-voice dataset provenance should be checked (`CC BY` voices require attribution) | Attribute any CC-BY voicepacks if used | `en_US`, `en_GB` (multiple voices, e.g., `af_heart`, `af_bella`, `bf_emma`) | **312.1 MB** (`kokoro-v1_0.pth`) + ~400–600 MB PyTorch/runtime |
| **Kokoro-82M — Hindi (`hi`)** | **Apache-2.0** (uses `espeak-ng hi` G2P) | **Apache-2.0** weights, **UNVERIFIED dataset provenance** | Official `VOICES.md` lists 4 Hindi voices (`hf_alpha`, `hf_beta`, `hm_omega`, `hm_psi`, **Overall Grade: C**, `MM minutes` data) **without** listing source dataset or dataset licence | **UNVERIFIED / DO NOT USE FOR MONETIZATION** until dataset provenance is documented | Unknown (training dataset not listed in `VOICES.md`) | `hi` (`hf_alpha`, `hf_beta`, `hm_omega`, `hm_psi`) | Same `312.1 MB` model + PyTorch |

---

## 4. Estimated Download Sizes
* **4 Pexels 720p/1080p MP4 clips (target <= 20 MB each):** **~30–60 MB total** (easily fits in current 1.3 GiB if downloaded selectively, though freeing space first is safer).
* **Piper `en_US-ljspeech-medium` + runtime:** **~185–220 MB total** (smallest commercial-safe English neural TTS).
* **Kokoro-82M + PyTorch:** **~750–950 MB total** (too large for 1.3 GiB free disk, and Hindi provenance is unverified).

---

## 5. Clear Recommendation for Next Phase
1. **Visuals (Phase C4):** Approve downloading **1 clip per scene** (720p or 1080p MP4, `<= 20 MB` each) from the 4 strongest Pexels candidates above (`29639910`, `32355849`, `31948458` or `34993447`, `35434114`), visually inspect their frames, and render `first-short-platform-four-v2/short.mp4` with the `cropdetect=24:2:0` fix.
2. **Narration:** Free **>= 6–8 GiB** of disk space before installing **`piper-tts` (`OHF-Voice/piper1-gpl`) + `en_US-ljspeech-medium` (63.5 MB, Public Domain)** for commercial-safe English narration. Keep Hindi neural TTS **paused** until a verified commercial-safe Hindi dataset/voice is identified (do not use `hi_IN-pratham`, `hi_IN-rohan`, or Kokoro Hindi Grade C for monetized content).
