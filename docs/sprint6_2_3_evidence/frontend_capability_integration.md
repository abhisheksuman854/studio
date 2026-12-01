# Frontend Capability Integration (Sprint 6.2.3)

**Implementation:** `RuntimeCapabilitiesCard` in `web/product_views.tsx`, rendered inside `DashboardView` and built cleanly via `npm run build` (`vite build web` -> `dist/assets/index-oXX79xTI.js`, 592ms).

## Behaviour
- Fetches `GET /api/capabilities` non-blockingly on mount and supports manual refresh (`GET /api/capabilities?refresh=1`).
- Displays concise customer-readable badges (`Available`, `Limited`, `Hardware Required`, `Missing Runtime`, `Model Missing`, `Licence Restricted`, `Resource Busy`, `Not Implemented`) and clear reasons for every studio capability.
- Explicitly distinguishes:
  - Character Library & Vector Character Generation (`Available`)
  - Local SDXL Portraits (`Hardware Required` / `Model Missing`)
  - Motion Studio (`Limited`: 2D kinematic only)
  - Experimental 2D Facial Animation (`Limited`: natural blink not production-ready)
  - Neural Portrait Animation (`Hardware Required` / `Not Implemented`)
  - Kinetic Portraiture & Video Studio Export (`Available`)
- Keeps raw technical diagnostics (`FFmpeg`, `Python`, `MPS`, `CUDA`) collapsed behind a `Diagnostics` toggle and handles `/api/capabilities` failure gracefully without blocking any studio workflow.
