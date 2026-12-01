# Provider Architecture Specification (Sprint 6.2.2)

## 1. Design Principle

Character Studio, Motion Studio, and Video Studio must depend on stable capability interfaces rather than hardcoded Python scripts, OS-specific binaries (`detect_face_landmarks`), or single model families.

## 2. Core Provider Interfaces (Proposed TypeScript Contracts)

```typescript
export type LicenceClass =
  | 'FREE_OPEN_SOURCE_LOCAL'
  | 'FREE_OPEN_SOURCE_HOSTED'
  | 'FREE_TIER_OPTIONAL'
  | 'REQUIRES_PAYMENT'
  | 'LICENCE_RESTRICTED'
  | 'COST_OR_LICENCE_UNVERIFIED';

export type CapabilityStatus =
  | 'AVAILABLE'
  | 'AVAILABLE_WITH_LIMITATIONS'
  | 'UNAVAILABLE_HARDWARE'
  | 'UNAVAILABLE_DEPENDENCY'
  | 'UNAVAILABLE_MODEL'
  | 'UNAVAILABLE_LICENCE'
  | 'UNAVAILABLE_RESOURCE'
  | 'NOT_IMPLEMENTED';

export interface ProviderDescriptor {
  id: string;
  kind: 'CharacterGenerationProvider' | 'PortraitAnimationProvider' | 'MotionGenerationProvider' | 'VideoCompositionProvider' | 'AudioProvider';
  supportedFeatures: string[];
  supportedOS: Array<'darwin' | 'linux' | 'win32'>;
  hardwareRequirements: {
    minRamGB: number;
    minDiskGB: number;
    gpuBackends: Array<'cpu' | 'mps' | 'cuda'>;
  };
  dependencies: string[];
  modelRequirements: Array<{ name: string; licence: LicenceClass; commercialAllowed: boolean; minSizeMB: number }>;
  licenceClassification: LicenceClass;
  inputFormats: string[];
  outputFormats: string[];
  maxResolution: [number, number];
  expectedResourceUsage: { peakRamMB: number; estimatedSecPerSecOfVideo: number };
  knownLimitations: string[];
  checkAvailability(): Promise<{ status: CapabilityStatus; reason?: string }>;
}
```

## 3. Provider Domains & Migration Path

1. **`CharacterGenerationProvider`**:
   - `AuravoLocalVectorProvider` (`AURAVO_LOCAL_VECTOR_V1`, Tier 1, MIT/Apache deps).
   - `LocalSdxlProvider` (`SDXL_LIGHTNING` / `SDXL_BASE`, Tier 2, `CreativeML Open RAIL++-M`, optional).
2. **`PortraitAnimationProvider`**:
   - `FfmpegKineticProvider` (`kinetic_portraiture.ts`, Tier 1, `AVAILABLE`).
   - Future `NeuralPortraitProvider` (Tier 2/3, pluggable only when hardware, dependencies, and commercial licences pass).
   - Current `LivingCharacterProvider` (`grid_sample` + macOS Vision): quarantine behind experimental flag or deprecate; do not expose as production facial animation.
3. **`MotionGenerationProvider`**, **`VideoCompositionProvider`**, **`AudioProvider`**:
   - Wrap existing `motion_gen.ts`, `video_studio.ts`, and `tts.ts` behind `ProviderDescriptor` + `ResourceCoordinator` admission checks.
