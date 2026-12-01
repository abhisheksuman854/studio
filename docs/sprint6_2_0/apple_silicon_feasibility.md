# Apple Silicon M3 Pro (18 GB Unified Memory) Feasibility Assessment

**Target Machine:** Apple MacBook Pro M3 Pro, 18 GB Unified Memory (shared between macOS, CPU, and GPU/MPS), Python 3.13.14, PyTorch MPS, FFmpeg.

> [!IMPORTANT]
> **Unified Memory ≠ Dedicated NVIDIA VRAM.** On macOS with 18 GB unified memory, macOS + WindowServer + Node/Vite/browser typically consume **4.5–6.0 GB**, leaving only **~12–13.5 GB** of safe headroom for PyTorch MPS tensors, model weights, activations, and KV caches before macOS swaps to SSD (causing 10x–50x slowdowns or OOM kills).

---

## 1. Candidate Hardware & MPS Compatibility Matrix

| Candidate | Classification | CUDA-Only Ops / Blockers | Model Disk Size | Est. Peak Unified Memory | M3 Pro 18GB Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Auravo SDXL-Lightning** | `APPLE_MPS_COMPATIBLE` | None (already runs UNet fp16 on MPS + VAE fp32 on CPU to avoid MPS NaN) | ~7.0 GB (cached) | ~7.5–9.5 GB | **Verified Working** (~10–20s per 1024x1024 portrait). |
| **Candidate H: SoulX-FlashHead** | `HARDWARE_INCOMPATIBLE` | `nvidia-nccl-cu12==2.27.3`, `xformers==0.0.31`, `flash_attn==2.8.0.post2`, `sageattention==2.2.0`, `torch.cuda.synchronize()`, `device="cuda"`, `bfloat16` CUDA kernels. | ~6.9 GB weights (`Model_Pro` 6.03 GB + `Wan2.1_VAE` 507 MB + `wav2vec2` 377 MB); 10.4 GB full Windows package. | >14–18 GB (1.3B 3D DiT + Wan2.1 3D VAE + wav2vec2 + spatio-temporal attention activations). | **Infeasible.** Hard CUDA dependencies prevent execution; even if ported to SDPA, 3D video diffusion + VAE exceeds safe 18GB headroom and would take minutes per second of video. |
| **Candidate I: EchoMimicV3** | `HARDWARE_INCOMPATIBLE` | `flash_attn` (`assert q.device.type == 'cuda'`), `torch.cuda.amp.autocast`, `torch.cuda.empty_cache()`, `mmgp` CUDA offloading, `tensorflow==2.15.0`. | ~7–10 GB (1.3B Wan2.1-Fun-Inpaint + WanVAE + wav2vec2 + text/face encoders). | >14–18 GB (12 GB *dedicated* NVIDIA VRAM is required even *with* `mmgp` aggressive CPU-to-GPU layer streaming). | **Infeasible.** In unified memory, `mmgp` CPU-to-GPU offloading saves **zero** RAM because CPU and GPU share the same 18 GB pool! |
| **Repo A: SoulX Runtime** | `HARDWARE_INCOMPATIBLE` | Windows-only (`python-3.10.6-embed-amd64.zip`, `cu128`). | 10.4 GB | Same as Candidate H | **Infeasible.** |
| **Repo B: Remotion Renderer** | `CPU_ONLY_POSSIBLE` | None (Headless Chromium + FFmpeg). | ~300 MB (`node_modules`) | ~1–2 GB | **Feasible**, but does not perform neural human animation and lacks a repo license. |
| **Repo C: Synctoon** | `CPU_ONLY_POSSIBLE` | None for PIL/OpenCV; Gentle aligner requires Docker. | <100 MB (2D sprites) | <1 GB | **Feasible**, but only 2D cut-out sprite swapping + GPL-3.0. |
| **Repo D: VidCraftAI (Manim)** | `CPU_ONLY_POSSIBLE` | None (CPU Cairo/OpenGL). | ~500 MB | <2 GB | **Feasible**, but math animations only. |
| **Repo F: ImageToStory** | `APPLE_MPS_COMPATIBLE_WITH_MODIFICATIONS` | `cuda` fallback to `cpu` in Colab notebook (`BLIP` + `OWLv2`). | ~2.5 GB | ~4–5 GB | **Feasible** on MPS/CPU, but static image keyword-reveals only. |

---

## 2. Why `12 GB NVIDIA VRAM` Does Not Fit on `18 GB Apple Unified Memory`
1. **CPU Offloading (`mmgp`, `accelerate`) Illusion:** On a PC with 32 GB system RAM + 12 GB NVIDIA VRAM, `mmgp` (used by EchoMimicV3) keeps inactive transformer blocks in system RAM and streams them over PCIe into the 12 GB VRAM. On an **18 GB Apple Silicon Mac**, CPU and GPU share the **same 18 GB physical memory**. Offloading from MPS to CPU frees **0 bytes** of unified memory!
2. **Attention Memory Overhead:** `SoulX-FlashHead` and `EchoMimicV3` rely on `FlashAttention-2/3` (`O(N)` memory) on CUDA. Neither `flash_attn` nor `xformers` runs on Apple MPS. Falling back to standard PyTorch SDPA or eager attention on 3D spatio-temporal video tokens dramatically increases peak activation memory.
3. **VAE 3D Decoding:** As Auravo already discovered with SDXL (`generate_sdxl_character.py` line 81), Apple MPS exhibits half-precision (`fp16`) NaN issues in VAE decoding, forcing `fp32` CPU VAE decoding. Decoding 3D video latents (`Wan2.1_VAE.pth`, 507 MB) in `fp32` on CPU requires substantial additional RAM and time.

---

## 3. What *Can* Realistically Run on M3 Pro 18GB?
- **Character Portrait Generation:** **SDXL-Lightning 4-step** (already proven working in Auravo at ~7.5–9.5 GB peak).
- **Deterministic Composition & Audio:** **FFmpeg** (`VideoToolbox` / `libx264`), **macOS `say` TTS**, **Apple Vision** landmarks, **Remotion/Canvas** overlays (<1–2 GB).
- **Future Lightweight Neural Portrait Spike (Not 1.3B Video Diffusion):**
  - Instead of 1.3B 3D video diffusion (`SoulX-FlashHead`, `EchoMimicV3`), future M3 Pro feasibility testing should target **non-diffusion 2D-latent neural warping + neural rendering** models (~300 MB–1.5 GB total weights, ~2–4 GB peak memory), such as **LivePortrait** (appearance feature extractor + motion extractor + warping + SPADE decoder, which has community PyTorch MPS/ONNX support) or **SadTalker** (3DMM audio-to-exp + FaceRender). *Note: Neither was downloaded or benchmarked during this read-only phase; they are recommended strictly as a bounded future spike.*
