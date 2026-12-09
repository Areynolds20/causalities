// Core data model shared by engine, server and client.
import type { Vec2 } from './math';
export type { Vec2 };

export type BodyLoc = 'head' | 'torso' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg';
export const BODY_LOCS: BodyLoc[] = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];
export type Posture = 'standing' | 'crouching' | 'prone' | 'falling';
export type DamageType = string; // core: blunt, cut, pierce, burn, crush
export type HeightName = 'low' | 'mid' | 'high';
export type HeightSpec = HeightName | number;
export type Hand = 'left' | 'right';
export type ConditionKey = 'consciousness' | 'blood' | 'stamina' | 'pain' | 'balance';
export type TreatLevel = 'none' | 'stabilized' | 'basic' | 'advanced';
export type Gait = 'walk' | 'run' | 'sprint';

// ------------------------------------------------------------------ Content definitions
export type ShapeDef = { type: 'circle'; r: number } | { type: 'rect'; w: number; h: number };
export interface AppearanceDef { color?: string; glyph?: string; image?: string; opacity?: number; outline?: string }
export interface DamageSpec { type: DamageType; magnitude: number; location?: BodyLoc | 'legs' | 'upper' | 'random' }
export interface HazardDef {
  onFall?: DamageSpec;                       // character falls/lands within the area
  onEnter?: DamageSpec & { minSpeed?: number; intervalS?: number }; // character footprint enters (repeats every intervalS)
  status?: { id: string; durationS: number; intensity?: number }; // status applied on enter
}
export interface ObjectStateDef {
  id: string; label?: string; appearance?: AppearanceDef; shape?: ShapeDef; height?: number;
  solid?: boolean; hazard?: HazardDef; friction?: number;
}
export type TriggerDef =
  | { type: 'damaged'; minMagnitude?: number; damageTypes?: string[] }
  | { type: 'durabilityBelow'; value: number }
  | { type: 'stateEnter'; state: string }
  | { type: 'contact'; minSpeed?: number }
  | { type: 'fallOnto' }
  | { type: 'enterArea' }
  | { type: 'interact' }
  | { type: 'timer'; afterS: number; state?: string };
export interface ConditionDef { inStates?: string[]; chance?: number }
export type EffectDef = { delayS?: number } & (
  | { type: 'setState'; state: string }
  | { type: 'damageSelf'; amount: number }
  | { type: 'spawn'; assetId: string; count?: number; radius?: number; impulse?: number }
  | { type: 'remove' }
  | { type: 'explode'; radius: number; magnitude: number; damageType?: DamageType; impulse?: number }
  | { type: 'injure'; target: 'triggerer' | 'area'; radius?: number; damage: DamageSpec }
  | { type: 'applyStatus'; target: 'triggerer' | 'area'; radius?: number; statusId: string; durationS: number; intensity?: number }
  | { type: 'impulse'; target: 'triggerer' | 'area'; radius?: number; magnitude: number }
  | { type: 'vfx'; vfxId?: string; preset?: string; color?: string; radius?: number }
  | { type: 'sfx'; sfxId?: string; preset?: string }
);
export interface BehaviorDef { name?: string; trigger: TriggerDef; conditions?: ConditionDef; effects: EffectDef[] }

export interface WeaponDef { actions: string[]; damageType: DamageType; damageMult: number; reach: number; speedMult: number }
export interface ArmorDef { slot: string; covers: BodyLoc[]; protection: Record<string, number>; speedMult?: number }
export interface ObjectDef {
  shape: ShapeDef; height: number; mass: number; solid: boolean; fixed?: boolean; friction?: number;
  durability: number; pickup?: boolean; hands?: 1 | 2; weapon?: WeaponDef; armor?: ArmorDef;
  consumable?: { healingId: string }; throwable?: { damageType: DamageType; damageMult: number };
  states?: ObjectStateDef[]; initialState?: string; behaviors?: BehaviorDef[];
  appearance: AppearanceDef; interactable?: boolean; hiddenByDefault?: boolean;
}

export type VolumeDef =
  | { shape: 'box'; near: number; far: number; width: number }
  | { shape: 'arc'; radius: number; arcDeg: number }
  | { shape: 'circle'; radius: number }
  | { shape: 'body' }
  | { shape: 'projectile' }
  | { shape: 'none' };

export type ActionKind =
  | 'strike' | 'grab' | 'tackle' | 'push' | 'throw' | 'drop' | 'posture' | 'treat' | 'use' | 'equip' | 'unequip'
  | 'give' | 'interact' | 'wait' | 'guard' | 'projectile' | 'stow' | 'draw';
export interface ActionDef {
  name: string; description?: string; icon?: string; kind: ActionKind;
  timing: { windup: number; active: number; recovery: number };
  volume: VolumeDef; reach: number; heights?: HeightName[]; defaultHeight?: HeightName;
  requires?: { freeHand?: boolean; heldItem?: boolean; weaponAction?: boolean; postures?: Posture[]; item?: string };
  limb?: 'arm' | 'leg' | 'body';
  damage?: { type: DamageType | 'weapon'; base: number; strScale?: number };
  impulse?: number; balanceCost?: number; staminaCost?: number; interruptible?: boolean;
  lunge?: { speed: number; accel: number }; posture?: Posture; healingId?: string;
  projectile?: { speed: number; damageType: DamageType; magnitude: number; radius: number; color?: string };
  statusOnHit?: { id: string; durationS: number; intensity?: number };
  vfx?: string; sfx?: string; hidden?: boolean;
  ability?: boolean; // must be granted via the character sheet's abilities list
}

export interface ProgressionRule {
  afterS: number; everyS?: number; unless?: TreatLevel;
  severityDelta?: number; maxSeverity?: number;
  status?: { id: string; durationS?: number; intensity?: number }; consciousness?: number; note?: string;
}
export interface InjuryDef {
  name: string; description?: string; tags: string[];
  immediate?: { pain?: number; consciousness?: number; balance?: number; stamina?: number };
  bleed?: number; pain?: number; clotting?: number; lethalAt?: number; visible?: boolean;
  stacking?: 'merge' | 'separate'; // repeated trauma at one location escalates one record (merge) or adds wounds (separate)
  statuses?: { id: string; weight: number; locations?: BodyLoc[] }[];
  progression?: ProgressionRule[];
  treatment?: { minLevel: TreatLevel; recoveryDaysPerSeverity: number };
}
export interface StatusModifiers {
  accelMult?: number; maxSpeedMult?: number; brakeMult?: number; reactionAdd?: number; strikeMult?: number;
  gripMult?: number; balanceRegenMult?: number; actionSpeedMult?: number; aimJitter?: number; painMult?: number;
  staminaRegenMult?: number; bleedMult?: number; canAct?: boolean; canMove?: boolean; forceProne?: boolean;
}
export interface StatusDef {
  name: string; description?: string; color?: string; icon?: string; modifiers: StatusModifiers;
  limbScoped?: 'arm' | 'leg'; visible?: boolean;
  threshold?: { condition: ConditionKey; below?: number; above?: number; graded?: boolean };
  dot?: { injury: string; severityPerS: number; location: BodyLoc };
}
export type HealingEffect =
  | { type: 'suppress'; statusId: string; durationS: number; intensity?: number }
  | { type: 'stabilize' }
  | { type: 'treat'; level: 'basic' | 'advanced' }
  | { type: 'restore'; amount: number }
  | { type: 'restoreCondition'; condition: ConditionKey; amount: number }
  | { type: 'removeStatus'; statusId: string };
export interface HealingDef {
  name: string; description?: string; durationS: number; consumesItem?: string; selfOnly?: boolean;
  appliesTo?: { tags?: string[]; maxSeverity?: number; mode?: 'mostSevere' | 'all' }; effects: HealingEffect[];
}
export interface DamageRule {
  minMag: number; maxMag?: number; injury: string; chance?: number; locations?: BodyLoc[];
  severity: { base: number; perMag: number; max?: number };
}
export interface TerrainDef { label?: string; friction: number; appearance: AppearanceDef; hazard?: HazardDef }
export interface VfxDef { preset: 'burst' | 'ring' | 'sparks' | 'smoke' | 'splinters' | 'flash'; color: string; radius: number; durationS: number }
export interface SfxDef { preset: 'thud' | 'crack' | 'boom' | 'swish' | 'clang' | 'splash' | 'tone'; freq?: number; durationS?: number; volume?: number; audio?: string }
export interface SkinDef { appearance: AppearanceDef }

export interface Content {
  objects: Record<string, ObjectDef & { name: string }>;
  injuries: Record<string, InjuryDef>;
  statuses: Record<string, StatusDef>;
  healing: Record<string, HealingDef>;
  actions: Record<string, ActionDef>;
  damageRules: Record<string, DamageRule[]>;
  terrains: Record<string, TerrainDef>;
  vfx: Record<string, VfxDef>;
  sfx: Record<string, SfxDef>;
  skins: Record<string, SkinDef>;
}

// ------------------------------------------------------------------ World state
export interface TerrainRegion {
  id: string; terrainId?: string; label?: string;
  shape: { type: 'rect'; x: number; y: number; w: number; h: number } | { type: 'poly'; pts: Vec2[] };
  friction: number; color?: string; hazard?: HazardDef;
}
export type ItemLocation =
  | { type: 'world' }
  | { type: 'held'; by: string; hand: Hand }
  | { type: 'inventory'; by: string }
  | { type: 'equipped'; by: string; slot: string };

export interface EntityCommon {
  id: string; name: string; pos: Vec2; vel: Vec2; z: number; vz: number; facing: number;
  hidden?: boolean; removed?: boolean; notes?: string;
}
export interface ObjectEntity extends EntityCommon {
  kind: 'object'; defId: string; state: string; durability: number; location: ItemLocation; rot: number;
  airborne?: { by: string; orderId: string; damageType: DamageType; mult: number; magnitude?: number; radius?: number; spentOnHit?: boolean; projectileOnly?: boolean };
  timers: { key: string; atTick: number; behavior: number; effect?: number; cause: string; triggerer?: string }[];
  hazardTicks?: Record<string, number>;
}
export interface CharacterSheet {
  attributes: { strength: number; agility: number; toughness: number; willpower: number };
  skills: Record<string, number>;
  body: { radius: number; height: number; mass: number };
  movement: { accel: number; brake: number; walk: number; run: number; sprint: number };
  appearance: AppearanceDef; skinId?: string; abilities: string[]; notes?: string; templateId?: string;
  dominant?: Hand; custom?: Record<string, string | number>;
}
export interface Conditions { consciousness: number; blood: number; stamina: number; pain: number; balance: number }
export interface Injury {
  id: string; defId: string; location: BodyLoc; severity: number; createdTick: number; treatment: TreatLevel;
  bleedFactor: number; fired: number[]; lastFired: Record<string, number>; recoveryS?: number; recoveryTotalS?: number;
  initialSeverity?: number; source?: string;
}
export interface TimedStatus { id: string; intensity: number; untilTick: number | null; source?: string }
export interface MoveOrder { target: Vec2; gait: Gait; stop: boolean }
export interface ActionOrder {
  id: string; actionId: string; target?: Vec2; height?: HeightSpec; itemId?: string; hand?: Hand; healingId?: string;
  intended?: string; // set by the engine: what occupied the target point when the order was given
}
export interface ActiveAction {
  order: ActionOrder; actionId: string; start: number; activeStart: number; activeEnd: number; recoveryEnd: number;
  aim: number; aimPoint: Vec2; zBand: [number, number]; hand: Hand | null; phase: 'windup' | 'active' | 'recovery';
  hit: boolean; sweepPrev?: number; intended?: string; priority: number; startCause?: string;
}
export interface CharOrders { move: MoveOrder | null; queue: ActionOrder[]; active: ActiveAction | null }
export interface CharacterEntity extends EntityCommon {
  kind: 'character'; characterId?: string; controller: { type: 'player' | 'npc'; userId?: string };
  sheet: CharacterSheet; posture: Posture; postureUntil?: number; fallKey?: string; hz?: Record<string, number>; conditions: Conditions; injuries: Injury[];
  timedStatuses: TimedStatus[]; hands: { left: string | null; right: string | null }; orders: CharOrders;
  alive: boolean; conscious: boolean;
}
export type Entity = CharacterEntity | ObjectEntity;

export interface WorldState {
  id: string; name: string; tick: number; turn: number; seed: string; bounds: { w: number; h: number };
  defaultFriction: number; terrain: TerrainRegion[]; entities: Record<string, Entity>;
}

// ------------------------------------------------------------------ Turn input / output
export interface TurnOrders {
  characterId: string;
  move?: MoveOrder | 'stop' | 'keep';
  actions?: ActionOrder[]; // replaces pending queue when present
  cancelActive?: boolean;
}

export type InsertEffect =
  | { kind: 'injure'; target: string; injury: string; location: BodyLoc; severity: number }
  | { kind: 'damage'; target: string; damage: DamageSpec }
  | { kind: 'incapacitate'; target: string }
  | { kind: 'knockdown'; target: string }
  | { kind: 'impulse'; target: string; vec: Vec2 }
  | { kind: 'setState'; target: string; state: string }
  | { kind: 'trigger'; target: string; behavior: number }
  | { kind: 'spawn'; assetId: string; pos: Vec2 }
  | { kind: 'remove'; target: string }
  | { kind: 'status'; target: string; statusId: string; durationS: number; intensity?: number }
  | { kind: 'kill'; target: string }
  | { kind: 'narrate'; text: string };
export interface EntityPatch {
  pos?: Vec2; vel?: Vec2; facing?: number; posture?: Posture; conditions?: Partial<Conditions>; state?: string;
  durability?: number; hidden?: boolean; clearOrders?: boolean;
}
export type Intervention =
  | { id: string; type: 'suppress'; eventKey: string; note?: string }
  | { id: string; type: 'modify'; eventKey: string; changes: Record<string, any>; note?: string }
  | { id: string; type: 'insert'; tick: number; effect: InsertEffect; note?: string }
  | { id: string; type: 'setEntity'; tick: number; target: string; patch: EntityPatch; note?: string };

export interface SimEvent {
  key: string; tick: number; type: string; actor?: string; target?: string; at?: Vec2;
  data: Record<string, any>; causes: string[]; summary: string;
  dm?: { inserted?: boolean; modified?: boolean; suppressed?: boolean };
  fx?: { vfx?: string | VfxDef; sfx?: string | SfxDef; text?: string; color?: string };
}
/** Per-entity frame sample: x, y, facing, postureCode, z, stateIndex(-1 if n/a), removed(0/1). */
export type FrameSample = [number, number, number, number, number];
export interface Frame { tick: number; e: Record<string, FrameSample> }
export interface SimResult { events: SimEvent[]; frames: Frame[]; endState: WorldState; startTick: number; endTick: number; warnings: string[] }
