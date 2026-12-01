# Auravo Studio — Sprint 6.4.1 Phase A: Home M3 Pro Environment Verification & Preflight Admission Report

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.4.1`  
**Verification Date:** `2026-12-01`  
**Repository:** `/Users/abhisheksuman/Documents/GitHub/studio`  
**Branch:** `main`  
**Known Prompt Baseline HEAD:** `d384ae3751308b48ba732cd9aea73e03a2d25878`  
**Actual Current HEAD (after pull):** `6c0287b3d495d3b0ddc04ccf9448c33afc9b6666` (`updated new updates on Dec 1`, pulled during session cleanly with zero forced resets/reverts)  
**Initial Pre-Edit `git status --short`:** Clean tracked codebase (only generated Python `__pycache__` `.pyc` and new `docs/sprint6_4_1_evidence/` folder). *Note: `web/dist` was stale from Nov 20 after the pull and was rebuilt via `npm run build` (`vite build web`, 442 ms, gitignored).*

---

## 1. Machine & Runtime Environment (Home MacBook Pro M3 Pro)

| Component | Verified Value | Source / Command |
| :--- | :--- | :--- |
| **Machine Model** | MacBook Pro (`Mac15,6`) | `system_profiler SPHardwareDataType` |
| **Apple Silicon Chip** | `Apple M3 Pro` (11 physical cores: 5 performance + 6 efficiency) | `sysctl -n machdep.cpu.brand_string hw.ncpu hw.perflevel0.physicalcpu hw.perflevel1.physicalcpu` |
| **Physical & Unified Memory** | `18 GB` (`19,327,352,832` bytes / `1,179,648` pages @ 16 KB page size) | `sysctl -n hw.memsize` & `vm_stat` |
| **macOS Version** | `macOS 26.0` (Build `25A354`) | `sw_vers` |
| **CPU Architecture** | `arm64` | `uname -m` |
| **Node.js Version** | `v22.22.0` | `node -v` |
| **Python Runtime (System)** | `/opt/homebrew/bin/python3` (`Python 3.14.8`) | `which python3; python3 --version` |
| **Python Runtime (Auravo Phase 2A Venv)** | `/Users/abhisheksuman/.local/share/auravo/venvs/phase2a/bin/python` (`Python 3.13.14`) | `resolvePythonRuntime()` (`AURAVO_MANAGED_VENV` priority) |
| **FFmpeg / FFprobe Version** | `ffmpeg version 7.1.1` (`/opt/homebrew/bin/ffmpeg`, `/opt/homebrew/bin/ffprobe`) | `which ffmpeg ffprobe; ffmpeg -version` |

### 1.1 Verified FFmpeg Codecs & Filters

- **Video Codecs:** `h264` (`libx264`, `libx264rgb`, `h264_videotoolbox`), `png`, `apng`, `vp9` (`libvpx-vp9`).
- **Audio Codecs:** `aac` (`aac`, `aac_at`), `aac_latm`.
- **Video / Audio Filters:** `zoompan`, `xfade`, `fade`, `overlay`, `scale`, `pad`, `drawtext`, `loop`, `tpad`, `afade`, `amix`, `acrossfade`, `aloop`, `apad`.

---

## 2. Filesystem & Memory Telemetry

All three relevant paths reside on APFS Data volume `/dev/disk3s5` mounted at `/System/Volumes/Data`:

| Path / Purpose | Filesystem | Total (1024-blocks) | Available (1024-blocks) | Available (Approx.) | Capacity Used |
| :--- | :--- | ---: | ---: | ---: | ---: |
| **Repository Root** (`/Users/abhisheksuman/Documents/GitHub/studio`) | `/dev/disk3s5` | 482,797,652 | 148,367,564 | **~141.5 GiB** | 68% |
| **Temporary Render Output** (`/tmp` & `./data/storage/videos`) | `/dev/disk3s5` | 482,797,652 | 148,367,564 | **~141.5 GiB** | 68% |
| **Model & Venv Cache** (`/Users/abhisheksuman/.local/share/auravo`) | `/dev/disk3s5` | 482,797,652 | 148,367,564 | **~141.5 GiB** | 68% |

### 2.1 Memory & Swap Pressure

- **System-wide memory free percentage:** `85%` (`memory_pressure`)
- **Active pages:** `484,917` (~7.40 GiB) | **Inactive pages:** `485,169` (~7.40 GiB) | **Wired pages:** `117,492` (~1.79 GiB) | **Purgeable pages:** `52,746` (~0.80 GiB)
- **Conservative `measureLiveHostMetrics()` Available RAM:** `~5,764 MB` (`~5.63 GiB`, calculated as `free + speculative + floor(0.75 * inactive)`)
- **Swap usage:** `total = 0.00M, used = 0.00M, free = 0.00M` (`Swapins: 0`, `Swapouts: 0`)

---

## 3. Existing Local Model & Asset Caches

- **Local HuggingFace Cache:** `/Users/abhisheksuman/.local/share/auravo/models/phase2b/cache/`
  - `models--ByteDance--SDXL-Lightning` (`sdxl_lightning_4step_unet.safetensors`)
  - `models--stabilityai--stable-diffusion-xl-base-1.0`
- **Local SQLite Database:** `data/studio.db` (466,944 bytes; `PRAGMA integrity_check`: `ok`; `PRAGMA foreign_key_check`: 0 violations). Backup preserved at `data/studio.db.bak_sprint6_1_4`.
- **Canonical Portraits Available (`data/storage/images/`):**
  - Character 8 (`Priya`): `/storage/images/char_priya_photoreal_sprint6_1_4.png`
  - Character 9 (`Aria Dev`): `/api/media/images/char_aria_dev_1794907355086.png`
  - Character 11 (`Aria Dev (Neutral Pose Foundation)`): `/api/media/images/char_aria_dev_neutral_sprint5_3.png`
- **Audio Assets Observation (`data/storage/audio/`):**
  - `auravo_ambient_lounge.mp3` (default option in UI) does **not** exist on disk; `data/storage/audio/` contains `Best_Hindi_Love_Song_-_Mere_Rashke_Qamar_Tu_Ne_Pehli_Nazar__mp3.pm_.mp3`, `bollywood_monsoon_beat.mp3`, `hindi_music.mp3`, and TTS `narration_*.mp3` files. For copyright-clean zero-cost verification, using explicit silent mode (`""` / `none`) avoids falling back to unlicensed music tracks.

---

## 4. Preflight Resource Admission Calculation (Before Render)

For a lightweight 3-scene Kinetic Portraiture Video Studio export (`7.0–8.0s`, 30 FPS, `1080×1920` H.264, PNG text overlays, no neural generation):

| Metric | Estimate / Measured Value |
| :--- | :--- |
| **Workload Profile** | `WORKLOAD_PROFILES.KINETIC_VIDEO` (`resourceType: 'CPU_VIDEO_RENDER'`, `minTotalRamMB: 4096`, `estimatedPeakRamMB: 512`, `estimatedDiskMB: 512`) |
| **Estimated Input Size** | ~1.4 MB (1024×1024 character PNG + 3 overlay PNGs ~0.5 MB) |
| **Estimated Temporary Storage** | ~8–15 MB peak (3 intermediate scene MP4s + overlay PNGs cleaned up in `finally`) |
| **Estimated Final Output Size** | ~2–5 MB (composed MP4 + thumbnail PNG + contact sheet PNG) |
| **Required Safety Margin (`withResourceAdmission`)** | RAM: `512 * 1.25 + 256 = 896 MB`; Disk: `512 * 2 = 1024 MB` (`1.0 GiB`) |
| **Actual Available Memory** | **~5,764 MB** (`5.63 GiB`) — >6.4× required headroom |
| **Actual Available Disk** | **~144,892 MB** (`141.5 GiB`) — >141× required headroom |
| **Resource-Admission Decision** | **ADMITTED** (Note: `SDXL` profile requiring `7,936 MB` free RAM is currently conservatively rejected with `TEMPORARY_RESOURCE_PRESSURE` under live desktop memory load, confirming thresholds are not bypassed.) |
