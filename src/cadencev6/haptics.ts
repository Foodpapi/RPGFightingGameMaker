/* =========================================================================
   CadenceV6 — Gamepad rumble and adaptive-trigger haptics
   -------------------------------------------------------------------------
   Uses the browser Gamepad vibration actuator when it is available. DualSense
   adaptive-trigger APIs are not standardized, so trigger feedback is attempted
   only through an exposed hapticActuators implementation and otherwise safely
   becomes a no-op. No permission or device access is requested eagerly.
   ========================================================================= */

interface RumbleEffect {
  startDelay?: number;
  duration?: number;
  strongMagnitude?: number;
  weakMagnitude?: number;
}

interface VibrationActuatorLike {
  playEffect(type: string, effect: RumbleEffect): unknown;
  reset?(): unknown;
}

interface HapticActuatorLike {
  pulse?(value: number, duration: number): unknown;
  playEffect?(type: string, effect: RumbleEffect): unknown;
}

type HapticGamepad = Gamepad & {
  vibrationActuator?: VibrationActuatorLike;
  hapticActuators?: HapticActuatorLike[];
};

export interface HapticsOptions {
  enabled?: boolean;
  padIndex?: number;
}

export class Haptics {
  enabled: boolean;
  padIndex: number;
  private lastEffect = 0;

  constructor(options: HapticsOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.padIndex = options.padIndex ?? 0;
  }

  setEnabled(enabled: boolean): void { this.enabled = enabled; }

  private pad(index = this.padIndex): HapticGamepad | null {
    if (!this.enabled || typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
    try {
      const pads = navigator.getGamepads();
      return (pads[index] ?? pads.find((pad) => pad !== null)) as HapticGamepad | null;
    } catch {
      return null;
    }
  }

  /** True when at least one connected pad exposes a rumble actuator. */
  get supported(): boolean {
    return Boolean(this.pad()?.vibrationActuator || this.pad()?.hapticActuators?.length);
  }

  pulse(strength = 0.5, duration = 90, padIndex = this.padIndex): boolean {
    const pad = this.pad(padIndex);
    const actuator = pad?.vibrationActuator;
    if (!actuator || typeof actuator.playEffect !== 'function') return false;
    const magnitude = Math.max(0, Math.min(1, strength));
    try {
      const result = actuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: Math.max(0, Math.round(duration)),
        strongMagnitude: magnitude,
        weakMagnitude: magnitude * 0.65,
      });
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        void (result as Promise<unknown>).catch(() => {});
      }
      this.lastEffect = performance.now();
      return true;
    } catch {
      return false;
    }
  }

  /** Map combat events to restrained, short rumble patterns. */
  impact(name: string, padIndex = this.padIndex): boolean {
    const key = name.toLowerCase();
    if (key === 'ko' || key === 'super') return this.pulse(0.9, 180, padIndex);
    if (key === 'hit' || key === 'fireball') return this.pulse(0.55, 90, padIndex);
    if (key === 'block') return this.pulse(0.3, 55, padIndex);
    if (key === 'whoosh') return this.pulse(0.18, 45, padIndex);
    return false;
  }

  /**
   * Adaptive trigger feedback where a browser exposes hapticActuators. The
   * standard vibration actuator remains the fallback for ordinary rumble.
   */
  trigger(left: number, right: number, padIndex = this.padIndex): boolean {
    const pad = this.pad(padIndex);
    const actuators = pad?.hapticActuators;
    if (!actuators?.length) return this.pulse((left + right) / 2, 70, padIndex);
    let used = false;
    for (let i = 0; i < Math.min(2, actuators.length); i++) {
      const actuator = actuators[i];
      const value = Math.max(0, Math.min(1, i === 0 ? left : right));
      try {
        if (actuator.pulse) {
          const result = actuator.pulse(value, 70);
          if (result && typeof (result as Promise<unknown>).catch === 'function') void (result as Promise<unknown>).catch(() => {});
          used = true;
        }
      } catch { /* unsupported adaptive-trigger API */ }
    }
    return used;
  }

  reset(padIndex = this.padIndex): void {
    try { this.pad(padIndex)?.vibrationActuator?.reset?.(); } catch { /* optional API */ }
  }

  get lastEffectAt(): number { return this.lastEffect; }
}
