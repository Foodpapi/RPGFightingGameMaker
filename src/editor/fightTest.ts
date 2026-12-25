/* =========================================================================
   Fullscreen fight test used by the Fight Lab and the editor's F7 shortcut.
   Runs the real engine and renderer with local keyboard controls.
   ========================================================================= */

import { Fighter, FightStage, Project } from '../data/types';
import { FightEngine } from '../fight/engine';
import { FightRenderer, preloadFighterImages } from '../fight/render';
import { FightKeyboard, P1_CONTROLS, P2_CONTROLS } from '../fight/input';
import { FightAudio } from '../fight/audio';
import { button, h, iconButton } from '../ui';
import { applyClass } from '../data/classMoves';
import { resolveCadenceSettings } from '../cadencev6/settings';

/**
 * Give a lab side the mechanics of the class its actor owns.
 *
 * Matches `BattleSession`, which does the same join per duel: the class owns the
 * inputs and the character owns the states, so the merge is a per-fight step and
 * never written back into the project's fighter record.
 */
function withClass(project: Project, fighter: Fighter): Fighter {
  const actor = project.actors.find((candidate) => candidate.fighterId === fighter.id);
  const cls = actor ? project.classes.find((candidate) => candidate.id === actor.classId) : undefined;
  return applyClass(fighter, cls);
}

export interface FightTestHandle {
  close(): void;
}

export function launchFightTest(
  project: Project,
  p1: Fighter,
  p2: Fighter,
  stage: FightStage,
  onClose: () => void,
): FightTestHandle {
  const cadence = project.system.cadence ? resolveCadenceSettings(project.system.cadence) : undefined;
  const audio = new FightAudio();
  audio.configure(cadence);
  audio.resume();
  // Decoding is asynchronous, so warm every sample of both fighters while the
  // round intro plays: the first punch then already has its real voice.
  const preloadSamples = (): void => {
    const sources = [...Object.values(p1.sounds ?? {}), ...Object.values(p2.sounds ?? {})];
    audio.preload(sources.map((sample) => sample.src));
  };
  preloadSamples();
  /* Two-player mode exists in this lab, so both pads are read from the start;
     the second player's input is simply ignored while the CPU is driving. */
  const keyboard = FightKeyboard.forProject({
    projectId: project.id,
    defaults: project.system.bindings,
    twoPlayer: true,
  });
  keyboard.attach();
  let closed = false;
  let raf = 0;
  let cpu = true;
  let previous = performance.now();
  let accumulator = 0;

  const canvas = h('canvas');
  const renderer = new FightRenderer(canvas, cadence);
  preloadFighterImages([p1, p2]);
  /* The lab is where a maker tests what they authored, so the duel has to run
     with exactly the moves a real battle installs - otherwise a class move that
     works in the Database appears broken here, or the reverse. */
  const sideOne = withClass(project, p1);
  const sideTwo = withClass(project, p2);
  let engine = new FightEngine({
    stage,
    sides: [
      { fighter: sideOne, ai: false, name: sideOne.displayName },
      { fighter: sideTwo, ai: true, name: sideTwo.displayName },
    ],
    rounds: 1,
    timerSeconds: Math.max(30, project.system.battleTimer || 99),
    difficulty: project.system.fightDifficulty,
    autoStart: true,
  });

  const controls = h('div', { class: 'fight-controls', text: P1_CONTROLS });
  const result = h('div', { class: 'fight-result hidden' });
  const modeButton = button('CPU Opponent', {
    icon: 'user',
    small: true,
    variant: 'ghost',
    onClick: () => {
      if (closed) return;
      cpu = !cpu;
      modeButton.querySelector('span')!.textContent = cpu ? 'CPU Opponent' : '2 Players';
      controls.textContent = cpu ? P1_CONTROLS : `${P1_CONTROLS}\n${P2_CONTROLS}`;
      reset();
    },
  });

  const reset = (): void => {
    engine.dispose();
    engine = new FightEngine({
      stage,
      sides: [
        { fighter: sideOne, ai: false, name: sideOne.displayName },
        { fighter: sideTwo, ai: cpu, name: sideTwo.displayName },
      ],
      rounds: 1,
      timerSeconds: Math.max(30, project.system.battleTimer || 99),
      difficulty: project.system.fightDifficulty,
      autoStart: true,
    });
    result.classList.add('hidden');
    result.replaceChildren();
  };

  const showResult = (): void => {
    if (!result.classList.contains('hidden')) return;
    const win = engine.result?.winner ?? -1;
    result.classList.remove('hidden');
    result.replaceChildren(
      h('div', { class: 'fight-result-title', text: win === 0 ? 'PLAYER 1 WINS' : win === 1 ? p2.displayName.toUpperCase() + ' WINS' : 'DRAW' }),
      h('div', { class: 'fight-result-sub', text: win === 0 ? `${p1.displayName} takes the match.` : win === 1 ? `${p1.displayName} falls.` : 'Both fighters fall.' }),
      h('div', { class: 'inline-row', style: { justifyContent: 'center', marginTop: '16px' } },
        button('Rematch', { icon: 'play', variant: 'primary', onClick: reset }),
        button('Close', { variant: 'ghost', onClick: close }),
      ),
    );
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(raf);
    keyboard.detach();
    window.removeEventListener('keydown', onKey);
    overlay.remove();
    audio.enabled = false;
    onClose();
  };

  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') close();
    else if (event.key.toLowerCase() === 'r' && engine.isComplete) reset();
  };
  window.addEventListener('keydown', onKey);

  const overlay = h('div', { class: 'fight-fullscreen' },
    canvas,
    h('div', { class: 'fight-overlay-top' },
      h('div', { class: 'fight-overlay-names' },
        h('span', { text: p1.displayName }),
        h('span', { class: 'vs', text: 'VS' }),
        h('span', { text: p2.displayName }),
      ),
      h('div', { class: 'inline-row' },
        modeButton,
        iconButton('close', 'Close fight', () => close()),
      ),
    ),
    h('div', { class: 'fight-overlay-bottom' }, controls),
    result,
  );
  overlay.classList.add('fight-overlay');
  document.body.append(overlay);
  requestAnimationFrame(() => canvas.focus());

  const frame = (now: number): void => {
    if (closed) return;
    const delta = Math.min(0.25, (now - previous) / 1000);
    previous = now;
    accumulator += delta;
    let steps = 0;
    while (accumulator >= 1 / 60 && steps < 5) {
      const input0 = keyboard.getInput(0);
      const input1 = cpu ? null : keyboard.getInput(1);
      engine.update(input0, input1);
      for (const sound of engine.drainSounds()) audio.play(sound);
      for (const sample of engine.drainSamples()) audio.playSample(sample.src, sample.volume);
      accumulator -= 1 / 60;
      steps++;
    }
    renderer.render(engine, { showControls: false });
    if (engine.isComplete) showResult();
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  return { close };
}
