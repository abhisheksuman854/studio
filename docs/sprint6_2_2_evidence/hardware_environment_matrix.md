# Hardware & Environment Matrix (Sprint 6.2.2)

## 1. Two Development Environments (Strictly Separated)

| Attribute | Office Machine (Currently Investigated) | Home Machine | Verification Status |
|---|---|---|---|
| **Mac Model** | MacBook Air (`MacBookAir10,1`, `MGN63HN/A`) | MacBook Pro | Office: **Directly measured** (`system_profiler`); Home: **Previously reported** |
| **Chip & CPU** | Apple M1 (`arm64`, 8 cores: 4P + 4E) | Apple M3 Pro | Office: **Directly measured**; Home: **Previously reported** |
| **Unified Memory** | 8 GB (`8,589,934,592` bytes) | 18 GB | Office: **Directly measured** (`sysctl hw.memsize`); Home: **Previously reported** |
| **Available Memory & Swap** | ~60 MB free (`3,847` pages × 16 KB), 1.58 GB wired, 1.73 GB active, 1.67 GB inactive; Swap `3,113.19M` used / `4,096.00M` total | Not measured on this host | Office: **Directly measured** (`vm_stat`, `sysctl vm.swapusage`); Home: **Requires verification** |
| **Available Disk Space** | `2.1 GiB` free / `228 GiB` total (`99%` capacity) | Not measured on this host | Office: **Directly measured** (`df -h .`); Home: **Requires verification** |
| **macOS Version** | macOS `26.0` (Build `25A354`) | Not measured on this host | Office: **Directly measured** (`sw_vers`); Home: **Requires verification** |
| **Python Versions** | `/usr/bin/python3` (`3.9.6`), `/opt/homebrew/bin/python3` (`3.14.6`), `/Users/abhisheksuman/.pyenv/versions/3.10.6/.../python3` (`3.10.6`) | Requires verification | Office: **Directly measured**; Home: **Requires verification** |
| **PyTorch & MPS** | `torch 2.3.1` in pyenv `3.10.6` (`mps_built=True`, `mps_available=True` unsandboxed, `False` in sandbox) | Requires verification | Office: **Directly measured**; Home: **Requires verification** |
| **Installed ML / Media Packages (pyenv 3.10.6)** | Present: `torch 2.3.1`, `PIL 12.2.0`, `numpy 2.2.6`, `PyYAML 6.0.3`, `tqdm 4.67.3`. Missing: `cv2`, `onnxruntime`, `insightface`, `mediapipe`, `scipy`, `skimage`, `imageio`, `av`, `diffusers`, `transformers`, `facexlib`, `gfpgan`, `basicsr`, `gradio` | Requires verification | Office: **Directly measured**; Home: **Requires verification** |
| **Existing Model Caches** | `~/.cache/huggingface/hub/` empty (`version.txt` only); `~/.cache/torch/hub/checkpoints/`, `~/.insightface/`, `~/.local/share/auravo/` absent | Requires verification | Office: **Directly measured**; Home: **Requires verification** |
| **FFmpeg** | `/opt/homebrew/bin/ffmpeg` (`8.1.1`) | Requires verification | Office: **Directly measured**; Home: **Requires verification** |

## 2. Product Hardware Tiers (Customer-Facing, Evidence-Based)

- **Tier 1 — Standard Hardware (Core Auravo Product):**
  - *Minimum:* 8 GB RAM, 4+ CPU cores, >= 5 GB free disk, FFmpeg `6.x+` (or `8.x`).
  - *Capabilities:* Character library, existing portrait usage, Kinetic Portraiture (FFmpeg `zoompan`, `xfade`), text/subtitle/audio composition, Video Studio export, project management.
  - *Office M1 Suitability:* **Supported** for Tier 1 core workflows once disk headroom (`>= 5 GB` free) is maintained.
- **Tier 2 — Enhanced Local Generation Hardware:**
  - *Minimum:* >= 16 GB unified memory (Apple Silicon MPS) or >= 8 GB discrete VRAM (NVIDIA CUDA) + 16 GB system RAM; >= 20 GB free SSD space; Python `3.10–3.11` with isolated venv.
  - *Capabilities:* Local SDXL portrait generation (`~6–10 GB` footprint), optional neural portrait animation (e.g., LivePortrait ~9–11 GB unified memory when permissively licensed detector replaces InsightFace).
  - *Home M3 Pro (18 GB) Suitability:* Candidate for Tier 2 validation, subject to memory-pressure gating and commercial licence clearance.
- **Tier 3 — High-Performance Generation Hardware:**
  - *Minimum:* >= 32 GB unified memory (Apple M-Pro/Max) or >= 16–24 GB discrete VRAM + 32 GB system RAM; >= 50 GB free SSD space.
  - *Capabilities:* Higher-resolution neural synthesis, longer sequences, multi-model caching, concurrent background jobs.
