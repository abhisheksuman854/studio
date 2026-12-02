# Auravo Studio

Local-first, strictly **$0-cost** AI character and vertical video creation studio built with TypeScript, React, Express, SQLite, FFmpeg, and hardware-aware local model orchestration.

> **Current Status:** Application-side ComfyUI integration and security hardening are complete and unit-tested (`Sprint 6.5.3`–`6.5.5`). Real ComfyUI SDXL inference and visual identity acceptance on the 18 GB Home MacBook Pro M3 Pro are **pending** (`Sprint 6.6.0`). See [`docs/CURRENT_STATE.md`](./docs/CURRENT_STATE.md).

## Studios & Core Capabilities

- **Character Studio** (`web/character_studio.tsx`, `server/content_engine.ts`): Create, preview, compare, and persist character entities with identity tokens, vector fallback (`AURAVO_LOCAL_VECTOR_V1`), and an async ComfyUI portrait pipeline (`QUEUED -> PREPARING -> RUNNING -> COMPLETED | FAILED | CANCELLED`).
- **Motion Studio** (`server/motion_studio.ts`): Animate character portraits using local kinetic portraiture and FFmpeg-backed motion workflows.
- **Video Studio** (`server/video_studio.ts`): Multi-scene `1080x1920` vertical MP4 composition, narration/audio mixing, SRT subtitles, and project persistence (`projects` table).
- **Resource & Capability Governance** (`server/coordinator/`, `server/runtime/`): `ResourceCoordinator` enforces strict mutual exclusion between `LLM` (Ollama) and `SDXL` (ComfyUI/local SDXL), while `CapabilityService` gates Tier 2 features fail-closed on constrained hosts (e.g., 8 GB Office M1).

## Prerequisites

- **Node.js:** `v20.x` (matches `docker-compose.yml` `node:20-bookworm` and prebuilt `better-sqlite3` ABI `115`; run `npm rebuild better-sqlite3` if using Node 22).
- **FFmpeg:** Installed and available on `PATH` (`brew install ffmpeg` on macOS).
- **Optional Tier 2 Workers (Home M3 Pro 18 GB+):**
  - `Ollama` for local LLM tasks (serialized by `ResourceCoordinator`).
  - `Comfy-Org/ComfyUI >= 0.3.0` on loopback `127.0.0.1:8188` (see [`docs/sprint6_5_5_evidence/home_mac_handoff.md`](./docs/sprint6_5_5_evidence/home_mac_handoff.md)).

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev:server   # Express API on port 4000
npm run dev:web      # Vite UI on port 5173
```

Open `http://localhost:5173` and register the local owner account on first run.

## Verification Commands

```bash
npm test             # Run server test suite (tsx --test server/test/*.test.ts)
npm run build        # Build Vite frontend bundle (web/dist/)
npm run typecheck    # TypeScript check (tsc --noEmit)
```

## Authoritative Documentation

- [`AGENTS.md`](./AGENTS.md) — Rules for AI coding agents
- [`docs/CURRENT_STATE.md`](./docs/CURRENT_STATE.md) — Verified implementation vs pending/experimental status
- [`docs/PRODUCT.md`](./docs/PRODUCT.md) — Product capabilities, workflows, and boundaries
- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — System architecture, coordinator, and persistence
- [`docs/DEVELOPMENT.md`](./docs/DEVELOPMENT.md) — Environment setup, migrations, tests, and baseline notes
- [`docs/ADAPTIVE_STUDIO.md`](./docs/ADAPTIVE_STUDIO.md) — Proposed adaptive execution profiles (Sprint 7.0+)
- [`docs/AI_MODELS_AND_LICENCES.md`](./docs/AI_MODELS_AND_LICENCES.md) — Approved/excluded models and licence gates
- [`docs/SECURITY.md`](./docs/SECURITY.md) — Auth, tenant isolation, ComfyUI loopback, and validation
- [`docs/DECISIONS.md`](./docs/DECISIONS.md) — Key architectural decisions
- [`docs/ROADMAP.md`](./docs/ROADMAP.md) — Upcoming milestones
