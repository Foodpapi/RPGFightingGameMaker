/* =========================================================================
   CadenceV6 — project settings and quality presets
   -------------------------------------------------------------------------
   These are deliberately ordinary serialisable values. They live beside the
   other project system settings, so exported games and older project files
   keep working without a migration or a second settings store.

   Only the presentation and convolution fields below are connected to the
   running fight app. Reserved helper flags are normalized off; their standalone
   implementations remain available for explicit future integrations.
   ========================================================================= */

export type CadenceQuality = 'low' | 'medium' | 'high' | 'ultra';
export type CadenceGrade = 'none' | 'aces' | 'warm' | 'cool';

export interface CadenceSettings {
  quality: CadenceQuality;
  /** Reserved for the standalone AutoScaler; not connected to the renderer. */
  adaptiveResolution: boolean;
  /** Internal resolution multiplier; the CSS canvas stays full size. */
  resolutionScale: number;
  colorGrade: CadenceGrade;
  exposure: number;
  /** 0 disables the density/height fog approximation. */
  fogDensity: number;
  /** 0 disables the mirrored floor/IBL-style reflection approximation. */
  reflection: number;
  contactAO: boolean;
  /** Reserved CPU-particle helper flag; not connected to fight effects. */
  particles: boolean;
  /** 0..1 strength of the 2D directional motion-blur approximation. */
  motionBlur: number;
  /** 0..1 strength of a translucent rim/glow, not a volumetric SSS solver. */
  subsurface: number;
  /** Reserved input-leniency helper; the fight input path is unchanged. */
  inputBufferFrames: number;
  /** Reserved positional-HRTF flag; global convolution is configured separately. */
  spatialAudio: boolean;
  convolutionReverb: boolean;
  reverbDecay: number;
  /** Reserved standalone integrations; normalized off until wired. */
  haptics: boolean;
  culling: boolean;
  streaming: boolean;
  showPerformance: boolean;
}

export interface QualityPreset {
  label: string;
  resolutionScale: number;
  /** Reserved; presets never enable the standalone particle helper. */
  particles: boolean;
  postFx: boolean;
  /** Reserved; presets never enable standalone positional HRTF. */
  spatialAudio: boolean;
  motionBlur: number;
  subsurface: number;
}

export const QUALITY_PRESETS: Record<CadenceQuality, QualityPreset> = {
  low: {
    label: 'Low', resolutionScale: 0.6, particles: false, postFx: false,
    spatialAudio: false, motionBlur: 0, subsurface: 0,
  },
  medium: {
    label: 'Medium', resolutionScale: 0.8, particles: false, postFx: true,
    spatialAudio: false, motionBlur: 0.08, subsurface: 0.04,
  },
  high: {
    label: 'High', resolutionScale: 1, particles: false, postFx: true,
    spatialAudio: false, motionBlur: 0.16, subsurface: 0.1,
  },
  ultra: {
    label: 'Ultra', resolutionScale: 1, particles: false, postFx: true,
    spatialAudio: false, motionBlur: 0.24, subsurface: 0.16,
  },
};

export const DEFAULT_CADENCE_SETTINGS: CadenceSettings = {
  quality: 'high',
  adaptiveResolution: false,
  resolutionScale: 1,
  colorGrade: 'none',
  exposure: 1,
  fogDensity: 0,
  reflection: 0.12,
  contactAO: true,
  particles: false,
  motionBlur: 0.16,
  subsurface: 0.1,
  inputBufferFrames: 0,
  spatialAudio: false,
  convolutionReverb: false,
  reverbDecay: 1.8,
  haptics: false,
  culling: false,
  streaming: false,
  showPerformance: false,
};

const clamp = (value: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
};

const boolean = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback;

const quality = (value: unknown): CadenceQuality =>
  value === 'low' || value === 'medium' || value === 'high' || value === 'ultra'
    ? value : DEFAULT_CADENCE_SETTINGS.quality;

const grade = (value: unknown): CadenceGrade =>
  value === 'none' || value === 'aces' || value === 'warm' || value === 'cool'
    ? value : DEFAULT_CADENCE_SETTINGS.colorGrade;

/**
 * Normalise untrusted/old project data. Unknown fields are ignored and every
 * numeric value is clamped so a damaged project cannot request a zero-sized
 * canvas or an infinite reverb.
 */
export function normalizeCadenceSettings(raw?: Partial<CadenceSettings> | null): CadenceSettings {
  const source = raw && typeof raw === 'object' ? raw : {};
  const preset = QUALITY_PRESETS[quality(source.quality)];
  const reflectionDefault = preset.postFx ? DEFAULT_CADENCE_SETTINGS.reflection : 0;
  const result: CadenceSettings = {
    ...DEFAULT_CADENCE_SETTINGS,
    quality: quality(source.quality),
    // These switches belong to standalone helpers, not the running fight app.
    // Keep their serialized shape for forwards compatibility but never imply
    // that an unintegrated feature is enabled by a project file.
    adaptiveResolution: false,
    resolutionScale: clamp(source.resolutionScale ?? preset.resolutionScale, 0.5, 1, preset.resolutionScale),
    colorGrade: source.colorGrade === undefined && !preset.postFx ? 'none' : grade(source.colorGrade),
    exposure: clamp(source.exposure, 0.25, 3, 1),
    fogDensity: clamp(source.fogDensity, 0, 1, 0),
    reflection: clamp(source.reflection ?? reflectionDefault, 0, 1, reflectionDefault),
    contactAO: boolean(source.contactAO, preset.postFx),
    particles: false,
    motionBlur: clamp(source.motionBlur ?? preset.motionBlur, 0, 1, preset.motionBlur),
    subsurface: clamp(source.subsurface ?? preset.subsurface, 0, 1, preset.subsurface),
    inputBufferFrames: 0,
    spatialAudio: false,
    convolutionReverb: boolean(source.convolutionReverb, false),
    reverbDecay: clamp(source.reverbDecay, 0.1, 8, 1.8),
    haptics: false,
    culling: false,
    streaming: false,
    showPerformance: false,
  };
  return result;
}

/** Resolve a possibly-absent project block to a complete settings object. */
export function resolveCadenceSettings(raw?: Partial<CadenceSettings> | null): CadenceSettings {
  return normalizeCadenceSettings(raw);
}

/** Apply active presentation controls; reserved integrations remain off. */
export function withQualityPreset(settings: CadenceSettings, preset: CadenceQuality): CadenceSettings {
  const p = QUALITY_PRESETS[preset];
  const next = normalizeCadenceSettings({
    ...settings,
    quality: preset,
    resolutionScale: p.resolutionScale,
    particles: p.particles,
    spatialAudio: p.spatialAudio,
    motionBlur: p.motionBlur,
    subsurface: p.subsurface,
    contactAO: p.postFx,
    colorGrade: p.postFx ? settings.colorGrade : 'none',
    fogDensity: p.postFx ? settings.fogDensity : 0,
    reflection: p.postFx ? settings.reflection : 0,
  });
  return next;
}
