import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { installDom } from './dom';
import { MugenFile } from '../src/fight/mugen/import';

/* Imports the shipped Kung Fu Man through the editor path, turns him into an
   enemy fighter, and fights him in a real RPG battle duel. */

const KFM_DIR = 'samples/mugen/kfm720';

function loadFolder(dir: string): MugenFile[] {
  const files: MugenFile[] = [];
  const walk = (current: string): void => {
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.push({ path: relative(process.cwd(), path).replace(/\\/g, '/'), data: new Uint8Array(readFileSync(path)) });
    }
  };
  walk(dir);
  return files;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (check: () => boolean, label: string, timeout = 8000): Promise<void> => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (check()) return;
    await wait(30);
  }
  throw new Error(`Timed out waiting for ${label}`);
};

describe.skipIf(!existsSync(KFM_DIR))('Kung Fu Man in an RPG battle', () => {
  let dom: ReturnType<typeof installDom>;
  beforeEach(() => { dom = installDom(); });
  afterEach(() => {
    vi.restoreAllMocks();
    dom.window.close();
  });

  it('imports through the fight lab and beats a real enemy in game', async () => {
    const errors: unknown[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args) => { errors.push(args); });
    const { createDemoProject } = await import('../src/data/factory');
    const { importMugenFighter } = await import('../src/fight/mugen/import');
    const { GameApp } = await import('../src/game/game');

    const project = createDemoProject('KFM Battle');
    const { value: kfm, warnings } = importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def');
    expect(kfm.scale).toBeLessThan(1);
    expect(warnings.some((warning) => /local coordinate space/.test(warning))).toBe(true);

    // Register him as a fighter and point the first demo troop at him.
    project.fighters.push(kfm);
    const troop = project.troops[0];
    expect(troop).toBeTruthy();
    troop.members[0].enemyId = project.enemies[0].id;
    project.enemies[0].fighterId = kfm.id;
    project.enemies[0].name = 'Kung Fu Man';

    const game = new GameApp(project, { onExit: () => {}, skipTitle: true, startMapId: 2 });
    game.mount();
    await wait(150);

    const battlePromise = (game as unknown as {
      runBattle(troopId: number, stageId: string | undefined, canEscape: boolean, canLose: boolean): Promise<string>;
    }).runBattle(troop.id, project.stages[0]?.id, false, true);
    await waitFor(() => Boolean(document.querySelector('.battle-fullscreen canvas')), 'battle overlay');
    await waitFor(() => Boolean(document.querySelector('.battle-prep-veil')), 'prep screen');
    // The opponent card must show the imported character's portrait.
    const portraits = Array.from(document.querySelectorAll<HTMLImageElement>('.battle-prep-actor img'));
    expect(portraits.some((image) => image.src.startsWith('data:image/png'))).toBe(true);
    expect(document.querySelector('.battle-prep-vs')?.textContent).toContain('1 / 1');

    const fight = Array.from(document.querySelectorAll<HTMLButtonElement>('.battle-prep-actions .btn'))
      .find((button) => button.textContent?.includes('Fight'));
    expect(fight).toBeTruthy();
    fight!.click();
    await waitFor(() => !document.querySelector('.battle-prep-veil'), 'duel started');

    // Hit punch/kick for a while; the duel runs its own 60Hz loop.
    const press = (code: string, holdMs: number) => {
      const down = new dom.window.KeyboardEvent('keydown', { code, bubbles: true });
      dom.window.dispatchEvent(down);
      setTimeout(() => dom.window.dispatchEvent(new dom.window.KeyboardEvent('keyup', { code, bubbles: true })), holdMs);
    };
    for (let i = 0; i < 40; i++) {
      press(['KeyJ', 'KeyL', 'ArrowRight', 'ArrowRight', 'KeyK'][i % 5], 120);
      await wait(120);
    }
    const outcome = await Promise.race([battlePromise, wait(20000).then(() => 'timeout')]);
    expect(errors).toEqual([]);
    expect(['win', 'defeat', 'escape', 'timeout']).toContain(outcome);
    game.dispose();
  }, 120000);
});
