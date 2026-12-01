# Model, Dataset & Licence Audit

Auravo may become a commercial product. Therefore, **code licences and model/dataset licences are audited separately**. An `Apache-2.0` or `MIT` code repository does **not** imply unrestricted commercial rights to its model weights.

---

## 1. Repository Source-Code Licences

| Candidate | Repository | Code Licence | Commercial Code Reuse |
| :--- | :--- | :--- | :--- |
| **Repo A** | `akshitireddy/ai-powered-video-tutorial-generator` | **MIT** | Permitted (must retain copyright/notice). |
| **Repo B** | `webturtles18/ai-video-generator` | **None** (Unlicensed) | **Blocked** (`COST_OR_LICENCE_UNVERIFIED`). Note: Remotion `@remotion/renderer` also requires a paid Remotion Company License for >3-person companies. |
| **Repo C** | `Automate-Animation/synctoon` | **GPL-3.0** | **Blocked** for proprietary/MIT integration (`LICENCE_RESTRICTED` — viral copyleft). |
| **Repo D** | `Adiverse07/VidCraftAI` | **None** (Unlicensed) | **Blocked** (`COST_OR_LICENCE_UNVERIFIED`). |
| **Repo E** | `kauntiaakash2/AnimatedVideoGenerator` | **None** (Unlicensed) | **Blocked** (`COST_OR_LICENCE_UNVERIFIED` + paid Gemini/Imagen APIs). |
| **Repo F** | `JosephAssaker/ImageToStory` | **GPL-3.0** | **Blocked** (`LICENCE_RESTRICTED` — viral copyleft). |
| **Repo G1** | `lcy362/agnes-video-generator` | **MIT** | Permitted for wrapper code, but depends on external Agnes AI cloud API terms. |
| **Repo G2** | `Swatikantamishra8/gemini-antigravity-video-studio` | **None** (Unlicensed) | **Blocked** (`COST_OR_LICENCE_UNVERIFIED`). |
| **Repo G3** | `naqashafzal/AI-Content-Studio` | **Proprietary/Custom** (`license_manager.py`) | **Blocked** (`LICENCE_RESTRICTED`). |
| **Repo G4** | `diaaothman5/ai-youtube-shorts-generator` | **MIT** | Permitted, but static HTML only. |
| **Cand H** | `Soul-AILab/SoulX-FlashHead` | **Apache-2.0** | Code is Apache-2.0, **but see weight audit below**. |
| **Cand I** | `antgroup/echomimic_v3` | **Apache-2.0** (Chinese comments govern per `LEGAL.md`) | Code is Apache-2.0. |

---

## 2. Model Weights, VAEs, Encoders & Dataset Licences

| Component | Used By | Provenance / Repo | Declared Licence | Commercial Status |
| :--- | :--- | :--- | :--- | :--- |
| **SDXL Base 1.0** | Auravo (existing) | `stabilityai/stable-diffusion-xl-base-1.0` | **CreativeML Open RAIL++-M** | Permitted with use-based restrictions. |
| **SDXL-Lightning 4-step UNet** | Auravo (existing) | `ByteDance/SDXL-Lightning` | **CreativeML Open RAIL++-M** | Permitted with use-based restrictions. |
| **SoulX-FlashHead-1_3B Weights** | Repo A, Cand H | `Soul-AILab/SoulX-FlashHead-1_3B` | **`license: other`** (HuggingFace tag) | **`COST_OR_LICENCE_UNVERIFIED` / `LICENCE_RESTRICTED`**. Repo A's manifest erroneously pointed to GitHub's Apache-2.0 `LICENSE`, but the HuggingFace model card explicitly tags `license: other`. |
| **Wan2.1 VAE (`Wan2.1_VAE.pth`)** | Cand H | Bundled in `SoulX-FlashHead-1_3B` | Inherited from Wan2.1 (**Apache-2.0** upstream, but redistributed under `other` in FlashHead repo) | Needs upstream Wan2.1 verification if separated. |
| **VividHead Dataset** | Cand H training | `Soul-AILab/VividHead` | **CC-BY-4.0** | Attribution required for dataset derivatives. |
| **EchoMimicV3 Weights** | Cand I | `BadToBest/EchoMimicV3` | **Apache-2.0** (HF model card) | Commercial use permitted under Apache-2.0 (built on Wan2.1-Fun-Inpaint, Apache-2.0). |
| **wav2vec2-base-960h** | Repo A, Cand H, Cand I | `facebook/wav2vec2-base-960h` | **Apache-2.0** | Commercial use permitted. |
| **RetinaFace (`retina-face`)** | Cand I | PyPI `retina-face==0.0.17` | **MIT** (code); InsightFace/RetinaFace weights often **non-commercial** | **Requires weight-level check** before commercial use. |
| **MuseTalk 1.5** | Repo A catalog | `TMElyralab/MuseTalk` | Listed as **"License: Not verified"** in Repo A UI (`frame_18.png`) | **`COST_OR_LICENCE_UNVERIFIED`** (upstream relies on DWpose/face-parsing/Whisper/SD-VAE). |
| **Gemini 3.1 Flash TTS / Groq** | Repo A demo audio | Google Gemini API / Groq API | Commercial API Terms | **`REQUIRES_PAYMENT`** beyond free tier; not local. |
| **Agnes AI (`agnes-video-v2.0`)** | Repo G1 | `platform.agnes-ai.com` | Proprietary hosted service | **`FREE_TIER_OPTIONAL` / External**. |

---

## 3. Licensing Conclusion
- **Zero-risk commercial foundation:** Auravo's existing **SDXL-Lightning** (`Open RAIL++-M`), **macOS native `say`**, **Apple Vision**, and **FFmpeg** (note: `libx264` is GPL; for commercial closed-source distribution, macOS VideoToolbox `h264_videotoolbox` or `libopenh264` avoids GPL x264 obligations—a pattern also noted in Repo A's `models.catalog.json` line 104!).
- **Blocked by Licensing:** `synctoon` (`GPL-3.0`), `ImageToStory` (`GPL-3.0`), `webturtles18/ai-video-generator` (Unlicensed), `VidCraftAI` (Unlicensed), `AnimatedVideoGenerator` (Unlicensed), and `SoulX-FlashHead-1_3B` weights (`license: other`).
