# Auravo Studio — AI Models & Licences

**Runtime Model Manifest:** [`server/manifests/approved_models.json`](../server/manifests/approved_models.json)  
**Primary Audit Evidence:** [`docs/sprint6_5_2_evidence/final_report.md`](./sprint6_5_2_evidence/final_report.md)  
**Home-Mac Handoff:** [`docs/sprint6_5_5_evidence/home_mac_handoff.md`](./sprint6_5_5_evidence/home_mac_handoff.md)

## 1. Approved Models (Zero-Cost Local Execution)

| Component | Model / File | Upstream Repo | Licence | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Base Image** | `sd_xl_base_1.0.safetensors` | `stabilityai/stable-diffusion-xl-base-1.0` | `CreativeML Open RAIL++-M` | Approved; Home-Mac inference pending |
| **Fast Image (Optional)** | `sdxl_lightning_4step.safetensors` | `ByteDance/SDXL-Lightning` | `CreativeML Open RAIL++-M` | Approved; Home-Mac inference pending |
| **FP16-Safe VAE** | `sdxl_vae_fp16_fix.safetensors` | `madebyollin/sdxl-vae-fp16-fix` | `MIT` | Approved |
| **Identity Conditioning (Optional)** | `ip-adapter-plus-face_sdxl_vit-h.safetensors` + `CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors` | `h94/IP-Adapter` / `laion/CLIP-ViT-H-14-laion2B-s32B-b79K` | `Apache-2.0` / `MIT` | Approved **only without InsightFace**; fidelity unverified |
| **Permissive Image Alt (Secondary)** | `FLUX.1 [schnell]` (`Q4_K_S` GGUF + `t5xxl_fp8`) | `black-forest-labs/FLUX.1-schnell` | `Apache-2.0` / `MIT` | Permissive; tight on 18 GB UMA, needs `ComfyUI-GGUF` |
| **Local LLM** | `qwen2.5:1.5b` via Ollama | Ollama / Qwen | `Apache-2.0` / `MIT` | Verified; serialized via `ResourceCoordinator` |

> **Commercial Caveat:** `CreativeML Open RAIL++-M` permits commercial use subject to Responsible AI use-case restrictions and downstream licence propagation. Always verify downloaded `.safetensors` SHA-256 hashes locally before use.

## 2. Explicitly Excluded Models & Dependencies

- **InsightFace Pretrained Packs (`buffalo_l`, `antelopev2`):** Restricted to non-commercial research use unless a separate commercial licence is purchased.
- **`IP-Adapter-FaceID`, `InstantID`, `PuLID`, `PhotoMaker / V2`:** Excluded because their standard inference pipelines require InsightFace pretrained weights.
- **`FLUX.1 [dev]` & `SDXL-Turbo`:** Excluded due to non-commercial licences (`FLUX.1-dev Non-Commercial License`, `sai-nc-community`).

## 3. ComfyUI GPL-3.0 Separation Boundary

- `Comfy-Org/ComfyUI` is licensed under **GPL-3.0**.
- Auravo runs ComfyUI strictly as a **separately installed developer-side process** (`~/.local/share/auravo/workers/comfyui/`) over loopback HTTP (`127.0.0.1:8188`). Auravo does not bundle ComfyUI source/binaries or link it in-process.
