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
