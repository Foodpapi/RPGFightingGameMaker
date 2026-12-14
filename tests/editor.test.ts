import { describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { createDemoProject } from '../src/data/factory';
import { installDom } from './dom';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check: () => boolean, label: string, timeout = 20000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (check()) return;
    await wait(40);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

describe('editor shell', () => {
  it('renders every editor tab against the demo project', async () => {
    const dom = installDom();
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args.map(String).join(' ')));
    const { EditorApp } = await import('../src/editor/editor');
    const project = createDemoProject('Editor Smoke Test');
    const root = document.getElementById('app')!;
    expect(root).toBeTruthy();

    const editor = new EditorApp(project, root, () => {});
    await waitFor(() => Boolean(root.querySelector('.editor')), 'editor shell');

    const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('.nav-item'));
    expect(tabs.length).toBeGreaterThanOrEqual(6);
    const labels = tabs.map((tab) => tab.textContent?.trim() ?? '');
    expect(labels.join(' ')).toMatch(/Map/i);
    expect(labels.join(' ')).toMatch(/Fight/i);

    const results: string[] = [];
    for (const tab of tabs) {
      tab.click();
      await wait(400);
      const page = root.querySelector('.editor-page');
      const text = page?.textContent ?? '';
      results.push(`${tab.textContent?.trim() ?? '?'}:${text.length}`);
      expect(page, `page for ${tab.textContent}`).toBeTruthy();
      expect(text.length, `content for ${tab.textContent}`).toBeGreaterThan(40);
    }
    // eslint-disable-next-line no-console
    console.log('TABS', results.join(' | '));
    editor.dispose();
    expect(errors).toEqual([]);
    dom.window.close();
  }, 90000);
});

describe('class designer', () => {
  it('shows the class mechanics and the moves fitted to them', async () => {
    const dom = installDom();
    const { createDemoProject: build } = await import('../src/data/factory');
    const { normalizeProject } = await import('../src/storage');
    const { DatabaseEditorView } = await import('../src/editor/databaseEditor');

    const project = normalizeProject(build('Class Designer Test'));
    const cls = project.classes[0];
    expect(cls.mechanics?.length ?? 0).toBeGreaterThan(0);
    /* Fit one move so the right-hand panel has something to show; the rest of
       the sockets stay empty on purpose, which is the state a maker actually
       starts from and must be able to see. */
    project.fighters[0].moves = [
      { mechanicKey: cls.mechanics![0].key, button: 'x', name: 'Test Palm', state: 1000, enabled: true },
    ];

    const root = document.getElementById('app')!;
    const touched: number[] = [];
    const ctx = {
      project,
      touch: () => touched.push(1),
      checkpoint: () => undefined,
      testFight: () => undefined,
    };
    const view = new DatabaseEditorView(root, ctx as never);
    (view as unknown as { kind: string }).kind = 'classes';
    (view as unknown as { selected: Record<string, number> }).selected = { classes: cls.id };
    view.mount();

    const text = root.textContent ?? '';
    expect(text).toContain('Class Mechanics');
    expect(text).toContain('Moves Fitted by Character');
    /* The command names are the link between a class and a character's moves,
       so they have to be visible: a maker debugging a move that will not fire
       needs to compare the two sides. */
    expect(root.innerHTML).toContain('class_qcf_punch');
    // An unfitted strength says so, rather than showing an input that does
    // nothing when typed into.
    expect(text).toContain('No move fitted');
    // The fitted state shows, and the unfitted strengths are empty inputs.
    const values = Array.from(root.querySelectorAll('input')).map((input) => (input as HTMLInputElement).value);
    expect(values).toContain('Test Palm');
    expect(values).toContain('1000');
    /* Unfitted strengths render no inputs at all - only a Fit button - so every
       text/number box on the page belongs to a move that actually exists. That
       is the difference between a form and a dead field. */
    expect(values.filter((value) => value === '')).toHaveLength(0);
    // Every preset is offered, because a class with no inputs is a dead end.
    expect(text).toContain('Preset: Grappler');
    dom.window.close();
    expect(touched).toEqual([]);
  }, 60000);

  it('starts a new class from the mechanics preset the maker picks', async () => {
    const dom = installDom();
    const { createDemoProject: build } = await import('../src/data/factory');
    const { normalizeProject } = await import('../src/storage');
    const { DatabaseEditorView } = await import('../src/editor/databaseEditor');

    const project = normalizeProject(build('Class Preset Test'));
    const before = project.classes.length;
    const root = document.getElementById('app')!;
    const ctx = { project, touch: () => undefined, checkpoint: () => undefined, testFight: () => undefined };
    const view = new DatabaseEditorView(root, ctx as never);
    (view as unknown as { kind: string }).kind = 'classes';
    view.mount();

    // The add button opens the preset picker instead of silently creating a
    // shoto, so a maker building a grappler never has to delete quarter circles.
    (root.querySelector('.db-entries-head button') as HTMLButtonElement).click();
    const modal = document.querySelector('.modal');
    expect(modal).toBeTruthy();
    const text = modal!.textContent ?? '';
    for (const name of ['Brawler', 'Grappler', 'Caster', 'Charge']) expect(text).toContain(name);
    // "Full Circle Back" shows its motion, so the choice is made on facts.
    expect(text).toContain('Hip Throw');

    // Pick the grappler and create it.
    const cards = Array.from(modal!.querySelectorAll<HTMLElement>('.preset-card'));
    const grappler = cards.find((card) => card.textContent?.includes('Grappler'))!;
    grappler.click();
    const create = Array.from(modal!.querySelectorAll<HTMLButtonElement>('.modal-foot button'))
      .find((button) => button.textContent?.includes('Create Class'))!;
    create.click();

    expect(project.classes.length).toBe(before + 1);
    const created = project.classes[project.classes.length - 1];
    expect((created.mechanics ?? []).map((mechanic) => mechanic.motion)).toEqual(['circleF', 'circleB', 'hcb']);
    // And the new class is selected, ready to edit.
    expect(root.textContent).toContain(created.name);
    dom.window.close();
  }, 60000);
});
