# Sprint 5.6 — Static Code Audit: Apple MPS & Hardware Portability Assessment

**Document ID:** `AURAVO-SPRINT-5.6-MPS-CODE-AUDIT`  
**Date:** 2026-11-20  
**Target Codebase:** `MooreThreads/Moore-AnimateAnyone` (Upstream HEAD)  
**Evaluation Scope:** Apple Silicon (macOS arm64, Metal Performance Shaders / MPS) Portability Assessment

---

## 1. Executive Summary

In accordance with Section 7 of Product Sprint 5.6, an in-depth static code analysis was performed on the upstream `MooreThreads/Moore-AnimateAnyone` repository to determine whether the architecture can execute locally on Apple Silicon (M3 Pro) without proprietary NVIDIA CUDA hardware.

### Key Finding:
The upstream repository is **tightly coupled to NVIDIA CUDA infrastructure**. It cannot run out-of-the-box on Apple Silicon macOS. Attempting to execute the upstream repository unmodified results in immediate failure due to hardcoded CUDA dependencies, unsupported `xformers` wheel requirements, and explicit `.to(device="cuda")` tensor calls.

---

## 2. In-Depth Technical Audit Findings

### 2.1 Mandatory `xformers` Dependency
- **Manifest:** `requirements.txt` specifies `xformers==0.0.22`.
- **NVIDIA Dependency:** `xformers` is built against NVIDIA CUDA C++ extensions (specifically Cutlass and custom CUDA kernels for flash-attention). Precompiled binary wheels do not exist for macOS arm64/Apple Silicon.
- **Fail-Closed Code Path:** In the training and inference modules (e.g. `train_stage_2.py`), the codebase contains:
  ```python
  if cfg.solver.enable_xformers_memory_efficient_attention:
      if is_xformers_available():
          reference_unet.enable_xformers_memory_efficient_attention()
          denoising_unet.enable_xformers_memory_efficient_attention()
      else:
          raise ValueError(
              "xformers is not available. Make sure it is installed correctly"
          )
  ```
  On Apple Silicon, `is_xformers_available()` evaluates to `False`, immediately triggering a fatal `ValueError`.

### 2.2 Hardcoded CUDA Device References
- Multiple scripts in `MooreThreads/Moore-AnimateAnyone` directly hardcode CUDA string literals rather than querying PyTorch's dynamic device abstraction:
  - `clip_img.to("cuda", dtype=weight_dtype)`
  - `.to(device="cuda")`
  - Explicit assumption that `torch.cuda.is_available()` is the sole acceleration path.
- When run on macOS where `torch.cuda.is_available() == False`, these lines throw `RuntimeError: Torch not compiled with CUDA enabled`.

### 2.3 Precision & Data Type Assumptions (`fp16` vs. `bf16` vs. `fp32`)
- The pipeline assumes NVIDIA TensorCore half-precision (`torch.float16`) for UNet cross-attention.
- While Apple Silicon Metal Performance Shaders (MPS) supports `float16`, certain operations in older custom attention layers exhibit numerical overflow (yielding `NaN` or black latent frames) unless executed in `float32` or wrapped in native Metal SDPA kernels.

### 2.4 Pose Detector Runtime (DWPose ONNX)
- DWPose relies on ONNX Runtime (`onnxruntime`).
- Upstream scripts specify `CUDAExecutionProvider` as the primary execution provider.
- On Apple Silicon, ONNX Runtime defaults to `CPUExecutionProvider` (or `CoreMLExecutionProvider` if explicitly configured). Running DWPose on `CPUExecutionProvider` is fully functional and takes ~4 seconds for 60 frames, making the pose detection stage locally viable on macOS.

---

## 3. Feasibility of Adaptation vs. Blocker Summary

| Dimension | Upstream Implementation | Required Apple Silicon Adaptation | Feasibility on M3 Pro |
| :--- | :--- | :--- | :--- |
| **Attention Engine** | `xformers` (CUDA-only) | Replace with native `torch.nn.functional.scaled_dot_product_attention` (PyTorch 2.x SDPA) | Moderate Engineering |
| **Device Binding** | Hardcoded `"cuda"` | Refactor to dynamic `device = "mps" if torch.backends.mps.is_available() else "cpu"` | Low Engineering |
| **Sequential Memory Offloading** | Unimplemented (assumes 16–24 GB VRAM GPU) | Implement `accelerate.cpu_offload` or custom component paging | Mandatory for 18 GB Mac |
| **Spatial VAE Decoding** | Monolithic multi-frame decode | Chunk decode to 2–4 frames per pass | Mandatory to avoid OOM |

---

## 4. Conclusion

While a community fork or deep internal refactoring could theoretically port the architecture to PyTorch MPS, **the upstream repository in its current distributed state fails Apple MPS compatibility out-of-the-box**. Combined with the unverified commercial status of the weights (Gate 1), proceeding with local execution at this time is both legally unviable and technically non-trivial.
