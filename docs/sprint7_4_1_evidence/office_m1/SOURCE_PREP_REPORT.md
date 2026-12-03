# Sprint 7.4.1A — Office Mac M1 Source-Machine Preparation & Export Evidence

**Sprint ID:** `AURAVO-PRODUCT-SPRINT-7.4.1A`  
**Date:** 2026-12-02  
**Cost Incurred:** $0.00  

## 1. Machine & Repository Identity

- **Machine:** Apple M1 (`8589934592` bytes / 8 GB unified memory)
- **Repository:** `/Users/abhisheksuman/Documents/GitHub/studio`
- **Branch:** `main`
- **Git HEAD:** `ce89dfaacfb99791c0d3bf875022b92a896d1ca2`
- **Working Tree:** Preserved intact (all prior Sprint 6.5–7.4 modified & untracked files untouched).
- **Production DB (`data/studio.db`):** Preserved untouched (`316K`, mtime `Dec 2 12:14`).

## 2. Selected Project & Honest Gap Disclosure

`data/studio.db` contains **1** project (`ownerId: 1`, `creator@auravo.studio`):

- **Project ID (DB):** `1`
- **Title:** `Aria Dev — Royal Stage Performance Campaign`
- **Status:** `COMPLETED`
- **Portable Project ID:** `91a05215-2cc6-4803-ac8b-66555946884b` (assigned during snapshot export; `data/studio.db` was not modified)
- **Revision:** `1`
- **Included Assets & Character:**
  - Character #1: `Aria Dev` (`images/char_aria_dev_1794907355086.png`, `432,559` bytes, PNG)
- **What Is Missing on This Local Project (Not Fabricated):**
  - `storyBrief`: none
  - `narration` (approved/editable script & TTS audio): none
  - `scenes`: `0`
  - `motion` / shot plans: none
  - `videoPlan` preparation metadata: none
  - `pendingGenerations` (deferred tasks): `0`
  *(Note: Sprint 7.0–7.3.1 connected workflows were verified against isolated `:memory:`/temp DBs in automated tests rather than seeded into `data/studio.db`.)*

## 3. Exported Package Details

- **Package Format:** `auravo.project.package/v2` (`schemaVersion: 2.0.0`, gzip-compressed)
- **Filename:** `aria-dev-royal-stage-performance-campaign-v2.auravo-pkg.json.gz`
- **Exact Filesystem Path:** `/Users/abhisheksuman/Documents/Auravo-Transfer/aria-dev-royal-stage-performance-campaign-v2.auravo-pkg.json.gz`
- **File Size:** `405,102` bytes (`396K`)
- **SHA-256 Checksum:** `ccb482612d5fcf775ad870a7978321c7db26652d816e2df4e5b8c342c3277883`
- **Source Profile:** `LIGHTWEIGHT`
- **Export Revision:** `1`
- **Asset Manifest Summary:**
  - Embedded: `1` (`images/char_aria_dev_1794907355086.png`, SHA-256 `0379719c8f7f423ff2d7b671a46c7a1d8f45757b2f2ccf46ebd24d99aeffe7a9`, `432,559` bytes)
  - Logical references: `0`
  - Missing assets: `0`
  - Unsupported assets: `0`
- **Deferred Task Count:** `0`

## 4. Verification Summary

- **Pre-import Inspection (`POST /api/adaptive/packages/inspect`):** Passed (`ok: true`, `checksumVerified: true`, `duplicateStatus: NEW_PROJECT`).
- **Isolated Destination Import Test:** Passed in temporary `:memory:` DB & temp storage (`extractedAssetCount: 1`); `data/studio.db` untouched.
- **Security & Leakage Scan:**
  - `leakedHostPaths` (`/Users/`, username): `false`
  - `leakedSecrets` (`passwordHash`, `tokenHash`, `sid=`, `cookie`): `false`
- **Evidence Files:**
  - [`export_and_verify.json`](./export_and_verify.json)
  - [`01_export_ui.png`](./01_export_ui.png)
  - [`02_inspect_ui.png`](./02_inspect_ui.png)

## 5. Manual Transfer Instructions (To Home MacBook Pro M3 Pro)

1. Copy `/Users/abhisheksuman/Documents/Auravo-Transfer/aria-dev-royal-stage-performance-campaign-v2.auravo-pkg.json.gz` via AirDrop, USB drive, or local file sharing to `~/Documents/Auravo-Transfer/` on the Home Mac.
2. Verify checksum on Home Mac: `shasum -a 256 ~/Documents/Auravo-Transfer/aria-dev-royal-stage-performance-campaign-v2.auravo-pkg.json.gz` → must match `ccb482612d5fcf775ad870a7978321c7db26652d816e2df4e5b8c342c3277883`.
3. Open **Adaptive Studio → Inspect & Import Transfer Package**, select the `.auravo-pkg.json.gz` file, review the inspection summary, and click **Confirm Import into Workspace**.

**Status:** Office-Mac preparation & export complete. Home-Mac import, capability reassessment, deferred task resumption, and return transfer remain **pending physical Home-Mac execution**.
