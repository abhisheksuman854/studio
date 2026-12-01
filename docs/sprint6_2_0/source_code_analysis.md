# Source-Code-Level Analysis

This document traces exact source file paths, classes, functions, and execution flows for every shortlisted repository and candidate.

---

## 1. Repository A (`ai-powered-video-tutorial-generator`)
- **Commit:** `9c260890214df68ad8fd0d681d3e77a6a7b7ea9f`

### 1.1 Portrait vs. Animation Suitability Gating
- **File:** `apps/desktop/src-tauri/src/presenter_library.rs`
- **Functions:** `valid_animation_review()` (lines 832–840), `validate_animation_acceptance()` (lines 842–870)
- **Execution Flow:**
  1. Imported or generated portraits are stored in the presenter library with `animation_review: PresenterAnimationReview::State(NotReviewed)`.
  2. Before a portrait can be used in an animated presenter scene, the user must trigger a 5-second preview via `services/pipeline/src/alystria/presenter_preview.py` (`prepare_presenter_preview()`, `render_presenter_preview()`).
  3. `validate_animation_acceptance()` enforces that `acceptance.portrait_artifact_hash == entry.sha256`, `acceptance.engine_id == "soulx-flashhead-pro"`, and `acceptance.worker_contract_id == "alystria.soulx-flashhead.worker.v1"`. Any change to the portrait or engine invalidates animation readiness.

### 1.2 Storyboard Approval & Optimistic Concurrency
- **File:** `apps/desktop/src/generationApproval.ts`
- **Functions:** `mergeReviewedStoryboard()`, `persistReviewedGenerationApproval()`
- **Execution Flow:** Flushes pending saves, fetches current durable snapshot, validates scene IDs and timing ticks (`240_000` ticks/sec), saves snapshot with `expectedHeadRevisionId`, and approves that exact revision.

### 1.3 Presenter Runtime Installation & Hardware Binding
- **Files:**
  - `apps/desktop/src-tauri/src/model_download.rs` (lines 49–55)
  - `services/pipeline/src/alystria/presenter_runtime_assets/soulx-flashhead-install-manifest.json`
- **Execution Flow:** Downloads pinned `python-3.10.6-embed-amd64.zip` (Windows x64), `SoulX-FlashHead` commit `9bc03de0`, `Model_Pro/diffusion_pytorch_model.safetensors` (`6,030,864,656` bytes), `VAE_Wan/Wan2.1_VAE.pth` (`507,609,880` bytes), and `facebook/wav2vec2-base-960h` (`377,607,901` bytes). Strictly Windows + NVIDIA CUDA 12.8 (`cu128`).

---

## 2. Repository B (`webturtles18/ai-video-generator`)
- **Commit:** `0987043ccee3568cf520ac9401962db66beee880`
- **File:** `renderer/render-cli.js` (`main()`, `extractCompositionConfig()`)
- **Execution Flow:**
  1. Accepts `--input=file.tsx` and validates TSX structure (`lib/validators.js`).
  2. Extracts composition metadata (ID, FPS, duration, resolution).
  3. Bundles via `@remotion/bundler` and renders deterministically frame-by-frame via `@remotion/renderer` (`renderMedia`, `selectComposition`).
- **Relevance:** Deterministic React/Three.js motion-graphics rendering; zero human character animation.

---

## 3. Repository C (`Automate-Animation/synctoon`)
- **Commit:** `c7bb8942a2ecfc81b4d39fa495e611d9a7cb0efb`
- **Files:**
  - `core/create_animation.py` (`main()`, `run_script()`)
  - `core/core.py` (LLM + alignment + CSV generation)
  - `core/frame_generator.py` (`save_frames_from_csv()`)
  - `core/frame_to_video.py` (OpenCV video assembly)
- **Execution Flow:**
  1. `core.py` calls ElevenLabs (`/v1/text-to-speech/{voice}/with-timestamps`) or Gentle Docker for word timings, runs 8 structured LLM prompts (head, eyes, emotion, gesture, intensity, zoom, background, character), converts words to phonemes via `g2p-en`, and writes `video_frames_info.csv`.
  2. `frame_generator.py` reads each CSV row, builds a cache key (`character + emotion + body + head_direction + eyes_direction + background + mouth_emotion + mouth_name + zoom + blink`), and composites 2D sprite PNGs via `CharacterManager.get_character()`.
  3. **Confirmed Bug:** `frame_generator.py` parses `blink = bool(row["Blink"])`, which evaluates `"False"` as `True` in Python and is documented as ignored in `README.md`.

---

## 4. Repository D (`VidCraftAI`) & Repository E (`AnimatedVideoGenerator`) & Repository F (`ImageToStory`)
- **Repo D (`server/mcp_server.py`, `LLMToolSelector`):** FastMCP server exposing `generate_manim_code`, `render_video`, `open_burger_menu`, `open_video_editor` via `GITHUB_TOKEN` LLM routing. Generates Manim Python scripts and renders math animations.
- **Repo E (`AnimatedVideoGenerator.ipynb`, Cells 6–12):** Calls `google.genai.Client` (`gemini-2.0-flash-exp` + `imagen-3.0-generate-002` + Gemini Live Audio) and concatenates `moviepy.editor.ImageClip`s. No OpenCV/Matplotlib animation exists in the notebook.
- **Repo F (`ImageToStory.ipynb`, Cells 5–12):** Loads `Salesforce/blip-image-captioning-large` and `google/owlv2-base-patch16-ensemble` on `cuda`/`cpu`, extracts noun bounding boxes, synthesizes audio (`gTTS` or `ElevenLabs`), and renders Gizeh circular mask reveals in MoviePy.

---

## 5. Candidate H (`SoulX-FlashHead`)
- **Commit:** `95eb6daa3fef29601cd72ac57b5dbc25dbc59f8b`
- **Files:**
  - `generate_video.py`
  - `flash_head/src/pipeline/flash_head_pipeline.py`
  - `flash_head/wan/modules/vae.py`
  - `flash_head/fp8_gemm.py`
- **Execution Flow & Hardware Coupling:**
  - `flash_head_pipeline.py` (lines 66–67) defaults to `device="cuda"`, `param_dtype=torch.bfloat16`, and calls `torch.cuda.synchronize()` throughout inference (lines 258, 292, 299, 304, 309).
  - `flash_head/wan/modules/vae.py` (lines 986–994) explicitly checks `if not torch.cuda.is_available()` and `if device.type != "cuda"`.
  - `requirements.txt` pins `xformers==0.0.31`, `xfuser>=0.4.3`, `nvidia-nccl-cu12==2.27.3`, `decord`, and `README.md` requires `flash_attn==2.8.0.post2` (`cu128`).
  - There is **no MPS execution path** in `flash_head_pipeline.py`.

---

## 6. Candidate I (`EchoMimicV3`)
- **Commit:** `7e89489ca51c0d008fc1963ec6c03fc5bd0b9397`
- **Files:**
  - `infer_flash.py`
  - `src/pipeline_wan_fun_inpaint_audio.py`
  - `src/wan_transformer3d_audio.py`
- **Execution Flow & Hardware Coupling:**
  - `infer_flash.py` loads the Wan2.1 1.3B audio-conditioned 3D transformer (`WanTransformer3DAudioModel`) with `bfloat16`/`float16`, `wav2vec2`, and `mmgp` memory offloading.
  - `src/wan_transformer3d_audio.py` imports `flash_attn_interface` / `flash_attn` (lines 33–39), asserts `assert q.device.type == 'cuda' and q.size(-1) <= 256` (line 75), and decorates forward passes with `@amp.autocast('cuda', enabled=False)` (lines 434, 445, 522).
  - `src/pipeline_wan_fun_inpaint_audio.py` uses `torch.cuda.amp.autocast(dtype=weight_dtype)` (lines 732, 832) and `torch.cuda.empty_cache()` (line 853).
  - Even though `src/fm_solvers.py` (line 824) has a generic Diffusers MPS float64 guard, the core `WanTransformer3DAudioModel` and pipeline are **hard-coupled to NVIDIA CUDA**.
