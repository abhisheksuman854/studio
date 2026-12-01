# Project Portability Specification (Sprint 6.2.2)

## 1. Core Guarantee

A customer must **never** lose access to an existing project, character, animation, or video when opening it on a lower-tier machine (e.g., created on an 18 GB M3 Pro and opened on an 8 GB M1).

## 2. Provenance & Dependency Metadata

Extend `characters.metadata`, `character_animations.metadata`, and `projects.metadata` (without breaking existing rows) to store a `provenance` block:
```json
{
  "provenance": {
    "providerId": "sdxl_lightning_local",
    "modelName": "SDXL-Lightning",
    "licenceClass": "LICENCE_RESTRICTED",
    "requiredTier": "TIER_2_ENHANCED",
    "generatedAt": "2026-12-01T10:34:00Z",
    "sourceAssetSha256": "..."
  }
}
```

## 3. Cross-Machine Behavior Rules

1. **Opening Projects with Unavailable Models (e.g., M3 Pro -> M1):**
   - Saved PNG portraits, MP4 animations, and MP4 videos remain **100% viewable, playable, and usable** in Video Studio (`character_videos` / `kinetic_portraiture` depend only on the rendered media files on disk + FFmpeg).
   - If the user clicks "Regenerate with SDXL" or "Re-run Neural Animation" on the M1, the UI reads `/api/capabilities`, disables or marks that action `UNAVAILABLE_HARDWARE` / `UNAVAILABLE_MODEL` with an explicit explanation, and offers **Kinetic Portraiture** or **Vector Character** fallback instead.
2. **Exporting Under Tight Memory/Disk:**
   - Pre-flight check evaluates `freeDiskBytes` and `availableRamBytes` before FFmpeg export. If memory is tight, automatically cap resolution/threads (e.g., 720p or 2 threads) with an `AVAILABLE_WITH_LIMITATIONS` notice rather than crashing.
3. **Licence Mismatch:**
   - If a model is present on disk but classified `LICENCE_RESTRICTED` (e.g., InsightFace `buffalo_l` or BFM), block commercial export workflows with `UNAVAILABLE_LICENCE` while preserving read-only playback of already-exported files.
4. **Asset Portability:**
   - Exported project bundles must reference relative media paths (`data/storage/images/...`, `data/storage/videos/...`) and SHA-256 checksums, never absolute developer paths (`/Users/abhisheksuman/...`).
