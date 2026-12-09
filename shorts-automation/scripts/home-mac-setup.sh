#!/usr/bin/env bash
set -euo pipefail

# Zero-Cost Home Mac (M3 Pro, 18 GB) Setup for shorts-automation
# Strict ₹0 policy: no paid APIs, no non-commercial TTS voices.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "=== [1/5] Checking system prerequisites ==="
for cmd in node npm python3 ffmpeg ffprobe ollama; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: '$cmd' is not installed or not on PATH."
    echo "Install missing tools on macOS via Homebrew: brew install node ffmpeg ollama python"
    exit 1
  fi
done
echo "Node: $(node -v) | Python: $(python3 --version) | FFmpeg: $(ffmpeg -version | head -n1)"

echo "=== [2/5] Installing Node.js dependencies ==="
npm install

echo "=== [3/5] Pulling local Ollama model (qwen2.5:7b) ==="
if ! pgrep -x ollama >/dev/null 2>&1; then
  nohup ollama serve >/tmp/ollama-serve.log 2>&1 &
  sleep 2
fi
ollama pull qwen2.5:7b

echo "=== [4/5] Installing Piper TTS + Public-Domain en_US-ljspeech-medium ==="
python3 -m venv .venv-tts
.venv-tts/bin/pip install --upgrade pip
.venv-tts/bin/pip install piper-tts

mkdir -p models/piper
BASE_URL="https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ljspeech/medium"
if [ ! -f models/piper/en_US-ljspeech-medium.onnx ]; then
  curl -fsSL "$BASE_URL/en_US-ljspeech-medium.onnx" -o models/piper/en_US-ljspeech-medium.onnx
fi
if [ ! -f models/piper/en_US-ljspeech-medium.onnx.json ]; then
  curl -fsSL "$BASE_URL/en_US-ljspeech-medium.onnx.json" -o models/piper/en_US-ljspeech-medium.onnx.json
fi

echo "=== [5/5] Creating strict-zero .env (if missing) ==="
if [ ! -f .env ]; then
  cat > .env <<'EOF'
NODE_ENV=production
HOST=127.0.0.1
PORT=3456
LOG_LEVEL=info

# Local LLM (Ollama)
OLLAMA_BASE_URL=http://127.0.0.1:11434/v1
OLLAMA_MODEL=qwen2.5:7b

# Local Commercial-Safe TTS (Piper + Public Domain LJSpeech)
TTS_PROVIDER=local
PIPER_MODEL_PATH=./models/piper/en_US-ljspeech-medium.onnx

# Zero-Cost Visuals & Audio Mastering
VIDEO_PROVIDER=slideshow
STOCK_BROLL_ENABLED=true
AUDIO_LOUDNORM=true
AUDIO_TARGET_LUFS=-14
DEFAULT_PRIVACY_STATUS=private
EOF
  echo "Created .env"
else
  echo ".env already exists; leaving untouched."
fi

echo ""
echo "Setup complete!"
echo "1) Start dashboard: npm start  (http://127.0.0.1:3456)"
echo "2) Produce Short with Piper: node scripts/produce-short.js --script examples/first-short-story.json --tts piper"
echo "3) Connect YouTube OAuth (when ready): npm run setup"
