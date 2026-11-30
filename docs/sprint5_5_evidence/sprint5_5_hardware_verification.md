# Sprint 5.5 — Hardware Verification & Memory Discrepancy Resolution

**Document ID:** `AURAVO-SPRINT-5.5-HARDWARE-VERIFICATION`  
**Date:** 2026-11-20  
**Host Platform:** Apple Silicon Mac  
**Verification Method:** Direct local OS queries (`sysctl`, `system_profiler`, `vm_stat`, `df`, PyTorch MPS query)

---

## 1. Resolution of Memory Discrepancy (18 GB vs. 36 GB)

A critical discrepancy was noted between earlier sprint reports (which referenced 18 GB memory) and the Sprint 5.4 delivery report (which stated 36 GB Unified Memory).

### Ground-Truth Verification
To resolve this definitively, direct operating-system level queries were executed:

1. **`sysctl -n hw.memsize`**:
   ```
   19327352832 bytes
   ```
   Calculation: $19,327,352,832 / (1024^3) = 18.000000000 \text{ GiB}$.

2. **`system_profiler SPHardwareDataType`**:
   ```
   Hardware Overview:
     Model Name: Mac
     Model Identifier: Mac15,6
     Chip: Apple M3 Pro
     Memory: 18 GB
     Hardware UUID: 112DB52F-BAFB-5B6E-A25A-ADE5648F0D6F
   ```

### Finding & Forensic Conclusion
The physical hardware has **exactly 18 GB of Unified Memory**. The claim in the Sprint 5.4 delivery report referencing 36 GB was an unverified textual error or assumption. All subsequent feasibility assessments, memory allocations, and batch size calculations for Auravo must strictly target an **18 GB physical memory envelope**.

---

## 2. Complete Local Hardware & Software Inventory

| Parameter | Observed System Value | Verification Command / Source |
| :--- | :--- | :--- |
| **Mac Model** | MacBook Pro (14-inch, Nov 2023) | `system_profiler SPHardwareDataType` (`Mac15,6`) |
| **SoC / Chip** | Apple M3 Pro | `sysctl -n machdep.cpu.brand_string` |
| **Physical Unified Memory** | **18 GB** (19,327,352,832 bytes) | `sysctl -n hw.memsize` |
| **macOS Version** | macOS 26.0 (Darwin Kernel 25.1.0, Build 25A354) | `sw_vers` / `uname -a` |
| **Available Disk Space** | **135 GiB free** (460 GiB total, 295 GiB used, 69% capacity) | `df -h /System/Volumes/Data` |
| **Virtual Environment** | `/Users/abhisheksuman/.local/share/auravo/venvs/phase2a` | Filesystem inspection |
| **Python Version** | Python 3.13.14 | `python -c "import platform; print(platform.python_version())"` |
| **PyTorch Version** | PyTorch 2.15.0 | `python -c "import torch; print(torch.__version__)"` |
| **MPS (Metal) Availability** | `torch.backends.mps.is_available() == True` | PyTorch runtime query |
| **MPS Built Status** | `torch.backends.mps.is_built() == True` | PyTorch runtime query |
| **Metal GPU Limit (~75%)** | ~13.5 GB maximum assignable to Metal working set | macOS `recommendedMaxWorkingSetSize` policy |

---

## 3. Dynamic Memory Allocation Under Normal Operating Conditions

A runtime snapshot of macOS memory management was extracted via `vm_stat` (page size: 16,384 bytes):

```
Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                              181767 (~2.97 GB)
Pages active:                            385922 (~6.32 GB)
Pages inactive:                          339850 (~5.56 GB)
Pages speculative:                        45273 (~0.74 GB)
Pages purgeable:                          44801 (~0.73 GB)
Pages wired down:                        153273 (~2.51 GB)
Pages stored in compressor:              855557
Pages occupied by compressor:             32739 (~0.53 GB)
```

### Memory Availability Analysis:
- **Wired Memory (non-pageable OS core):** ~2.51 GB
- **Active Memory (actively in use by desktop & background processes):** ~6.32 GB
- **Immediately Reclaimable Pool (Free + Inactive + Purgeable + Speculative):**
  $$\text{Reclaimable} \approx 2.97\text{ GB} + 5.56\text{ GB} + 0.73\text{ GB} + 0.74\text{ GB} \approx \mathbf{10.0\text{ GB}}$$
- **Operating Headroom:** Under normal operating conditions (editor, dev server, background tasks active), a local neural inference process can safely allocate between **6.0 GB and 9.5 GB** without triggering system memory pressure or swapping.
- **Unified Memory Safety Cap:** Any generative video pipeline requiring more than **10.0 GB peak RAM** simultaneously will cause aggressive memory compression, swapping, or `OOMKilled` termination. Pipelines must utilize sequential CPU offloading and gradient/attention chunking.

---

## 4. Existing Cached Model Weights on Disk

Existing pre-trained weights in local storage were audited:
- **Location:** `/Users/abhisheksuman/.local/share/auravo/models/phase2b/cache/`
- **Total Occupied Size:** 6.6 GB
- **Inventory:**
  1. `models--ByteDance--SDXL-Lightning`: `sdxl_lightning_4step_unet.safetensors`
  2. `models--stabilityai--stable-diffusion-xl-base-1.0`:
     - `text_encoder/model.fp16.safetensors`
     - `text_encoder_2/model.fp16.safetensors`
     - `vae/diffusion_pytorch_model.fp16.safetensors`
     - `vae_1_0/diffusion_pytorch_model.fp16.safetensors`
- **Zero Generative Video Weights:** There are currently **zero** video foundation weights (no SVD, no LivePortrait, no AnimateAnyone, no Champ, no AniPortrait) cached locally.
