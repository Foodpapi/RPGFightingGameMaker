/* =========================================================================
   Common events: shared command lists triggered by switches, autorun or
   parallel processes.
   ========================================================================= */

import { CommonEvent } from '../data/types';
import { nextId } from '../util';
import {
  button, confirmDialog, emptyState, field, h, iconButton,
  selectInput, textInput,
} from '../ui';
import { EditorContext } from './context';
import { CommandList, CommandServices } from './commandForms';

export class CommonEventsView {
  private root: HTMLElement;
  private ctx: EditorContext;
  private selectedId: number | null = null;
  private listHost: HTMLElement | null = null;
  private detailHost: HTMLElement | null = null;
  private services: CommandServices;

  constructor(root: HTMLElement, ctx: EditorContext) {
    this.root = root;
    this.ctx = ctx;
    this.services = {
      ctx,
      onChange: () => this.ctx.touch(),
    };
    this.selectedId = ctx.project.commonEvents[0]?.id ?? null;
    this.mount();
  }

  mount(): void {
    this.root.replaceChildren();
    this.root.append(
      h('div', { class: 'page-head' },
        h('div', null,
          h('h1', { class: 'page-title', text: 'Common Events' }),
          h('p', { class: 'page-sub', text: 'Reusable command lists for cutscenes, tutorials and background logic. Call them from any event or run them from a switch.' }),
        ),
        h('div', { class: 'page-toolbar' },
          button('New Common Event', { icon: 'plus', variant: 'primary', onClick: () => this.addEvent() }),
        ),
      ),
    );
    const layout = h('div', { class: 'common-layout' });
    const listPanel = h('div', { class: 'common-list-panel' },
      h('div', { class: 'map-panel-head' }, h('span', { text: 'Common Events' })),
    );
    this.listHost = h('div', { class: 'common-list' });
    listPanel.append(this.listHost);
    this.detailHost = h('div', { class: 'common-detail' });
    layout.append(listPanel, this.detailHost);
    this.root.append(layout);
    this.renderList();
    this.renderDetail();
  }

  private get events(): CommonEvent[] {
    return this.ctx.project.commonEvents;
  }

  private get selected(): CommonEvent | undefined {
    return this.events.find((event) => event.id === this.selectedId);
  }

  private addEvent(): void {
    this.ctx.checkpoint();
    const id = nextId(this.events);
    const event: CommonEvent = { id, name: `Common Event ${id}`, trigger: 'none', switchId: 0, commands: [] };
    this.events.push(event);
    this.selectedId = id;
    this.ctx.touch();
    this.renderList();
    this.renderDetail();
  }

  private async deleteEvent(event: CommonEvent): Promise<void> {
    if (!(await confirmDialog(`Delete “${event.name}”?`, { title: 'Delete Common Event', confirmLabel: 'Delete', danger: true }))) return;
    this.ctx.checkpoint();
    this.ctx.project.commonEvents = this.events.filter((entry) => entry.id !== event.id);
    this.selectedId = this.events[0]?.id ?? null;
    this.ctx.touch();
    this.renderList();
    this.renderDetail();
  }

  private renderList(): void {
    if (!this.listHost) return;
    this.listHost.replaceChildren();
    if (this.events.length === 0) {
      this.listHost.append(emptyState('No common events', 'Create one to share logic between maps.', button('New Event', { icon: 'plus', small: true, onClick: () => this.addEvent() })));
      return;
    }
    for (const event of this.events) {
      this.listHost.append(h('div', {
        class: `common-row ${event.id === this.selectedId ? 'active' : ''}`,
        on: {
          click: () => {
            this.selectedId = event.id;
            this.renderList();
            this.renderDetail();
          },
        },
      },
        h('div', { class: 'event-dot', text: String(event.id) }),
        h('div', { class: 'common-row-meta' },
          h('div', { class: 'common-row-name', text: event.name }),
          h('div', { class: 'common-row-sub', text: `${event.trigger === 'none' ? 'Called manually' : event.trigger} · ${event.commands.length} commands` }),
        ),
        h('span', { class: `badge ${event.trigger === 'parallel' ? 'blue' : event.trigger === 'autorun' ? 'purple' : ''}`, text: event.trigger }),
      ));
    }
  }

  private renderDetail(): void {
    if (!this.detailHost) return;
    this.detailHost.replaceChildren();
    const event = this.selected;
    if (!event) {
      this.detailHost.append(h('div', { class: 'empty-state' },
        h('div', { class: 'empty-icon' }, h('span', null, '⚡')),
        h('h3', { text: 'Select a common event' }),
        h('p', { text: 'Common events can be called by name from event commands.' }),
      ));
      return;
    }
    const nameInput = textInput(event.name, {
      onInput: (value) => {
        event.name = value;
        this.ctx.touch();
        this.renderList();
      },
    });
    const trigger = selectInput(event.trigger, [
      { value: 'none', label: 'Call only' },
      { value: 'autorun', label: 'Autorun while switch is ON' },
      { value: 'parallel', label: 'Parallel while switch is ON' },
    ], (value) => {
      event.trigger = value;
      this.ctx.touch();
      this.renderList();
      this.renderDetail();
    });
    const switchSelect = selectInput(event.switchId, [
      { value: 0, label: 'No switch' },
      ...this.ctx.project.switches.map((s) => ({ value: s.id, label: `${s.name}` })),
    ], (value) => { event.switchId = value; this.ctx.touch(); });

    const head = h('div', { class: 'common-detail-head' },
      h('div', null,
        h('h2', { text: event.name }),
        h('p', { text: 'A shared command list. Use Call Common Event inside another event to run it.' }),
      ),
      h('div', { class: 'inline-row' },
        iconButton('trash', 'Delete', () => void this.deleteEvent(event), { danger: true }),
      ),
    );
    const settings = h('div', { class: 'settings-group', style: { marginBottom: '16px' } },
      h('div', { class: 'settings-group-title' }, 'Settings'),
      h('div', { class: 'form-grid' }, field('Name', nameInput), field('Trigger', trigger)),
      event.trigger !== 'none' ? field('Trigger Switch', switchSelect) : null,
    );
    const commandsHost = h('div');
    const commands = new CommandList(this.services, event.commands, () => {
      commands.render(commandsHost);
      this.ctx.touch();
      this.renderList();
    });
    commands.render(commandsHost);
    this.detailHost.append(head, settings, commandsHost);
  }

  destroy(): void {
    this.listHost = null;
    this.detailHost = null;
  }
}

export type { CommonEvent };
