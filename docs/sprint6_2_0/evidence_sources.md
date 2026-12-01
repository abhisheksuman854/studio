# Evidence Sources & Provenance Index

All claims in Sprint 6.2.0 are backed by direct source-code inspection of shallow clones in `/tmp/sprint6_2_0_research/` (outside the Auravo repository) and Auravo's own working tree.

---

## 1. Auravo Studio Baseline (Unmodified)
- **Repository:** `/Users/abhisheksuman/Documents/GitHub/studio` (`main`)
- **Commit HEAD:** `d384ae3751308b48ba732cd9aea73e03a2d25878`
- **Database:** `data/studio.db` (`248K` / `253,952` bytes, `PRAGMA integrity_check` = `ok`, `PRAGMA foreign_key_check` = 0 violations, `15` migrations).
- **Inspected Source Files:**
  - `server/providers/character_gen.ts`, `server/scripts/generate_sdxl_character.py`
  - `server/providers/living_character.ts`, `server/scripts/generate_facial_motion.py`, `server/bin/detect_face_landmarks.swift`
  - `server/providers/motion_gen.ts`, `server/scripts/generate_motion.py`
  - `server/providers/face_animator.ts`, `server/providers/dance_motion.ts`, `server/providers/neural_dance.ts`
  - `server/providers/kinetic_portraiture.ts`, `server/providers/video_studio.ts`, `server/video_studio.ts`, `server/providers/tts.ts`

---

## 2. Investigated External Repositories & Commits

| ID | Repository URL | Inspected Commit Hash | Licence File / Tag | Key Inspected Files |
| :--- | :--- | :--- | :--- | :--- |
| **Repo A** | https://github.com/akshitireddy/ai-powered-video-tutorial-generator | `9c260890214df68ad8fd0d681d3e77a6a7b7ea9f` | `LICENSE` (`MIT`) | `README.md`, `models.catalog.json`, `providers.catalog.json`, `apps/desktop/src/generationApproval.ts`, `apps/desktop/src-tauri/src/presenter_library.rs`, `services/pipeline/src/alystria/presenter_preview.py`, `services/pipeline/src/alystria/presenter_runtime_assets/soulx-flashhead-install-manifest.json`, `docs/media/demo-video-provenance.json`, `docs/media/demo-audio-provenance.json`, `docs/media/ai-video-tutorial-demo.mp4` |
| **Repo B** | https://github.com/webturtles18/ai-video-generator | `0987043ccee3568cf520ac9401962db66beee880` | None | `README.md`, `renderer/package.json`, `renderer/render-cli.js` |
| **Repo C** | https://github.com/Automate-Animation/synctoon | `c7bb8942a2ecfc81b4d39fa495e611d9a7cb0efb` | `LICENSE` (`GPL-3.0`) | `README.md`, `requirements.txt`, `core/create_animation.py`, `core/frame_generator.py` |
| **Repo D** | https://github.com/Adiverse07/VidCraftAI | `92724fc248374f61f5d30f4cc5f26801ec7394f9` | None | `README.md`, `server/requirements.txt`, `server/mcp_server.py` |
| **Repo E** | https://github.com/kauntiaakash2/AnimatedVideoGenerator | `a13ceb0bc1c068197e3fd98be6b86a9c9aea9845` | None | `README.md`, `AnimatedVideoGenerator.ipynb` |
| **Repo F** | https://github.com/JosephAssaker/ImageToStory | `4219095faea7eb8754ca8879ebf9f1dac60aaf8a` | `LICENSE` (`GPL-3.0`) | `README.md`, `ImageToStory.ipynb` |
| **Repo G1** | https://github.com/lcy362/agnes-video-generator | `26eea33767c909a4bd7dd1c8cf1709da7a660b02` | `LICENSE` (`MIT`) | `README.md`, `requirements.txt` |
| **Repo G2** | https://github.com/Swatikantamishra8/gemini-antigravity-video-studio | `28ec0a587db74d6c9b06d4c49ea684b8f7ba769e` | None | `README.md`, `requirements.txt` |
| **Repo G3** | https://github.com/naqashafzal/AI-Content-Studio | `e19652c7cc32c0c64abaaea7305282ed92ae92e5` | `license.json` / `license_manager.py` | `README.md`, `requirements.txt` |
| **Repo G4** | https://github.com/diaaothman5/ai-youtube-shorts-generator | `845cbc3fdf252b4326ac6273dd638505e4a23678` | `LICENSE` (`MIT`) | `index.html`, `README.md` |
| **Repo G5** | https://github.com/lumefield/free-video-generators | Live topic/README | Curated list | `README.md` |
| **Cand H** | https://github.com/Soul-AILab/SoulX-FlashHead | `95eb6daa3fef29601cd72ac57b5dbc25dbc59f8b` | `LICENSE` (`Apache-2.0` code); HF weights `license: other` | `README.md`, `requirements.txt`, `generate_video.py`, `flash_head/src/pipeline/flash_head_pipeline.py`, `flash_head/wan/modules/vae.py`, `flash_head/fp8_gemm.py` |
| **Cand I** | https://github.com/antgroup/echomimic_v3 | `7e89489ca51c0d008fc1963ec6c03fc5bd0b9397` | `LICENSE.txt` (`Apache-2.0`), `LEGAL.md` | `README.md`, `requirements.txt`, `infer_flash.py`, `src/pipeline_wan_fun_inpaint_audio.py`, `src/wan_transformer3d_audio.py`, `src/fm_solvers.py` |

---

## 3. HuggingFace Model & Dataset References
- `Soul-AILab/SoulX-FlashHead-1_3B`: https://huggingface.co/Soul-AILab/SoulX-FlashHead-1_3B (tags: `license:other`, `arxiv:2602.07449`, `dataset:Soul-AILab/VividHead`).
- `Soul-AILab/VividHead`: https://huggingface.co/datasets/Soul-AILab/VividHead (`license: cc-by-4.0`).
- `BadToBest/EchoMimicV3`: https://huggingface.co/BadToBest/EchoMimicV3 (`license: apache-2.0`).
- `facebook/wav2vec2-base-960h`: https://huggingface.co/facebook/wav2vec2-base-960h (`license: apache-2.0`).
