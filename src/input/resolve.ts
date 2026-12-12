/* =========================================================================
   Resolving which bindings are in force.

   Three layers, each optional, in this order:

     engine default  ->  the project's authored default  ->  the player's saved
                         (SystemData.bindings)               preference

   The player's layer is the only one stored outside the project, so it survives
   opening a different game and it is the only thing a rebind writes. A player
   who never touches the controls screen gets exactly what the maker authored.
   ========================================================================= */

import {
  BindingMap, DEFAULT_BINDINGS, DEFAULT_BINDINGS_P2,
  cloneBindings, mergeBindings, parseBindings, serializeBindings,
} from './bindings';
import { InputDevice } from './device';
import type { BindingData, InputBindingsData } from '../data/types';

/** Storage key for a project's player-level preference. */
const preferenceKey = (projectId: string): string => `rfgm:bindings:${projectId}`;

function safeLocalStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    // A file:// or private-mode origin can have a disabled store that throws on
    // write rather than on access, so probe once with a real write.
    const probe = '__rfgm_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return localStorage;
  } catch {
    /* Preferences are a convenience; a game must still run with defaults when
       storage is unavailable. */
    return null;
  }
}

/** Turn the project's schema-level bindings into a usable map. */
export function projectBindings(
  data: InputBindingsData | undefined,
  player: 1 | 2,
): BindingMap {
  const base = player === 1 ? DEFAULT_BINDINGS : DEFAULT_BINDINGS_P2;
  const authored = player === 1 ? data?.player1 : data?.player2;
  if (!authored) return cloneBindings(base);
  return mergeBindings(base, asBindingMap(authored));
}

/** Widen the stored `BindingData` records into the runtime `BindingMap`. */
function asBindingMap(source: Record<string, BindingData[]>): Partial<BindingMap> {
  const out: Record<string, BindingData[]> = {};
  for (const [action, list] of Object.entries(source)) {
    if (Array.isArray(list)) out[action] = list;
  }
  return out as Partial<BindingMap>;
}

/**
 * Freeze a live binding map into the project's stored form.
 *
 * Actions with nothing bound are dropped rather than stored as empty lists: the
 * authored layer is a set of *changes* from the engine defaults, so an empty
 * entry would only make the project file bigger without changing behaviour.
 */
export function toBindingsData(bindings: Readonly<BindingMap>): Record<string, BindingData[]> {
  const out: Record<string, BindingData[]> = {};
  for (const action of Object.keys(bindings) as (keyof BindingMap)[]) {
    const list = bindings[action] ?? [];
    if (list.length > 0) out[action] = list.map((binding) => ({ ...binding }));
  }
  return out;
}

/** Read the player's saved preference for a project, or null if there is none. */
export function loadPreference(projectId: string): BindingMap | null {
  const store = safeLocalStorage();
  if (!store) return null;
  const raw = store.getItem(preferenceKey(projectId));
  if (!raw) return null;
  // An unreadable preference token means "no preference", which falls back to
  // the project default rather than to a broken half-state.
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    return parseBindings(raw, DEFAULT_BINDINGS);
  } catch {
    return null;
  }
}

/** Persist a player's preference. Best-effort: storage may be unavailable. */
export function savePreference(projectId: string, bindings: BindingMap): void {
  const store = safeLocalStorage();
  if (!store) return;
  try {
    store.setItem(preferenceKey(projectId), serializeBindings(bindings));
  } catch {
    /* Quota or a locked store - the player keeps the bindings for this session. */
  }
}

/** Forget a player's preference, returning them to the project defaults. */
export function clearPreference(projectId: string): void {
  const store = safeLocalStorage();
  if (!store) return;
  try {
    store.removeItem(preferenceKey(projectId));
  } catch {
    /* nothing to do */
  }
}

/**
 * The bindings actually in force: project default, overridden by the player.
 *
 * `preference` is passed in rather than read here so the caller can hold it in
 * memory and the fight loop does not touch storage every time it asks.
 */
export function effectiveBindings(
  projectDefault: BindingMap,
  preference: BindingMap | null,
): BindingMap {
  return mergeBindings(projectDefault, preference ?? undefined);
}

/**
 * Build the two devices a fight needs, with the right bindings already applied.
 *
 * Kept here so the battle screen, the fight lab and the standalone player all
 * construct input the same way - the old code had three separate keymaps, which
 * is exactly how a control ends up working in one place and not another.
 */
export function createFightDevices(options: {
  projectId: string;
  projectDefaults?: InputBindingsData;
  twoPlayer: boolean;
}): { p1: InputDevice; p2: InputDevice | null } {
  const preference = loadPreference(options.projectId);
  const p1Default = projectBindings(options.projectDefaults, 1);
  const p1 = new InputDevice({ bindings: effectiveBindings(p1Default, preference) });

  if (!options.twoPlayer) return { p1, p2: null };

  /* Player 2 has no separate saved preference yet: local versus is a couch
     session, not a profile, and asking a guest to rebind before playing is
     worse than the default being good. */
  const p2 = new InputDevice({
    bindings: projectBindings(options.projectDefaults, 2),
    padIndex: 1,
  });
  return { p1, p2 };
}
