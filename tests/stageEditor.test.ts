/* Fight Lab editor wiring.

   The stage and fighter dialogs are where a maker changes framing and scale,
   and the values they set have to survive Save exactly as the renderer reads
   them. These tests drive the real dialogs through the DOM and check the
   project afterwards. */

import { describe, expect, it } from 'vitest';
import { createDemoProject } from '../src/data/factory';
import { installDom } from './dom';

type Lab = { mount(): void; destroy(): void };

async function openLab(project = createDemoProject('Editor Wiring')) {
  installDom();
  const { FightLabView } = await import('../src/editor/fightLab');
  const counters = { touched: 0, checkpoints: 0 };
  const ctx = {
    project,
    touch: () => { counters.touched += 1; },
    checkpoint: () => { counters.checkpoints += 1; },
  } as unknown as ConstructorParameters<typeof FightLabView>[1];
  const root = document.createElement('div');
  document.body.append(root);
  const lab = new FightLabView(root, ctx) as unknown as Lab;
  const tab = (name: RegExp): void => {
    const button = [...document.querySelectorAll<HTMLButtonElement>('.lab-tab')].find((b) => name.test(b.textContent ?? ''));
    if (!button) throw new Error(`No tab matching ${name}`);
    button.click();
  };
  const modal = (): HTMLElement => {
    const element = document.querySelector<HTMLElement>('.modal');
    if (!element) throw new Error('No modal open');
    return element;
  };
  const label = (text: string): HTMLElement => {
    const found = [...modal().querySelectorAll<HTMLElement>('.field')].find((field) =>
      field.querySelector('label, .field-label')?.textContent?.trim() === text);
    if (!found) throw new Error(`No field labelled ${text}`);
    return found;
  };
  const control = <T extends HTMLElement>(text: string): T => {
    const found = label(text).querySelector<T>('input, select');
    if (!found) throw new Error(`No control in ${text}`);
    return found;
  };
  const save = (): void => {
    const button = [...modal().querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => /^(Save|Create) /.test(b.textContent?.trim() ?? ''));
    if (!button) throw new Error('No save button');
    button.click();
  };
  return { project, lab, tab, modal, label, control, save, counters };
}

describe('stage editor', () => {
  it('saves the floor line and moves the world floor with it', async () => {
    const { project, tab, control, save, modal, counters } = await openLab();
    tab(/Stages/);
    document.querySelector<HTMLButtonElement>('.stage-card .btn')!.click();

    const slider = modal().querySelector<HTMLInputElement>('.slider')!;
    slider.value = '0.6';
    slider.dispatchEvent(new Event('input'));
    expect(modal().textContent).toContain('60% down');

    save();
    const stage = project.stages[0]!;
    expect(stage.floor!.line).toBeCloseTo(0.6, 6);
    // 60 units above the canvas, a 180-unit view: 60 + 0.6 * 180.
    expect(stage.floorY).toBeCloseTo(168, 6);
    expect(counters.checkpoints).toBe(1);
    expect(counters.touched).toBe(1);
  });

  it('sizes one layer without touching the others or the artwork', async () => {
    const { project, tab, control, save } = await openLab();
    tab(/Stages/);
    const stage = project.stages[0]!;
    const originalArt = stage.layers.map((layer) => layer.frames[0]!.src);
    document.querySelector<HTMLButtonElement>('.stage-card .btn')!.click();

    const rows = [...document.querySelectorAll<HTMLElement>('.layer-size-row')];
    expect(rows.length).toBe(stage.layers.length);
    const first = rows[0]!;
    const name = first.querySelector('strong')!.textContent!;
    const select = first.querySelector<HTMLSelectElement>('select')!;
    select.value = 'stretch';
    select.dispatchEvent(new Event('change'));
    const scale = first.querySelector<HTMLInputElement>('input[type="number"]')!;
    scale.value = '0.75';
    scale.dispatchEvent(new Event('input'));
    save();

    const sized = project.stages[0]!.layers.find((layer) => layer.name === name)!;
    expect(sized.scaleMode).toBe('stretch');
    expect(sized.scale).toBeCloseTo(0.75, 6);
    // Every sprite is exactly where it was: scaling is a draw-time decision.
    expect(project.stages[0]!.layers.map((layer) => layer.frames[0]!.src)).toEqual(originalArt);
  });

  it('gives the stage its own floor art, separate from the layer list', async () => {
    const { project, tab, control, save } = await openLab();
    tab(/Stages/);
    const layerCount = project.stages[0]!.layers.length;
    document.querySelector<HTMLButtonElement>('.stage-card .btn')!.click();

    const source = control<HTMLSelectElement>('Floor Art');
    source.value = 'preset';
    source.dispatchEvent(new Event('change'));
    const preset = control<HTMLSelectElement>('Floor Preset');
    preset.value = 'snow';
    preset.dispatchEvent(new Event('change'));
    const thickness = control<HTMLInputElement>('Thickness');
    thickness.value = '140';
    thickness.dispatchEvent(new Event('input'));
    save();

    const stage = project.stages[0]!;
    expect(stage.floor!.src).toMatch(/^data:image\/png;base64,/);
    expect(stage.floor!.thickness).toBe(140);
    // The floor is not appended to the [BG] layers; it is a separate strip.
    expect(stage.layers.length).toBe(layerCount);
  });

  it('keeps a cancelled edit out of the project', async () => {
    const { project, tab, modal } = await openLab();
    tab(/Stages/);
    const before = project.stages[0]!.floor!.line;
    document.querySelector<HTMLButtonElement>('.stage-card .btn')!.click();
    const slider = modal().querySelector<HTMLInputElement>('.slider')!;
    slider.value = '0.9';
    slider.dispatchEvent(new Event('input'));
    [...modal().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Cancel')!.click();
    expect(project.stages[0]!.floor!.line).toBe(before);
  });
});

describe('fighter editor', () => {
  it('stores visual overrides without rewriting the imported fighter', async () => {
    const { project, control, label, save } = await openLab();
    const fighter = project.fighters[0]!;
    const importedScale = fighter.scale;
    const spriteCount = Object.keys(fighter.sprites).length;
    document.querySelector<HTMLButtonElement>('.fighter-card .btn')!.click();

    const scale = control<HTMLInputElement>('Scale');
    scale.value = '1.4';
    scale.dispatchEvent(new Event('input'));
    const offsetY = control<HTMLInputElement>('Offset Y');
    offsetY.value = '-8';
    offsetY.dispatchEvent(new Event('input'));
    expect(label('Scale X')).toBeTruthy();
    save();

    const saved = project.fighters[0]!;
    expect(saved.overrides).toEqual({ scale: 1.4, offsetY: -8 });
    // The fighter's own imported scale and artwork are untouched.
    expect(saved.scale).toBe(importedScale);
    expect(Object.keys(saved.sprites).length).toBe(spriteCount);
  });
});
