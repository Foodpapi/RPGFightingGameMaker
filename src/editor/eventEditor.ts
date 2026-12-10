/* =========================================================================
   Event editor modal: pages, conditions, graphics, movement and commands.
   ========================================================================= */

import { BUILTIN_CHARACTERS } from '../data/art';
import { Command, EventPage, GameMap, MapEvent, PageConditions } from '../data/types';
import { deepClone } from '../util';
import {
  button, checkbox, confirmDialog, field, h, iconButton, numberInput,
  openModal, selectInput, slider, textInput, toast,
} from '../ui';
import { EditorContext } from './context';
import { CommandList, conditionSummary, CommandServices, routeEditor } from './commandForms';

const emptyPage = (): EventPage => ({
  conditions: {},
  graphic: { type: 'none', index: 0, direction: 2, pattern: 0, opacity: 255 },
  trigger: 'action',
  priority: 'same',
  movement: { type: 'fixed', speed: 3, frequency: 3, route: [], repeat: false, skippable: false, wait: false },
  flags: { through: false, directionFix: false, walkAnime: true, stepAnime: false, alwaysOnTop: false },
  commands: [],
});

export class EventEditorModal {
  private ctx: EditorContext;
  private map: GameMap;
  private event: MapEvent;
  private onChange: () => void;
  private pageIndex = 0;
  private modal: ReturnType<typeof openModal> | null = null;
  private services: CommandServices;
  private bodyHost = h('div');

  constructor(ctx: EditorContext, map: GameMap, event: MapEvent, onChange: () => void) {
    this.ctx = ctx;
    this.map = map;
    this.event = event;
    this.onChange = onChange;
    this.services = {
      ctx,
      onChange: () => {
        this.ctx.touch();
        this.onChange();
      },
    };
    if (event.pages.length === 0) event.pages.push(emptyPage());
    this.open();
  }

  private open(): void {
    this.modal = openModal({
      title: `Event: ${this.event.name}`,
      subtitle: `Map: ${this.map.name} · tile (${this.event.x}, ${this.event.y})`,
      body: this.bodyHost,
      wide: true,
      tall: true,
      actions: [
        button('Done', { variant: 'primary', onClick: () => this.modal?.close() }),
      ],
    });
    this.render();
  }

  private get page(): EventPage {
    return this.event.pages[Math.min(this.pageIndex, this.event.pages.length - 1)];
  }

  private touch(): void {
    this.ctx.touch();
    this.onChange();
  }

  private render(): void {
    this.pageIndex = Math.max(0, Math.min(this.pageIndex, this.event.pages.length - 1));
    this.bodyHost.replaceChildren();
    const page = this.page;

    const pageSelector = h('div', { class: 'page-selector' });
    this.event.pages.forEach((candidate, index) => {
      const conditionText = pageConditionLabel(candidate.conditions, this.ctx);
      pageSelector.append(h('button', {
        class: `page-pill ${index === this.pageIndex ? 'active' : ''}`,
        title: conditionText || 'Always active',
        on: {
          click: () => {
            this.pageIndex = index;
            this.render();
          },
        },
      }, h('span', { text: `Page ${index + 1}` })));
    });
    pageSelector.append(
      h('div', { style: { flex: '1' } }),
      iconButton('plus', 'New page', () => {
        this.ctx.checkpoint();
        this.event.pages.push({ ...emptyPage(), graphic: deepClone(page.graphic) });
        this.pageIndex = this.event.pages.length - 1;
        this.touch();
        this.render();
      }, { small: true }),
      iconButton('save', 'Duplicate page', () => {
        this.ctx.checkpoint();
        this.event.pages.push(deepClone(page));
        this.pageIndex = this.event.pages.length - 1;
        this.touch();
        this.render();
      }, { small: true }),
      iconButton('trash', 'Delete page', () => {
        void (async () => {
          if (this.event.pages.length <= 1) { toast('An event needs at least one page.', 'error'); return; }
          if (!(await confirmDialog('Delete this page?', { title: 'Delete Page', confirmLabel: 'Delete', danger: true }))) return;
          this.ctx.checkpoint();
          this.event.pages.splice(this.pageIndex, 1);
          this.pageIndex = Math.max(0, this.pageIndex - 1);
          this.touch();
          this.render();
        })();
      }, { small: true, danger: true }),
    );

    const settings = h('div', { class: 'event-settings' });
    const commands = h('div', { class: 'event-commands' });

    /* ------------------------------ settings ------------------------------ */
    const nameInput = textInput(this.event.name, {
      onInput: (value) => {
        this.event.name = value;
        this.touch();
      },
    });
    const xInput = numberInput(this.event.x, {
      min: 0, max: this.map.width - 1,
      onInput: (value) => {
        this.event.x = Math.max(0, Math.min(this.map.width - 1, Math.round(value)));
        this.onChange();
      },
    });
    const yInput = numberInput(this.event.y, {
      min: 0, max: this.map.height - 1,
      onInput: (value) => {
        this.event.y = Math.max(0, Math.min(this.map.height - 1, Math.round(value)));
        this.onChange();
      },
    });

    const trigger = selectInput(page.trigger, [
      { value: 'action', label: 'Action Button' },
      { value: 'touch', label: 'Player Touch' },
      { value: 'autorun', label: 'Autorun' },
      { value: 'parallel', label: 'Parallel' },
    ], (value) => {
      page.trigger = value;
      this.touch();
    });
    const priority = selectInput(page.priority, [
      { value: 'below', label: 'Below characters' },
      { value: 'same', label: 'Same as characters' },
      { value: 'above', label: 'Above characters' },
    ], (value) => {
      page.priority = value;
      this.touch();
    });

    settings.append(
      h('div', { class: 'settings-group' },
        h('div', { class: 'settings-group-title' }, 'Event'),
        field('Name', nameInput),
        h('div', { class: 'form-grid' }, field('Tile X', xInput), field('Tile Y', yInput)),
        h('div', { class: 'form-grid' }, field('Trigger', trigger), field('Priority', priority)),
      ),
      this.graphicGroup(page),
      this.conditionsGroup(page),
      this.movementGroup(page),
      this.flagsGroup(page),
    );

    /* ------------------------------ commands ------------------------------ */
    const cmdHost = h('div');
    const list = new CommandList(
      this.services,
      page.commands,
      () => {
        list.render(cmdHost);
        this.touch();
      },
    );
    list.render(cmdHost);
    commands.append(
      h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginBottom: '8px' } },
        h('div', null,
          h('div', { style: { fontSize: '13px', fontWeight: '700' }, text: 'Commands' }),
          h('div', { style: { fontSize: '11px', color: 'var(--muted-2)' }, text: pageConditionLabel(page.conditions, this.ctx) || 'This page is always active.' }),
        ),
        iconButton('trash', 'Delete event', () => {
          void (async () => {
            if (!(await confirmDialog(`Delete event “${this.event.name}”?`, { title: 'Delete Event', confirmLabel: 'Delete', danger: true }))) return;
            this.ctx.checkpoint();
            this.map.events = this.map.events.filter((e) => e.id !== this.event.id);
            this.touch();
            this.modal?.close();
          })();
        }, { danger: true }),
      ),
      cmdHost,
    );

    this.bodyHost.append(
      pageSelector,
      h('div', { class: 'event-page-layout' }, settings, commands),
    );
  }

  /* ------------------------------ sub-forms ------------------------------ */

  private graphicGroup(page: EventPage): HTMLElement {
    const host = h('div', { class: 'settings-group' });
    const type = selectInput(page.graphic.type, [
      { value: 'none', label: 'No graphic' },
      { value: 'character', label: 'Walking character' },
      { value: 'tile', label: 'Tile' },
      { value: 'asset', label: 'Image asset' },
      { value: 'fighter', label: 'Fighter portrait' },
    ], (value) => {
      page.graphic.type = value;
      if (value === 'character' && !page.graphic.characterId) page.graphic.characterId = 'villager';
      if (value === 'fighter' && !page.graphic.fighterId) page.graphic.fighterId = this.ctx.project.fighters[0]?.id;
      if (value === 'asset' && !page.graphic.assetId) page.graphic.assetId = this.ctx.project.assets.find((a) => a.type === 'image')?.id;
      this.ctx.touch();
      this.onChange();
      this.render();
    });
    host.append(h('div', { class: 'settings-group-title' }, 'Graphic'), field('Type', type));
    if (page.graphic.type === 'character') {
      const character = selectInput(page.graphic.characterId ?? 'villager', BUILTIN_CHARACTERS.map((c) => ({ value: c.id, label: c.name })), (value) => {
        page.graphic.characterId = value;
        this.ctx.touch();
        this.onChange();
      });
      const direction = selectInput(page.graphic.direction, [
        { value: 2, label: 'Down' }, { value: 4, label: 'Left' }, { value: 6, label: 'Right' }, { value: 8, label: 'Up' },
      ], (value) => { page.graphic.direction = value; this.ctx.touch(); this.onChange(); });
      const pattern = selectInput(page.graphic.pattern, [
        { value: 0, label: 'Standing' }, { value: 1, label: 'Step left' }, { value: 2, label: 'Step right' },
      ], (value) => { page.graphic.pattern = value; this.ctx.touch(); this.onChange(); });
      host.append(h('div', { class: 'form-grid' }, field('Character', character), field('Direction', direction)), field('Pattern', pattern));
    } else if (page.graphic.type === 'tile') {
      const tile = numberInput(page.graphic.tileId ?? 0, { min: 0, max: 63, onInput: (value) => { page.graphic.tileId = value; this.ctx.touch(); this.onChange(); } });
      host.append(field('Tile Index', tile));
    } else if (page.graphic.type === 'asset') {
      const asset = selectInput(page.graphic.assetId ?? '', this.ctx.project.assets.filter((a) => a.type === 'image').map((a) => ({ value: a.id, label: a.name })), (value) => {
        page.graphic.assetId = value;
        this.ctx.touch();
        this.onChange();
      });
      host.append(field('Image', asset));
    } else if (page.graphic.type === 'fighter') {
      const fighter = selectInput(page.graphic.fighterId ?? '', this.ctx.project.fighters.map((f) => ({ value: f.id, label: f.displayName })), (value) => {
        page.graphic.fighterId = value;
        this.ctx.touch();
        this.onChange();
      });
      host.append(field('Fighter', fighter));
    }
    if (page.graphic.type !== 'none') {
      const opacity = slider(page.graphic.opacity, 0, 255, 1, (value) => { page.graphic.opacity = value; this.ctx.touch(); this.onChange(); });
      host.append(field('Opacity', opacity));
    }
    return host;
  }

  private conditionsGroup(page: EventPage): HTMLElement {
    const host = h('div', { class: 'settings-group' });
    const body = h('div', { class: 'form-stack' });
    const render = (): void => {
      const c = page.conditions;
      body.replaceChildren();
      const switchRow = (key: 'switch1' | 'switch2', label: string): HTMLElement => {
        const enabled = checkbox(Boolean(c[key]), (checked) => {
          if (checked) c[key] = { id: this.ctx.project.switches[0]?.id ?? 1, value: true };
          else delete c[key];
          this.ctx.touch();
          render();
        }, label);
        const row = h('div', null, enabled);
        if (c[key]) {
          const id = selectInput(c[key]!.id, this.ctx.project.switches.map((s) => ({ value: s.id, label: `#${s.id} ${s.name}` })), (value) => { c[key]!.id = value; });
          const value = selectInput(c[key]!.value ? 'on' : 'off', [{ value: 'on', label: 'ON' }, { value: 'off', label: 'OFF' }], (v) => { c[key]!.value = v === 'on'; });
          row.append(h('div', { class: 'form-grid', style: { marginTop: '5px' } }, id, value));
        }
        return row;
      };
      body.append(switchRow('switch1', 'Switch 1'), switchRow('switch2', 'Switch 2'));
      const varEnabled = checkbox(Boolean(c.variable), (checked) => {
        if (checked) c.variable = { id: this.ctx.project.variables[0]?.id ?? 1, op: '>=', value: 1 };
        else delete c.variable;
        this.ctx.touch();
        render();
      }, 'Variable');
      const varRow = h('div', null, varEnabled);
      if (c.variable) {
        const id = selectInput(c.variable.id, this.ctx.project.variables.map((v) => ({ value: v.id, label: `#${v.id} ${v.name}` })), (value) => { c.variable!.id = value; });
        const opValues = ['==', '>=', '<=', '>', '<', '!='] as const;
        const op = selectInput(c.variable.op, opValues.map((value) => ({ value, label: value })), (value) => { c.variable!.op = value; });
        const value = numberInput(c.variable.value, { onInput: (v) => { c.variable!.value = v; } });
        varRow.append(h('div', { class: 'form-grid', style: { marginTop: '5px' } }, id, h('div', { class: 'inline-row' }, op, value)));
      }
      body.append(varRow);
      const self = selectInput(c.selfSwitch ?? '', [
        { value: '', label: 'None' }, { value: 'A', label: 'Self Switch A' }, { value: 'B', label: 'Self Switch B' },
        { value: 'C', label: 'Self Switch C' }, { value: 'D', label: 'Self Switch D' },
      ], (value) => {
        if (!value) delete c.selfSwitch;
        else c.selfSwitch = value as 'A' | 'B' | 'C' | 'D';
        this.ctx.touch();
      });
      body.append(field('Self Switch', self));
      const itemEnabled = checkbox(Boolean(c.item), (checked) => {
        if (checked) c.item = { id: this.ctx.project.items[0]?.id ?? 1, has: true };
        else delete c.item;
        this.ctx.touch();
        render();
      }, 'Item');
      const itemRow = h('div', null, itemEnabled);
      if (c.item) {
        const id = selectInput(c.item.id, this.ctx.project.items.map((i) => ({ value: i.id, label: i.name })), (value) => { c.item!.id = value; });
        const has = selectInput(c.item.has ? 'yes' : 'no', [{ value: 'yes', label: 'Possessed' }, { value: 'no', label: 'Not possessed' }], (v) => { c.item!.has = v === 'yes'; });
        itemRow.append(h('div', { class: 'form-grid', style: { marginTop: '5px' } }, id, has));
      }
      body.append(itemRow);
      const actorEnabled = checkbox(Boolean(c.actor), (checked) => {
        if (checked) c.actor = { id: this.ctx.project.actors[0]?.id ?? 1, inParty: true };
        else delete c.actor;
        this.ctx.touch();
        render();
      }, 'Actor');
      const actorRow = h('div', null, actorEnabled);
      if (c.actor) {
        const id = selectInput(c.actor.id, this.ctx.project.actors.map((a) => ({ value: a.id, label: a.name })), (value) => { c.actor!.id = value; });
        const inParty = selectInput(c.actor.inParty ? 'in' : 'out', [{ value: 'in', label: 'In party' }, { value: 'out', label: 'Not in party' }], (v) => { c.actor!.inParty = v === 'in'; });
        actorRow.append(h('div', { class: 'form-grid', style: { marginTop: '5px' } }, id, inParty));
      }
      body.append(actorRow);
    };
    render();
    host.append(h('div', { class: 'settings-group-title' }, 'Page Conditions'), body);
    return host;
  }

  private movementGroup(page: EventPage): HTMLElement {
    const host = h('div', { class: 'settings-group' });
    const body = h('div', { class: 'form-stack' });
    const render = (): void => {
      body.replaceChildren();
      const movement = page.movement;
      const type = selectInput(movement.type, [
        { value: 'fixed', label: 'Fixed' }, { value: 'random', label: 'Random wander' }, { value: 'route', label: 'Custom route' },
      ], (value) => {
        movement.type = value;
        this.ctx.touch();
        render();
      });
      const speed = numberInput(movement.speed, { min: 1, max: 6, onInput: (value) => { movement.speed = value; } });
      const frequency = numberInput(movement.frequency, { min: 1, max: 6, onInput: (value) => { movement.frequency = value; } });
      body.append(field('Movement Type', type), h('div', { class: 'form-grid' }, field('Speed', speed), field('Frequency', frequency)));
      if (movement.type === 'route') {
        const route = routeEditor(movement.route);
        body.append(field('Route', route));
        body.append(h('div', { class: 'inline-row' },
          checkbox(movement.repeat, (value) => { movement.repeat = value; }, 'Repeat'),
          checkbox(movement.skippable, (value) => { movement.skippable = value; }, 'Skip if blocked'),
          checkbox(movement.wait, (value) => { movement.wait = value; }, 'Wait for finish'),
        ));
      }
    };
    render();
    host.append(h('div', { class: 'settings-group-title' }, 'Autonomous Movement'), body);
    return host;
  }

  private flagsGroup(page: EventPage): HTMLElement {
    const host = h('div', { class: 'settings-group' });
    const body = h('div', { class: 'form-stack' });
    const flags = page.flags;
    body.append(
      checkbox(flags.through, (value) => { flags.through = value; this.ctx.touch(); }, 'Through (ignore collisions)'),
      checkbox(flags.directionFix, (value) => { flags.directionFix = value; this.ctx.touch(); }, 'Direction fix'),
      checkbox(flags.walkAnime, (value) => { flags.walkAnime = value; this.ctx.touch(); }, 'Walking animation'),
      checkbox(flags.stepAnime, (value) => { flags.stepAnime = value; this.ctx.touch(); }, 'Stepping animation'),
      checkbox(flags.alwaysOnTop, (value) => { flags.alwaysOnTop = value; this.ctx.touch(); }, 'Always on top'),
    );
    host.append(h('div', { class: 'settings-group-title' }, 'Options'), body);
    return host;
  }
}

function pageConditionLabel(conditions: PageConditions, ctx: EditorContext): string {
  if (conditions.switch1) return conditionSummary({ kind: 'switch', id: conditions.switch1.id, value: conditions.switch1.value }, ctx);
  if (conditions.switch2) return conditionSummary({ kind: 'switch', id: conditions.switch2.id, value: conditions.switch2.value }, ctx);
  if (conditions.variable) return conditionSummary({ kind: 'variable', id: conditions.variable.id, op: conditions.variable.op, operand: 'constant', value: conditions.variable.value }, ctx);
  if (conditions.selfSwitch) return conditionSummary({ kind: 'selfSwitch', letter: conditions.selfSwitch, value: true }, ctx);
  if (conditions.item) return `Has item`;
  if (conditions.actor) return `Actor condition`;
  return '';
}

export type { Command };
