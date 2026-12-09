# Home Mac Setup Guide (M3 Pro, 18 GB — Strict ₹0)

Everything from Phases A–C3 is already audited. You do **not** need another audit on your Home Mac.

## 1. Pull the Branch on Your Home Mac
```bash
git clone -b feature/shorts-automation https://github.com/abhisheksuman854/studio.git
cd studio/shorts-automation
```
*(Or if you already have `studio` cloned: `git fetch origin && git checkout feature/shorts-automation && cd shorts-automation`.)*

## 2. Run the One-Command Setup
```bash
bash scripts/home-mac-setup.sh
```
This installs:
- `npm install` (dashboard, SQLite, YouTube OAuth/Data API v3)
- `ollama pull qwen2.5:7b` (local story/script generation)
- `.venv-tts` with `piper-tts` (`OHF-Voice/piper1-gpl`, GPL-3.0-or-later) + `en_US-ljspeech-medium.onnx` (`63.5 MB`, **Public Domain** LJSpeech — cleared for monetized YouTube)
- A strict-₹0 `.env` bound to `127.0.0.1:3456` with all paid providers disabled.

## 3. Produce the Improved First Short (Phase C4)
1. Download the 4 cleared Pexels clips (HD 720p or Full HD 1080p, `<= 20 MB` each) into `data/approved-clips/`:
   - Scene 1: `https://www.pexels.com/video/nighttime-train-arrival-at-busy-station-29639910/`
   - Scene 2: `https://www.pexels.com/video/street-vendor-preparing-traditional-kolkata-chai-32355849/`
   - Scene 3: `https://www.pexels.com/video/young-student-studying-at-night-31948458/`
   - Scene 4: `https://www.pexels.com/video/sunlight-streaming-through-sheer-curtains-35434114/`
2. Render & run FFmpeg QA:
```bash
node scripts/produce-short.js \
  --script examples/first-short-story.json \
  --tts piper \
  --clips-dir data/approved-clips \
  --out output/first-short-platform-four-v2
```

## 4. Start the Dashboard & Connect YouTube OAuth (Phase D)
```bash
npm start
# Dashboard: http://127.0.0.1:3456
```
When ready to connect YouTube:
1. Place your Google Cloud Desktop OAuth `credentials.json` (with YouTube Data API v3 enabled, **no billing**) at `config/credentials.json`.
2. Run `npm run setup` (or `node modern-auth.js`) to complete loopback OAuth.
3. Preview `output/first-short-platform-four-v2/short.mp4` and approve before uploading/scheduling.
