# Phase A & B Upstream Audit — `shorts-automation`

## 1. Upstream Provenance
- **Repository:** `https://github.com/darkzOGx/youtube-automation-agent`
- **Upstream Commit:** `77d2a207de3840ca24a77f27b193377fed24ebff` (2026-12-04)
- **Licence:** MIT License (`LICENSE`)

## 2. Dependency & Disk Audit (Before `npm install`)
`package.json` declares:
- **Heavy / native / paid-SDK packages:** `playwright` (^1.54.2), `googleapis` (^173.0.0), `sharp` (^0.34.5), `sqlite3` (^5.1.6), `ffmpeg-static` (^5.2.0, ~75 MB redundant with system FFmpeg), `openai`, `@google/genai`, `replicate`.
- **Estimated `npm install` footprint:** ~350–500 MB (plus ~500 MB+ if Playwright browsers were downloaded).
- **Current milestone approach:** Zero `npm install`. `scripts/produce-short.js` reuses upstream pure-Node modules (`utils/ffmpeg.js`, `utils/kinetic-captions-service.js`, `utils/audio-mastering-service.js`) directly with Node.js `v20.20.2` and system `ffmpeg` `8.1.1`.

## 3. Paid Providers Identified & Disabled
All paid APIs in `utils/ai-text-service.js`, `utils/ai-video-generator.js`, and `utils/video-providers.js` are gated by environment variables:
- `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `MOONSHOT_API_KEY`, `MIMO_API_KEY`, `GLM_API_KEY`, `DEEPSEEK_API_KEY`, `MINIMAX_TEXT_API_KEY`, `MINIMAX_API_KEY`, `ELEVENLABS_API_KEY`, `REPLICATE_API_TOKEN`, `REPLICATE_API_KEY`, `KLING_ACCESS_KEY`, `KLING_SECRET_KEY`, `DASHSCOPE_API_KEY`.
- `scripts/produce-short.js` enforces `--strict-zero` by default and aborts if any paid key is present in the environment.

## 4. YouTube Data API v3 Quota & OAuth Audit
- `modern-auth.js` implements loopback Desktop OAuth 2.0 (`127.0.0.1` ephemeral port) with `offline` access and stores tokens in `config/tokens.json` (gitignored).
- `agents/publishing-scheduling-agent.js` validates real `.mp4` + narration + provenance before scheduling/uploading and defaults `privacyStatus` to `private`.
- Official YouTube Data API v3 constraints:
  - `videos.insert` uses a dedicated daily upload bucket (~100 calls/day), separate from the 10,000-unit general quota.
  - Unverified OAuth apps are no longer strictly locked to `private`-only uploads, though they show an unverified-app consent warning and are capped on test users.
