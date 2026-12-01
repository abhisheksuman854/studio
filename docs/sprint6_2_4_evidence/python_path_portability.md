# Python & Cache Path Portability (Sprint 6.2.4)

## Remediations Applied
- **`server/scripts/generate_sdxl_character.py:38`:** Replaced hardcoded `default="/Users/abhisheksuman/.local/share/auravo/models/phase2b/cache"` with `os.environ.get("AURAVO_MODEL_CACHE", os.path.join(os.path.expanduser("~"), ".local", "share", "auravo", "models", "phase2b", "cache"))`.
- **`server/providers/kinetic_portraiture.ts:252`:** Removed legacy `getPythonPath()` referencing `.local/share/auravo/venvs/phase2a/bin/python`; overlay script execution now uses `resolvePythonRuntime({ requiredModules: ['PIL'] })`.
- **Verification:** `grep -rn "/Users/abhisheksuman" server/app.ts server/providers/ server/runtime/ server/scripts/*.py web/` returned **0 matches**.
