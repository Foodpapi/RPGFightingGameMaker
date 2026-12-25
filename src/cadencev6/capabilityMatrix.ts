/* =========================================================================
   CadenceV6 — Capability Matrix
   -------------------------------------------------------------------------
   Verdicts describe the current app, not an aspirational engine:
   - implemented: wired into the running app and exercised by existing code.
   - partial: a real approximation, standalone helper, or incomplete integration.
   - na: no meaningful Canvas2D/Web Audio counterpart in this 2D app.
   Standalone modules are not silently counted as game integration. The raw
   request terms are retained as aliases so repeated/synonymous entries can be
   audited without duplicate canonical features.
   ========================================================================= */

export type Verdict = 'implemented' | 'partial' | 'na';
export type Integration = 'wired' | 'standalone' | 'none';

export interface Feature {
  id: string;
  label: string;
  category:
    | 'rendering' | 'lighting' | 'materials' | 'animation' | 'physics' | 'audio'
    | 'input' | 'world' | 'performance' | 'platform';
  verdict: Verdict;
  integration: Integration;
  module?: string;
  notes: string;
  aliases: string[];
}

export const CANONICAL_FEATURES: Feature[] = [
  {
    "id": "screen-space-reflections",
    "label": "Screen space reflections & ray traced reflections / hybrid",
    "category": "rendering",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → CadencePostFX.present",
    "notes": "Opted-in fight rendering uses a mirrored, tinted floor composite. It is a 2D approximation with no depth/normal buffer, SSR, or ray tracing. This opt-in setting is wired, but its verdict remains an approximation rather than a full implementation.",
    "aliases": [
      "screen space reflections & ray traced reflections / hybrid"
    ],
    "integration": "wired"
  },
  {
    "id": "pbr-tonemapping",
    "label": "Physically based rendering & energy conservation / tone mapping",
    "category": "lighting",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → toneMapChannel / gradePixel",
    "notes": "ACES and exposure helpers exist for offline/standalone use. They are not a PBR material model or an energy-conserving renderer, and are not wired into gameplay.",
    "aliases": [
      "physically based rendering & energy conservation / tone mapping"
    ],
    "integration": "standalone"
  },
  {
    "id": "metallic-roughness",
    "label": "Metallic-roughness & Sheen / clearcoat / anisotropic",
    "category": "materials",
    "verdict": "na",
    "notes": "Metallic/roughness/sheen/clearcoat BRDFs describe lit 3D surfaces; flat sprite art has no meaningful equivalent.",
    "aliases": [
      "metallic-roughness & sheen / clearcoat / anisotropic",
      "metallic-roughness & disney / ggx / physically based",
      "metallic-roughness & disney / ggx / physics",
      "metallic-roughness & disney / ggx / physically"
    ],
    "integration": "none"
  },
  {
    "id": "ibl-probes",
    "label": "IBL & reflection probes / ambient cubemaps / harmonics",
    "category": "lighting",
    "verdict": "na",
    "notes": "No cubemap, spherical-harmonic, or reflection-probe pipeline exists in this Canvas2D app.",
    "aliases": [
      "ibl & reflection probes / ambient cubemaps / harmonics",
      "ibl & reflection probes / ambient / fixed"
    ],
    "integration": "none"
  },
  {
    "id": "ssao",
    "label": "Screen space ambient occlusion & HBAO / HDAO / OHO",
    "category": "lighting",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → contactAOField / CadencePostFX.present",
    "notes": "Opted-in fight rendering applies a screen-gradient/contact-shadow approximation. It is not SSAO/HBAO and has no depth buffer. This opt-in setting is wired, but its verdict remains an approximation rather than a full implementation.",
    "aliases": [
      "screen space ambient occlusion & hbao / hdao / oho",
      "screen space ao & hdao / htao / approximate"
    ],
    "integration": "wired"
  },
  {
    "id": "hbao",
    "label": "Horizon-based AO & SSAO / vanilla / SMAA",
    "category": "lighting",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → contactAOField",
    "notes": "The opted-in contact-shadow pass approximates the visual purpose of AO only; there is no geometric horizon or HBAO solver. This opt-in setting is wired, but its verdict remains an approximation rather than a full implementation.",
    "aliases": [
      "horizon-based ao & ssao / vanilla / smaa",
      "horizon-based ao & ssao / hmda / ambient"
    ],
    "integration": "wired"
  },
  {
    "id": "approx-ao",
    "label": "Approximate AO & SMAA / fast / lite",
    "category": "lighting",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → contactAOField / edgeAwareUpscale",
    "notes": "The fight compositor has cheap contact darkening; offline edge-aware resampling is also available. This is not a complete AO/SMAA pipeline. This opt-in setting is wired, but its verdict remains an approximation rather than a full implementation.",
    "aliases": [
      "approximate ao & smaa / fast / lite"
    ],
    "integration": "wired"
  },
  {
    "id": "taa",
    "label": "TemporalAA & TAAU / DLSS / FSR",
    "category": "rendering",
    "verdict": "na",
    "notes": "Temporal reprojection/history is not implemented. The offline edge-aware upscaler must not be presented as TAA.",
    "aliases": [
      "temporalaa & taau / dlss / fsr",
      "temporalaa & taau / dlss / fsr / msaa"
    ],
    "integration": "none"
  },
  {
    "id": "msaa",
    "label": "MSAA & CSAA / EQAA / resolve",
    "category": "rendering",
    "verdict": "na",
    "notes": "Canvas2D exposes no hardware MSAA/CSAA/EQAA resolve path in this app.",
    "aliases": [
      "msaa & csaa / eqaa / resolve"
    ],
    "integration": "none"
  },
  {
    "id": "color-grading",
    "label": "Color grading & LUTs / ACES / OCIO",
    "category": "rendering",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → gradePixel / canvasFilterForGrade",
    "notes": "Opted-in fight rendering uses Canvas2D exposure/grade filters. There is no 33³ LUT or OCIO pipeline; ACES is an approximation. This opt-in setting is wired, but its verdict remains an approximation rather than a full implementation.",
    "aliases": [
      "color grading & luts / aces / ocio"
    ],
    "integration": "wired"
  },
  {
    "id": "hdr-wcg",
    "label": "High dynamic range & HDR / WCG",
    "category": "rendering",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → float colour helpers",
    "notes": "Float/offline colour helpers exist, but output is clamped to Canvas2D. There is no HDR display or HDR10/WCG export pipeline.",
    "aliases": [
      "high dynamic range & hdr / wcg",
      "high dynamic range & hdr / pq / hlg",
      "high dynamic range & hdr / hdr / wcg"
    ],
    "integration": "standalone"
  },
  {
    "id": "wide-gamut",
    "label": "Wide color gamut & Rec.2020 / P3 / BT.709",
    "category": "rendering",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → gamutMap",
    "notes": "A saturation-based approximation is available for offline images; it is not a colorimetric P3/Rec.2020 transform or wide-gamut display path.",
    "aliases": [
      "wide color gamut & rec.2020 / p3 / bt.709"
    ],
    "integration": "standalone"
  },
  {
    "id": "hdr10-dolby",
    "label": "HDR10+ & Dolby Vision / HLG / PQ",
    "category": "platform",
    "verdict": "na",
    "notes": "HDR10+/Dolby Vision/HEVC PQ mastering requires display/codec support outside this Canvas2D compositor.",
    "aliases": [
      "hdr10+ & dolby vision / hlg / pq",
      "hdr10+ & dolby vision / hlg / pq oled & local dimming / global dimming"
    ],
    "integration": "none"
  },
  {
    "id": "oled-dim",
    "label": "OLED & local dimming / global dimming",
    "category": "platform",
    "verdict": "na",
    "notes": " OLED/local/global dimming is panel hardware behavior, not an engine feature this app can implement.",
    "aliases": [
      "oled & local dimming / global dimming",
      "oled & local dimming / global"
    ],
    "integration": "none"
  },
  {
    "id": "look-dev",
    "label": "Look development & PBR materials / shading",
    "category": "materials",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → grading/reflection/AO helpers",
    "notes": "Opted-in look development combines grade, mirrored reflection, and contact-shadow approximations; PBR material authoring is N/A. This opt-in setting is wired, but its verdict remains an approximation rather than a full implementation.",
    "aliases": [
      "look development & pbr materials / shading",
      "look development & pbr / materials"
    ],
    "integration": "wired"
  },
  {
    "id": "sss",
    "label": "Subsurface scattering & SSS / skin / volume",
    "category": "materials",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → CadencePostFX.present",
    "notes": "The opted-in compositor uses a translucent drop-shadow/rim effect. It is not volumetric subsurface scattering. This opt-in setting is wired, but its verdict remains an approximation rather than a full implementation.",
    "aliases": [
      "subsurface scattering & sss / skin / volume",
      "subsurface scattering & sss / skin volume"
    ],
    "integration": "wired"
  },
  {
    "id": "sheen-clearcoat",
    "label": "Sheen & clearcoat / microflakes / anisotropy",
    "category": "materials",
    "verdict": "na",
    "notes": "Microflake, sheen, and clearcoat are 3D BRDF lobes with no flat-sprite equivalent.",
    "aliases": [
      "sheen & clearcoat / microflakes / anisotropy"
    ],
    "integration": "none"
  },
  {
    "id": "texture-compression",
    "label": "Texture compression & BC formats / ASTC / ETC2",
    "category": "rendering",
    "verdict": "na",
    "notes": "The app uses ordinary images/PNG data; BC/ASTC/ETC2 GPU block compression has no role in this pipeline.",
    "aliases": [
      "texture compression & bc formats / astc / etc2",
      "texture compression & bc formats / astc",
      "astc & etc2 / pvrtc / s3tc",
      "s3tc & dxt / rgtc / uastc"
    ],
    "integration": "none"
  },
  {
    "id": "wrapping-modes",
    "label": "Wrapping modes & mirror / clamp / repeat",
    "category": "rendering",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → wrapCoordinate",
    "notes": "Clamp/repeat/mirror coordinate helpers exist and are testable, but no sprite/pattern renderer is wired to them yet.",
    "aliases": [
      "wrapping modes & mirror / clamp / repeat"
    ],
    "integration": "standalone"
  },
  {
    "id": "filtering-modes",
    "label": "Filtering modes & anisotropic / isotropic / mip",
    "category": "rendering",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → applySamplingMode",
    "notes": "Canvas2D nearest/linear smoothing is available. Mip and anisotropic filtering are not implemented.",
    "aliases": [
      "filtering modes & anisotropic / isotropic / mip"
    ],
    "integration": "standalone"
  },
  {
    "id": "texture-arrays",
    "label": "Texture arrays & 3D textures / volume / 2D arrays",
    "category": "rendering",
    "verdict": "na",
    "notes": "Canvas2D sprite frames are ordinary 2D bitmaps; GPU texture arrays/3D volumes are unavailable.",
    "aliases": [
      "texture arrays & 3d textures / volume / 2d arrays",
      "texture arrays & 3d textures / volume / 2d"
    ],
    "integration": "none"
  },
  {
    "id": "sdf",
    "label": "Signed distance fields & SDF / heightfields / metaballs",
    "category": "rendering",
    "verdict": "partial",
    "module": "cadencev6/sdf.ts",
    "notes": "Real 2D SDF primitives, smooth unions, heightfield sampling, and CPU metaball rasterisation exist as a standalone module; gameplay is not wired.",
    "aliases": [
      "signed distance fields & sdf / heightfields / metaballs",
      "signed distance fields & sdf / heightfield / metaball"
    ],
    "integration": "standalone"
  },
  {
    "id": "voxel-gi",
    "label": "Voxel GI & lattice-based / sparse voxel octrees",
    "category": "lighting",
    "verdict": "na",
    "notes": "Voxel GI and sparse voxel octrees require a 3D scene and are not applicable to this 2D compositor.",
    "aliases": [
      "voxel gi & lattice-based / sparse voxel octrees"
    ],
    "integration": "none"
  },
  {
    "id": "ssgi-lumen",
    "label": "Screen space global illumination & lumen / LLM",
    "category": "lighting",
    "verdict": "na",
    "notes": "No screen-space GI, Lumen, or LLM solver exists; flat ambient tint is not global illumination.",
    "aliases": [
      "screen space global illumination & lumen / llm"
    ],
    "integration": "none"
  },
  {
    "id": "ray-tracing",
    "label": "Ray tracing cores & dedicated hardware / software",
    "category": "rendering",
    "verdict": "na",
    "notes": "No ray-tracing hardware or software path exists in the Canvas2D renderer.",
    "aliases": [
      "ray tracing cores & dedicated hardware / software",
      "ray tracing & path tracing / effects"
    ],
    "integration": "none"
  },
  {
    "id": "path-tracing",
    "label": "Path tracing / software RT",
    "category": "rendering",
    "verdict": "na",
    "notes": "Path tracing is not applicable to the current 2D sprite/compositing pipeline.",
    "aliases": [
      "screen space reflections & ray traced reflections / path tracing"
    ],
    "integration": "none"
  },
  {
    "id": "gpu-particles",
    "label": "GPU particles & compute shaders / texture shells",
    "category": "rendering",
    "verdict": "partial",
    "module": "cadencev6/particles.ts → ParticleSystem",
    "notes": "A bounded deterministic CPU particle simulator exists. It is not GPU compute particles and is not wired into gameplay.",
    "aliases": [
      "gpu particles & compute shaders / texture shells",
      "gpu particles & compute shader / point sprites",
      "gpu particles & compute shader / point sprite"
    ],
    "integration": "standalone"
  },
  {
    "id": "soft-particles",
    "label": "Soft particles & additive blending / alpha test",
    "category": "rendering",
    "verdict": "partial",
    "module": "cadencev6/particles.ts → ParticleSystem",
    "notes": "Normal/add/screen/multiply blending, lifetime fade, and alpha-test helpers exist. True depth-faded soft particles require depth data and are not implemented.",
    "aliases": [
      "soft particles & additive blending / alpha test",
      "soft particles & additive blending / alpha / fade"
    ],
    "integration": "standalone"
  },
  {
    "id": "strand-hair",
    "label": "Strand hair & GPU particles / sprite sheets",
    "category": "rendering",
    "verdict": "partial",
    "module": "cadencev6/particles.ts → ParticleSystem.wisps",
    "notes": "Particle wisps can augment sprite-sheet hair; there is no fiber/strand renderer, guides, or grooming system.",
    "aliases": [
      "strand hair & gpu particles / sprite sheets",
      "strand hair & fiber rendering / guides / grooming"
    ],
    "integration": "standalone"
  },
  {
    "id": "skeletal",
    "label": "Skeletal animation & vertex skinning / skinning",
    "category": "animation",
    "verdict": "partial",
    "module": "cadencev6/rig.ts → ControlRig",
    "notes": "A 2D transform hierarchy and pose blending exist as standalone helpers. There is no 3D vertex skinning or gameplay rig integration.",
    "aliases": [
      "skeletal animation & control rigs / control vertices",
      "skeletal animation & vertex skinning / skinning",
      "control rigs & control vertices / deformers",
      "control rigs & control vertices / deformer"
    ],
    "integration": "standalone"
  },
  {
    "id": "ik",
    "label": "Full body IK & inverse kinematics / CCD / FABRIA",
    "category": "animation",
    "verdict": "partial",
    "module": "cadencev6/rig.ts → solveIK",
    "notes": "2D CCD/FABRIK limb-chain solvers exist as helpers; full-body animation and foot planting are not wired into fighters.",
    "aliases": [
      "full body ik & twist bones / spline ik",
      "full body ik & inverse kinematics / ccd / fabia"
    ],
    "integration": "standalone"
  },
  {
    "id": "twist-bones",
    "label": "Twist bones & spline IK / rotors / curves",
    "category": "animation",
    "verdict": "partial",
    "module": "cadencev6/rig.ts → splineChain",
    "notes": "Spline chains can drive tails/capes as standalone 2D helpers; twist-bone/rotor skinning is not implemented.",
    "aliases": [
      "twist bones & spline ik / rotors / curves"
    ],
    "integration": "standalone"
  },
  {
    "id": "blend-spaces",
    "label": "Blend spaces & transition graphs / 1D/2D/3D",
    "category": "animation",
    "verdict": "partial",
    "module": "cadencev6/rig.ts → BlendSpace",
    "notes": "1D/2D pose blending exists as a standalone helper. It is not connected to fighter state or sprite animation.",
    "aliases": [
      "blend spaces & state machines / behavior trees",
      "blend spaces & transition graphs / 1d/2d/3d"
    ],
    "integration": "standalone"
  },
  {
    "id": "state-machines",
    "label": "State machines & behavior trees / HFSM / BT",
    "category": "animation",
    "verdict": "implemented",
    "module": "src/fight/engine.ts + cadencev6/rig.ts",
    "notes": "The fight engine already uses state transitions; the reusable StateMachine/BehaviorTree helpers are additional standalone utilities.",
    "aliases": [
      "state machines & behavior trees / hfsm / bt"
    ],
    "integration": "wired"
  },
  {
    "id": "motion-warping",
    "label": "Motion warping & root motion / foot planting",
    "category": "animation",
    "verdict": "partial",
    "module": "cadencev6/rig.ts → applyRootMotion",
    "notes": "Root-offset and foot-lock helpers exist, but motion warping/time stretching is not integrated into fight animations.",
    "aliases": [
      "motion warping & root motion / foot planting",
      "motion warping & root motion / time stretching",
      "motion warping & root motion / time stretch"
    ],
    "integration": "standalone"
  },
  {
    "id": "fracture",
    "label": "Fracture & destruction physics / chunks / shatter",
    "category": "physics",
    "verdict": "partial",
    "module": "cadencev6/particles.ts → ParticleSystem.shatter",
    "notes": "Animated chunk bursts are a visual approximation, not rigid-body fracture or a crack-mask destruction solver.",
    "aliases": [
      "fracture & destruction physics / chunks / shatter"
    ],
    "integration": "standalone"
  },
  {
    "id": "soft-body",
    "label": "Soft body & jelly dynamics / mass / spring",
    "category": "physics",
    "verdict": "partial",
    "module": "cadencev6/rig.ts → SpringChain",
    "notes": "Verlet/spring chains provide standalone jiggle/squash helpers, not a general mass-spring soft-body solver.",
    "aliases": [
      "soft body & jelly dynamics / mass / spring",
      "fracture & soft body dynamics / jelly simulation"
    ],
    "integration": "standalone"
  },
  {
    "id": "spatial-audio",
    "label": "Spatial audio & binaural / HRTF / occlusion",
    "category": "audio",
    "verdict": "partial",
    "module": "cadencev6/spatialAudio.ts → SpatialAudioBus / HrtfPanner",
    "notes": "Standalone Web Audio HRTF panning, distance models, and occlusion low-pass helpers exist. FightAudio currently wires global convolution only; positional source routing is not connected.",
    "aliases": [
      "spatial audio & binaural / hrtf / occlusion",
      "spatial audio & directionality / binaural / hrtf"
    ],
    "integration": "standalone"
  },
  {
    "id": "reverb-zones",
    "label": "Reverb zones & convolution reverb / early reflections",
    "category": "audio",
    "verdict": "partial",
    "module": "cadencev6/spatialAudio.ts → ConvolutionReverb",
    "notes": "Procedural impulse responses and rectangular zone helpers exist as standalone Web Audio utilities; gameplay zones are not wired.",
    "aliases": [
      "reverb zones & convolution reverb / early reflections",
      "reverb zones & room simulation / chambers"
    ],
    "integration": "standalone"
  },
  {
    "id": "convolution-reverb",
    "label": "Convolution reverb & early reflections / tails",
    "category": "audio",
    "verdict": "implemented",
    "module": "cadencev6/spatialAudio.ts → synthesizeImpulseResponse / ConvolutionReverb",
    "notes": "When enabled, FightAudio routes its master bus through a procedurally synthesized ConvolverNode impulse response with early-reflection taps and a controlled tail.",
    "aliases": [
      "convolution reverb & early reflections / tails"
    ],
    "integration": "wired"
  },
  {
    "id": "coyote-time",
    "label": "Coyote time & input buffering / leniency",
    "category": "input",
    "verdict": "partial",
    "module": "cadencev6/inputLeniency.ts → InputLeniency / MotionBuffer",
    "notes": "Frame-based coyote time, button buffering, and ordered direction matching exist as standalone helpers; platformer/fight input is not wired.",
    "aliases": [
      "coyote time & input buffering / leniency",
      "coyote time & input leniency / buffer"
    ],
    "integration": "standalone"
  },
  {
    "id": "input-latency",
    "label": "Input latency & reduction / latency markers",
    "category": "input",
    "verdict": "partial",
    "module": "cadencev6/performance.ts → LatencyMarkers",
    "notes": "Input/processed timestamps and latency statistics are available as a standalone measurement helper; no latency-reduction pipeline is wired.",
    "aliases": [
      "input latency & reduction / latency markers",
      "input latency & reduction / markers"
    ],
    "integration": "standalone"
  },
  {
    "id": "hit-stop",
    "label": "Hit stop & screen shake / motion blur",
    "category": "rendering",
    "verdict": "partial",
    "module": "src/fight/engine.ts + cadencev6/juice.ts",
    "notes": "The fight engine already has MUGEN hitstop. The additional HitStopController and motion-blur helpers are standalone/approximate. This opt-in setting is wired, but its verdict remains an approximation rather than a full implementation.",
    "aliases": [
      "hit stop & screen shake / motion blur",
      "hit stop & v-sync emulation / pause"
    ],
    "integration": "wired"
  },
  {
    "id": "screen-shake",
    "label": "Screen shake & motion blur / camera post",
    "category": "rendering",
    "verdict": "implemented",
    "module": "src/fight/engine.ts + cadencev6/juice.ts",
    "notes": "Existing engine EnvShake provides camera shake. TraumaShake and directional blur are standalone helpers; the blur is an approximation.",
    "aliases": [
      "screen shake & motion blur / camera post"
    ],
    "integration": "wired"
  },
  {
    "id": "world-partition",
    "label": "World partition & level streaming / paging",
    "category": "world",
    "verdict": "partial",
    "module": "cadencev6/streaming.ts → TileStreamingManager",
    "notes": "Maps are already discrete units. Async prioritized tile loading/eviction exists as a standalone helper, not an integrated world partitioner.",
    "aliases": [
      "world partition & level streaming / paging",
      "world partition & streaming levels / paging"
    ],
    "integration": "standalone"
  },
  {
    "id": "occlusion-culling",
    "label": "Occlusion & shadow culling / view frustum",
    "category": "world",
    "verdict": "partial",
    "module": "cadencev6/culling.ts",
    "notes": "Rectangle viewport and conservative full-cover occlusion tests exist as standalone helpers; no 3D shadow/depth culling is claimed.",
    "aliases": [
      "occlusion & shadow culling / view frustum",
      "occlusion & shadow maps / depth / stencil"
    ],
    "integration": "standalone"
  },
  {
    "id": "volumetric-fog",
    "label": "Absorption & volumetric fog / density",
    "category": "rendering",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → applyHeightFog / CadencePostFX.present",
    "notes": "Opted-in rendering applies density/height fog and absorption approximations. There is no volumetric ray march. This opt-in setting is wired, but its verdict remains an approximation rather than a full implementation.",
    "aliases": [
      "absorption & volumetric fog / density",
      "absorption & atmosphere / density / volume"
    ],
    "integration": "wired"
  },
  {
    "id": "frame-budget",
    "label": "Composition & frame budget / performance profile",
    "category": "performance",
    "verdict": "partial",
    "module": "cadencev6/performance.ts → FrameBudget",
    "notes": "CPU frame-time samples, averages, percentiles, and overrun detection exist as standalone helpers.",
    "aliases": [
      "composition & frame budget / performance",
      "composition & performance budget / profile",
      "composition & frame budget / performance profile"
    ],
    "integration": "standalone"
  },
  {
    "id": "gpu-profiling",
    "label": "GPU profiling & Nsight / Aftermath",
    "category": "performance",
    "verdict": "partial",
    "module": "cadencev6/performance.ts → Profiler",
    "notes": "CPU JS timing and draw-call counting are available. Canvas2D provides no GPU counters; Nsight/Aftermath integration is not implemented.",
    "aliases": [
      "gpu profiling & nsight / aftermath",
      "gpu profiling & optimization / analysis"
    ],
    "integration": "standalone"
  },
  {
    "id": "bindless",
    "label": "Bindless rendering & descriptor heaps / tables",
    "category": "rendering",
    "verdict": "na",
    "notes": "Bindless descriptor heaps/tables are a modern-GPU resource model with no Canvas2D equivalent.",
    "aliases": [
      "bindless rendering & descriptor heaps / tables",
      "bindless rendering & descriptor tables / heaps"
    ],
    "integration": "none"
  },
  {
    "id": "memory-streaming",
    "label": "Memory streaming & async compute / overlaps",
    "category": "performance",
    "verdict": "partial",
    "module": "cadencev6/streaming.ts → TileStreamingManager",
    "notes": "Async loading, cancellation, concurrency limits, and LRU eviction exist as application-level helpers; async compute/GPU overlap is not implemented.",
    "aliases": [
      "memory streaming & async compute / overlaps"
    ],
    "integration": "standalone"
  },
  {
    "id": "vrs",
    "label": "Variable rate shading & tier 2 / pixel rate",
    "category": "rendering",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → variableRateShading",
    "notes": "A CPU per-region pixel-rate map exists. Hardware VRS and actual reduced-rate layer compositing are not implemented.",
    "aliases": [
      "variable rate shading & tier 2 / pixel rate",
      "variable rate shading & pixel rate / tier"
    ],
    "integration": "standalone"
  },
  {
    "id": "sampler-feedback",
    "label": "Sampler feedback & tier 1 / tier 2",
    "category": "rendering",
    "verdict": "na",
    "notes": "Hardware sampler feedback has no Canvas2D equivalent in this app.",
    "aliases": [
      "sampler feedback & tier 1 / tier 2",
      "sampler feedback & tier features / extensions"
    ],
    "integration": "none"
  },
  {
    "id": "mesh-shaders",
    "label": "Mesh shaders & amplification / task graphs",
    "category": "rendering",
    "verdict": "na",
    "notes": "Mesh/amplification shaders are GPU pipeline stages absent from Canvas2D.",
    "aliases": [
      "mesh shaders & amplification / task graphs"
    ],
    "integration": "none"
  },
  {
    "id": "task-shaders",
    "label": "Task shaders & mesh shading / pipeline",
    "category": "rendering",
    "verdict": "na",
    "notes": "Task shaders are GPU pipeline stages absent from Canvas2D.",
    "aliases": [
      "task shaders & mesh shading / pipeline",
      "task shaders & mesh pipeline / pipeline"
    ],
    "integration": "none"
  },
  {
    "id": "dlss",
    "label": "DLSS 4 & XeSS 2 / FSR 4 / upscaling",
    "category": "rendering",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → edgeAwareUpscale",
    "notes": "An offline bilateral/edge-aware resampler exists. It is not DLSS, XeSS, FSR, neural upscaling, or temporal reconstruction.",
    "aliases": [
      "dlss 4 & xess 2 / fsr 4",
      "dlss 4 & xess 2 / fsr 4 / upscaling",
      "dlss & xess / fsr / upscaling"
    ],
    "integration": "standalone"
  },
  {
    "id": "frame-generation",
    "label": "Frame generation & interpolation / upscaling",
    "category": "rendering",
    "verdict": "partial",
    "module": "cadencev6/postfx.ts → crossfadeFrames",
    "notes": "Only a previous/current crossfade helper exists. Optical-flow frame generation/interpolation is not implemented.",
    "aliases": [
      "frame generation & interpolation / upscaling",
      "frame generation & frame interp / super res",
      "frame generation & interpolation / super resolution"
    ],
    "integration": "standalone"
  },
  {
    "id": "resolution-scaling",
    "label": "Resolution scaling & dynamic resolution / adaptive",
    "category": "performance",
    "verdict": "partial",
    "module": "cadencev6/settings.ts + cadencev6/performance.ts → AutoScaler",
    "notes": "Manual internal resolution scaling is wired through the offscreen fight canvas. The hysteretic AutoScaler remains standalone; adaptive resolution is not active. This opt-in setting is wired, but its verdict remains an approximation rather than a full implementation.",
    "aliases": [
      "resolution scaling & dynamic resolution / adaptive",
      "resolution scaling & dynamic res / adaptive"
    ],
    "integration": "wired"
  },
  {
    "id": "adaptive-quality",
    "label": "Adaptive quality & quality levels / presets",
    "category": "performance",
    "verdict": "partial",
    "module": "cadencev6/settings.ts → QUALITY_PRESETS",
    "notes": "Low/Medium/High/Ultra presets are editable and drive the opted-in renderer. Automatic adaptation is not implemented. This opt-in setting is wired, but its verdict remains an approximation rather than a full implementation.",
    "aliases": [
      "adaptive quality & quality levels / presets",
      "adaptive quality & quality / presets"
    ],
    "integration": "wired"
  },
  {
    "id": "frame-pacing",
    "label": "Frame pacing & latency metrics / measurements",
    "category": "performance",
    "verdict": "partial",
    "module": "cadencev6/performance.ts → FramePacingMonitor",
    "notes": "rAF cadence, average Hz, and jitter measurement exist as helpers; the app does not yet display or act on them.",
    "aliases": [
      "frame pacing & latency metrics / measurements",
      "frame pacing & latency / metrics"
    ],
    "integration": "standalone"
  },
  {
    "id": "vsync",
    "label": "V-Sync & G-Sync / FreeSync / VRR",
    "category": "platform",
    "verdict": "partial",
    "module": "cadencev6/performance.ts → measureDisplayTiming",
    "notes": "rAF supplies normal browser VSync behavior. Cadence can estimate cadence but does not control VSync or emulate it.",
    "aliases": [
      "v-sync & g-sync / freesync / vrr",
      "v-sync & g-sync / freesync / adaptive"
    ],
    "integration": "standalone"
  },
  {
    "id": "vrr",
    "label": "Variable refresh rate & VRR / Hz ranges",
    "category": "platform",
    "verdict": "partial",
    "module": "cadencev6/performance.ts → measureDisplayTiming",
    "notes": "rAF timing can flag variable refresh intervals as a heuristic; no display capability API or adaptive pacing is wired.",
    "aliases": [
      "variable refresh rate & vrr / hz ranges",
      "variable refresh rate & vrr / hz"
    ],
    "integration": "standalone"
  },
  {
    "id": "haptics",
    "label": "Haptics & HD rumble / triggers / haptic feedback",
    "category": "input",
    "verdict": "partial",
    "module": "cadencev6/haptics.ts → Haptics",
    "notes": "Gamepad rumble and optional haptic-actuator hooks exist as standalone helpers; gameplay events are not connected and adaptive triggers are browser-dependent.",
    "aliases": [
      "haptics & hd rumble / triggers / haptic feedback",
      "haptics & hd rumble / switch / dualsense",
      "haptics & hd rumble / triggers / dualsense"
    ],
    "integration": "standalone"
  }
];
/* --------------------------- Term index -------------------------------- */

export const AMBIGUOUS_TERMS: readonly string[] = (() => {
  const index = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const feature of CANONICAL_FEATURES) {
    for (const raw of [feature.label, ...feature.aliases]) {
      const term = raw.trim().toLowerCase();
      const previous = index.get(term);
      if (previous && previous !== feature.id) {
        ambiguous.add(term);
        index.delete(term);
      } else if (!ambiguous.has(term)) index.set(term, feature.id);
    }
  }
  return [...ambiguous].sort();
})();

const TERM_INDEX: Record<string, string> = (() => {
  const index: Record<string, string> = Object.create(null) as Record<string, string>;
  const ambiguous = new Set(AMBIGUOUS_TERMS);
  for (const feature of CANONICAL_FEATURES) {
    for (const raw of [feature.label, ...feature.aliases]) {
      const term = raw.trim().toLowerCase();
      if (!ambiguous.has(term)) index[term] = feature.id;
    }
  }
  return index;
})();

export function featureForTerm(term: string): Feature | undefined {
  const key = term.trim().toLowerCase();
  if (AMBIGUOUS_TERMS.includes(key)) return undefined;
  const id = TERM_INDEX[key];
  return id ? CANONICAL_FEATURES.find((feature) => feature.id === id) : undefined;
}

/* ---------------------------- Reporting -------------------------------- */

export interface CapabilitySummary {
  total: number;
  implemented: number;
  partial: number;
  na: number;
  wired: number;
  standalone: number;
  /** Wired implementations as a fraction of all canonical features. */
  coverage: number;
  /** Implemented + partial, including approximations and standalone helpers. */
  addressableCoverage: number;
  byCategory: Record<Feature['category'], { implemented: number; partial: number; na: number }>;
}

export function capabilitySummary(): CapabilitySummary {
  const categories: Feature['category'][] = [
    'rendering', 'lighting', 'materials', 'animation', 'physics', 'audio',
    'input', 'world', 'performance', 'platform',
  ];
  const byCategory = Object.fromEntries(categories.map((category) => [
    category, { implemented: 0, partial: 0, na: 0 },
  ])) as CapabilitySummary['byCategory'];
  let implemented = 0;
  let partial = 0;
  let na = 0;
  let wired = 0;
  let standalone = 0;
  for (const feature of CANONICAL_FEATURES) {
    byCategory[feature.category][feature.verdict]++;
    if (feature.verdict === 'implemented') implemented++;
    else if (feature.verdict === 'partial') partial++;
    else na++;
    if (feature.integration === 'wired') wired++;
    if (feature.integration === 'standalone') standalone++;
  }
  const total = CANONICAL_FEATURES.length;
  return {
    total, implemented, partial, na, wired, standalone,
    coverage: total ? implemented / total : 0,
    addressableCoverage: total ? (implemented + partial) / total : 0,
    byCategory,
  };
}

export function featuresByVerdict(verdict: Verdict): Feature[] {
  return CANONICAL_FEATURES.filter((feature) => feature.verdict === verdict);
}
