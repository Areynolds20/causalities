// Form schemas for every asset kind. Option lists are drawn from the live campaign content.
import type { Field, Opt } from './SchemaForm';
import { BODY_LOCS } from '../../shared/types';

const ids = (rec: Record<string, any> | undefined, label = (v: any, k: string) => v?.name || v?.label || k): Opt[] => Object.entries(rec || {}).filter(([k]) => !k.startsWith('__')).map(([k, v]) => [k, label(v, k)]);
const L = (xs: readonly string[]): Opt[] => xs.map((x) => [x, x]);
const DMG = (ctx: any): Opt[] => L(Object.keys(ctx.content.damageRules || { blunt: 1, cut: 1, pierce: 1, burn: 1, crush: 1 }).concat(['blunt', 'cut', 'pierce', 'burn', 'crush']).filter((x, i, a) => a.indexOf(x) === i));
const stateOpts = (_: any, root: any): Opt[] => (root?.states || []).map((s: any) => [s.id, s.label || s.id]);
const appearance: Field = { k: 'appearance', t: 'obj', fields: [{ k: 'color', t: 'color' }, { k: 'glyph', t: 'text', hint: 'emoji or symbol drawn on the token' }, { k: 'image', t: 'image' }, { k: 'opacity', t: 'num', min: 0, max: 1, step: 0.05 }] };
const shape: Field = { k: 'shape', t: 'variant', key: 'type', variants: { circle: [{ k: 'r', label: 'radius (m)', t: 'num', min: 0.01, step: 0.05 }], rect: [{ k: 'w', label: 'width (m)', t: 'num', step: 0.05 }, { k: 'h', label: 'depth (m)', t: 'num', step: 0.05 }] } };
const damageSpec = (k: string, label: string, extra: Field[] = []): Field => ({ k, label, t: 'obj', optional: true, fields: [{ k: 'type', t: 'select', opts: DMG }, { k: 'magnitude', t: 'num', step: 0.5 }, { k: 'location', t: 'select', optional: true, opts: L(['random', 'legs', 'upper', ...BODY_LOCS]) }, ...extra] });
const hazard: Field = { k: 'hazard', t: 'obj', optional: true, fields: [damageSpec('onFall', 'when someone falls onto it'), damageSpec('onEnter', 'when someone steps in', [{ k: 'minSpeed', t: 'num', step: 0.5 }, { k: 'intervalS', label: 'repeat every (s)', t: 'num', step: 0.1 }]),
  { k: 'status', t: 'obj', optional: true, fields: [{ k: 'id', label: 'status', t: 'select', opts: (c) => ids(c.content.statuses) }, { k: 'durationS', t: 'num' }, { k: 'intensity', t: 'num', step: 0.1 }] }] };
const targetSel: Field = { k: 'target', t: 'select', opts: L(['triggerer', 'area']) };
const effect: Field = { k: 'effect', label: 'effect', t: 'variant', key: 'type', variants: {
  setState: [{ k: 'state', t: 'select', opts: stateOpts }, { k: 'delayS', label: 'delay (s)', t: 'num', step: 0.1 }],
  damageSelf: [{ k: 'amount', t: 'num' }, { k: 'delayS', label: 'delay (s)', t: 'num', step: 0.1 }],
  spawn: [{ k: 'assetId', label: 'object', t: 'select', opts: (c) => ids(c.content.objects) }, { k: 'count', t: 'num', min: 1, max: 20 }, { k: 'radius', label: 'scatter radius', t: 'num', step: 0.1 }, { k: 'impulse', label: 'outward speed', t: 'num' }, { k: 'delayS', label: 'delay (s)', t: 'num', step: 0.1 }],
  remove: [{ k: 'delayS', label: 'delay (s)', t: 'num', step: 0.1 }],
  explode: [{ k: 'radius', t: 'num', step: 0.1 }, { k: 'magnitude', t: 'num' }, { k: 'damageType', t: 'select', opts: DMG }, { k: 'impulse', t: 'num' }, { k: 'delayS', label: 'delay (s)', t: 'num', step: 0.1 }],
  injure: [targetSel, { k: 'radius', t: 'num', step: 0.1 }, { k: 'damage', t: 'obj', fields: [{ k: 'type', t: 'select', opts: DMG }, { k: 'magnitude', t: 'num' }, { k: 'location', t: 'select', optional: true, opts: L(['random', 'legs', 'upper', ...BODY_LOCS]) }] }, { k: 'delayS', label: 'delay (s)', t: 'num', step: 0.1 }],
  applyStatus: [targetSel, { k: 'radius', t: 'num', step: 0.1 }, { k: 'statusId', label: 'status', t: 'select', opts: (c) => ids(c.content.statuses) }, { k: 'durationS', t: 'num' }, { k: 'intensity', t: 'num', step: 0.1 }, { k: 'delayS', label: 'delay (s)', t: 'num', step: 0.1 }],
  impulse: [targetSel, { k: 'radius', t: 'num', step: 0.1 }, { k: 'magnitude', t: 'num' }],
  vfx: [{ k: 'vfxId', label: 'effect asset', t: 'select', optional: true, opts: (c) => ids(c.content.vfx, (_, k) => k) }, { k: 'preset', t: 'select', optional: true, opts: L(['burst', 'ring', 'sparks', 'smoke', 'splinters', 'flash']) }, { k: 'color', t: 'color' }, { k: 'radius', t: 'num', step: 0.1 }],
  sfx: [{ k: 'sfxId', label: 'sound asset', t: 'select', optional: true, opts: (c) => ids(c.content.sfx, (_, k) => k) }, { k: 'preset', t: 'select', optional: true, opts: L(['thud', 'crack', 'boom', 'swish', 'clang', 'splash', 'tone']) }],
} };
const behavior: Field = { k: 'behavior', t: 'obj', fields: [
  { k: 'name', t: 'text' },
  { k: 'trigger', t: 'variant', key: 'type', variants: {
    damaged: [{ k: 'minMagnitude', t: 'num' }, { k: 'damageTypes', t: 'multi', opts: DMG }], durabilityBelow: [{ k: 'value', t: 'num' }],
    stateEnter: [{ k: 'state', t: 'select', opts: stateOpts }], contact: [{ k: 'minSpeed', t: 'num', step: 0.1 }], fallOnto: [], enterArea: [], interact: [],
    timer: [{ k: 'afterS', label: 'after (s)', t: 'num', step: 0.1 }, { k: 'state', label: 'starts in state', t: 'select', optional: true, opts: stateOpts }] } },
  { k: 'conditions', t: 'obj', optional: true, fields: [{ k: 'inStates', label: 'only in states', t: 'multi', opts: stateOpts }, { k: 'chance', t: 'num', min: 0, max: 1, step: 0.05 }] },
  { k: 'effects', t: 'list', item: effect, newItem: () => ({ type: 'setState' }) },
] };

export const SCHEMAS: Record<string, Field[]> = {
  object: [
    shape, { k: 'height', label: 'height (m)', t: 'num', step: 0.05 }, { k: 'mass', label: 'mass (kg)', t: 'num' }, { k: 'solid', t: 'bool', hint: 'blocks movement and strikes' },
    { k: 'fixed', t: 'bool', hint: 'cannot be pushed' }, { k: 'durability', t: 'num', hint: '≥ 900 = indestructible' }, { k: 'friction', label: 'sliding friction', t: 'num', step: 0.05 },
    { k: 'pickup', label: 'can be picked up', t: 'bool' }, { k: 'interactable', t: 'bool' }, { k: 'hiddenByDefault', label: 'hidden when placed', t: 'bool' }, appearance,
    { k: 'weapon', t: 'obj', optional: true, fields: [{ k: 'actions', t: 'multi', opts: (c) => ids(c.content.actions).filter(([k]) => c.content.actions[k]?.requires?.weaponAction) }, { k: 'damageType', t: 'select', opts: DMG }, { k: 'damageMult', t: 'num', step: 0.1 }, { k: 'reach', label: 'extra reach (m)', t: 'num', step: 0.05 }, { k: 'speedMult', label: 'time ×', t: 'num', step: 0.05 }] },
    { k: 'armor', t: 'obj', optional: true, fields: [{ k: 'slot', t: 'select', opts: L(['head', 'torso', 'legs', 'arms']) }, { k: 'covers', t: 'multi', opts: L(BODY_LOCS) }, { k: 'protection', t: 'obj', fields: ['blunt', 'cut', 'pierce', 'burn', 'crush'].map((k) => ({ k, t: 'num', step: 0.1 }) as Field) }] },
    { k: 'consumable', t: 'obj', optional: true, fields: [{ k: 'healingId', label: 'healing method', t: 'select', opts: (c) => ids(c.content.healing) }] },
    { k: 'throwable', t: 'obj', optional: true, fields: [{ k: 'damageType', t: 'select', opts: DMG }, { k: 'damageMult', t: 'num', step: 0.1 }] },
    { k: 'initialState', label: 'initial state', t: 'select', optional: true, opts: stateOpts, hint: 'Leave empty to start in the base form defined above; states are what it can change into' },
    { k: 'states', t: 'list', hint: 'Alternative states the object can change into (look, collision, hazards). Behaviors switch between them.', newItem: () => ({ id: 'state' + Math.floor(Math.random() * 1000) }), item: { k: 'state', t: 'obj', fields: [
      { k: 'id', t: 'text' }, { k: 'label', t: 'text' }, { k: 'solid', t: 'bool' }, { k: 'height', t: 'num', step: 0.05 }, { k: 'friction', label: 'floor friction', t: 'num', step: 0.01, hint: 'non-solid areas only' },
      { ...appearance }, { k: 'shape', t: 'variant', key: 'type', optional: true, variants: (shape as any).variants }, hazard] } },
    { k: 'behaviors', t: 'list', hint: 'Trigger → conditions → effects. Effects become timeline events and can cascade.', newItem: () => ({ name: 'New behavior', trigger: { type: 'damaged' }, effects: [] }), item: behavior },
  ],
  terrain: [{ k: 'friction', t: 'num', min: 0, max: 2, step: 0.01, hint: '0.8 normal · 0.35 mud · 0.08 ice' }, appearance, hazard],
  injury: [
    { k: 'description', t: 'textarea' }, { k: 'tags', t: 'tags', hint: 'used by healing filters (e.g. bleeding, fracture)' }, { k: 'visible', label: 'visible to others', t: 'bool' },
    { k: 'immediate', t: 'obj', optional: true, fields: ['pain', 'consciousness', 'balance', 'stamina'].map((k) => ({ k, t: 'num', hint: 'per 1.0 severity' }) as Field) },
    { k: 'bleed', label: 'bleeding (%/s at sev 1)', t: 'num', step: 0.1 }, { k: 'pain', label: 'ongoing pain at sev 1', t: 'num' }, { k: 'clotting', label: 'clotting per second', t: 'num', step: 0.001 }, { k: 'lethalAt', label: 'lethal at severity', t: 'num', step: 0.01 },
    { k: 'statuses', label: 'status contributions', t: 'list', newItem: () => ({ id: 'limp', weight: 1 }), item: { k: 's', t: 'obj', fields: [{ k: 'id', label: 'status', t: 'select', opts: (c) => ids(c.content.statuses) }, { k: 'weight', t: 'num', step: 0.1 }, { k: 'locations', label: 'only at', t: 'multi', opts: L(BODY_LOCS) }] } },
    { k: 'progression', t: 'list', hint: 'Delayed and ongoing consequences', newItem: () => ({ afterS: 10 }), item: { k: 'p', t: 'obj', fields: [{ k: 'afterS', label: 'after (s)', t: 'num' }, { k: 'everyS', label: 'repeat every (s)', t: 'num' }, { k: 'unless', label: 'unless treated to', t: 'select', optional: true, opts: L(['stabilized', 'basic', 'advanced']) }, { k: 'severityDelta', t: 'num', step: 0.01 }, { k: 'maxSeverity', t: 'num', step: 0.05 }, { k: 'consciousness', label: 'consciousness loss', t: 'num' }, { k: 'note', t: 'text' },
      { k: 'status', t: 'obj', optional: true, fields: [{ k: 'id', t: 'select', opts: (c) => ids(c.content.statuses) }, { k: 'durationS', t: 'num' }, { k: 'intensity', t: 'num', step: 0.1 }] }] } },
    { k: 'treatment', t: 'obj', optional: true, fields: [{ k: 'minLevel', t: 'select', opts: L(['stabilized', 'basic', 'advanced']) }, { k: 'recoveryDaysPerSeverity', t: 'num' }] },
  ],
  status: [
    { k: 'description', t: 'textarea' }, { k: 'color', t: 'color' }, { k: 'visible', t: 'bool' }, { k: 'limbScoped', label: 'limb scoped', t: 'select', optional: true, opts: L(['arm', 'leg']) },
    { k: 'modifiers', t: 'obj', hint: 'Multipliers (1 = no change) applied in proportion to intensity', fields: [
      ...['accelMult', 'maxSpeedMult', 'brakeMult', 'strikeMult', 'gripMult', 'balanceRegenMult', 'actionSpeedMult', 'painMult', 'staminaRegenMult', 'bleedMult'].map((k) => ({ k, t: 'num', step: 0.05 }) as Field),
      { k: 'reactionAdd', label: 'reaction +s', t: 'num', step: 0.01 }, { k: 'aimJitter', t: 'num', step: 0.05 }, { k: 'canAct', t: 'bool' }, { k: 'canMove', t: 'bool' }, { k: 'forceProne', t: 'bool' }] },
    { k: 'threshold', t: 'obj', optional: true, hint: 'Applied automatically when a condition crosses a value', fields: [{ k: 'condition', t: 'select', opts: L(['consciousness', 'blood', 'stamina', 'pain', 'balance']) }, { k: 'below', t: 'num' }, { k: 'above', t: 'num' }, { k: 'graded', t: 'bool' }] },
    { k: 'dot', label: 'damage over time', t: 'obj', optional: true, fields: [{ k: 'injury', t: 'select', opts: (c) => ids(c.content.injuries) }, { k: 'severityPerS', t: 'num', step: 0.01 }, { k: 'location', t: 'select', opts: L(BODY_LOCS) }] },
  ],
  healing: [
    { k: 'description', t: 'textarea' }, { k: 'durationS', label: 'duration (s)', t: 'num' }, { k: 'consumesItem', label: 'consumes item', t: 'select', optional: true, opts: (c) => ids(c.content.objects) }, { k: 'selfOnly', t: 'bool' },
    { k: 'appliesTo', t: 'obj', optional: true, fields: [{ k: 'tags', t: 'tags' }, { k: 'maxSeverity', t: 'num', step: 0.05 }, { k: 'mode', t: 'select', opts: L(['mostSevere', 'all']) }] },
    { k: 'effects', t: 'list', newItem: () => ({ type: 'stabilize' }), item: { k: 'e', t: 'variant', key: 'type', variants: {
      suppress: [{ k: 'statusId', t: 'select', opts: (c) => ids(c.content.statuses) }, { k: 'durationS', t: 'num' }, { k: 'intensity', t: 'num', step: 0.1 }], stabilize: [],
      treat: [{ k: 'level', t: 'select', opts: L(['basic', 'advanced']) }], restore: [{ k: 'amount', label: 'severity removed', t: 'num', step: 0.05 }],
      restoreCondition: [{ k: 'condition', t: 'select', opts: L(['consciousness', 'blood', 'stamina', 'pain', 'balance']) }, { k: 'amount', t: 'num' }],
      removeStatus: [{ k: 'statusId', t: 'select', opts: (c) => ids(c.content.statuses) }] } } },
  ],
  ability: [
    { k: 'description', t: 'textarea' }, { k: 'icon', t: 'text' }, { k: 'ability', label: 'must be granted', t: 'bool', hint: 'only characters with this ability can use it' }, { k: 'hidden', t: 'bool' },
    { k: 'kind', t: 'select', opts: L(['strike', 'grab', 'tackle', 'push', 'throw', 'drop', 'posture', 'treat', 'use', 'equip', 'unequip', 'give', 'interact', 'wait', 'guard', 'projectile', 'stow', 'draw']) },
    { k: 'timing', t: 'obj', fields: [{ k: 'windup', t: 'num', step: 0.01 }, { k: 'active', t: 'num', step: 0.01 }, { k: 'recovery', t: 'num', step: 0.01 }] },
    { k: 'volume', t: 'variant', key: 'shape', variants: { box: [{ k: 'near', t: 'num', step: 0.05 }, { k: 'far', t: 'num', step: 0.05 }, { k: 'width', t: 'num', step: 0.05 }], arc: [{ k: 'radius', t: 'num', step: 0.05 }, { k: 'arcDeg', t: 'num' }], circle: [{ k: 'radius', t: 'num', step: 0.05 }], body: [], projectile: [], none: [] } },
    { k: 'reach', label: 'reach (m)', t: 'num', step: 0.05 }, { k: 'heights', t: 'multi', opts: L(['low', 'mid', 'high']) }, { k: 'defaultHeight', t: 'select', optional: true, opts: L(['low', 'mid', 'high']) },
    { k: 'limb', t: 'select', optional: true, opts: L(['arm', 'leg', 'body']) }, { k: 'interruptible', t: 'bool' },
    { k: 'requires', t: 'obj', optional: true, fields: [{ k: 'freeHand', t: 'bool' }, { k: 'heldItem', t: 'bool' }, { k: 'weaponAction', label: 'weapon must allow it', t: 'bool' }, { k: 'postures', t: 'multi', opts: L(['standing', 'crouching', 'prone']) }] },
    { k: 'damage', t: 'obj', optional: true, fields: [{ k: 'type', t: 'select', opts: (c) => [['weapon', 'weapon'], ...DMG(c)] }, { k: 'base', t: 'num', step: 0.1 }, { k: 'strScale', label: 'per strength', t: 'num', step: 0.01 }] },
    { k: 'impulse', t: 'num' }, { k: 'balanceCost', t: 'num' }, { k: 'staminaCost', t: 'num' }, { k: 'posture', t: 'select', optional: true, opts: L(['standing', 'crouching', 'prone']) },
    { k: 'healingId', label: 'healing method', t: 'select', optional: true, opts: (c) => ids(c.content.healing) },
    { k: 'lunge', t: 'obj', optional: true, fields: [{ k: 'speed', t: 'num' }, { k: 'accel', t: 'num' }] },
    { k: 'projectile', t: 'obj', optional: true, fields: [{ k: 'speed', t: 'num' }, { k: 'damageType', t: 'select', opts: DMG }, { k: 'magnitude', t: 'num' }, { k: 'radius', t: 'num', step: 0.01 }, { k: 'color', t: 'color' }] },
    { k: 'statusOnHit', t: 'obj', optional: true, fields: [{ k: 'id', label: 'status', t: 'select', opts: (c) => ids(c.content.statuses) }, { k: 'durationS', t: 'num' }, { k: 'intensity', t: 'num', step: 0.1 }] },
    { k: 'sfx', label: 'sound', t: 'select', optional: true, opts: (c) => ids(c.content.sfx, (_, k) => k) },
  ],
  characterTemplate: [
    { k: 'attributes', t: 'obj', fields: ['strength', 'agility', 'toughness', 'willpower'].map((k) => ({ k, t: 'num', min: 1, max: 20 }) as Field) },
    { k: 'body', t: 'obj', fields: [{ k: 'radius', t: 'num', step: 0.01 }, { k: 'height', t: 'num', step: 0.01 }, { k: 'mass', t: 'num' }] },
    { k: 'movement', t: 'obj', fields: ['accel', 'brake', 'walk', 'run', 'sprint'].map((k) => ({ k, t: 'num', step: 0.1 }) as Field) },
    appearance, { k: 'skinId', label: 'token skin', t: 'select', optional: true, opts: (c) => ids(c.content.skins, (_, k) => k) },
    { k: 'abilities', t: 'multi', opts: (c) => ids(c.content.actions).filter(([k]) => c.content.actions[k]?.ability) },
    { k: 'startingItems', t: 'list', newItem: () => ({ defId: 'knife', where: 'inventory' }), item: { k: 'i', t: 'obj', fields: [{ k: 'defId', label: 'item', t: 'select', opts: (c) => ids(c.content.objects).filter(([k]) => c.content.objects[k]?.pickup) }, { k: 'where', t: 'select', opts: L(['inventory', 'right', 'left', 'equipped']) }] } },
    { k: 'npc', label: 'NPC template', t: 'bool' },
  ],
  skin: [appearance],
  vfx: [{ k: 'preset', t: 'select', opts: L(['burst', 'ring', 'sparks', 'smoke', 'splinters', 'flash']) }, { k: 'color', t: 'color' }, { k: 'radius', t: 'num', step: 0.1 }, { k: 'durationS', t: 'num', step: 0.1 }],
  sfx: [{ k: 'preset', t: 'select', opts: L(['thud', 'crack', 'boom', 'swish', 'clang', 'splash', 'tone']) }, { k: 'freq', t: 'num' }, { k: 'durationS', t: 'num', step: 0.05 }, { k: 'volume', t: 'num', min: 0, max: 1, step: 0.05 }],
  map: [{ k: 'bounds', t: 'obj', fields: [{ k: 'w', t: 'num' }, { k: 'h', t: 'num' }] }, { k: 'defaultFriction', t: 'num', step: 0.05 }],
};

export const NEW_DATA: Record<string, () => any> = {
  object: () => ({ shape: { type: 'circle', r: 0.4 }, height: 1, mass: 30, solid: true, durability: 10, appearance: { color: '#8a7a5a', glyph: '◆' }, states: [], behaviors: [] }),
  terrain: () => ({ friction: 0.8, appearance: { color: '#556677' } }),
  injury: () => ({ tags: [], pain: 20, immediate: { pain: 20 }, statuses: [], visible: true, treatment: { minLevel: 'basic', recoveryDaysPerSeverity: 7 } }),
  status: () => ({ modifiers: {}, color: '#cccccc' }),
  healing: () => ({ durationS: 2, effects: [{ type: 'stabilize' }] }),
  ability: () => ({ kind: 'strike', timing: { windup: 0.2, active: 0.1, recovery: 0.2 }, volume: { shape: 'box', near: 0.15, far: 0.8, width: 0.3 }, reach: 0.8, damage: { type: 'blunt', base: 3 }, impulse: 40, interruptible: true, ability: true, icon: '✦' }),
  characterTemplate: () => ({ attributes: { strength: 10, agility: 10, toughness: 10, willpower: 10 }, body: { radius: 0.3, height: 1.8, mass: 75 }, movement: { accel: 8, brake: 12, walk: 1.6, run: 4.2, sprint: 7 }, appearance: { color: '#3a7bd5', glyph: '●' }, startingItems: [] }),
  skin: () => ({ appearance: { color: '#3a7bd5', glyph: '●' } }),
  vfx: () => ({ preset: 'burst', color: '#ff8020', radius: 1, durationS: 0.6 }),
  sfx: () => ({ preset: 'thud', freq: 100, durationS: 0.2, volume: 0.5 }),
  map: () => ({ bounds: { w: 20, h: 14 }, terrain: [], objects: [] }),
};
