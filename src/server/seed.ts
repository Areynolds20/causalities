// Demonstration campaign: "The Brass Lantern" tavern brawl plus a barrel-testing sandbox.
import type { Auth } from './auth';
import type { GameService } from './game';
import type { Db } from './db';
import type { UserInfo } from '../shared/protocol';

export const DEMO_USERS = [
  { username: 'dm', password: 'dungeon-master', displayName: 'Dungeon Master' },
  { username: 'alice', password: 'player-alice', displayName: 'Alice' },
  { username: 'bob', password: 'player-bob', displayName: 'Bob' },
];

export function seedDemo(db: Db, auth: Auth, game: GameService): { campaignId: string } | null {
  if (db.get("SELECT 1 FROM users WHERE username = 'dm'")) return null;
  const users: Record<string, UserInfo> = {};
  for (const u of DEMO_USERS) users[u.username] = auth.register(u.username, u.password, u.displayName).user;
  return createDemoCampaign(game, users.dm, { alice: users.alice, bob: users.bob });
}

/**
 * Build "The Brass Lantern" for any DM. With no players given, Ana and Bram start unassigned,
 * so the DM hands them to whoever joins (Characters tab). Used by the demo seed and by the
 * lobby's "Create demo campaign" button on hosted servers.
 */
export function createDemoCampaign(game: GameService, dm: UserInfo, players: { alice?: UserInfo; bob?: UserInfo } = {}): { campaignId: string } {
  const users: Record<string, UserInfo | undefined> = { dm, ...players };
  const { id: cid } = game.createCampaign(dm, 'The Brass Lantern');
  const code = game.db.get<any>('SELECT join_code FROM campaigns WHERE id = ?', cid).join_code;
  if (users.alice) game.joinByCode(users.alice, code); if (users.bob) game.joinByCode(users.bob, code);

  // ---- custom assets that showcase the asset system
  game.createAsset(dm, cid, { kind: 'object', key: 'barCounter', category: 'Furniture', name: 'Bar counter', folder: 'Tavern', tags: ['tavern'],
    data: { shape: { type: 'rect', w: 1.2, h: 0.6 }, height: 1.1, mass: 400, solid: true, fixed: true, durability: 999, appearance: { color: '#5b3a22', glyph: '' } } });
  game.createAsset(dm, cid, { kind: 'object', key: 'lantern', category: 'Environmental objects', name: 'Oil lantern', folder: 'Tavern', tags: ['tavern', 'fire'],
    data: { shape: { type: 'circle', r: 0.15 }, height: 1.1, mass: 1.5, solid: true, durability: 2, appearance: { color: '#f0c040', glyph: '🏮' }, initialState: 'lit',
      states: [{ id: 'lit', label: 'Lit' }, { id: 'smashed', label: 'Smashed', solid: false, height: 0.05, appearance: { color: '#553311', glyph: '✳', opacity: 0.7 } }],
      behaviors: [{ name: 'Smashes and spills burning oil', trigger: { type: 'durabilityBelow', value: 1 }, conditions: { inStates: ['lit'] },
        effects: [{ type: 'setState', state: 'smashed' }, { type: 'spawn', assetId: 'fire', count: 1, radius: 0 }, { type: 'vfx', preset: 'flash', color: '#ffb040', radius: 1.2 }, { type: 'sfx', preset: 'crack' }] }] } });
  game.createAsset(dm, cid, { kind: 'object', key: 'aleKeg', category: 'Environmental objects', name: 'Ale keg', folder: 'Tavern', tags: ['tavern'],
    data: { shape: { type: 'circle', r: 0.3 }, height: 0.7, mass: 45, solid: true, durability: 10, friction: 0.5, appearance: { color: '#a0642a', glyph: '🍺' }, initialState: 'full',
      states: [{ id: 'full', label: 'Full' }, { id: 'burst', label: 'Burst', solid: false, height: 0.05, friction: 0.25, appearance: { color: '#c89a40', opacity: 0.55 } }],
      behaviors: [{ name: 'Bursts, flooding the floor', trigger: { type: 'durabilityBelow', value: 1 }, conditions: { inStates: ['full'] },
        effects: [{ type: 'setState', state: 'burst' }, { type: 'sfx', preset: 'splash' }, { type: 'vfx', preset: 'ring', color: '#e0b050', radius: 1.4 }] }] } });

  // ---- tavern encounter
  const rt = game.runtime(cid);
  const wid = [...rt.worlds.keys()][0];
  game.renameWorld(dm, cid, wid, 'Brawl at the Brass Lantern');
  const w = game.world(cid, wid); w.state.bounds = { w: 22, h: 14 }; w.state.terrain = [];
  const conn = { id: 'seed', user: dm, campaignId: cid, focusWorldId: wid, contentVersionSent: 0, send() {} };
  const P = (x: number, y: number) => ({ x, y });
  game.handleCommand(conn, { type: 'editWorld', worldId: wid, ops: [
    { op: 'setBounds', w: 22, h: 14 },
    { op: 'addTerrain', terrainId: 'floor', shape: { type: 'rect', x: 0, y: 0, w: 22, h: 14 } },
    { op: 'addTerrain', terrainId: 'ice', shape: { type: 'rect', x: 17, y: 0, w: 5, h: 4 } },
    { op: 'addTerrain', terrainId: 'mud', shape: { type: 'rect', x: 0, y: 12.5, w: 6, h: 1.5 } },
    ...[2.6, 3.8, 5.0, 6.2].map((x) => ({ op: 'placeObject' as const, defId: 'barCounter', pos: P(x, 3.2) })),
    { op: 'placeObject', defId: 'barrel', pos: P(2.4, 1.4) }, { op: 'placeObject', defId: 'barrel', pos: P(3.3, 1.4) }, { op: 'placeObject', defId: 'aleKeg', pos: P(4.4, 1.5) },
    { op: 'placeObject', defId: 'medkit', pos: P(5.0, 2.3) },
    { op: 'placeObject', defId: 'table', pos: P(6.5, 7) }, { op: 'placeObject', defId: 'knife', pos: P(6.6, 7.0) },
    { op: 'placeObject', defId: 'table', pos: P(10.5, 9.2) }, { op: 'placeObject', defId: 'lantern', pos: P(10.6, 9.2) },
    { op: 'placeObject', defId: 'table', pos: P(14.5, 6), rot: 1.5708 }, { op: 'placeObject', defId: 'knife', pos: P(14.5, 6.2) },
    { op: 'placeObject', defId: 'pillar', pos: P(9, 4.6) }, { op: 'placeObject', defId: 'pillar', pos: P(13, 4.6) },
    { op: 'placeObject', defId: 'explosiveBarrel', pos: P(19.2, 6.2) }, { op: 'placeObject', defId: 'barrel', pos: P(18.4, 7.3) }, { op: 'placeObject', defId: 'barrel', pos: P(20.1, 7.1) },
    { op: 'placeObject', defId: 'crate', pos: P(19.6, 9.4) }, { op: 'placeObject', defId: 'crate', pos: P(20.6, 9.4) },
    { op: 'placeObject', defId: 'oilSlick', pos: P(11.5, 11.6) }, { op: 'placeObject', defId: 'fire', pos: P(1.2, 9.5) },
    { op: 'placeObject', defId: 'spikeTrap', pos: P(20.6, 12.6) }, { op: 'placeObject', defId: 'rock', pos: P(16.2, 12.2) }, { op: 'placeObject', defId: 'rock', pos: P(16.6, 12.5) },
  ] });
  // Characters
  const ana = game.createCharacter(dm, cid, { name: 'Ana Vey', templateId: 'duelist', controllerUserId: users.alice?.id ?? null, sheet: { notes: 'Sellsword with a temper.' } });
  const bram = game.createCharacter(dm, cid, { name: 'Bram Holt', templateId: 'brawler', controllerUserId: users.bob?.id ?? null, sheet: { notes: 'Dockworker. Hits like a falling crate.' } });
  const cora = game.createCharacter(dm, cid, { name: 'Cora Lin', templateId: 'medic', controllerUserId: null, sheet: { notes: 'Unassigned: the DM can hand her to a player.' } });
  game.createCharacter(dm, cid, { name: 'Ilya Marsh', templateId: 'mage', controllerUserId: null, sheet: { notes: 'Unplaced spare character with the Firebolt ability.' } });
  game.handleCommand(conn, { type: 'editWorld', worldId: wid, ops: [
    { op: 'placeCharacter', characterId: ana.id, pos: P(8, 8.2) }, { op: 'placeCharacter', characterId: bram.id, pos: P(8.6, 10.4) }, { op: 'placeCharacter', characterId: cora.id, pos: P(6.6, 10.8) },
    { op: 'placeTemplate', templateId: 'thug', pos: P(13.2, 8.4), name: 'Kesh' }, { op: 'placeTemplate', templateId: 'thug', pos: P(15.2, 9.6), name: 'Ruk' },
  ] });
  game.handleCommand(conn, { type: 'saveAsMap', worldId: wid, name: 'Brass Lantern tavern' });

  // ---- sandbox
  const { id: sid } = game.createWorld(dm, cid, { kind: 'sandbox', name: 'Barrel testing range', w: 14, h: 10 });
  game.handleCommand({ ...conn, focusWorldId: sid }, { type: 'editWorld', worldId: sid, ops: [
    { op: 'placeObject', defId: 'barrel', pos: P(5, 5) }, { op: 'placeObject', defId: 'explosiveBarrel', pos: P(8, 5) }, { op: 'placeObject', defId: 'explosiveBarrel', pos: P(9.8, 5.4) },
    { op: 'placeObject', defId: 'crate', pos: P(5, 7.5) }, { op: 'placeObject', defId: 'lantern', pos: P(3, 3) }, { op: 'placeObject', defId: 'debris', pos: P(11, 8) },
    { op: 'placeTemplate', templateId: 'brawler', pos: P(4, 5), name: 'Test brawler' }, { op: 'placeTemplate', templateId: 'guard', pos: P(8, 7.2), name: 'Test dummy' },
  ] });
  game.handleCommand({ ...conn, focusWorldId: sid }, { type: 'sandboxSave', worldId: sid });
  return { campaignId: cid };
}
