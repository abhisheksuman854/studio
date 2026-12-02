# Auravo Studio — Development Guide

## 1. Supported Runtime & Prerequisites

- **Repository Declared Baseline:**
  - `package.json` declares `@types/node: ^20.14.0` (no `engines` field; no `mise.toml`, `.nvmrc`, `.node-version`, or `.github/workflows/` CI files exist).
  - `docker-compose.yml` uses `node:20-bookworm`.
- **Current Office Mac Environment:** `v20.20.2` (matches the prebuilt `better-sqlite3` native addon in `node_modules`, compiled for `NODE_MODULE_VERSION 115`).
- **Node 22 (`22.21.1` / `22.22.3`) Alternative:** Works when `npm rebuild better-sqlite3` is run to compile the native addon for `NODE_MODULE_VERSION 127`.
- **FFmpeg:** Required on `PATH` for Video/Motion Studio (`brew install ffmpeg`).
- **Python (Optional Tier 2):** Required only on machines running local SDXL/ComfyUI workers (`~/.local/share/auravo/workers/comfyui/`).

## 2. Local Development

```bash
npm install
cp .env.example .env
npm run dev:server   # Express API (port 4000) via tsx watch
npm run dev:web      # Vite React UI (port 5173)
```

## 3. Testing, Build & Typecheck

```bash
# Run all server tests (uses :memory: or temporary DBs; never mutates data/studio.db)
npm test

# Run ComfyUI + Character + Coordinator + Migration suites specifically
npx tsx --test \
  server/test/comfyui_sprint6_5_5.test.ts \
  server/test/comfyui_hardening_sprint6_5_4.test.ts \
  server/test/comfyui_pipeline_sprint6_5_3.test.ts \
  server/test/character_studio_sprint1.test.ts \
  server/test/resource_coordinator.test.ts \
  server/test/ollama_lifecycle.test.ts \
  server/test/migration_hardening.test.ts

# Production frontend bundle
npm run build

# TypeScript compilation check
npm run typecheck
```

## 4. SQLite Migrations

- Migrations live in `server/migrations/001_*.sql` through `016_comfyui_jobs.sql`.
- `openDb()` in `server/db.ts` executes unapplied `.sql` files in lexical order inside individual SQLite transactions and records them in `_migrations`.
- Never run experimental migrations against the active `data/studio.db`; test against `:memory:` or a temporary copy.

## 5. Known Baseline Issues

- `npm run typecheck` (`tsc --noEmit`) currently reports 3 pre-existing errors in untouched files:
  - `server/providers/living_character.ts:348`
  - `server/video_studio.ts:267` and `server/video_studio.ts:351`
- Live Ollama integration tests in `server/test/ollama_lifecycle.test.ts` are opt-in (`AURAVO_LIVE_OLLAMA_TEST=1`) and skipped by default.
