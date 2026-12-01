# Studio-Level Capability Integration (Sprint 6.2.4)

**Files Modified:** `web/product_views.tsx` (`useAuravoCapabilities`, `getFeatureGate`, `RuntimeCapabilitiesCard`) and `web/main.tsx` (`CharactersStudio`, `MotionStudio`, `VideoStudio`).

## Studio Gating Behaviour
- **Shared Capability Client:** `useAuravoCapabilities` deduplicates inflight and cached `/api/capabilities` requests across all studios and `DashboardView`. On endpoint failure, `getFeatureGate` degrades gracefully (`allowed: true, status: 'UNKNOWN'`) without breaking any studio.
- **Character Studio (`CharactersStudio`):** Displays an inline status notice when `localSdxlPortraitGeneration` is unavailable and disables the SDXL preview button, while keeping `Save Character to Library` (vector fallback) and Character Library fully enabled. Removed hardcoded `"Running on Apple M3 Pro"` text.
- **Motion Studio (`MotionStudio`):** Displays the 2D kinematic limitation notice (`2D articulated grid_sample motion only`) and preserves supported motion presets independently of unrelated neural providers.
- **Video Studio (`VideoStudio`):** Displays independent badges for `FFmpeg Video Export` (`videoExport`) and `2D Facial Animation` (`facialAnimation`), relabels the Living Character toggle as `Experimental 2D Facial Clip` (natural blink not production-ready), and disables it only if `facialAnimation` is unavailable — keeping Kinetic Portraiture and FFmpeg export unaffected.
