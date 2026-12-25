# CadenceV6 in this Canvas2D/Web Audio app

CadenceV6 is an optional presentation layer, not a claim that this 2D app has
a GPU engine. The canonical feature inventory and per-feature verdicts are in
`src/cadencev6/capabilityMatrix.ts`.

## Connected to the running fight app

- **Optional project settings:** `system.cadence` is normalized and saved as
  ordinary project JSON. Legacy projects without the block keep the original
  renderer and audio path. New projects receive defaults.
- **System editor:** quality presets, manual internal resolution, colour
  grade/exposure, fog, floor reflection, motion blur, translucent rim, contact
  AO, and convolution reverb/decay controls.
- **Canvas2D compositor:** opted-in fights render through an offscreen canvas
  with scaled logical coordinates and a final Canvas2D presentation pass.
- **Convolution reverb:** when enabled, `FightAudio` routes its master bus
  through a `ConvolverNode` using a procedurally synthesized impulse response.

The visual effects are deliberately labelled approximations. In particular,
there is no HDR swap chain, PBR material model, depth/normal buffer, SSR,
SSAO/HBAO solver, TAA, DLSS/XeSS/FSR, volumetric ray march, or hardware motion
vectors. Manual resolution and quality presets do not implement adaptive
resolution.

## Standalone helpers, not shipped fight integrations

The modules under `src/cadencev6/` also contain tested CPU/offline helpers for
SDFs, particles, rigs, juice, culling, streaming, input leniency, HRTF/reverb
zones, and performance measurement. Unless listed above, they are **not wired
into the running fight loop**. In particular, positional HRTF, input buffering,
CPU particles, haptics, culling, streaming, automatic resolution scaling, and
the performance overlay remain future integrations.

Their serialized settings are reserved and normalized off so a project file
cannot make an unintegrated helper appear active.

## N/A in this target

True 3D/GPU-specific capabilities remain N/A: metallic/roughness and other
PBR BRDFs, reflection probes/IBL, GPU compute particles, true depth-faded soft
particles, 3D rigid/soft-body physics, hardware variable-rate shading and
upscalers, GPU timestamps/profiling, and 3D shadow/depth culling. The matrix
records the individual N/A entries rather than treating a standalone 2D
approximation as the real feature.

`capabilitySummary()` currently reports 63 canonical entries: 3 implemented,
43 partial, and 17 N/A. `wired` describes integration status, not equivalence
to the full named 3D/GPU feature; partial wired entries are approximations.
