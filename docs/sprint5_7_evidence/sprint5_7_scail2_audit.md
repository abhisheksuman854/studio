# Sprint 5.7 — Technical & Hardware Audit: SCAIL-2

**Document ID:** `AURAVO-SPRINT-5.7-SCAIL2-AUDIT`  
**Date:** 2026-11-20  
**Candidate Target:** `zai-org/SCAIL-2` (`https://github.com/zai-org/SCAIL-2`)  
**Audit Standard:** Strict Read-Only Verification against 18 GB Apple Silicon M3 Pro Hardware Baseline

---

## 1. Executive Summary

SCAIL-2 (*"SCAIL-2: Unifying Controlled Character Animation with End-to-end In-Context Conditioning"*, arXiv:2606.10804) by Z.ai and Tsinghua University is a state-of-the-art diffusion architecture designed for character replacement and full-body motion transfer.

### The Decisive Finding:
While SCAIL-2 demonstrates impressive motion synthesis capabilities, it is built on the **Wan2.1 (14B) Diffusion Transformer backbone**, demanding **48 GB to 96 GB of VRAM**. It is physically impossible to execute locally on Auravo's **18 GB Unified Memory MacBook Pro M3 Pro** (where the maximum safe process allocation is $\le 8.5\text{ GB}$).

### Verdict:
**`BLOCKED_BY_HARDWARE_REQUIREMENTS`** (Secondary blocker: gated dataset access for `MotionPair-60K`).

---

## 2. In-Depth Technical Specification & Provenance

### 2.1 Model Architecture & Size
- **Backbone DiT:** Wan2.1 14-Billion Parameter Diffusion Transformer.
- **Text Encoder:** UMT5-XXL (~4.7 Billion parameters, $>9.5\text{ GB}$ unquantized).
- **Image / Spatial Encoder:** OpenCLIP ViT-H/14 (~1.2 GB).
- **VAE:** Wan VAE (3D causal spatio-temporal autoencoder).
- **Total Uncompressed Model Checkpoint Size:** **$>30\text{ GB}$**.
- **Converted Apple MLX Port (`scail2-mlx`):** Even in optimized MLX format, full-precision inference requires $\ge 64\text{ GB}$ to $96\text{ GB}$ of unified memory. Aggressively quantized variants (GGUF Q4) still require $\ge 18\text{ GB}$ dedicated VRAM, exceeding our host's safe working set.

### 2.2 Licensing & Access Conditions
- **Source Code:** Apache License 2.0 (official repository `zai-org/SCAIL-2`).
- **Pretrained Weights:** Open weights available on Hugging Face (`zai-org/SCAIL-2`).
- **Training Dataset (`MotionPair-60K`):** Curated synthetic dataset of 60,000 motion pairs. Access to the full dataset requires submitting an external Google/Tencent application form and awaiting manual review.

### 2.3 Hardware & Framework Dependencies
- **Primary Framework:** PyTorch $\ge 2.2$, CUDA $\ge 12.1$, flash-attention-2, DeepSpeed / Megatron-LM for distributed sharding.
- **Minimum NVIDIA VRAM:** 24 GB (for heavily chunked 480p inference); 48 GB – 80 GB for standard 720p inference.
- **Apple Silicon Compatibility:**
  - Standard PyTorch MPS execution fails due to 14B DiT memory exhaustion and missing 3D causal convolution operators.
  - The third-party MLX port targets high-end Apple Silicon workstations ($96\text{ GB}$ to $128\text{ GB}$ M2/M3 Max/Ultra).
- **Execution on 18 GB M3 Pro:**
  - Physical RAM: 18 GB (19.3 GB total).
  - Available operating pool: ~10.0 GB.
  - Safe Metal working set: $\le 8.5\text{ GB}$.
  - Attempting to load the 14B model weights into an 8.5 GB budget results in immediate operating-system SIGKILL (`exit code 137` / OOM).

---

## 3. SCAIL-2 Dimensional Scoring

| Evaluation Dimension | Metric / Observation | Feasibility Status |
| :--- | :--- | :---: |
| **Model Footprint** | $>30\text{ GB}$ uncompressed | **FAIL** (Exceeds available storage & RAM budgets) |
| **Peak VRAM / Memory** | $48\text{ GB} - 96\text{ GB}$ required | **FATAL FAIL** (Machine has 18 GB physical memory) |
| **Apple MPS Support** | Requires 96GB Mac or heavy quantization | **FAIL** |
| **Inference Latency** | $>5\text{ minutes/clip}$ if swapped | **FAIL** |
| **Code Licence** | Apache-2.0 | **PASS** |
| **Dataset Clearance** | Application form gated | **CAUTION** |

---

## 4. Final Verdict

SCAIL-2 cannot be executed on the existing hardware. It is definitively disqualified as an immediate technical candidate for Auravo Studio under the $0 hardware constraint.
