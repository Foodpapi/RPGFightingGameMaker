/* =========================================================================
   Event command palette and per-command edit forms.
   Commands are a nested AST; every form returns a fresh command object.
   ========================================================================= */

import {
  Command, Condition, MoveCommand,
} from '../data/types';
import {
  button, checkbox, confirmDialog, field, h, icon, iconButton, numberInput,
  openModal, selectInput, textArea, textInput, toast,
} from '../ui';
import { EditorContext } from './context';

export interface CommandServices {
  ctx: EditorContext;
  onChange(): void;
}

/* ------------------------------ defaults --------------------------------- */

export const COMMAND_GROUPS: { name: string; items: { type: Command['type']; label: string; icon: string }[] }[] = [
  {
    name: 'Messages',
    items: [
      { type: 'text', label: 'Show Text', icon: 'events' },
      { type: 'choices', label: 'Show Choices', icon: 'events' },
      { type: 'comment', label: 'Comment', icon: 'events' },
    ],
  },
  {
    name: 'Flow',
    items: [
      { type: 'conditional', label: 'Conditional Branch', icon: 'events' },
      { type: 'loop', label: 'Loop', icon: 'events' },
      { type: 'break', label: 'Break Loop', icon: 'events' },
      { type: 'label', label: 'Label', icon: 'events' },
      { type: 'jump', label: 'Jump to Label', icon: 'events' },
      { type: 'callCommon', label: 'Call Common Event', icon: 'events' },
      { type: 'wait', label: 'Wait', icon: 'clock' },
      { type: 'waitForInput', label: 'Wait for Input', icon: 'clock' },
    ],
  },
  {
    name: 'Switches & Variables',
    items: [
      { type: 'switch', label: 'Control Switch', icon: 'sparkles' },
      { type: 'variable', label: 'Control Variable', icon: 'sparkles' },
      { type: 'selfSwitch', label: 'Control Self Switch', icon: 'sparkles' },
    ],
  },
  {
    name: 'Party & Items',
    items: [
      { type: 'changeGold', label: 'Change Gold', icon: 'database' },
      { type: 'changeItem', label: 'Change Items', icon: 'database' },
      { type: 'partyMember', label: 'Change Party', icon: 'user' },
      { type: 'changeActorStat', label: 'Change Actor', icon: 'user' },
      { type: 'recoverAll', label: 'Recover All', icon: 'user' },
      { type: 'changeState', label: 'Change State', icon: 'user' },
      { type: 'shop', label: 'Open Shop', icon: 'database' },
    ],
  },
  {
    name: 'Movement',
    items: [
      { type: 'transfer', label: 'Transfer Player', icon: 'map' },
      { type: 'moveRoute', label: 'Set Move Route', icon: 'map' },
      { type: 'eraseEvent', label: 'Erase Event', icon: 'map' },
    ],
  },
  {
    name: 'Battle',
    items: [{ type: 'battle', label: 'Fight Battle', icon: 'sword' }],
  },
  {
    name: 'Presentation',
    items: [
      { type: 'playBgm', label: 'Play BGM', icon: 'music' },
      { type: 'playSe', label: 'Play Sound', icon: 'music' },
      { type: 'stopBgm', label: 'Stop BGM', icon: 'music' },
      { type: 'showPicture', label: 'Show Picture', icon: 'image' },
      { type: 'erasePicture', label: 'Erase Picture', icon: 'image' },
      { type: 'flashScreen', label: 'Flash Screen', icon: 'sparkles' },
      { type: 'shakeScreen', label: 'Shake Screen', icon: 'sparkles' },
    ],
  },
  {
    name: 'System',
    items: [
      { type: 'openMenu', label: 'Open Menu', icon: 'gear' },
      { type: 'saveScreen', label: 'Open Save Screen', icon: 'save' },
      { type: 'gameOver', label: 'Game Over', icon: 'stop' },
      { type: 'script', label: 'Script', icon: 'gear' },
    ],
  },
];

export function defaultCommand(type: Command['type']): Command {
  switch (type) {
    case 'text':
      return { type: 'text', text: '', speaker: '', position: 'bottom', windowStyle: 'normal' };
    case 'choices':
      return { type: 'choices', prompt: '', cancelOption: 1, options: [{ text: 'Yes', commands: [] }, { text: 'No', commands: [] }] };
    case 'conditional':
      return { type: 'conditional', condition: { kind: 'switch', id: 1, value: true }, then: [], else: [] };
    case 'switch':
      return { type: 'switch', id: 1, value: true };
    case 'variable':
      return { type: 'variable', id: 1, operation: 'set', operandKind: 'constant', value: 0 };
    case 'selfSwitch':
      return { type: 'selfSwitch', letter: 'A', value: true };
    case 'transfer':
      return { type: 'transfer', mapId: 1, x: 0, y: 0, direction: 2, fade: true };
    case 'moveRoute':
      return { type: 'moveRoute', eventId: 0, route: [], wait: true };
    case 'wait':
      return { type: 'wait', frames: 60 };
    case 'playBgm':
      return { type: 'playBgm', name: '', volume: 80, loop: true };
    case 'playSe':
      return { type: 'playSe', name: '', volume: 80 };
    case 'stopBgm':
      return { type: 'stopBgm' };
    case 'battle':
      return { type: 'battle', troopId: 1, canEscape: true, canLose: false, victory: [], defeat: [], escape: [] };
    case 'shop':
      return { type: 'shop', purchaseOnly: false, goods: [] };
    case 'changeGold':
      return { type: 'changeGold', operation: 'add', amount: 100 };
    case 'partyMember':
      return { type: 'partyMember', actorId: 1, operation: 'add' };
    case 'changeItem':
      return { type: 'changeItem', kind: 'item', id: 1, operation: 'add', amount: 1 };
    case 'changeActorStat':
      return { type: 'changeActorStat', actorId: 1, stat: 'hp', operation: 'add', amount: 100 };
    case 'recoverAll':
      return { type: 'recoverAll', actorId: 1 };
    case 'changeState':
      return { type: 'changeState', actorId: 1, stateId: 1, operation: 'add' };
    case 'comment':
      return { type: 'comment', text: '' };
    case 'loop':
      return { type: 'loop', commands: [] };
    case 'break':
      return { type: 'break' };
    case 'label':
      return { type: 'label', name: 'Label' };
    case 'jump':
      return { type: 'jump', name: 'Label' };
    case 'callCommon':
      return { type: 'callCommon', id: 1 };
    case 'showPicture':
      return { type: 'showPicture', pictureId: 1, assetId: '', x: 480, y: 270, scale: 1, opacity: 1 };
    case 'erasePicture':
      return { type: 'erasePicture', pictureId: 1 };
    case 'flashScreen':
      return { type: 'flashScreen', color: 'white', duration: 40 };
    case 'shakeScreen':
      return { type: 'shakeScreen', power: 5, duration: 30 };
    case 'openMenu':
      return { type: 'openMenu' };
    case 'saveScreen':
      return { type: 'saveScreen' };
    case 'gameOver':
      return { type: 'gameOver' };
    case 'eraseEvent':
      return { type: 'eraseEvent' };
    case 'waitForInput':
      return { type: 'waitForInput', key: 'confirm' };
    case 'script':
      return { type: 'script', code: '' };
  }
}

/* ------------------------------- summaries ------------------------------- */

export function commandSummary(command: Command, ctx: EditorContext): string {
  const mapName = (id: number): string => ctx.project.maps.find((m) => m.id === id)?.name ?? `Map ${id}`;
  const troopName = (id: number): string => ctx.project.troops.find((t) => t.id === id)?.name ?? `Troop ${id}`;
  const actorName = (id: number): string => ctx.project.actors.find((a) => a.id === id)?.name ?? `Actor ${id}`;
  const switchName = (id: number): string => ctx.project.switches.find((s) => s.id === id)?.name ?? `Switch ${id}`;
  const varName = (id: number): string => ctx.project.variables.find((v) => v.id === id)?.name ?? `Variable ${id}`;
  switch (command.type) {
    case 'text': return `${command.speaker ? `${command.speaker}: ` : ''}“${command.text.replace(/\n/g, ' ')}”`;
    case 'choices': return command.prompt || `${command.options.length} choices`;
    case 'conditional': return `If ${conditionSummary(command.condition, ctx)}`;
    case 'switch': return `${switchName(command.id)} = ${command.value ? 'ON' : 'OFF'}`;
    case 'variable': {
      const ops: Record<string, string> = { set: '=', add: '+=', sub: '-=', mul: '*=', div: '/=', mod: '%=' };
      const operand = command.operandKind === 'variable' ? varName(command.varId ?? 1) : command.operandKind === 'random' ? `random ${command.min ?? 0}..${command.max ?? 0}` : String(command.value);
      return `${varName(command.id)} ${ops[command.operation]} ${operand}`;
    }
    case 'selfSwitch': return `Self Switch ${command.letter} = ${command.value ? 'ON' : 'OFF'}`;
    case 'transfer': return `${mapName(command.mapId)} (${command.x}, ${command.y})`;
    case 'moveRoute': return command.eventId === 0 ? 'This event' : mapName(command.eventId);
    case 'wait': return `${command.frames} frames`;
    case 'playBgm': return `${command.name || 'Silence'} (${command.volume}%)`;
    case 'playSe': return command.name || 'Sound';
    case 'stopBgm': return 'Stop music';
    case 'battle': return `Fight ${troopName(command.troopId)}`;
    case 'shop': return `${command.goods.length} goods`;
    case 'changeGold': return `${command.operation === 'add' ? '+' : '−'}${command.amount} gold`;
    case 'partyMember': return `${command.operation === 'add' ? 'Recruit' : 'Remove'} ${actorName(command.actorId)}`;
    case 'changeItem': return `${command.operation === 'add' ? '+' : '−'}${command.amount} ${command.kind} #${command.id}`;
    case 'changeActorStat': return `${actorName(command.actorId)} ${command.stat} ${command.operation} ${command.amount}`;
    case 'recoverAll': return `${actorName(command.actorId)} fully recovered`;
    case 'changeState': return `${command.operation} state ${command.stateId} on ${actorName(command.actorId)}`;
    case 'comment': return command.text;
    case 'loop': return command.breakCondition ? `Loop until ${conditionSummary(command.breakCondition, ctx)}` : 'Loop';
    case 'break': return 'Break out of loop';
    case 'label': return `Label: ${command.name}`;
    case 'jump': return `Jump to: ${command.name}`;
    case 'callCommon': return ctx.project.commonEvents.find((e) => e.id === command.id)?.name ?? `Common Event ${command.id}`;
    case 'showPicture': return `Picture ${command.pictureId}`;
    case 'erasePicture': return `Picture ${command.pictureId}`;
    case 'flashScreen': return `${command.color} flash`;
    case 'shakeScreen': return `Shake ×${command.power}`;
    case 'openMenu': return 'Open the menu';
    case 'saveScreen': return 'Open the save screen';
    case 'gameOver': return 'Game over';
    case 'eraseEvent': return 'Erase this event';
    case 'waitForInput': return `Wait for ${command.key}`;
    case 'script': return command.code.split('\n')[0] ?? '';
  }
}

export function conditionSummary(condition: Condition, ctx: EditorContext): string {
  const switchName = (id: number): string => ctx.project.switches.find((s) => s.id === id)?.name ?? `Switch ${id}`;
  const varName = (id: number): string => ctx.project.variables.find((v) => v.id === id)?.name ?? `Variable ${id}`;
  const actorName = (id: number): string => ctx.project.actors.find((a) => a.id === id)?.name ?? `Actor ${id}`;
  switch (condition.kind) {
    case 'switch': return `${switchName(condition.id)} is ${condition.value ? 'ON' : 'OFF'}`;
    case 'variable': return `${varName(condition.id)} ${condition.op} ${condition.operand === 'variable' ? varName(condition.varId ?? 1) : condition.value}`;
    case 'selfSwitch': return `Self Switch ${condition.letter} is ${condition.value ? 'ON' : 'OFF'}`;
    case 'actor': return `${actorName(condition.id)} ${condition.inParty ? 'is' : 'is not'} in the party`;
    case 'item': return `${condition.has ? 'Has' : 'Lacks'} ${condition.itemType} #${condition.id}`;
    case 'gold': return `Gold ${condition.op} ${condition.value}`;
    case 'script': return `Script: ${condition.code}`;
  }
}

/* -------------------------------- picker --------------------------------- */

export function openCommandPicker(): Promise<Command | null> {
  return new Promise((resolve) => {
    let resolved = false;
    const search = textInput('', { placeholder: 'Search commands…' });
    const groups = h('div', { class: 'command-groups' });
    const closeWith = (command: Command | null): void => {
      if (resolved) return;
      resolved = true;
      modal.close();
      resolve(command);
    };
    const rebuild = (): void => {
      const query = search.value.trim().toLowerCase();
      groups.replaceChildren();
      for (const group of COMMAND_GROUPS) {
        const items = group.items.filter((item) => !query || item.label.toLowerCase().includes(query) || item.type.includes(query));
        if (!items.length) continue;
        const grid = h('div', { class: 'command-buttons' });
        for (const item of items) {
          grid.append(h('button', {
            class: 'command-choice',
            on: { click: () => closeWith(defaultCommand(item.type)) },
          }, h('span', { class: 'cmd-icon' }, icon(item.icon, 15)), h('span', { text: item.label })));
        }
        groups.append(h('div', { class: 'command-group' }, h('h4', { text: group.name }), grid));
      }
      if (!groups.childElementCount) groups.append(h('div', { class: 'empty-state', style: { padding: '24px' } }, h('p', { text: 'No matching commands.' })));
    };
    search.addEventListener('input', rebuild);
    rebuild();
    const modal = openModal({
      title: 'Add Command',
      subtitle: 'Choose what happens next.',
      body: h('div', null, h('div', { class: 'command-picker-search' }, search), groups),
      wide: true,
      onClose: () => {
        if (!resolved) { resolved = true; resolve(null); }
      },
    });
  });
}

/* ---------------------------- nested list modal -------------------------- */

export function openCommandListModal(services: CommandServices, commands: Command[], title: string): void {
  const host = h('div');
  const list = new CommandList(services, commands, () => {
    list.render(host);
    services.onChange();
  });
  list.render(host);
  openModal({
    title,
    body: host,
    wide: true,
    tall: true,
    actions: [],
  });
}

export async function editCommandDialog(services: CommandServices, command: Command): Promise<Command | null> {
  return new Promise((resolve) => {
    let settled = false;
    let modal: ReturnType<typeof openModal>;
    const finish = (value: Command | null): void => {
      if (settled) return;
      settled = true;
      modal.close();
      resolve(value);
    };
    const body = h('div', { class: 'form-stack' });
    let apply: () => Command = () => command;
    const ctx = services.ctx;

    const nestedEditor = (label: string, commands: Command[]): HTMLElement =>
      h('div', { class: 'inline-row', style: { justifyContent: 'space-between', padding: '8px 10px', border: '1px solid var(--border-soft)', borderRadius: '7px' } },
        h('span', { style: { fontSize: '12px', color: 'var(--muted)' }, text: `${label} · ${commands.length} command${commands.length === 1 ? '' : 's'}` }),
        button('Edit', {
          icon: 'events', small: true, variant: 'ghost',
          onClick: () => openCommandListModal(services, commands, label),
        }),
      );

    switch (command.type) {
      case 'text': {
        const speaker = textInput(command.speaker, { placeholder: 'Speaker (leave blank for narration)' });
        const text = textArea(command.text, { rows: 4, placeholder: 'What is said…' });
        const position = selectInput(command.position, [
          { value: 'bottom', label: 'Bottom' }, { value: 'middle', label: 'Middle' }, { value: 'top', label: 'Top' },
        ]);
        const style = selectInput(command.windowStyle, [
          { value: 'normal', label: 'Normal window' }, { value: 'dim', label: 'Dim window' }, { value: 'transparent', label: 'Transparent' },
        ]);
        body.append(field('Speaker', speaker), field('Text', text), h('div', { class: 'form-grid' }, field('Position', position), field('Window Style', style)));
        apply = () => ({ type: 'text', text: text.value, speaker: speaker.value, position: position.value as 'bottom' | 'middle' | 'top', windowStyle: style.value as 'normal' | 'dim' | 'transparent' });
        break;
      }
      case 'choices': {
        const prompt = textInput(command.prompt, { placeholder: 'Question or prompt' });
        const options = command.options.map((o) => ({ ...o, commands: o.commands }));
        let cancelOption = command.cancelOption;
        const optionsHost = h('div', { class: 'db-embed-table' });
        const renderOptions = (): void => {
          optionsHost.replaceChildren();
          options.forEach((option, index) => {
            optionsHost.append(h('div', { class: 'db-embed-row', style: { gridTemplateColumns: '1fr 1fr auto auto' } },
              textInput(option.text, { onInput: (value) => { option.text = value; } }),
              nestedEditor('Commands', option.commands),
              checkbox(cancelOption === index, () => { cancelOption = index; renderOptions(); }, 'Cancel'),
              iconButton('trash', 'Remove choice', () => { options.splice(index, 1); renderOptions(); }, { small: true, danger: true }),
            ));
          });
          optionsHost.append(h('div', { class: 'db-embed-add' },
            button('Add Choice', { icon: 'plus', small: true, variant: 'subtle', onClick: () => { options.push({ text: 'Choice', commands: [] }); renderOptions(); } }),
          ));
        };
        renderOptions();
        body.append(field('Prompt', prompt), h('div', null, h('span', { class: 'field-label', text: 'Choices' }), optionsHost));
        apply = () => ({ type: 'choices', prompt: prompt.value, options, cancelOption });
        break;
      }
      case 'conditional': {
        let condition = command.condition;
        const editor = conditionEditor(condition, ctx);
        body.append(field('Condition', editor.el), nestedEditor('Then', command.then), nestedEditor('Else', command.else));
        apply = () => ({ type: 'conditional', condition: editor.get(), then: command.then, else: command.else });
        void condition;
        break;
      }
      case 'switch': {
        const id = selectInput(command.id, ctx.project.switches.map((s) => ({ value: s.id, label: `#${s.id} ${s.name}` })));
        const value = selectInput(command.value ? 'on' : 'off', [{ value: 'on', label: 'Turn ON' }, { value: 'off', label: 'Turn OFF' }]);
        body.append(field('Switch', id), field('Operation', value));
        apply = () => ({ type: 'switch', id: Number(id.value), value: value.value === 'on' });
        break;
      }
      case 'variable': {
        const id = selectInput(command.id, ctx.project.variables.map((v) => ({ value: v.id, label: `#${v.id} ${v.name}` })));
        const operation = selectInput(command.operation, [
          { value: 'set', label: 'Set' }, { value: 'add', label: 'Add' }, { value: 'sub', label: 'Subtract' },
          { value: 'mul', label: 'Multiply' }, { value: 'div', label: 'Divide' }, { value: 'mod', label: 'Modulo' },
        ]);
        const operandKind = selectInput(command.operandKind, [
          { value: 'constant', label: 'Constant' }, { value: 'variable', label: 'Another variable' }, { value: 'random', label: 'Random range' },
        ]);
        const value = numberInput(command.value);
        const varId = selectInput(command.varId ?? ctx.project.variables[0]?.id ?? 1, ctx.project.variables.map((v) => ({ value: v.id, label: `#${v.id} ${v.name}` })));
        const min = numberInput(command.min ?? 0);
        const max = numberInput(command.max ?? 10);
        const operandHost = h('div');
        const renderOperand = (): void => {
          operandHost.replaceChildren();
          if (operandKind.value === 'variable') operandHost.append(field('Source Variable', varId));
          else if (operandKind.value === 'random') operandHost.append(h('div', { class: 'form-grid' }, field('Minimum', min), field('Maximum', max)));
          else operandHost.append(field('Value', value));
        };
        operandKind.addEventListener('change', renderOperand);
        renderOperand();
        body.append(h('div', { class: 'form-grid' }, field('Variable', id), field('Operation', operation)), field('Operand', operandKind), operandHost);
        apply = () => ({
          type: 'variable', id: Number(id.value), operation: operation.value as typeof command.operation,
          operandKind: operandKind.value as typeof command.operandKind, value: Number(value.value),
          varId: Number(varId.value), min: Number(min.value), max: Number(max.value),
        });
        break;
      }
      case 'selfSwitch': {
        const letter = selectInput(command.letter, ['A', 'B', 'C', 'D'].map((l) => ({ value: l, label: `Self Switch ${l}` })));
        const value = selectInput(command.value ? 'on' : 'off', [{ value: 'on', label: 'Turn ON' }, { value: 'off', label: 'Turn OFF' }]);
        body.append(h('div', { class: 'form-grid' }, field('Switch', letter), field('Operation', value)));
        apply = () => ({ type: 'selfSwitch', letter: letter.value as 'A' | 'B' | 'C' | 'D', value: value.value === 'on' });
        break;
      }
      case 'transfer': {
        const mapId = selectInput(command.mapId, ctx.project.maps.map((m) => ({ value: m.id, label: m.name })));
        const x = numberInput(command.x, { min: 0 });
        const y = numberInput(command.y, { min: 0 });
        const direction = selectInput(command.direction, [
          { value: 2, label: 'Down' }, { value: 4, label: 'Left' }, { value: 6, label: 'Right' }, { value: 8, label: 'Up' },
        ]);
        const fade = checkbox(command.fade, () => { /* read later */ }, 'Fade out and in');
        body.append(h('div', { class: 'form-grid' }, field('Map', mapId), field('Direction', direction), field('X', x), field('Y', y)), fade);
        apply = () => ({ type: 'transfer', mapId: Number(mapId.value), x: Number(x.value), y: Number(y.value), direction: Number(direction.value) as 2 | 4 | 6 | 8, fade: Boolean(fade.querySelector('input')?.checked) });
        break;
      }
      case 'moveRoute': {
        const eventId = numberInput(command.eventId ?? 0, { min: 0 });
        const wait = checkbox(command.wait, () => { /* read later */ }, 'Wait for movement to finish');
        const route = command.route.map((step) => ({ ...step }));
        body.append(field('Event ID (0 = this event)', eventId), h('div', null, h('span', { class: 'field-label', text: 'Move Route' }), routeEditor(route)), wait);
        apply = () => ({ type: 'moveRoute', eventId: Number(eventId.value), route, wait: Boolean(wait.querySelector('input')?.checked) });
        break;
      }
      case 'wait': {
        const frames = numberInput(command.frames, { min: 0, max: 3600 });
        body.append(field('Duration (frames, 60 = 1 second)', frames));
        apply = () => ({ type: 'wait', frames: Number(frames.value) });
        break;
      }
      case 'playBgm': {
        const name = textInput(command.name, { placeholder: 'village / forest / battle / ruins' });
        const volume = numberInput(command.volume, { min: 0, max: 100 });
        const loop = checkbox(command.loop, () => { /* read later */ }, 'Loop');
        body.append(field('Track', name), h('div', { class: 'form-grid' }, field('Volume', volume), loop));
        apply = () => ({ type: 'playBgm', name: name.value, volume: Number(volume.value), loop: Boolean(loop.querySelector('input')?.checked) });
        break;
      }
      case 'playSe': {
        const name = textInput(command.name, { placeholder: 'hit / chest / select' });
        const volume = numberInput(command.volume, { min: 0, max: 100 });
        body.append(field('Sound', name), field('Volume', volume));
        apply = () => ({ type: 'playSe', name: name.value, volume: Number(volume.value) });
        break;
      }
      case 'battle': {
        const troopId = selectInput(command.troopId, ctx.project.troops.map((t) => ({ value: t.id, label: t.name })));
        const stageId = command.stageId ?? '';
        const stage = selectInput(stageId, [{ value: '', label: 'Map / troop default' }, ...ctx.project.stages.map((s) => ({ value: s.id, label: s.name }))]);
        const canEscape = checkbox(command.canEscape, () => { /* read later */ }, 'Can escape');
        const canLose = checkbox(command.canLose, () => { /* read later */ }, 'Can lose');
        body.append(h('div', { class: 'form-grid' }, field('Troop', troopId), field('Stage', stage)), h('div', { class: 'inline-row' }, canEscape, canLose),
          nestedEditor('Victory', command.victory), nestedEditor('Defeat', command.defeat), nestedEditor('Escape', command.escape));
        apply = () => ({
          type: 'battle', troopId: Number(troopId.value), stageId: stage.value || undefined,
          canEscape: Boolean(canEscape.querySelector('input')?.checked),
          canLose: Boolean(canLose.querySelector('input')?.checked),
          victory: command.victory, defeat: command.defeat, escape: command.escape,
        });
        break;
      }
      case 'shop': {
        const purchaseOnly = checkbox(command.purchaseOnly, () => { /* read later */ }, 'Purchase only');
        const goods = command.goods.map((g) => ({ ...g }));
        const goodsHost = h('div', { class: 'db-embed-table' });
        const renderGoods = (): void => {
          goodsHost.replaceChildren();
          goods.forEach((good, index) => {
            const kind = selectInput(good.kind, [{ value: 'item', label: 'Item' }, { value: 'weapon', label: 'Weapon' }, { value: 'armor', label: 'Armor' }]);
            const list = kind.value === 'item' ? ctx.project.items : kind.value === 'weapon' ? ctx.project.weapons : ctx.project.armors;
            const id = selectInput(good.id, list.map((entry) => ({ value: entry.id, label: entry.name })));
            kind.addEventListener('change', () => renderGoods());
            goodsHost.append(h('div', { class: 'db-embed-row', style: { gridTemplateColumns: '120px 1fr 32px' } },
              kind,
              id,
              iconButton('trash', 'Remove good', () => { goods.splice(index, 1); renderGoods(); }, { small: true, danger: true }),
            ));
          });
          goodsHost.append(h('div', { class: 'db-embed-add' },
            button('Add Goods', {
              icon: 'plus', small: true, variant: 'subtle',
              onClick: () => { goods.push({ kind: 'item', id: ctx.project.items[0]?.id ?? 1 }); renderGoods(); },
            }),
          ));
        };
        renderGoods();
        body.append(purchaseOnly, h('div', null, h('span', { class: 'field-label', text: 'Goods' }), goodsHost));
        apply = () => ({ type: 'shop', purchaseOnly: Boolean(purchaseOnly.querySelector('input')?.checked), goods });
        break;
      }
      case 'changeGold': {
        const operation = selectInput(command.operation, [{ value: 'add', label: 'Add' }, { value: 'sub', label: 'Subtract' }]);
        const amount = numberInput(command.amount, { min: 0 });
        body.append(h('div', { class: 'form-grid' }, field('Operation', operation), field('Amount', amount)));
        apply = () => ({ type: 'changeGold', operation: operation.value as 'add' | 'sub', amount: Number(amount.value) });
        break;
      }
      case 'partyMember': {
        const actorId = selectInput(command.actorId, ctx.project.actors.map((entry) => ({ value: entry.id, label: entry.name })));
        const operation = selectInput(command.operation, [{ value: 'add', label: 'Add to party' }, { value: 'remove', label: 'Remove from party' }]);
        body.append(h('div', { class: 'form-grid' }, field('Actor', actorId), field('Operation', operation)));
        apply = () => ({ type: 'partyMember', actorId: Number(actorId.value), operation: operation.value as 'add' | 'remove' });
        break;
      }
      case 'changeItem': {
        const kind = selectInput(command.kind, [{ value: 'item', label: 'Item' }, { value: 'weapon', label: 'Weapon' }, { value: 'armor', label: 'Armor' }]);
        const list = kind.value === 'item' ? ctx.project.items : kind.value === 'weapon' ? ctx.project.weapons : ctx.project.armors;
        const id = selectInput(command.id, list.map((entry) => ({ value: entry.id, label: entry.name })));
        const operation = selectInput(command.operation, [{ value: 'add', label: 'Add' }, { value: 'sub', label: 'Remove' }]);
        const amount = numberInput(command.amount, { min: 1 });
        const refresh = (): void => {
          const options = kind.value === 'item' ? ctx.project.items : kind.value === 'weapon' ? ctx.project.weapons : ctx.project.armors;
          id.replaceChildren(...options.map((entry) => h('option', { value: String(entry.id), text: entry.name })));
        };
        kind.addEventListener('change', refresh);
        body.append(field('Kind', kind), field('Entry', id), h('div', { class: 'form-grid' }, field('Operation', operation), field('Amount', amount)));
        apply = () => ({ type: 'changeItem', kind: kind.value as 'item' | 'weapon' | 'armor', id: Number(id.value), operation: operation.value as 'add' | 'sub', amount: Number(amount.value) });
        break;
      }
      case 'changeActorStat': {
        const actorId = selectInput(command.actorId, ctx.project.actors.map((a) => ({ value: a.id, label: a.name })));
        const stat = selectInput(command.stat, [
          { value: 'level', label: 'Level' }, { value: 'exp', label: 'EXP' }, { value: 'hp', label: 'HP' },
          { value: 'mp', label: 'MP' }, { value: 'tp', label: 'TP' }, { value: 'gold', label: 'Gold' },
        ]);
        const operation = selectInput(command.operation, [{ value: 'add', label: 'Add' }, { value: 'sub', label: 'Subtract' }, { value: 'set', label: 'Set' }]);
        const amount = numberInput(command.amount);
        body.append(h('div', { class: 'form-grid' }, field('Actor', actorId), field('Stat', stat)), h('div', { class: 'form-grid' }, field('Operation', operation), field('Amount', amount)));
        apply = () => ({ type: 'changeActorStat', actorId: Number(actorId.value), stat: stat.value as typeof command.stat, operation: operation.value as typeof command.operation, amount: Number(amount.value) });
        break;
      }
      case 'recoverAll': {
        const actorId = selectInput(command.actorId, ctx.project.actors.map((a) => ({ value: a.id, label: a.name })));
        body.append(field('Actor', actorId));
        apply = () => ({ type: 'recoverAll', actorId: Number(actorId.value) });
        break;
      }
      case 'changeState': {
        const actorId = selectInput(command.actorId, ctx.project.actors.map((a) => ({ value: a.id, label: a.name })));
        const stateId = selectInput(command.stateId, ctx.project.states.map((s) => ({ value: s.id, label: s.name })));
        const operation = selectInput(command.operation, [{ value: 'add', label: 'Add' }, { value: 'remove', label: 'Remove' }]);
        body.append(h('div', { class: 'form-grid' }, field('Actor', actorId), field('State', stateId)), field('Operation', operation));
        apply = () => ({ type: 'changeState', actorId: Number(actorId.value), stateId: Number(stateId.value), operation: operation.value as 'add' | 'remove' });
        break;
      }
      case 'comment': {
        const text = textArea(command.text, { rows: 3, placeholder: 'Note for yourself' });
        body.append(field('Comment', text));
        apply = () => ({ type: 'comment', text: text.value });
        break;
      }
      case 'loop': {
        let breakCondition = command.breakCondition;
        const useBreak = checkbox(Boolean(command.breakCondition), (checked) => {
          breakCondition = checked ? { kind: 'switch', id: ctx.project.switches[0]?.id ?? 1, value: true } : undefined;
          conditionHost.replaceChildren();
          if (breakCondition) conditionHost.append(conditionEditor(breakCondition, ctx).el);
        }, 'Break when condition is true');
        const conditionHost = h('div');
        body.append(nestedEditor('Loop Body', command.commands), useBreak, conditionHost);
        apply = () => ({ type: 'loop', commands: command.commands, breakCondition });
        break;
      }
      case 'label': {
        const name = textInput(command.name);
        body.append(field('Label Name', name));
        apply = () => ({ type: 'label', name: name.value });
        break;
      }
      case 'jump': {
        const name = textInput(command.name);
        body.append(field('Label Name', name));
        apply = () => ({ type: 'jump', name: name.value });
        break;
      }
      case 'callCommon': {
        const id = selectInput(command.id, ctx.project.commonEvents.map((e) => ({ value: e.id, label: `#${e.id} ${e.name}` })));
        body.append(field('Common Event', id));
        apply = () => ({ type: 'callCommon', id: Number(id.value) });
        break;
      }
      case 'showPicture': {
        const pictureId = numberInput(command.pictureId, { min: 1 });
        const assetId = selectInput(command.assetId, ctx.project.assets.filter((a) => a.type === 'image').map((a) => ({ value: a.id, label: a.name })));
        const x = numberInput(command.x);
        const y = numberInput(command.y);
        const scale = numberInput(command.scale, { min: 0.1, step: 0.1 });
        const opacity = numberInput(command.opacity, { min: 0, max: 1, step: 0.1 });
        body.append(h('div', { class: 'form-grid' }, field('Picture ID', pictureId), field('Image', assetId)), h('div', { class: 'form-grid' }, field('X', x), field('Y', y), field('Scale', scale), field('Opacity', opacity)));
        apply = () => ({ type: 'showPicture', pictureId: Number(pictureId.value), assetId: String(assetId.value), x: Number(x.value), y: Number(y.value), scale: Number(scale.value), opacity: Number(opacity.value) });
        break;
      }
      case 'erasePicture': {
        const pictureId = numberInput(command.pictureId, { min: 1 });
        body.append(field('Picture ID', pictureId));
        apply = () => ({ type: 'erasePicture', pictureId: Number(pictureId.value) });
        break;
      }
      case 'flashScreen': {
        const color = selectInput(command.color, [{ value: 'white', label: 'White' }, { value: 'black', label: 'Black' }, { value: 'red', label: 'Red' }, { value: 'gold', label: 'Gold' }]);
        const duration = numberInput(command.duration, { min: 1 });
        body.append(h('div', { class: 'form-grid' }, field('Color', color), field('Duration', duration)));
        apply = () => ({ type: 'flashScreen', color: color.value as 'white' | 'black' | 'red' | 'gold', duration: Number(duration.value) });
        break;
      }
      case 'shakeScreen': {
        const power = numberInput(command.power, { min: 1, max: 20 });
        const duration = numberInput(command.duration, { min: 1 });
        body.append(h('div', { class: 'form-grid' }, field('Power', power), field('Duration', duration)));
        apply = () => ({ type: 'shakeScreen', power: Number(power.value), duration: Number(duration.value) });
        break;
      }
      case 'waitForInput': {
        const key = selectInput(command.key, [{ value: 'confirm', label: 'Confirm' }, { value: 'cancel', label: 'Cancel' }, { value: 'any', label: 'Any key' }]);
        body.append(field('Key', key));
        apply = () => ({ type: 'waitForInput', key: key.value as 'confirm' | 'cancel' | 'any' });
        break;
      }
      case 'script': {
        const code = textArea(command.code, { rows: 10, placeholder: 'game, state and save are available.' });
        body.append(field('Script', code, 'Runs in the game runtime. Use with care; errors are reported in a toast.'));
        apply = () => ({ type: 'script', code: code.value });
        break;
      }
      default:
        body.append(h('p', { class: 'modal-text', text: `No editable options for “${command.type}”.` }));
        apply = () => command;
    }

    const save = (): void => {
      finish(apply());
    };
    modal = openModal({
      title: 'Edit Command',
      subtitle: command.type,
      body,
      wide: true,
      actions: [
        button('Cancel', { variant: 'ghost', onClick: () => finish(null) }),
        button('Apply', { variant: 'primary', onClick: save }),
      ],
      onClose: () => {
        if (!settled) { settled = true; resolve(null); }
      },
    });
  });
}

/* ------------------------------- condition ------------------------------- */

export function conditionEditor(initial: Condition, ctx: EditorContext): { el: HTMLElement; get: () => Condition } {
  let current = initial;
  const kind = selectInput(initial.kind, [
    { value: 'switch', label: 'Switch' },
    { value: 'variable', label: 'Variable' },
    { value: 'selfSwitch', label: 'Self Switch' },
    { value: 'actor', label: 'Actor in Party' },
    { value: 'item', label: 'Item Possessed' },
    { value: 'gold', label: 'Gold' },
    { value: 'script', label: 'Script' },
  ]);
  const host = h('div', { class: 'form-stack' });
  let getter: () => Condition = () => current;
  const render = (): void => {
    host.replaceChildren();
    switch (kind.value) {
      case 'switch': {
        const id = selectInput((current as { id: number }).id ?? ctx.project.switches[0]?.id ?? 1, ctx.project.switches.map((s) => ({ value: s.id, label: `#${s.id} ${s.name}` })));
        const value = selectInput((current as { value: boolean }).value === false ? 'off' : 'on', [{ value: 'on', label: 'is ON' }, { value: 'off', label: 'is OFF' }]);
        host.append(h('div', { class: 'form-grid' }, field('Switch', id), field('Is', value)));
        getter = () => ({ kind: 'switch', id: Number(id.value), value: value.value === 'on' });
        break;
      }
      case 'variable': {
        const id = selectInput((current as { id: number }).id ?? ctx.project.variables[0]?.id ?? 1, ctx.project.variables.map((v) => ({ value: v.id, label: `#${v.id} ${v.name}` })));
        const op = selectInput((current as { op: string }).op ?? '==', ['==', '>=', '<=', '>', '<', '!='].map((value) => ({ value, label: value })));
        const operand = selectInput((current as { operand: string }).operand ?? 'constant', [{ value: 'constant', label: 'Constant' }, { value: 'variable', label: 'Variable' }]);
        const value = numberInput((current as { value: number }).value ?? 0);
        const varId = selectInput((current as { varId?: number }).varId ?? ctx.project.variables[0]?.id ?? 1, ctx.project.variables.map((v) => ({ value: v.id, label: `#${v.id} ${v.name}` })));
        host.append(h('div', { class: 'form-grid' }, field('Variable', id), field('Operator', op)), field('Compare To', operand), field('Value', value), field('Other Variable', varId));
        getter = () => ({
          kind: 'variable', id: Number(id.value), op: op.value as '==' | '>=' | '<=' | '>' | '<' | '!=',
          operand: operand.value as 'constant' | 'variable', value: Number(value.value), varId: Number(varId.value),
        });
        break;
      }
      case 'selfSwitch': {
        const letter = selectInput((current as { letter: string }).letter ?? 'A', ['A', 'B', 'C', 'D'].map((value) => ({ value, label: value })));
        const value = selectInput((current as { value: boolean }).value === false ? 'off' : 'on', [{ value: 'on', label: 'is ON' }, { value: 'off', label: 'is OFF' }]);
        host.append(h('div', { class: 'form-grid' }, field('Self Switch', letter), field('Is', value)));
        getter = () => ({ kind: 'selfSwitch', letter: letter.value as 'A' | 'B' | 'C' | 'D', value: value.value === 'on' });
        break;
      }
      case 'actor': {
        const id = selectInput((current as { id: number }).id ?? ctx.project.actors[0]?.id ?? 1, ctx.project.actors.map((a) => ({ value: a.id, label: a.name })));
        const inParty = selectInput((current as { inParty: boolean }).inParty === false ? 'out' : 'in', [{ value: 'in', label: 'is in the party' }, { value: 'out', label: 'is not in the party' }]);
        host.append(h('div', { class: 'form-grid' }, field('Actor', id), field('Condition', inParty)));
        getter = () => ({ kind: 'actor', id: Number(id.value), inParty: inParty.value === 'in' });
        break;
      }
      case 'item': {
        const itemType = selectInput((current as { itemType: string }).itemType ?? 'item', [{ value: 'item', label: 'Item' }, { value: 'weapon', label: 'Weapon' }, { value: 'armor', label: 'Armor' }]);
        const list = itemType.value === 'item' ? ctx.project.items : itemType.value === 'weapon' ? ctx.project.weapons : ctx.project.armors;
        const id = selectInput((current as { id: number }).id ?? list[0]?.id ?? 1, list.map((entry) => ({ value: entry.id, label: entry.name })));
        const has = selectInput((current as { has: boolean }).has === false ? 'no' : 'yes', [{ value: 'yes', label: 'is possessed' }, { value: 'no', label: 'is not possessed' }]);
        host.append(h('div', { class: 'form-grid' }, field('Kind', itemType), field('Entry', id)), field('Condition', has));
        getter = () => ({ kind: 'item', itemType: itemType.value as 'item' | 'weapon' | 'armor', id: Number(id.value), has: has.value === 'yes' });
        break;
      }
      case 'gold': {
        const op = selectInput((current as { op: string }).op ?? '>=', ['>=', '<=', '>', '<', '=='].map((value) => ({ value, label: value })));
        const value = numberInput((current as { value: number }).value ?? 0);
        host.append(h('div', { class: 'form-grid' }, field('Operator', op), field('Amount', value)));
        getter = () => ({ kind: 'gold', op: op.value as '>=' | '<=' | '>' | '<' | '==', value: Number(value.value) });
        break;
      }
      default: {
        const code = textInput((current as { code?: string }).code ?? '', { placeholder: 'state.gold > 100' });
        host.append(field('Script', code));
        getter = () => ({ kind: 'script', code: code.value });
      }
    }
    current = getter();
  };
  kind.addEventListener('change', render);
  render();
  return { el: h('div', { class: 'form-stack' }, h('div', { class: 'form-grid' }, field('Condition Type', kind)), host), get: () => getter() };
}

/* --------------------------------- routes -------------------------------- */

export function routeEditor(route: MoveCommand[]): HTMLElement {
  const host = h('div', { class: 'db-embed-table' });
  const render = (): void => {
    host.replaceChildren(h('div', { class: 'db-embed-row header', style: { gridTemplateColumns: '90px 1fr 34px' } },
      h('span', { text: 'Type' }), h('span', { text: 'Details' }), h('span', { text: '' }),
    ));
    route.forEach((step, index) => {
      let detail: HTMLElement = h('span');
      if (step.type === 'move' || step.type === 'turn') {
        const dir = selectInput(step.dir, [
          { value: 2, label: 'Down' }, { value: 4, label: 'Left' }, { value: 6, label: 'Right' }, { value: 8, label: 'Up' },
          { value: 1, label: 'Down-Left' }, { value: 3, label: 'Down-Right' }, { value: 7, label: 'Up-Left' }, { value: 9, label: 'Up-Right' },
        ], (value) => { (step as { dir: number }).dir = value; });
        detail = dir;
      } else if (step.type === 'jump') {
        const dx = numberInput(step.dx, { onInput: (value) => { step.dx = value; } });
        const dy = numberInput(step.dy, { onInput: (value) => { step.dy = value; } });
        detail = h('div', { class: 'inline-row' }, dx, dy);
      } else if (step.type === 'wait') {
        const frames = numberInput(step.frames, { onInput: (value) => { step.frames = value; } });
        detail = frames;
      } else if (step.type === 'speed') {
        detail = numberInput(step.value, { min: 1, max: 6, onInput: (value) => { step.value = value; } });
      } else if (step.type === 'opacity') {
        detail = numberInput(step.value, { min: 0, max: 255, onInput: (value) => { step.value = value; } });
      } else if (step.type === 'through') {
        detail = checkbox(step.value, (value) => { step.value = value; });
      } else if (step.type === 'playSe') {
        detail = textInput(step.name, { onInput: (value) => { step.name = value; } });
      } else if (step.type === 'script') {
        detail = textInput(step.code, { onInput: (value) => { step.code = value; } });
      }
      host.append(h('div', { class: 'db-embed-row', style: { gridTemplateColumns: '90px 1fr 34px' } },
        h('span', { style: { color: 'var(--muted)' }, text: step.type }),
        detail,
        iconButton('trash', 'Remove step', () => { route.splice(index, 1); render(); }, { small: true, danger: true }),
      ));
    });
    const type = selectInput('move', [
      { value: 'move', label: 'Move' }, { value: 'turn', label: 'Turn' }, { value: 'jump', label: 'Jump' },
      { value: 'wait', label: 'Wait' }, { value: 'speed', label: 'Change Speed' }, { value: 'through', label: 'Through' },
      { value: 'opacity', label: 'Change Opacity' }, { value: 'playSe', label: 'Play Sound' }, { value: 'script', label: 'Script' },
    ]);
    host.append(h('div', { class: 'db-embed-add' },
      h('div', { class: 'inline-row', style: { width: '100%' } },
        type,
        button('Add Step', {
          icon: 'plus', small: true, variant: 'subtle',
          onClick: () => {
            const value = type.value;
            if (value === 'move') route.push({ type: 'move', dir: 2 });
            else if (value === 'turn') route.push({ type: 'turn', dir: 2 });
            else if (value === 'jump') route.push({ type: 'jump', dx: 1, dy: 0 });
            else if (value === 'wait') route.push({ type: 'wait', frames: 30 });
            else if (value === 'speed') route.push({ type: 'speed', value: 3 });
            else if (value === 'through') route.push({ type: 'through', value: true });
            else if (value === 'opacity') route.push({ type: 'opacity', value: 255 });
            else if (value === 'playSe') route.push({ type: 'playSe', name: 'select' });
            else route.push({ type: 'script', code: '' });
            render();
          },
        }),
      ),
    ));
  };
  render();
  return host;
}

/* ------------------------------ command list ----------------------------- */

export class CommandList {
  private services: CommandServices;
  private commands: Command[];
  private onChange: () => void;

  constructor(services: CommandServices, commands: Command[], onChange: () => void) {
    this.services = services;
    this.commands = commands;
    this.onChange = onChange;
  }

  render(host: HTMLElement): void {
    host.replaceChildren();
    const wrap = h('div', { class: 'event-editor-wrap' });
    const toolbar = h('div', { class: 'cmd-toolbar' },
      button('Add Command', {
        icon: 'plus', variant: 'primary', small: true,
        onClick: () => void this.addCommand(this.commands),
      }),
      h('span', { style: { color: 'var(--muted-2)', fontSize: '11px' }, text: `${this.commands.length} command${this.commands.length === 1 ? '' : 's'}` }),
    );
    const list = h('div', { class: 'cmd-list' });
    if (this.commands.length === 0) {
      list.append(h('div', { class: 'cmd-blank' }, 'No commands yet. Add one to tell the story.'));
    }
    this.renderRows(list, this.commands, 0);
    wrap.append(toolbar, list);
    host.append(wrap);
  }

  private renderRows(host: HTMLElement, list: Command[], depth: number): void {
    list.forEach((command, index) => {
      const row = h('div', {
        class: 'cmd-row',
        dataset: { kind: command.type },
        style: depth ? { marginLeft: `${depth * 18}px` } : {},
        on: {
          click: () => void this.editCommand(list, index),
        },
      },
        h('span', { class: 'cmd-type', text: command.type }),
        h('span', { class: 'cmd-summary', text: commandSummary(command, this.services.ctx) }),
        h('div', { class: 'cmd-actions' },
          iconButton('up', 'Move up', () => this.move(list, index, -1), { small: true }),
          iconButton('down', 'Move down', () => this.move(list, index, 1), { small: true }),
          iconButton('trash', 'Delete', () => this.remove(list, index), { small: true, danger: true }),
        ),
      );
      host.append(row);

      if (command.type === 'conditional') {
        this.branchLabel(host, depth, 'Then');
        this.renderRows(host, command.then, depth + 1);
        this.addRow(host, command.then, depth + 1);
        this.branchLabel(host, depth, 'Else');
        this.renderRows(host, command.else, depth + 1);
        this.addRow(host, command.else, depth + 1);
      } else if (command.type === 'loop') {
        this.branchLabel(host, depth, 'Loop body');
        this.renderRows(host, command.commands, depth + 1);
        this.addRow(host, command.commands, depth + 1);
      } else if (command.type === 'choices') {
        command.options.forEach((option) => {
          this.branchLabel(host, depth, `Choice: ${option.text}`);
          this.renderRows(host, option.commands, depth + 1);
          this.addRow(host, option.commands, depth + 1);
        });
      } else if (command.type === 'battle') {
        for (const [label, branch] of [['Victory', command.victory], ['Defeat', command.defeat], ['Escape', command.escape]] as [string, Command[]][]) {
          if (!branch.length) continue;
          this.branchLabel(host, depth, label);
          this.renderRows(host, branch, depth + 1);
          this.addRow(host, branch, depth + 1);
        }
      }
    });
  }

  private branchLabel(host: HTMLElement, depth: number, text: string): void {
    host.append(h('div', {
      style: {
        marginLeft: `${depth * 18 + 8}px`,
        padding: '4px 0 2px',
        color: 'var(--muted-2)',
        fontSize: '10px',
        letterSpacing: '0.07em',
        textTransform: 'uppercase',
        fontWeight: '700',
      },
      text,
    }));
  }

  private addRow(host: HTMLElement, list: Command[], depth: number): void {
    const add = h('button', {
      class: 'btn btn-subtle btn-sm',
      style: { marginLeft: `${depth * 18 + 8}px`, marginTop: '3px', marginBottom: '3px' },
      on: { click: () => void this.addCommand(list) },
    }, icon('plus', 12), h('span', { text: 'Add' }));
    host.append(add);
  }

  private async addCommand(list: Command[]): Promise<void> {
    const picked = await openCommandPicker();
    if (!picked) return;
    const edited = await editCommandDialog(this.services, picked);
    if (!edited) return;
    list.push(edited);
    this.services.onChange();
    this.onChange();
  }

  private async editCommand(list: Command[], index: number): Promise<void> {
    const edited = await editCommandDialog(this.services, list[index]);
    if (!edited) return;
    list[index] = edited;
    this.services.onChange();
    this.onChange();
  }

  private move(list: Command[], index: number, delta: number): void {
    const next = index + delta;
    if (next < 0 || next >= list.length) return;
    const [item] = list.splice(index, 1);
    list.splice(next, 0, item);
    this.services.onChange();
    this.onChange();
  }

  private remove(list: Command[], index: number): void {
    list.splice(index, 1);
    this.services.onChange();
    this.onChange();
  }
}
