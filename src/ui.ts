/* =========================================================================
   Small DOM helpers used across the editor and the game runtime.
   ========================================================================= */

type Child = Node | string | number | null | undefined | false;

export interface ElProps {
  class?: string;
  id?: string;
  text?: string;
  html?: string;
  title?: string;
  style?: Partial<CSSStyleDeclaration> | Record<string, string>;
  dataset?: Record<string, string>;
  on?: Partial<Record<keyof HTMLElementEventMap, (event: Event) => void>>;
  [key: string]: unknown;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElProps | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null) continue;
      if (key === 'class') el.className = String(value);
      else if (key === 'text') el.textContent = String(value);
      else if (key === 'html') el.innerHTML = String(value);
      else if (key === 'style') {
        if (typeof value === 'string') el.setAttribute('style', value);
        else Object.assign(el.style, value);
      } else if (key === 'dataset') {
        Object.assign(el.dataset, value as Record<string, string>);
      } else if (key === 'on') {
        for (const [event, handler] of Object.entries(value as Record<string, EventListener>)) {
          el.addEventListener(event, handler);
        }
      } else if (key in el && typeof value !== 'object') {
        (el as unknown as Record<string, unknown>)[key] = value;
      } else {
        el.setAttribute(key, String(value));
      }
    }
  }
  append(el, children);
  return el;
}

export function append(parent: HTMLElement, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    parent.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

export function clear(el: HTMLElement): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function qs<T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): T | null {
  return root.querySelector<T>(selector);
}

export function qsa<T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}

/* ---------------------------------- icons -------------------------------- */

const ICON_PATHS: Record<string, string> = {
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z"/><path d="M9 4v14M15 6v14"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12v7c0 1.7 3.6 3 8 3s8-1.3 8-3v-7"/>',
  events: '<path d="M13 2 3 14h7l-1 8 10-12h-7l1-8Z"/>',
  sword: '<path d="m14.5 3.5 6 6L9 21H3v-6L14.5 3.5Z"/><path d="m12 6 6 6M3 21l4-4"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.9l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.9-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.9.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.9 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1 1.7 1.7 0 0 0-.34-1.9l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.9.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.9-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.9v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1Z"/>',
  play: '<path d="M6 4v16l14-8L6 4Z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M7 3v6h9V3M7 21v-8h10v8"/>',
  undo: '<path d="M3 7v6h6"/><path d="M3 13a9 9 0 1 0 3-7.7L3 8"/>',
  redo: '<path d="M21 7v6h-6"/><path d="M21 13a9 9 0 1 1-3-7.7L21 8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  check: '<path d="m20 6-11 11-5-5"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
  brush: '<path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08"/><path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02Z"/>',
  rect: '<rect x="4" y="4" width="16" height="16" rx="1"/>',
  fill: '<path d="m19 11-8-8-8 8 8 8 8-8Z"/><path d="M2 11h20M12 3v16"/>',
  eraser: '<path d="m7 21-4-4 11-11 8 8-7 7H7Z"/><path d="m22 21-7-7"/>',
  pointer: '<path d="m3 3 7.5 18 2.5-7.5L20.5 11 3 3Z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a7 7 0 0 1 7-7h2a7 7 0 0 1 7 7v1"/>',
  star: '<path d="m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3-5.8 3 1.1-6.5L3.6 9.8l6.5-.9L12 3Z"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
  sparkles: '<path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"/><path d="M19 16v4M21 18h-4"/>',
};

export function icon(name: string, size = 18): SVGElement {
  const wrapper = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  wrapper.setAttribute('viewBox', '0 0 24 24');
  wrapper.setAttribute('width', String(size));
  wrapper.setAttribute('height', String(size));
  wrapper.setAttribute('fill', 'none');
  wrapper.setAttribute('stroke', 'currentColor');
  wrapper.setAttribute('stroke-width', '1.8');
  wrapper.setAttribute('stroke-linecap', 'round');
  wrapper.setAttribute('stroke-linejoin', 'round');
  wrapper.setAttribute('class', 'icon');
  wrapper.innerHTML = ICON_PATHS[name] ?? ICON_PATHS.star;
  return wrapper;
}

export function button(
  label: string,
  opts: {
    icon?: string;
    variant?: 'primary' | 'ghost' | 'danger' | 'subtle' | 'gold';
    small?: boolean;
    disabled?: boolean;
    title?: string;
    onClick?: (event: MouseEvent) => void;
  } = {},
): HTMLButtonElement {
  const el = h('button', {
    class: `btn ${opts.variant ? `btn-${opts.variant}` : ''} ${opts.small ? 'btn-sm' : ''}`.trim(),
    title: opts.title,
    disabled: opts.disabled,
    on: { click: (event) => opts.onClick?.(event as MouseEvent) },
  });
  if (opts.icon) el.append(icon(opts.icon, opts.small ? 14 : 16));
  el.append(h('span', { text: label }));
  return el;
}

export function iconButton(name: string, title: string, onClick: () => void, opts: { danger?: boolean; small?: boolean } = {}): HTMLButtonElement {
  const el = h('button', {
    class: `icon-btn ${opts.danger ? 'danger' : ''} ${opts.small ? 'small' : ''}`.trim(),
    title,
    on: { click: onClick },
  });
  el.append(icon(name, opts.small ? 14 : 17));
  return el;
}

/* -------------------------------- modal ---------------------------------- */

export interface ModalOptions {
  title: string;
  subtitle?: string;
  body: HTMLElement;
  wide?: boolean;
  tall?: boolean;
  actions?: HTMLElement[];
  onClose?: () => void;
  dismissible?: boolean;
}

export interface ModalHandle {
  root: HTMLElement;
  body: HTMLElement;
  close: () => void;
  setTitle: (title: string) => void;
}

export function openModal(options: ModalOptions): ModalHandle {
  const overlay = h('div', { class: 'modal-overlay' });
  const panel = h('div', { class: `modal ${options.wide ? 'modal-wide' : ''} ${options.tall ? 'modal-tall' : ''}`.trim() });
  const titleEl = h('div', { class: 'modal-title', text: options.title });
  const head = h('div', { class: 'modal-head' },
    h('div', null, titleEl, options.subtitle ? h('div', { class: 'modal-subtitle', text: options.subtitle }) : null),
    options.dismissible === false ? null : iconButton('close', 'Close', () => close()),
  );
  const body = h('div', { class: 'modal-body' });
  body.append(options.body);
  const foot = h('div', { class: 'modal-foot' });
  for (const action of options.actions ?? []) foot.append(action);
  panel.append(head, body);
  if (foot.childElementCount) panel.append(foot);
  overlay.append(panel);

  const close = (): void => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    options.onClose?.();
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && options.dismissible !== false) close();
  };
  overlay.onclick = (event) => {
    if (event.target === overlay && options.dismissible !== false) close();
  };
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  // focus first interactive element
  requestAnimationFrame(() => {
    const target = panel.querySelector<HTMLElement>('input, textarea, select, button.btn-primary');
    target?.focus();
  });
  return {
    root: overlay,
    body,
    close,
    setTitle: (title: string) => { titleEl.textContent = title; },
  };
}

export function confirmDialog(message: string, opts: { title?: string; confirmLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: boolean): void => {
      if (settled) return;
      settled = true;
      modal.close();
      resolve(value);
    };
    const modal = openModal({
      title: opts.title ?? 'Confirm',
      body: h('p', { class: 'modal-text', text: message }),
      actions: [
        button('Cancel', { variant: 'ghost', onClick: () => finish(false) }),
        button(opts.confirmLabel ?? 'Confirm', { variant: opts.danger ? 'danger' : 'primary', onClick: () => finish(true) }),
      ],
      onClose: () => { if (!settled) { settled = true; resolve(false); } },
    });
  });
}

export function promptDialog(title: string, value = '', opts: { label?: string; placeholder?: string; multiline?: boolean } = {}): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const input = opts.multiline
      ? h('textarea', { class: 'input', rows: 4, placeholder: opts.placeholder ?? '' })
      : h('input', { class: 'input', type: 'text', placeholder: opts.placeholder ?? '' });
    input.value = value;
    const finish = (result: string | null): void => {
      if (settled) return;
      settled = true;
      modal.close();
      resolve(result);
    };
    const submit = (): void => finish(input.value);
    input.addEventListener('keydown', (event) => {
      if ((event as KeyboardEvent).key === 'Enter' && !opts.multiline) { event.preventDefault(); submit(); }
    });
    const modal = openModal({
      title,
      body: h('div', { class: 'form-stack' }, opts.label ? h('label', { class: 'field-label', text: opts.label }) : null, input),
      actions: [
        button('Cancel', { variant: 'ghost', onClick: () => finish(null) }),
        button('OK', { variant: 'primary', onClick: submit }),
      ],
      onClose: () => { if (!settled) { settled = true; resolve(null); } },
    });
  });
}

/* --------------------------------- toast --------------------------------- */

export function toast(message: string, kind: 'info' | 'success' | 'error' = 'info', duration = 2600): void {
  let host = qs('.toast-host');
  if (!host) {
    host = h('div', { class: 'toast-host' });
    document.body.append(host);
  }
  const el = h('div', { class: `toast ${kind}` },
    h('span', { class: 'toast-icon' }, icon(kind === 'success' ? 'check' : kind === 'error' ? 'close' : 'sparkles', 15)),
    h('span', { text: message }),
  );
  host.append(el);
  requestAnimationFrame(() => el.classList.add('visible'));
  setTimeout(() => {
    el.classList.remove('visible');
    setTimeout(() => el.remove(), 220);
  }, duration);
}

/* --------------------------------- forms --------------------------------- */

export function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return h('label', { class: 'field' },
    h('span', { class: 'field-label', text: label }),
    control,
    hint ? h('span', { class: 'field-hint', text: hint }) : null,
  );
}

export function textInput(value: string, opts: { placeholder?: string; onInput?: (value: string) => void; type?: string; min?: number; max?: number; step?: number } = {}): HTMLInputElement {
  const input = h('input', {
    class: 'input',
    type: opts.type ?? 'text',
    placeholder: opts.placeholder ?? '',
    min: opts.min,
    max: opts.max,
    step: opts.step,
  });
  input.value = value;
  if (opts.onInput) input.addEventListener('input', () => opts.onInput!(input.value));
  return input;
}

export function textArea(value: string, opts: { rows?: number; placeholder?: string; onInput?: (value: string) => void } = {}): HTMLTextAreaElement {
  const input = h('textarea', { class: 'input', rows: opts.rows ?? 3, placeholder: opts.placeholder ?? '' });
  input.value = value;
  if (opts.onInput) input.addEventListener('input', () => opts.onInput!(input.value));
  return input;
}

export function numberInput(value: number, opts: { min?: number; max?: number; step?: number; onInput?: (value: number) => void } = {}): HTMLInputElement {
  const input = h('input', { class: 'input', type: 'number', min: opts.min, max: opts.max, step: opts.step ?? 1 });
  input.value = String(value);
  if (opts.onInput) {
    input.addEventListener('input', () => {
      const parsed = Number(input.value);
      opts.onInput!(Number.isFinite(parsed) ? parsed : 0);
    });
  }
  return input;
}

export function selectInput<T extends string | number>(
  value: T,
  options: { value: T; label: string }[],
  onChange?: (value: T) => void,
): HTMLSelectElement {
  const select = h('select', { class: 'input' });
  for (const option of options) {
    const opt = h('option', { value: String(option.value), text: option.label });
    select.append(opt);
  }
  select.value = String(value);
  if (onChange) {
    select.addEventListener('change', () => {
      const raw = select.value;
      const match = options.find((o) => String(o.value) === raw);
      onChange((match ? match.value : raw) as T);
    });
  }
  return select;
}

export function checkbox(value: boolean, onChange: (value: boolean) => void, label?: string): HTMLElement {
  const input = h('input', { type: 'checkbox', class: 'checkbox' });
  input.checked = value;
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: 'check-row' }, input, label ? h('span', { text: label }) : null);
}

export function slider(value: number, min: number, max: number, step: number, onChange: (value: number) => void): HTMLInputElement {
  const input = h('input', { class: 'slider', type: 'range', min, max, step });
  input.value = String(value);
  input.addEventListener('input', () => onChange(Number(input.value)));
  return input;
}

export function section(title: string, ...children: Child[]): HTMLElement {
  return h('section', { class: 'card' },
    h('h3', { class: 'card-title', text: title }),
    h('div', { class: 'card-body' }, ...children),
  );
}

export function emptyState(title: string, text: string, action?: HTMLElement): HTMLElement {
  return h('div', { class: 'empty-state' },
    h('div', { class: 'empty-icon' }, icon('sparkles', 34)),
    h('h3', { text: title }),
    h('p', { text }),
    action ?? null,
  );
}

export function tabs<T extends string>(
  items: { id: T; label: string; icon?: string }[],
  active: T,
  onChange: (id: T) => void,
): HTMLElement {
  const bar = h('div', { class: 'tabs' });
  for (const item of items) {
    const el = h('button', {
      class: `tab ${item.id === active ? 'active' : ''}`,
      on: { click: () => onChange(item.id) },
    });
    if (item.icon) el.append(icon(item.icon, 15));
    el.append(h('span', { text: item.label }));
    bar.append(el);
  }
  return bar;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatRelative(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '';
  const diff = Date.now() - then;
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} hr ago`;
  if (diff < 604_800_000) return `${Math.floor(diff / 86_400_000)} days ago`;
  return new Date(iso).toLocaleDateString();
}
