# Python Runtime Resolution (Sprint 6.2.3)

**Implementation:** `server/runtime/python_runtime.ts` (`resolvePythonRuntime`, `redactHomePath`)

## 1. Deterministic Resolution Priority
1. Explicit `AURAVO_PYTHON_BIN` environment variable.
2. Auravo-managed virtual environment (`AURAVO_VENV_DIR` or `~/.local/share/auravo/venvs/phase2a/bin/python`).
3. Project-local virtual environments (`.venv/bin/python`, `.venv/bin/python3`, `venv/bin/python`, `.venv/Scripts/python.exe`).
4. Platform-appropriate discovery (`~/.pyenv/versions/3.10.6/bin/python3`, `~/.pyenv/shims/python3`, `/opt/homebrew/bin/python3`, `/usr/local/bin/python3`, `/usr/bin/python3`, `python3`).
5. Explicit `UNAVAILABLE` result if no candidate executes cleanly with required modules.

## 2. Updated Providers (Hardcoded Developer Paths Removed)
- `server/providers/character_gen.ts` (uses `resolvePythonRuntime({ requiredModules: ['torch', 'diffusers', 'PIL'], probeGpu: true })` and `os.homedir()` instead of `/Users/abhisheksuman/...`)
- `server/providers/motion_gen.ts` (uses `resolvePythonRuntime({ requiredModules: ['torch', 'PIL', 'numpy'] })`)
- `server/providers/video_studio.ts` (uses `resolvePythonRuntime({ requiredModules: ['PIL'] })`)
- `server/providers/kinetic_portraiture.ts` (uses `resolvePythonRuntime({ requiredModules: ['PIL'] })`)
- `server/providers/living_character.ts` (uses `resolvePythonRuntime({ requiredModules: ['torch', 'PIL', 'numpy'] })`)

## 3. Path Redaction & Non-Blocking Startup
- `redactHomePath` masks `os.homedir()` as `~` in public diagnostics.
- Missing optional Python runtimes return `UNAVAILABLE` / `MISSING_MODULES` at feature level without preventing Node.js startup, Character Library, or FFmpeg workflows.
