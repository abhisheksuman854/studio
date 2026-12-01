# Auravo Studio — Product Sprint 6.2.0
## Open-Source Video Generation Research, Code-Level Architecture Assessment & Animation Engine Selection

**Phase:** Product Sprint 6.2.0  
**Mode:** STRICT READ-ONLY TECHNICAL INVESTIGATION  
**Repository:** `/Users/abhisheksuman/Documents/GitHub/studio`  
**Branch:** `main`  
**Baseline Git HEAD:** `d384ae3751308b48ba732cd9aea73e03a2d25878`  
**Target Hardware:** Apple MacBook Pro M3 Pro (18 GB Unified Memory)  
**Monetary Cost Policy:** Strict `$0.00` (no paid APIs, no cloud GPUs, no paid weights)  
**Final Decision Status:** **`NO_VIABLE_NEURAL_ANIMATION_ENGINE_ON_CURRENT_HARDWARE`**

---

## 1. Executive Summary

Auravo Studio has invested multiple sprints in local portrait generation (SDXL-Lightning), procedural 2D limb deformation (`server/scripts/generate_motion.py`), Apple Vision 76-landmark 2D facial warping (`server/scripts/generate_facial_motion.py`), and FFmpeg camera-panning (`kinetic_portraiture.ts`, `face_animator.ts`, `dance_motion.ts`). Despite these efforts, the output remains visibly artificial because **2D geometric pixel-warping (`torch.nn.functional.grid_sample`) cannot synthesize new pixels** (teeth, tongue, inner mouth, eyelid creases, 3D head parallax, or disoccluded background).

To identify a genuinely viable open-source path forward, we conducted a **source-code-level technical investigation** of:
- **6 unique supplied repositories** (Repositories A–F, counting the duplicated Repo A URL once), including a **mandatory frame-by-frame and provenance inspection of Repository A's 45.2-second full demo video**.
- **5 additional candidates** selected from **Repository G** (`github.com/topics/free-video-generator`).
- **2 neural human animation candidates**: **Candidate H (`SoulX-FlashHead`)** and **Candidate I (`EchoMimicV3`)**.
- **Auravo's current codebase** across `server/providers/`, `server/scripts/`, `server/bin/`, and `server/video_studio.ts`.

---

## 2. Key Findings

1. **Why Repository A's Demo Looks Photorealistic (and Why It Cannot Run on M3 Pro 18GB):**
   - Inspecting `repo_a/docs/media/demo-video-provenance.json` and `demo-audio-provenance.json` proved that the talking-head presenters (`emma`, `yuki`, `noah`, `chloe`) were pre-rendered using **`soulx-flashhead-pro`** on a **12 GB NVIDIA RTX 4080 Laptop GPU (CUDA 12.8)**, and the narration was generated via **Google Gemini API (`gemini-3.1-flash-tts-preview`)** + **Groq (`whisper-large-v3`)**.
   - Neither `SoulX-FlashHead` (Candidate H) nor `EchoMimicV3` (Candidate I) can run on an Apple M3 Pro 18GB: both hard-depend on NVIDIA CUDA (`flash_attn`, `xformers`, `nvidia-nccl-cu12`, `bfloat16` CUDA kernels) and 1.3B-parameter 3D spatio-temporal video diffusion.
   - Furthermore, `SoulX-FlashHead-1_3B` model weights on HuggingFace are tagged `license: other` (`LICENCE_RESTRICTED` / `COST_OR_LICENCE_UNVERIFIED`), whereas `EchoMimicV3` is `Apache-2.0`.

2. **What Repositories B–G Actually Provide:**
   - **Repo B (`webturtles18/ai-video-generator`)**: Remotion 4.0 + Three.js deterministic TSX-to-MP4 renderer, but **no LICENSE file** and no human animation.
   - **Repo C (`synctoon`)**: **GPL-3.0** 2D cut-out sprite swapping with an editable per-frame CSV/timeline schema. Conceptual inspiration only (GPL-3.0 copyleft).
   - **Repo D (`VidCraftAI`)**: **Unlicensed** Flask + MCP + Manim math animation generator. Not human animation.
   - **Repo E (`AnimatedVideoGenerator`)**: Misleading README; actual notebook calls **paid Google Gemini/Imagen APIs** + MoviePy. Unlicensed and redundant.
   - **Repo F (`ImageToStory`)**: **GPL-3.0** Colab notebook using BLIP + OWLv2 + MoviePy for keyword mask reveals. Not character animation.
   - **Repo G (`topics/free-video-generator`)**: Top candidates (`agnes-video-generator`, `lumefield/free-video-generators`, `AI-Content-Studio`, `gemini-antigravity-video-studio`, `ai-youtube-shorts-generator`) are either hosted freemium API wrappers, Remotion/Blender wrappers, or static UIs—none provide a local Apple Silicon neural human animation engine.

3. **Architectural & Strategic Decision:**
   - **Stop immediately:** Stop investing engineering cycles into 2D `grid_sample` facial/limb warping (`generate_facial_motion.py`, `generate_motion.py`). It is mathematically incapable of photorealistic human speech or natural 3D movement.
   - **Retain:** Keep Auravo's working local **SDXL-Lightning** character portrait generator (`generate_sdxl_character.py`), **Video Studio** deterministic FFmpeg compositor (`server/providers/video_studio.ts`), and macOS **`LocalTTSProvider`** (`server/providers/tts.ts`).
   - **Adapt Architecture (from Repo A, MIT):** Adopt Repo A's **Animation Provider Abstraction**, **SHA-256-bound Animation Suitability Gate** (separating portrait generation from animation approval), and **Engine-Agnostic Storyboard/Timeline Schema** (inspired by Repo A + Repo C).
   - **Next Feasibility Target:** Run a strictly bounded, zero-cost feasibility spike on **non-diffusion / lightweight 2D-latent neural portrait models** that have documented CPU/MPS paths (specifically **LivePortrait** or **SadTalker** via PyTorch MPS/ONNX), rather than 1.3B CUDA-only video diffusion models.

---

## 3. Deliverable Index

1. [`README.md`](./README.md) — Executive summary and overall decision.
2. [`repository_inventory.md`](./repository_inventory.md) — Repository-by-repository findings + **Full Demo Visual and Technical Assessment**.
3. [`source_code_analysis.md`](./source_code_analysis.md) — Exact code paths, classes, functions, and execution flows.
4. [`model_and_licence_audit.md`](./model_and_licence_audit.md) — Separate audit of code, weights, VAEs, encoders, and datasets.
5. [`apple_silicon_feasibility.md`](./apple_silicon_feasibility.md) — Honest M3 Pro 18GB unified memory & MPS compatibility analysis.
6. [`auravo_current_architecture_audit.md`](./auravo_current_architecture_audit.md) — Verification of Auravo's existing providers and scripts.
7. [`comparative_decision_matrix.md`](./comparative_decision_matrix.md) — Full 19-column evidence-backed decision matrix.
8. [`proposed_architecture.md`](./proposed_architecture.md) — Decoupled 5-layer target architecture and Mermaid diagram.
9. [`implementation_roadmap.md`](./implementation_roadmap.md) — Phased roadmap prioritizing one convincing animated character.
10. [`decision_record.md`](./decision_record.md) — Direct answers to all 12 architectural questions and final status.
11. [`evidence_sources.md`](./evidence_sources.md) — Exact URLs, commit hashes, file paths, and provenance records.
