/* =========================================================================
   Asset library: images and audio embedded in the project file.
   ========================================================================= */

import { Asset } from '../data/types';
import { formatBytes } from '../ui';
import { uid } from '../util';
import {
  button, confirmDialog, emptyState, formatRelative, h, icon, iconButton,
  openModal, promptDialog, toast,
} from '../ui';
import { EditorContext } from './context';

export class AssetsView {
  private root: HTMLElement;
  private ctx: EditorContext;
  private filter: 'all' | 'image' | 'audio' = 'all';

  constructor(root: HTMLElement, ctx: EditorContext) {
    this.root = root;
    this.ctx = ctx;
    this.mount();
  }

  mount(): void {
    this.root.replaceChildren();
    const project = this.ctx.project;
    const totalBytes = project.assets.reduce((sum, asset) => sum + Math.round(asset.dataUrl.length * 0.75), 0);
    this.root.append(
      h('div', { class: 'page-head' },
        h('div', null,
          h('h1', { class: 'page-title', text: 'Assets' }),
          h('p', { class: 'page-sub', text: 'Everything is embedded in the project file. Import portraits, faces, tilesets, battle backdrops and sound clips.' }),
        ),
        h('div', { class: 'page-toolbar' },
          h('span', { class: 'badge', text: `${project.assets.length} files · ${formatBytes(totalBytes)}` }),
          button('Import Image', { icon: 'image', variant: 'ghost', onClick: () => this.pickFile('image') }),
          button('Import Audio', { icon: 'music', variant: 'ghost', onClick: () => this.pickFile('audio') }),
          button('Import Files', { icon: 'upload', variant: 'primary', onClick: () => this.pickFile('all') }),
        ),
      ),
      h('div', { class: 'tabs', style: { marginBottom: '16px' } },
        ...(['all', 'image', 'audio'] as const).map((kind) => h('button', {
          class: `tab ${this.filter === kind ? 'active' : ''}`,
          on: { click: () => { this.filter = kind; this.mount(); } },
        }, icon(kind === 'audio' ? 'music' : 'image', 14), h('span', { text: kind === 'all' ? 'All Assets' : kind === 'image' ? 'Images' : 'Audio' }))),
      ),
    );
    const assets = project.assets.filter((asset) => this.filter === 'all' || asset.type === this.filter);
    if (assets.length === 0) {
      this.root.append(emptyState('No assets yet', 'Import images or audio, or create a fresh project to start with generated art.', button('Import Assets', { icon: 'upload', variant: 'primary', onClick: () => this.pickFile('all') })));
      return;
    }
    const grid = h('div', { class: 'asset-grid' });
    for (const asset of assets) {
      const thumb = asset.type === 'image'
        ? h('div', { class: 'asset-thumb', style: { backgroundImage: `url("${asset.dataUrl}")` } })
        : h('div', { class: 'asset-thumb', style: { flexDirection: 'column', gap: '6px' } }, icon('music', 28), h('span', { style: { fontSize: '10px', color: 'var(--muted-2)' }, text: 'Audio clip' }));
      const card = h('div', { class: 'asset-card' },
        thumb,
        h('div', { class: 'asset-body' },
          h('div', { style: { minWidth: '0', flex: '1' } },
            h('div', { class: 'asset-name', title: asset.name, text: asset.name }),
            h('small', { text: `${asset.width ? `${asset.width}×${asset.height}` : asset.type} · ${formatBytes(Math.round(asset.dataUrl.length * 0.75))}` }),
          ),
          iconButton('eye', 'Preview', () => this.preview(asset), { small: true }),
          iconButton('gear', 'Rename', () => void this.rename(asset), { small: true }),
          iconButton('trash', 'Delete', () => void this.remove(asset), { small: true, danger: true }),
        ),
      );
      card.querySelector('.asset-thumb')?.addEventListener('click', () => this.preview(asset));
      grid.append(card);
    }
    this.root.append(grid);
  }

  private pickFile(kind: 'image' | 'audio' | 'all'): void {
    const input = h('input', { type: 'file', multiple: true, style: { display: 'none' } });
    if (kind === 'image') input.accept = 'image/*';
    else if (kind === 'audio') input.accept = 'audio/*';
    else input.accept = 'image/*,audio/*';
    input.addEventListener('change', () => {
      const files = Array.from(input.files ?? []);
      if (files.length) void this.importFiles(files);
    });
    input.click();
  }

  private async importFiles(files: File[]): Promise<void> {
    this.ctx.checkpoint();
    let imported = 0;
    for (const file of files) {
      const isImage = file.type.startsWith('image/');
      const isAudio = file.type.startsWith('audio/') || /\.(mp3|ogg|wav|m4a|flac)$/i.test(file.name);
      if (!isImage && !isAudio) continue;
      try {
        const dataUrl = await readAsDataUrl(file);
        const asset: Asset = {
          id: uid('asset'),
          name: file.name.replace(/\.[^.]+$/, ''),
          type: isImage ? 'image' : 'audio',
          dataUrl,
          createdAt: new Date().toISOString(),
        };
        if (isImage) {
          const dimensions = await imageSize(dataUrl);
          asset.width = dimensions.width;
          asset.height = dimensions.height;
        }
        this.ctx.project.assets.push(asset);
        imported++;
      } catch {
        // Skip unreadable files.
      }
    }
    if (imported > 0) {
      this.ctx.touch();
      this.mount();
      toast(`${imported} asset${imported === 1 ? '' : 's'} imported.`, 'success');
    } else {
      toast('No supported files were selected.', 'error');
    }
  }

  private preview(asset: Asset): void {
    const body = asset.type === 'image'
      ? h('div', { style: { textAlign: 'center' } },
        h('img', { src: asset.dataUrl, alt: asset.name, style: { maxWidth: '100%', maxHeight: '60vh', borderRadius: '8px', border: '1px solid var(--border)' } }),
      )
      : h('div', { class: 'form-stack' },
        h('audio', { src: asset.dataUrl, controls: true, style: { width: '100%' } }),
        h('p', { class: 'field-hint', text: 'Browser audio preview. Game music is synthesized by the runtime; use sound effects via Play Sound event commands.' }),
      );
    const modal = openModal({
      title: asset.name,
      subtitle: `${asset.type} · imported ${formatRelative(asset.createdAt)}`,
      body,
      wide: true,
      actions: [button('Close', { variant: 'ghost', onClick: () => modal.close() })],
    });
  }

  private async rename(asset: Asset): Promise<void> {
    const value = await promptDialog('Rename Asset', asset.name, { label: 'Asset name' });
    if (value === null) return;
    asset.name = value.trim() || asset.name;
    this.ctx.touch();
    this.mount();
  }

  private async remove(asset: Asset): Promise<void> {
    if (!(await confirmDialog(`Delete “${asset.name}”? References will fall back to generated art.`, {
      title: 'Delete Asset', confirmLabel: 'Delete', danger: true,
    }))) return;
    this.ctx.checkpoint();
    this.ctx.project.assets = this.ctx.project.assets.filter((entry) => entry.id !== asset.id);
    this.ctx.touch();
    this.mount();
  }
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

function imageSize(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => resolve({ width: 0, height: 0 });
    image.src = src;
  });
}
