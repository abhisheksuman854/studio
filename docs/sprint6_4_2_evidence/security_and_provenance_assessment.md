# Security, Supply-Chain & Model Provenance Assessment — Auravo Product Sprint 6.4.2

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-6.4.2`  
**Audit Date:** `2026-12-01`

---

## 1. Threat Model for Local ComfyUI & Custom Node Execution

Unlike closed REST inference services, **ComfyUI runs arbitrary Python scripts (`custom_nodes`) directly under the host OS user account** (`Confirmed fact`). On a developer's or creator's workstation holding SSH keys, git credentials, `data/studio.db`, and tenant assets, arbitrary custom-node installation poses a severe local supply-chain risk.

| Threat Vector | Verified Reality (`2026-12-01`) | Risk Severity | Mandatory Auravo Control |
| :--- | :--- | :--- | :--- |
| **Unvetted Custom Nodes (`RCE` / Credential Theft / Miners)** | Custom nodes execute arbitrary Python on import and execution. Malicious packages & cryptomining campaigns have targeted ComfyUI environments. | **CRITICAL** | **Zero `ComfyUI-Manager` runtime self-install.** Only curated, pinned Git commit SHAs of audited repositories (`ComfyUI-GGUF`, `ComfyUI-VideoHelperSuite`, `ComfyUI_IPAdapter_plus`) verified offline; prohibit dynamic `pip install` or auto-update hooks. |
| **ComfyUI-Manager Vulnerabilities (`CVE-2025-67303`)** | Older `ComfyUI-Manager < v3.38` suffered unauthenticated path/config flaws permitting RCE when network-accessible. | **HIGH** | Omit `ComfyUI-Manager` completely from Auravo-managed production ComfyUI sidecar distributions, OR bind `127.0.0.1` + remove unprotected manager routes. |
| **Public Interface Exposure (`--listen 0.0.0.0`)** | Censys/CSA advisories documented automated scanning & takeover (`XMRig` / `lolMiner` / proxy botnets) against unauthenticated exposed ComfyUI ports (`8188`). | **CRITICAL** | Enforce Auravo loopback validator (mirroring `validateOllamaEndpoint()` in `server/providers/llm.ts:28-62`): allow **`127.0.0.1` / `localhost` / `[::1]` ONLY**; pass `--listen 127.0.0.1`; verify `--disable-api-nodes` + `--disable-auto-launch`. |
| **User-Supplied Workflow Upload (Prompt Graph Injection)** | Accepting raw untrusted ComfyUI workflow JSONs from browser users allows arbitrary node types (e.g., bash/eval/file-writer custom nodes) to execute on host. | **CRITICAL** | **Never accept arbitrary workflow JSON from end users.** Execute only repo-shipped, SHA-256-verified templates (`server/workflows/*.api.json`), injecting strictly typed parameters (sanitized prompt text, seed integer, validated local asset path under `data/storage/`). |
| **Network Egress & Silent Paid API Calls** | Newer ComfyUI distributions bundle partner cloud "API Nodes" and registry lookup calls (`api.comfy.org`). | **HIGH** | Enforce `--disable-api-nodes`, set `HF_HUB_OFFLINE=1` + `HF_HUB_DISABLE_XET=1` during inference (matching `server/scripts/generate_sdxl_character.py:17-18`), and reject any workflow node whose `class_type` requires external API keys or network egress. |
| **Unsafe Serialization (`pickle` / `.ckpt` / `.pth`)** | Legacy `.ckpt`/`.pth` checkpoints use Python `pickle`, enabling arbitrary code execution on `torch.load()`. | **HIGH** | Require **`.safetensors` or `.gguf` ONLY** for all newly adopted ComfyUI models (`SDXL-Lightning`, `FLUX.1-schnell`, `Wan2.1`, `IP-Adapter`). Reject unverified `.ckpt`/`.bin` pickle files unless inspected and explicitly allowlisted. |
| **Cross-Tenant Asset & Path Traversal** | `/view?filename=...&subfolder=...` or `Load Image` node paths could leak files outside `data/storage/`. | **MEDIUM-HIGH** | Validate every `Load Image` path resolves inside tenant-owned `data/storage/` using Auravo's path-canonicalization check before patching workflow JSON; copy `/view` bytes into tenant-isolated storage with `SHA-256` verification. |

---

## 2. Licence & Legal Provenance Controls

| Control Area | Finding Verified (`2026-12-01`) | Mandatory Guardrail |
| :--- | :--- | :--- |
| **InsightFace Weight Contamination** | `InstantID`, `PuLID`, `IP-Adapter-FaceID`, and default `LivePortrait` depend on non-commercial `InsightFace` weights (`antelopev2` / `buffalo_l`). | Maintain a hard static blocklist of `insightface`, `antelopev2`, `buffalo_l`, `BFM_model_front.mat`, `SMPL`, and `XTTS-v2` checkpoints inside Auravo's model manifest & workflow validator. Allow only `OpenCLIP` (`IP-Adapter-Plus-Face`) or `MediaPipe` (`Apache-2.0`). |
| **Local SDXL Cache Missing `LICENSE` File** | Confirmed on host: `~/.local/share/auravo/models/phase2b/cache/models--stabilityai--stable-diffusion-xl-base-1.0` & `models--ByteDance--SDXL-Lightning` lack `LICENSE` / `README.md`, causing `inspectSdxlCacheDirectory()` in `capability_service.ts` to mark licence `UNVERIFIED`. | Never relax `inspectSdxlCacheDirectory()`. Instead, remediate local cache snapshots cleanly by placing the official `CreativeML Open RAIL++-M` `LICENSE.md` + SHA-256 lockfile inside an explicit manifest check during future setup sprints. |
| **GPL-3.0 Isolation (`ComfyUI`, `espeak-ng`, `piper1-gpl`, Homebrew `ffmpeg`)** | `Comfy-Org/ComfyUI` and `espeak-ng` (used by `Kokoro-82M` fallback G2P and `piper1-gpl`) are `GPL-3.0`. | Strictly isolate as out-of-process child processes or separate local daemons communicating via HTTP/WS/CLI pipes; preserve full licence notices and never import/bundle GPL Python internals inside proprietary modules. |
| **Unlicensed & BSL-1.1 Reference Code** | `ajoesoft/ai0-video-creator` (`BSL 1.1`) and `Rajabeta-ai/katha-reels` (unlicensed) forbid uncompensated commercial code reuse. | Clean-room rule: zero files, snippets, prompts, or node templates copied from either repository. |
| **LLM Prompt Injection & Tenant Isolation** | `AI_FOUNDATION_2_1` proved `qwen2.5:1.5b` roleplays compliance on prompt-injection attacks (`Confirmed fact`). | Never pass raw LLM text straight to filesystem paths, shell commands, or SQL queries; validate Ollama outputs strictly with Zod JSON schemas and enforce SQLite `ownerId` / `brandId` predicates in TypeScript + DB triggers. |

---

## 3. Model Manifest & SHA-256 Lockfile Standard (Recommended Schema)

Before any new checkpoint enters `~/.local/share/auravo/models/` in future sprints:
1. Author an explicit JSON lockfile (`server/manifests/approved_models.json`) listing:
   - `modelId`, `upstreamRepo`, `exactFilename`, `format` (`safetensors` | `gguf` | `onnx`), `sha256`, `byteSize`, `licenceSpdxOrId`, `commercialCleared` (`boolean`), `revenueCapUsd` (`number | null`), `requiresSubdependencies` (`string[]`).
2. Gate startup / `/api/capabilities` readiness on **verified local file existence + SHA-256 + `commercialCleared: true`**, failing closed (`UNAVAILABLE_LICENCE` / `UNAVAILABLE_MODEL`) if mismatched.
