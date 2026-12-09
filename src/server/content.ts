// Campaign asset library ↔ engine Content bundle.
import {
  CORE_ACTIONS, CORE_DAMAGE_RULES, CORE_HEALING, CORE_INJURIES, CORE_OBJECTS, CORE_SFX, CORE_SKINS, CORE_STATUSES, CORE_TERRAINS, CORE_VFX,
} from '../shared/content/core';
import type { Content } from '../shared/types';
import type { AssetKind } from '../shared/validate';

export interface AssetRow { id: string; campaign_id: string; kind: AssetKind; key: string; category: string; name: string; folder: string; tags: string; data: string; version: number; created_at: number; updated_at: number }
export interface AssetSeed { kind: AssetKind; key: string; category: string; name: string; folder: string; tags: string[]; data: any }

const OBJ_CATEGORY: Record<string, [string, string]> = {
  barrel: ['Environmental objects', 'Barrels & crates'], explosiveBarrel: ['Environmental objects', 'Barrels & crates'], crate: ['Environmental objects', 'Barrels & crates'],
  table: ['Furniture', ''], pillar: ['Obstacles', ''], wall: ['Obstacles', ''], debris: ['Hazards', ''], oilSlick: ['Hazards', ''], fire: ['Hazards', ''],
  spikeTrap: ['Traps', ''], knife: ['Weapons', 'Blades'], sword: ['Weapons', 'Blades'], club: ['Weapons', 'Blunt'], rock: ['Items & equipment', ''],
  bandage: ['Consumables', 'Medical'], tourniquet: ['Consumables', 'Medical'], medkit: ['Consumables', 'Medical'], painkillers: ['Consumables', 'Medical'],
  healingDraught: ['Consumables', 'Magical'], leatherArmor: ['Armor', ''], helmet: ['Armor', ''],
};

export const CORE_TEMPLATES: Record<string, any> = {
  brawler: { name: 'Brawler', attributes: { strength: 14, agility: 10, toughness: 13, willpower: 10 }, body: { radius: 0.32, height: 1.85, mass: 88 }, movement: { accel: 7.5, brake: 12, walk: 1.6, run: 4.0, sprint: 6.6 }, appearance: { color: '#d55a3a', glyph: '✊' }, startingItems: [] },
  duelist: { name: 'Duelist', attributes: { strength: 11, agility: 14, toughness: 10, willpower: 11 }, body: { radius: 0.28, height: 1.78, mass: 72 }, movement: { accel: 8.8, brake: 13, walk: 1.7, run: 4.4, sprint: 7.2 }, appearance: { color: '#3a7bd5', glyph: '⚔' }, startingItems: [{ defId: 'sword', where: 'right' }] },
  scout: { name: 'Scout', attributes: { strength: 9, agility: 15, toughness: 9, willpower: 12 }, body: { radius: 0.27, height: 1.7, mass: 62 }, movement: { accel: 9.5, brake: 14, walk: 1.8, run: 4.8, sprint: 7.8 }, appearance: { color: '#2e9e5b', glyph: '🏹' }, startingItems: [{ defId: 'knife', where: 'right' }, { defId: 'bandage', where: 'inventory' }] },
  medic: { name: 'Field medic', attributes: { strength: 10, agility: 11, toughness: 10, willpower: 14 }, body: { radius: 0.29, height: 1.75, mass: 70 }, movement: { accel: 8, brake: 12, walk: 1.6, run: 4.2, sprint: 6.9 }, appearance: { color: '#e8e8e8', glyph: '✚' }, skills: { medicine: 3 }, startingItems: [{ defId: 'bandage', where: 'inventory' }, { defId: 'bandage', where: 'inventory' }, { defId: 'medkit', where: 'inventory' }, { defId: 'painkillers', where: 'inventory' }] },
  mage: { name: 'Hedge mage', attributes: { strength: 8, agility: 11, toughness: 8, willpower: 16 }, body: { radius: 0.28, height: 1.76, mass: 66 }, movement: { accel: 7.8, brake: 12, walk: 1.6, run: 4.1, sprint: 6.7 }, appearance: { color: '#8e5bd5', glyph: '✧' }, abilities: ['firebolt'], startingItems: [{ defId: 'healingDraught', where: 'inventory' }] },
  guard: { name: 'Town guard (NPC)', npc: true, attributes: { strength: 12, agility: 10, toughness: 12, willpower: 10 }, body: { radius: 0.3, height: 1.82, mass: 82 }, movement: { accel: 7.6, brake: 12, walk: 1.5, run: 4.0, sprint: 6.6 }, appearance: { color: '#7f8c8d', glyph: '◆' }, startingItems: [{ defId: 'club', where: 'right' }, { defId: 'helmet', where: 'equipped' }] },
  thug: { name: 'Thug (NPC)', npc: true, attributes: { strength: 13, agility: 9, toughness: 12, willpower: 8 }, body: { radius: 0.31, height: 1.83, mass: 85 }, movement: { accel: 7.4, brake: 11, walk: 1.5, run: 4.0, sprint: 6.5 }, appearance: { color: '#c0392b', glyph: '☠' }, startingItems: [{ defId: 'knife', where: 'right' }] },
};

const titleCase = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

export function coreAssetSeeds(): AssetSeed[] {
  const out: AssetSeed[] = [];
  for (const [key, d] of Object.entries(CORE_OBJECTS)) { const [cat, folder] = OBJ_CATEGORY[key] || ['Items & equipment', '']; const { name, ...data } = structuredClone(d); out.push({ kind: 'object', key, category: cat, name, folder, tags: ['core'], data }); }
  for (const [key, d] of Object.entries(CORE_TERRAINS)) out.push({ kind: 'terrain', key, category: 'Terrain', name: d.label || titleCase(key), folder: '', tags: ['core'], data: structuredClone(d) });
  for (const [key, d] of Object.entries(CORE_INJURIES)) { const { name, ...data } = structuredClone(d); out.push({ kind: 'injury', key, category: 'Injuries', name, folder: '', tags: ['core', ...d.tags], data }); }
  for (const [key, d] of Object.entries(CORE_STATUSES)) { const { name, ...data } = structuredClone(d); out.push({ kind: 'status', key, category: 'Status effects', name, folder: '', tags: ['core'], data }); }
  for (const [key, d] of Object.entries(CORE_HEALING)) { const { name, ...data } = structuredClone(d); out.push({ kind: 'healing', key, category: 'Healing methods', name, folder: '', tags: ['core'], data }); }
  for (const [key, d] of Object.entries(CORE_ACTIONS)) { const { name, ...data } = structuredClone(d); out.push({ kind: 'ability', key, category: 'Abilities & actions', name, folder: d.ability ? 'Special abilities' : 'Basic actions', tags: ['core'], data }); }
  for (const [key, d] of Object.entries(CORE_SKINS)) out.push({ kind: 'skin', key, category: ['red', 'grey'].includes(key) ? 'NPC token skins' : 'Player token skins', name: titleCase(key), folder: '', tags: ['core'], data: structuredClone(d) });
  for (const [key, d] of Object.entries(CORE_VFX)) out.push({ kind: 'vfx', key, category: 'Visual effects', name: titleCase(key), folder: '', tags: ['core'], data: structuredClone(d) });
  for (const [key, d] of Object.entries(CORE_SFX)) out.push({ kind: 'sfx', key, category: 'Sound effects', name: titleCase(key), folder: '', tags: ['core'], data: structuredClone(d) });
  for (const [key, d] of Object.entries(CORE_TEMPLATES)) { const { name, ...data } = structuredClone(d); out.push({ kind: 'characterTemplate', key, category: 'Character templates', name, folder: d.npc ? 'NPCs' : 'Heroes', tags: ['core'], data }); }
  return out;
}

export function buildContent(rows: AssetRow[], damageRules?: any): Content {
  const c: Content = { objects: {}, injuries: {}, statuses: {}, healing: {}, actions: {}, damageRules: damageRules || structuredClone(CORE_DAMAGE_RULES), terrains: {}, vfx: {}, sfx: {}, skins: {} };
  for (const r of rows) {
    let data: any; try { data = JSON.parse(r.data); } catch { continue; }
    const withName = { ...data, name: r.name };
    switch (r.kind) {
      case 'object': c.objects[r.key] = withName; break;
      case 'terrain': c.terrains[r.key] = { ...data, label: r.name }; break;
      case 'injury': c.injuries[r.key] = withName; break;
      case 'status': c.statuses[r.key] = withName; break;
      case 'healing': c.healing[r.key] = withName; break;
      case 'ability': c.actions[r.key] = withName; break;
      case 'vfx': c.vfx[r.key] = data; break;
      case 'sfx': c.sfx[r.key] = data; break;
      case 'skin': c.skins[r.key] = data; break;
    }
  }
  return c;
}

/** What players receive: definitions needed to render and plan, without hidden mechanics of objects. */
export function playerContent(c: Content): Content {
  const objects: Content['objects'] = {};
  for (const [k, o] of Object.entries(c.objects)) {
    const { behaviors, ...rest } = o as any;
    objects[k] = { ...rest, states: (o.states || []).map((s) => ({ id: s.id, label: s.label, appearance: s.appearance, shape: s.shape, height: s.height, solid: s.solid, friction: s.friction })), behaviors: (behaviors || []).filter((b: any) => b.trigger?.type === 'interact').map((b: any) => ({ name: b.name, trigger: b.trigger, effects: [] })) } as any;
  }
  return { ...c, objects, damageRules: {} };
}
