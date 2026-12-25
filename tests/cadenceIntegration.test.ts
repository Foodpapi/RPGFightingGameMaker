import { describe, expect, it, vi } from 'vitest';
import { createDemoProject } from '../src/data/factory';
import { normalizeProject } from '../src/storage';
import { DEFAULT_CADENCE_SETTINGS, normalizeCadenceSettings } from '../src/cadencev6/settings';
import { CadencePostFX } from '../src/cadencev6/postfx';
import { installDom } from './dom';

describe('CadenceV6 project integration', () => {
  it('keeps legacy projects untouched and normalizes an opted-in block', () => {
    const project = createDemoProject('Cadence persistence');
    expect(project.system.cadence?.quality).toBe(DEFAULT_CADENCE_SETTINGS.quality);
    const legacy = JSON.parse(JSON.stringify(project)) as typeof project;
    delete legacy.system.cadence;
    expect(normalizeProject(legacy).system.cadence).toBeUndefined();

    const optedIn = JSON.parse(JSON.stringify(project)) as typeof project;
    optedIn.system.cadence = { quality: 'low', fogDensity: 4, exposure: Number.NaN };
    const normalized = normalizeProject(optedIn).system.cadence;
    expect(normalized?.quality).toBe('low');
    expect(normalized?.fogDensity).toBe(1);
    expect(normalized?.exposure).toBe(1);
    expect(normalized?.resolutionScale).toBe(0.6);
  });

  it('writes System editor quality and exposure controls into the project', async () => {
    const dom = installDom();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { SystemEditorView } = await import('../src/editor/systemEditor');
    const project = createDemoProject('Cadence editor');
    const touched = vi.fn();
    const root = document.createElement('div');
    document.body.append(root);
    const view = new SystemEditorView(root, {
      project, touch: touched, checkpoint: () => undefined, saveNow: async () => undefined,
    } as never);
    const card = Array.from(root.querySelectorAll<HTMLElement>('.card'))
      .find((node) => node.querySelector('.card-title')?.textContent?.includes('Cadence V6'))!;
    expect(card).toBeTruthy();
    expect(card.textContent).toContain('2D presentation');

    const quality = card.querySelector<HTMLSelectElement>('select')!;
    quality.value = 'low';
    quality.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    expect(project.system.cadence?.quality).toBe('low');
    expect(touched).toHaveBeenCalled();

    const updatedCard = Array.from(root.querySelectorAll<HTMLElement>('.card'))
      .find((node) => node.querySelector('.card-title')?.textContent?.includes('Cadence V6'))!;
    const exposure = Array.from(updatedCard.querySelectorAll<HTMLInputElement>('input[type="range"]'))
      .find((input) => input.value === '1')!;
    exposure.value = '1.5';
    exposure.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    expect(project.system.cadence?.exposure).toBe(1.5);
    view.mount();
    dom.window.close();
  });

  it('applies convolution settings through the fight audio master bus', async () => {
    const dom = installDom();
    const { FightAudio } = await import('../src/fight/audio');
    const audio = new FightAudio();
    audio.configure(normalizeCadenceSettings({
      ...DEFAULT_CADENCE_SETTINGS, convolutionReverb: true, reverbDecay: 0.1,
    }));
    expect(() => {
      audio.resume();
      audio.play('hit');
    }).not.toThrow();
    expect((audio as unknown as { spatialBus: unknown }).spatialBus).not.toBeNull();
    audio.enabled = false;
    dom.window.close();
  });

  it('composites an offscreen scene through the final Canvas2D draw', () => {
    const calls: unknown[][] = [];
    const target = new Proxy({
      createLinearGradient: () => ({ addColorStop: () => undefined }),
    }, {
      get: (object, property) => {
        if (property in object) return object[property as keyof typeof object];
        return (...args: unknown[]) => { calls.push(args); };
      },
      set: () => true,
    }) as unknown as CanvasRenderingContext2D;
    const source = { width: 480, height: 270 } as HTMLCanvasElement;
    const settings = normalizeCadenceSettings({
      ...DEFAULT_CADENCE_SETTINGS,
      quality: 'low', resolutionScale: 0.5, colorGrade: 'none', exposure: 1,
      fogDensity: 0, reflection: 0, contactAO: false, motionBlur: 0, subsurface: 0,
    });
    new CadencePostFX().present(source, target, 960, 540, { settings });
    expect(calls.some((args) => args[0] === source && args[3] === 960 && args[4] === 540)).toBe(true);
  });
});
