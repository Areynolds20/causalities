// Wire protocol shared by server and browser client.
import type { CharacterSheet, Content, Frame, Intervention, SimEvent, TurnOrders, WorldState } from './types';
import type { TimelineDiff } from './engine/timeline';

export type Role = 'dm' | 'player';
export interface UserInfo { id: string; username: string; displayName: string }
export interface MemberView { userId: string; name: string; role: Role; online: boolean }
export interface WorldSummary { id: string; name: string; kind: 'encounter' | 'sandbox'; turn: number; active: boolean; phase: string }
export interface CampaignSettings { autoSimulate: boolean; autoApprove: boolean; revealConditions: boolean; allowPlayerCharacters: boolean; playbackSpeed: number }
export const DEFAULT_SETTINGS: CampaignSettings = { autoSimulate: true, autoApprove: false, revealConditions: false, allowPlayerCharacters: true, playbackSpeed: 0.35 };

export interface CharacterRecord {
  id: string; campaignId: string; name: string; controllerUserId: string | null; sheet: CharacterSheet; state: CharacterPersistentState;
  worldId: string | null; updatedAt: number;
}
export interface PersistedItem { id: string; defId: string; name: string; state: string; durability: number; location: { type: 'held'; hand: 'left' | 'right' } | { type: 'inventory' } | { type: 'equipped'; slot: string } }
export interface CharacterPersistentState {
  conditions: { consciousness: number; blood: number; stamina: number; pain: number; balance: number };
  injuries: any[]; timedStatuses: any[]; alive: boolean; conscious: boolean; items: PersistedItem[]; clockTick: number;
}

export interface ReviewView {
  orders: TurnOrders[]; interventions: Intervention[]; canUndo: boolean; canRedo: boolean;
  events: SimEvent[]; removedEvents: SimEvent[]; diff: TimelineDiff; frames: Frame[]; startTick: number; endTick: number;
  warnings: string[]; endState: WorldState; error?: string;
}
export interface SessionView {
  phase: 'planning' | 'review'; turn: number;
  ready: Record<string, boolean>; submitted: Record<string, boolean>; expected: string[];
  mine?: { orders: TurnOrders[]; submissionId: string } | null;
  all?: Record<string, { orders: TurnOrders[]; at: number; name: string }>;
  review?: ReviewView | null; lastTurn: number | null;
}
export interface CampaignView {
  version: number;
  campaign: { id: string; name: string; joinCode?: string; settings: CampaignSettings };
  me: { userId: string; role: Role; name: string };
  members: MemberView[]; worlds: WorldSummary[]; activeWorldId: string | null; focusWorldId: string | null;
  world: WorldState | null; session: SessionView | null; characters: CharacterRecord[]; content: Content;
}
export interface PlaybackMsg { t: 'playback'; campaignId: string; worldId: string; turn: number; startTick: number; endTick: number; events: SimEvent[]; frames: Frame[]; startState: WorldState; endState: WorldState; revealed: boolean }

export type ClientMsg =
  | { t: 'auth'; token: string }
  | { t: 'sub'; campaignId: string; worldId?: string }
  | { t: 'unsub' }
  | { t: 'cmd'; id: string; cmd: Command }
  | { t: 'ping' };
export type ServerMsg =
  | { t: 'authed'; user: UserInfo } | { t: 'err'; error: string } | { t: 'view'; view: CampaignView }
  | { t: 'res'; id: string; ok: boolean; data?: any; error?: string } | PlaybackMsg | { t: 'pong' } | { t: 'notice'; text: string; level?: 'info' | 'warn' };

export type WorldEditOp =
  | { op: 'placeObject'; defId: string; pos: { x: number; y: number }; rot?: number; hidden?: boolean; state?: string }
  | { op: 'placeCharacter'; characterId: string; pos: { x: number; y: number } }
  | { op: 'placeTemplate'; templateId: string; pos: { x: number; y: number }; name?: string }
  | { op: 'moveEntity'; id: string; pos: { x: number; y: number }; facing?: number; rot?: number }
  | { op: 'updateEntity'; id: string; patch: Record<string, any> }
  | { op: 'removeEntity'; id: string }
  | { op: 'addTerrain'; terrainId: string; shape: { type: 'rect'; x: number; y: number; w: number; h: number } }
  | { op: 'removeTerrain'; id: string }
  | { op: 'setBounds'; w: number; h: number }
  | { op: 'giveItem'; characterId: string; defId: string; where: 'inventory' | 'left' | 'right' | 'equipped' }
  | { op: 'adjustCharacter'; id: string; conditions?: Record<string, number>; addInjury?: { defId: string; location: string; severity: number }; removeInjury?: string; healingId?: string; posture?: string; revive?: boolean }
  | { op: 'clearOrders'; id: string };

export type Command =
  | { type: 'submitOrders'; worldId: string; turn: number; orders: any[]; submissionId: string }
  | { type: 'setReady'; worldId: string; ready: boolean }
  | { type: 'getPlayback'; worldId: string; turn?: number }
  | { type: 'focusWorld'; worldId: string }
  | { type: 'setActiveWorld'; worldId: string | null }
  | { type: 'simulate'; worldId: string }
  | { type: 'timeline'; worldId: string; op: 'add' | 'remove' | 'undo' | 'redo' | 'reset'; intervention?: any; interventionId?: string }
  | { type: 'approve'; worldId: string; reveal?: boolean }
  | { type: 'reopen'; worldId: string }
  | { type: 'editWorld'; worldId: string; ops: WorldEditOp[] }
  | { type: 'sandboxReset'; worldId: string }
  | { type: 'sandboxSave'; worldId: string }
  | { type: 'saveAsMap'; worldId: string; name: string };
