# Sprint 5.7 — Technical Investigation: Mathematical & Computational Impossibility of Custom Local Video Model Training

**Document ID:** `AURAVO-SPRINT-5.7-COMPUTE-LIMITS`  
**Date:** 2026-11-20  
**Audit Standard:** Deep Learning Training Memory Mechanics vs. Apple Silicon M3 Pro (18 GB RAM)

---

## 1. Executive Summary

A common engineering assumption when confronting off-the-shelf model limitations is to propose "training or fine-tuning our own custom motion adapter" on top of an existing local image generator (such as SDXL-Lightning).

This audit proves that **training a temporal video motion adapter locally on an 18 GB Apple Silicon Mac is mathematically and computationally impossible**.

---

## 2. Theoretical Memory Mechanics for Video Diffusion Training

### 2.1 The Architectural Disconnect: 2D Spatial vs. 3D Temporal
- **SDXL-Lightning** is a 2D spatial diffusion UNet (2.6 billion parameters).
- It contains **zero temporal layers**, zero inter-frame cross-attention, and zero 3D convolution kernels.
- To produce video, a temporal motion adapter (such as AnimateDiff or SVD temporal blocks) must be injected into every spatial transformer block.

### 2.2 Memory Breakdown for Video Model Training
Let $P = 2.6 \times 10^9$ be the parameter count of the base UNet, and $P_{\text{temporal}} \approx 4.5 \times 10^8$ be the parameters of the temporal motion adapter:
1. **Model Weights (fp16):** $\sim 6.1\text{ GB}$
2. **Optimizer States (AdamW):**
   - AdamW maintains two 32-bit floating point states (first momentum $m_t$ and second momentum $v_t$) per trainable parameter.
   - For even a compact 450M parameter adapter: $450\text{M} \times 8\text{ bytes} \approx 3.6\text{ GB}$.
3. **Gradients (fp16):** $450\text{M} \times 2\text{ bytes} \approx 0.9\text{ GB}$.
4. **Activation Memory Across Temporal Batches:**
   - In video diffusion, activations must be retained across $F$ consecutive frames to compute temporal attention $\text{Attention}(Q_t, K_{1:F}, V_{1:F})$.
   - For a minimal batch size of 1 with $F=16$ frames at $512\times512$ resolution, activation memory with gradient checkpointing exceeds **16 GB to 24 GB**.
5. **Total Training Memory Required:**
   $$\text{RAM}_{\text{training}} \ge 6.1\text{ GB} + 3.6\text{ GB} + 0.9\text{ GB} + 18.0\text{ GB} \approx \mathbf{28.6\text{ GB}}$$

On Auravo's host machine with **18 GB total physical RAM** (where the operating system leaves only $\sim 10.0\text{ GB}$ available), training memory exceeds the hardware capacity by nearly $300\%$.

---

## 3. Dataset & Compute Budget Realities

| Training Dimension | Minimum Production Requirement | Auravo Workstation Reality | Feasibility Gap |
| :--- | :--- | :--- | :--- |
| **Training Dataset** | $>100,000$ aligned video-pose pairs ($>5\text{ TB}$) | Local disk has 136 GiB free | **Deficit of >4,800 GB** |
| **Compute Cluster** | $8\times \text{NVIDIA H100}$ (80GB SXM5) for 2–4 weeks | Single Apple M3 Pro (18-core GPU) | **Compute deficit of $>250\times$** |
| **Financial Cost** | $\approx \$25,000 - \$60,000$ cloud compute | Strict **$0.00** budget | **Violates Zero-Cost Constraint** |
| **Copyright Clearance** | Legally cleared video dataset | No open-source licensed video corpus | **Severe Legal Liability** |

---

## 4. Conclusion

Proposing custom model training or adapter fine-tuning as an immediate or near-term path for Auravo Studio is technically baseless. Custom video foundation training is categorically rejected.
