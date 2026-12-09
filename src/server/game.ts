// Authoritative game service: campaigns, assets, characters, worlds and the live turn session.
import { randomBytes } from 'node:crypto';
import type { Db } from './db';
import { J, P, now } from './db';
import { newId } from './auth';
import { bad, conflict, forbidden, notFound } from './errors';
import { buildContent, coreAssetSeeds, playerContent, type AssetRow } from './content';
import { simulateTurn } from '../shared/engine/simulate';
import { diffTimelines, filterEventsForPlayer, filterFramesForPlayer } from '../shared/engine/timeline';
import { carriedItems, cloneWorld, DEFAULT_SHEET, FULL_CONDITIONS, isChar, isObj, makeCharacter, makeObject, newWorld, objectDef, putInHand, releaseFromHolder } from '../shared/engine/world';
import { applyHealing } from '../shared/engine/healing';
import { advanceDowntime, newInjury } from '../shared/engine/physiology';
import { severityLabel } from '../shared/engine/constants';
import { has, ASSET_CATEGORIES, ASSET_KINDS, sanitizeIntervention, sanitizeOrders, validateAssetData, ValidationError, num, str, type AssetKind } from '../shared/validate';
import { CORE_DAMAGE_RULES } from '../shared/content/core';
import { hashId } from '../shared/rng';
import type {
  CampaignSettings, CampaignView, CharacterPersistentState, CharacterRecord, Command, MemberView, PersistedItem, ReviewView, Role, SessionView, UserInfo, WorldEditOp, WorldSummary, PlaybackMsg,
} from '../shared/protocol';
import { DEFAULT_SETTINGS } from '../shared/protocol';
import type { CharacterEntity, CharacterSheet, Content, Intervention, ObjectEntity, SimResult, TurnOrders, WorldState, BodyLoc } from '../shared/types';
import { BODY_LOCS } from '../shared/types';

export interface Conn { id: string; user: UserInfo | null; campaignId: string | null; focusWorldId: string | null; contentVersionSent: number; send(msg: any): void; tokenHash?: string; close?: (code: number, reason: string) => void }

interface Submission { orders: TurnOrders[]; submissionId: string; at: number }
interface Pending { orders: TurnOrders[]; interventions: Intervention[]; undo: Intervention[][]; redo: Intervention[][]; ivCounter: number }
interface SessionData { phase: 'planning' | 'review'; submissions: Record<string, Submission>; ready: Record<string, boolean>; pending: Pending | null; lastTurn: number | null; orderCounter: number }
interface WorldRt { id: string; campaignId: string; kind: 'encounter' | 'sandbox'; name: string; state: WorldState; session: SessionData; initialState: WorldState | null; review: { original: SimResult; current: SimResult; error?: string } | null }
interface CampaignRt { id: string; content: Content; contentVersion: number; worlds: Map<string, WorldRt>; version: number }

const newSession = (): SessionData => ({ phase: 'planning', submissions: {}, ready: {}, pending: null, lastTurn: null, orderCounter: 0 });
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const joinCode = () => [...randomBytes(8)].map((b) => CODE_ALPHABET[b % 32]).join(''); // 8 chars ≈ 40 bits

export class GameService {
  runtimes = new Map<string, CampaignRt>();
  conns = new Set<Conn>();
  constructor(public db: Db) {}

  /** Close live sockets that authenticated with a session that has just been revoked (logout). */
  revokeSessions(tokenHash: string) {
    for (const c of [...this.conns]) if (c.tokenHash === tokenHash) { c.send({ t: 'notice', text: 'You have been logged out', level: 'warn' }); c.close?.(4001, 'logged out'); }
  }
  // ================================================================ membership & campaigns
  role(campaignId: string, userId: string): Role | null {
    return (this.db.get<any>('SELECT role FROM campaign_members WHERE campaign_id = ? AND user_id = ?', campaignId, userId)?.role as Role) ?? null;
  }
  requireMember(campaignId: string, userId: string): Role { const r = this.role(campaignId, userId); if (!r) throw forbidden('You are not a member of this campaign'); return r; }
  requireDm(campaignId: string, userId: string) { if (this.requireMember(campaignId, userId) !== 'dm') throw forbidden('Only the Dungeon Master can do that'); }
  campaignRow(id: string) { const r = this.db.get<any>('SELECT * FROM campaigns WHERE id = ?', id); if (!r) throw notFound('Campaign not found'); return r; }
  settings(id: string): CampaignSettings & { damageRules?: any } { return { ...DEFAULT_SETTINGS, ...P(this.campaignRow(id).settings, {}) }; }

  listCampaigns(user: UserInfo) {
    return this.db.all<any>(`SELECT c.id, c.name, m.role, c.updated_at, (SELECT COUNT(*) FROM campaign_members x WHERE x.campaign_id = c.id) AS members
      FROM campaigns c JOIN campaign_members m ON m.campaign_id = c.id WHERE m.user_id = ? ORDER BY c.updated_at DESC`, user.id)
      .map((r) => ({ id: r.id, name: r.name, role: r.role, members: r.members, updatedAt: r.updated_at, online: this.onlineCount(r.id) }));
  }
  onlineCount(cid: string) { return new Set([...this.conns].filter((c) => c.campaignId === cid && c.user).map((c) => c.user!.id)).size; }

  createCampaign(user: UserInfo, name: string): { id: string } {
    name = str(name, 80, 'name').trim(); if (!name) throw bad('Campaign name required');
    if ((this.db.get<any>('SELECT COUNT(*) n FROM campaigns WHERE owner_id = ?', user.id)?.n ?? 0) >= 20) throw forbidden('You already own 20 campaigns. Delete one to make room.');
    const id = newId('c'); const t = now();
    this.db.tx(() => {
      let code = joinCode(); while (this.db.get('SELECT 1 FROM campaigns WHERE join_code = ?', code)) code = joinCode();
      this.db.run('INSERT INTO campaigns(id,name,owner_id,join_code,settings,active_world_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)', id, name, user.id, code, J(DEFAULT_SETTINGS), null, t, t);
      this.db.run('INSERT INTO campaign_members(campaign_id,user_id,role,joined_at) VALUES (?,?,?,?)', id, user.id, 'dm', t);
      for (const a of coreAssetSeeds()) this.insertAsset(id, a.kind, a.key, a.category, a.name, a.folder, a.tags, a.data);
      const w = newWorld(newId('w'), 'First encounter', 20, 14, randomBytes(6).toString('hex'));
      w.terrain.push({ id: 'floor', terrainId: 'floor', shape: { type: 'rect', x: 0, y: 0, w: 20, h: 14 }, friction: 0.8, color: '#3a3f47', label: 'Stone floor' });
      this.insertWorld(id, 'encounter', w.name, w);
      this.db.run('UPDATE campaigns SET active_world_id = ? WHERE id = ?', w.id, id);
    });
    return { id };
  }
  joinByCode(user: UserInfo, code: string): { id: string; role: Role } {
    const c = this.db.get<any>('SELECT id FROM campaigns WHERE join_code = ?', String(code || '').trim().toUpperCase());
    if (!c) throw notFound('No campaign with that join code');
    const existing = this.role(c.id, user.id); if (existing) return { id: c.id, role: existing };
    this.db.run('INSERT INTO campaign_members(campaign_id,user_id,role,joined_at) VALUES (?,?,?,?)', c.id, user.id, 'player', now());
    this.touch(c.id); this.broadcast(c.id);
    return { id: c.id, role: 'player' };
  }
  updateCampaign(user: UserInfo, id: string, patch: any) {
    this.requireDm(id, user.id);
    if (patch.name != null) this.db.run('UPDATE campaigns SET name = ? WHERE id = ?', str(patch.name, 80, 'name').trim() || 'Campaign', id);
    if (patch.settings) {
      const s = this.settings(id); const p = patch.settings;
      for (const k of ['autoSimulate', 'autoApprove', 'revealConditions', 'allowPlayerCharacters'] as const) if (p[k] != null) (s as any)[k] = !!p[k];
      if (p.playbackSpeed != null) s.playbackSpeed = num(p.playbackSpeed, 0.05, 2, 'playback speed');
      if (p.damageRules !== undefined) { if (p.damageRules !== null && typeof p.damageRules !== 'object') throw bad('damage rules must be an object'); s.damageRules = p.damageRules || undefined; this.invalidateContent(id); }
      this.db.run('UPDATE campaigns SET settings = ? WHERE id = ?', J(s), id);
    }
    if (patch.regenerateCode) { let code = joinCode(); while (this.db.get('SELECT 1 FROM campaigns WHERE join_code = ?', code)) code = joinCode(); this.db.run('UPDATE campaigns SET join_code = ? WHERE id = ?', code, id); }
    this.touch(id); this.broadcast(id);
  }
  setMemberRole(user: UserInfo, id: string, memberId: string, role: Role | null) {
    this.requireDm(id, user.id);
    const owner = this.campaignRow(id).owner_id;
    if (memberId === owner) throw bad('The campaign owner is always a DM');
    if (role === null) {
      this.db.run('DELETE FROM campaign_members WHERE campaign_id = ? AND user_id = ?', id, memberId);
      // Revoke everything the removed member could still use: the join code, their characters and their pending orders.
      let code = joinCode(); while (this.db.get('SELECT 1 FROM campaigns WHERE join_code = ?', code)) code = joinCode();
      this.db.run('UPDATE campaigns SET join_code = ? WHERE id = ?', code, id);
      this.db.run('UPDATE characters SET controller_user_id = NULL WHERE campaign_id = ? AND controller_user_id = ?', id, memberId);
      const rt = this.runtime(id);
      for (const w of rt.worlds.values()) {
        delete w.session.submissions[memberId]; delete w.session.ready[memberId];
        for (const e of Object.values(w.state.entities)) if (isChar(e) && e.controller.userId === memberId) e.controller = { type: 'npc' };
        if (w.session.phase === 'review' && w.session.pending) { w.session.pending.orders = this.mergedOrders(w); w.review = null; this.recompute(rt, w); }
        this.saveWorld(w);
      }
      for (const c of this.conns) if (c.campaignId === id && c.user?.id === memberId) { c.campaignId = null; c.send({ t: 'notice', text: 'You were removed from the campaign', level: 'warn' }); }
    } else {
      if (!['dm', 'player'].includes(role)) throw bad('bad role');
      this.db.run('UPDATE campaign_members SET role = ? WHERE campaign_id = ? AND user_id = ?', role, id, memberId);
    }
    this.touch(id); this.broadcast(id);
  }
  deleteCampaign(user: UserInfo, id: string) {
    if (this.campaignRow(id).owner_id !== user.id) throw forbidden('Only the owner can delete a campaign');
    this.db.run('DELETE FROM campaigns WHERE id = ?', id); this.runtimes.delete(id);
    for (const c of this.conns) if (c.campaignId === id) { c.campaignId = null; c.send({ t: 'notice', text: 'Campaign deleted', level: 'warn' }); }
  }
  members(id: string): MemberView[] {
    const online = new Set([...this.conns].filter((c) => c.campaignId === id && c.user).map((c) => c.user!.id));
    return this.db.all<any>('SELECT m.user_id, m.role, u.display_name FROM campaign_members m JOIN users u ON u.id = m.user_id WHERE m.campaign_id = ? ORDER BY m.joined_at', id)
      .map((r) => ({ userId: r.user_id, name: r.display_name, role: r.role, online: online.has(r.user_id) }));
  }
  touch(id: string) { this.db.run('UPDATE campaigns SET updated_at = ? WHERE id = ?', now(), id); const rt = this.runtimes.get(id); if (rt) rt.version++; }

  // ================================================================ assets
  insertAsset(cid: string, kind: AssetKind, key: string, category: string, name: string, folder: string, tags: string[], data: any): string {
    const id = newId('a'); const t = now();
    this.db.run('INSERT INTO assets(id,campaign_id,kind,key,category,name,folder,tags,data,version,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,1,?,?)', id, cid, kind, key, category, name, folder, J(tags), J(data), t, t);
    return id;
  }
  assetOut(r: AssetRow) { return { id: r.id, kind: r.kind, key: r.key, category: r.category, name: r.name, folder: r.folder, tags: P(r.tags, []), data: P(r.data, {}), version: r.version, updatedAt: r.updated_at }; }
  listAssets(user: UserInfo, cid: string, q: { kind?: string; search?: string; folder?: string; tag?: string } = {}) {
    this.requireDm(cid, user.id);
    let rows = this.db.all<AssetRow>('SELECT * FROM assets WHERE campaign_id = ? ORDER BY kind, category, folder, name', cid);
    if (q.kind) rows = rows.filter((r) => r.kind === q.kind);
    if (q.folder) rows = rows.filter((r) => r.folder === q.folder || r.folder.startsWith(q.folder + '/'));
    if (q.tag) rows = rows.filter((r) => P<string[]>(r.tags, []).includes(q.tag!));
    if (q.search) { const s = q.search.toLowerCase(); rows = rows.filter((r) => [r.name, r.key, r.category, r.folder, r.tags].some((x) => x.toLowerCase().includes(s))); }
    return rows.map((r) => this.assetOut(r));
  }
  private checkAssetInput(body: any, kindFixed?: AssetKind) {
    const kind = (kindFixed || body.kind) as AssetKind; if (!ASSET_KINDS.includes(kind)) throw bad('Unknown asset kind');
    const name = str(body.name ?? '', 80, 'name').trim(); if (!name) throw bad('Name required');
    const category = body.category ? str(body.category, 60, 'category') : ASSET_CATEGORIES[kind][0];
    const folder = str(body.folder ?? '', 120, 'folder').replace(/^\/+|\/+$/g, '');
    const tags = Array.isArray(body.tags) ? body.tags.slice(0, 20).map((t: any) => str(t, 30, 'tag').trim()).filter(Boolean) : [];
    const data = validateAssetData(kind, body.data ?? {});
    return { kind, name, category, folder, tags, data };
  }
  createAsset(user: UserInfo, cid: string, body: any) {
    this.requireDm(cid, user.id);
    const a = this.checkAssetInput(body);
    let key = body.key ? str(body.key, 60, 'key').replace(/[^A-Za-z0-9_-]/g, '') : a.name.replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')).replace(/^./, (c) => c.toLowerCase());
    if (!key) key = 'asset';
    let k = key, i = 2; while (this.db.get('SELECT 1 FROM assets WHERE campaign_id = ? AND kind = ? AND key = ?', cid, a.kind, k)) k = `${key}${i++}`;
    const id = this.insertAsset(cid, a.kind, k, a.category, a.name, a.folder, a.tags, a.data);
    this.invalidateContent(cid);
    return this.assetOut(this.db.get<AssetRow>('SELECT * FROM assets WHERE id = ?', id)!);
  }
  updateAsset(user: UserInfo, cid: string, assetId: string, body: any) {
    this.requireDm(cid, user.id);
    const row = this.db.get<AssetRow>('SELECT * FROM assets WHERE id = ? AND campaign_id = ?', assetId, cid); if (!row) throw notFound('Asset not found');
    if (body.version != null && Number(body.version) !== row.version) throw conflict('This asset was changed elsewhere. Reload it and try again.');
    const a = this.checkAssetInput({ ...this.assetOut(row), ...body }, row.kind);
    this.db.run('UPDATE assets SET name=?, category=?, folder=?, tags=?, data=?, version=version+1, updated_at=? WHERE id = ?', a.name, a.category, a.folder, J(a.tags), J(a.data), now(), assetId);
    this.invalidateContent(cid);
    return this.assetOut(this.db.get<AssetRow>('SELECT * FROM assets WHERE id = ?', assetId)!);
  }
  duplicateAsset(user: UserInfo, cid: string, assetId: string) {
    this.requireDm(cid, user.id);
    const row = this.db.get<AssetRow>('SELECT * FROM assets WHERE id = ? AND campaign_id = ?', assetId, cid); if (!row) throw notFound('Asset not found');
    const o = this.assetOut(row);
    return this.createAsset(user, cid, { ...o, key: `${o.key}Copy`, name: `${o.name} (copy)`, tags: o.tags.filter((t: string) => t !== 'core') });
  }
  deleteAsset(user: UserInfo, cid: string, assetId: string) {
    this.requireDm(cid, user.id);
    const row = this.db.get<AssetRow>('SELECT * FROM assets WHERE id = ? AND campaign_id = ?', assetId, cid); if (!row) throw notFound('Asset not found');
    const usage = row.kind === 'object' ? this.objectUsage(cid, row.key) : 0;
    this.db.run('DELETE FROM assets WHERE id = ?', assetId); this.invalidateContent(cid);
    return { deleted: true, instancesStillPlaced: usage };
  }
  objectUsage(cid: string, key: string) {
    const rt = this.runtime(cid); let n = 0;
    for (const w of rt.worlds.values()) for (const e of Object.values(w.state.entities)) if (isObj(e) && e.defId === key && !e.removed) n++;
    return n;
  }
  importAssets(user: UserInfo, cid: string, list: any[]) {
    this.requireDm(cid, user.id); if (!Array.isArray(list) || list.length > 500) throw bad('Import must be a list of at most 500 assets');
    const out: any[] = []; const errors: string[] = [];
    for (const [i, a] of list.entries()) { try { out.push(this.createAsset(user, cid, a)); } catch (e: any) { errors.push(`#${i + 1} ${a?.name || ''}: ${e.message}`); } }
    return { imported: out.length, errors };
  }
  invalidateContent(cid: string) {
    const rt = this.runtimes.get(cid);
    if (rt) {
      rt.content = this.loadContent(cid); rt.contentVersion++; rt.version++;
      for (const w of rt.worlds.values()) if (w.session.phase === 'review' && w.session.pending) { w.review = null; this.recompute(rt, w); }
    }
    this.touch(cid); this.broadcast(cid);
  }
  loadContent(cid: string): Content {
    const rows = this.db.all<AssetRow>('SELECT * FROM assets WHERE campaign_id = ?', cid);
    return buildContent(rows, this.settings(cid).damageRules || structuredClone(CORE_DAMAGE_RULES));
  }
  listTemplates(user: UserInfo, cid: string) {
    const role = this.requireMember(cid, user.id);
    return this.templates(cid).filter((t) => role === 'dm' || !(t.data as any).npc);
  }
  templates(cid: string) { return this.db.all<AssetRow>("SELECT * FROM assets WHERE campaign_id = ? AND kind = 'characterTemplate'", cid).map((r) => this.assetOut(r)); }

  // ================================================================ characters
  charOut(r: any): CharacterRecord { return { id: r.id, campaignId: r.campaign_id, name: r.name, controllerUserId: r.controller_user_id, sheet: P(r.sheet), state: P(r.state), worldId: r.world_id, updatedAt: r.updated_at }; }
  listCharacters(user: UserInfo, cid: string): CharacterRecord[] {
    const role = this.requireMember(cid, user.id);
    const rows = role === 'dm' ? this.db.all('SELECT * FROM characters WHERE campaign_id = ? ORDER BY name', cid) : this.db.all('SELECT * FROM characters WHERE campaign_id = ? AND controller_user_id = ? ORDER BY name', cid, user.id);
    return rows.map((r) => this.charOut(r));
  }
  sanitizeSheet(raw: any, base?: CharacterSheet, content?: Content): CharacterSheet {
    const b = base || DEFAULT_SHEET(); const s: any = structuredClone(b); raw = raw || {};
    for (const k of ['strength', 'agility', 'toughness', 'willpower'] as const) if (raw.attributes?.[k] != null) s.attributes[k] = Math.round(num(raw.attributes[k], 1, 20, k));
    if (raw.body) { if (raw.body.radius != null) s.body.radius = num(raw.body.radius, 0.15, 1.5, 'radius'); if (raw.body.height != null) s.body.height = num(raw.body.height, 0.5, 4, 'height'); if (raw.body.mass != null) s.body.mass = num(raw.body.mass, 10, 1000, 'mass'); }
    if (raw.movement) for (const k of ['accel', 'brake', 'walk', 'run', 'sprint'] as const) if (raw.movement[k] != null) s.movement[k] = num(raw.movement[k], 0.1, 40, k);
    if (raw.appearance) { s.appearance = { ...s.appearance }; if (raw.appearance.color != null) s.appearance.color = str(raw.appearance.color, 30, 'color'); if (raw.appearance.glyph != null) s.appearance.glyph = str(raw.appearance.glyph, 8, 'glyph'); if (raw.appearance.image !== undefined) s.appearance.image = raw.appearance.image ? str(raw.appearance.image, 700_000, 'image') : undefined; }
    if (raw.skinId !== undefined) { if (raw.skinId && content && !has(content.skins, raw.skinId)) throw bad('Unknown token skin'); s.skinId = raw.skinId ? str(raw.skinId, 60, 'skin') : undefined; }
    if (raw.abilities) s.abilities = (Array.isArray(raw.abilities) ? raw.abilities : []).slice(0, 30).map((a: any) => str(a, 60, 'ability'));
    if (raw.skills && typeof raw.skills === 'object') { s.skills = {}; for (const [k, v] of Object.entries(raw.skills).slice(0, 40)) s.skills[str(k, 40, 'skill')] = Math.round(num(v, -10, 20, 'skill')); }
    if (raw.custom && typeof raw.custom === 'object') { s.custom = {}; for (const [k, v] of Object.entries(raw.custom).slice(0, 40)) s.custom[str(k, 40, 'field')] = typeof v === 'number' ? v : str(String(v), 300, 'value'); }
    if (raw.notes != null) s.notes = str(raw.notes, 4000, 'notes');
    if (raw.dominant) s.dominant = raw.dominant === 'left' ? 'left' : 'right';
    // templateId is set only by the server from a real template (never from client input).
    if (JSON.stringify(s).length > 900_000) throw bad('Character sheet too large');
    return s;
  }
  createCharacter(user: UserInfo, cid: string, body: any): CharacterRecord {
    const role = this.requireMember(cid, user.id);
    if (role !== 'dm' && !this.settings(cid).allowPlayerCharacters) throw forbidden('The DM has disabled player character creation');
    const name = str(body.name ?? '', 60, 'name').trim(); if (!name) throw bad('Name required');
    let base = DEFAULT_SHEET(); const items: PersistedItem[] = [];
    const content = this.runtime(cid).content;
    if (body.templateId) {
      const t = this.db.get<AssetRow>("SELECT * FROM assets WHERE campaign_id = ? AND kind = 'characterTemplate' AND (id = ? OR key = ?)", cid, body.templateId, body.templateId);
      if (!t) throw notFound('Template not found');
      const td = P<any>(t.data, {}); base = this.sanitizeSheet(td, base); base.templateId = t.key;
      for (const it of td.startingItems || []) {
        if (!has(content.objects, it.defId)) continue; const d = content.objects[it.defId];
        const loc: PersistedItem['location'] = it.where === 'inventory' ? { type: 'inventory' } : it.where === 'equipped' ? { type: 'equipped', slot: d.armor?.slot || 'torso' } : { type: 'held', hand: it.where === 'left' ? 'left' : 'right' };
        items.push({ id: newId('it'), defId: it.defId, name: d.name, state: d.initialState || 'default', durability: d.durability, location: loc });
      }
    }
    if (role !== 'dm' && (this.db.get<any>('SELECT COUNT(*) n FROM characters WHERE campaign_id = ? AND controller_user_id = ?', cid, user.id)?.n ?? 0) >= 8) throw forbidden('You already have the maximum number of characters (8)');
    const sheet = this.sanitizeSheet(body.sheet, base, content);
    let controller: string | null = role === 'dm' ? (body.controllerUserId ?? null) : user.id;
    if (controller && !this.role(cid, controller)) throw bad('Controller must be a campaign member');
    const state: CharacterPersistentState = { conditions: FULL_CONDITIONS(), injuries: [], timedStatuses: [], alive: true, conscious: true, items, clockTick: 0 };
    const id = newId('ch'); const t = now();
    this.db.run('INSERT INTO characters(id,campaign_id,name,controller_user_id,sheet,state,world_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)', id, cid, name, controller, J(sheet), J(state), null, t, t);
    this.touch(cid); this.broadcast(cid);
    return this.charOut(this.db.get('SELECT * FROM characters WHERE id = ?', id));
  }
  characterRow(cid: string, id: string) { const r = this.db.get<any>('SELECT * FROM characters WHERE id = ? AND campaign_id = ?', id, cid); if (!r) throw notFound('Character not found'); return r; }
  updateCharacter(user: UserInfo, cid: string, id: string, body: any): CharacterRecord {
    const role = this.requireMember(cid, user.id); const r = this.characterRow(cid, id);
    if (role !== 'dm' && r.controller_user_id !== user.id) throw forbidden('That is not your character');
    const rec = this.charOut(r);
    this.assertNotUnderReview(cid, rec.worldId);
    let sheet = rec.sheet; const name = body.name != null ? str(body.name, 60, 'name').trim() || rec.name : rec.name;
    if (body.sheet) {
      const content = this.runtime(cid).content;
      if (role === 'dm') sheet = this.sanitizeSheet(body.sheet, sheet, content);
      else sheet = this.sanitizeSheet({ appearance: body.sheet.appearance, notes: body.sheet.notes, skinId: body.sheet.skinId }, sheet, content); // players may only restyle & annotate
    }
    let controller = rec.controllerUserId;
    if (body.controllerUserId !== undefined) { if (role !== 'dm') throw forbidden('Only the DM assigns characters'); controller = body.controllerUserId || null; if (controller && !this.role(cid, controller)) throw bad('Controller must be a campaign member'); }
    let state = rec.state;
    if (body.items && role === 'dm') {
      const content = this.runtime(cid).content;
      state = { ...state, items: (Array.isArray(body.items) ? body.items : []).slice(0, 60).map((it: any) => {
        if (!has(content.objects, it.defId)) throw bad(`Unknown item ${it.defId}`); const d = content.objects[it.defId];
        const where = it.location?.type || it.where || 'inventory';
        const loc = where === 'equipped' ? { type: 'equipped', slot: d.armor?.slot || 'torso' } : where === 'held' || where === 'left' || where === 'right' ? { type: 'held', hand: (it.location?.hand || where) === 'left' ? 'left' : 'right' } : { type: 'inventory' };
        return { id: it.id && typeof it.id === 'string' && it.id.length < 60 ? it.id : newId('it'), defId: it.defId, name: d.name, state: it.state || d.initialState || 'default', durability: it.durability ?? d.durability, location: loc };
      }) };
      const held = state.items.filter((i) => i.location.type === 'held');
      if (new Set(held.map((i: any) => i.location.hand)).size !== held.length) throw bad('Two items cannot be in the same hand');
    }
    this.db.run('UPDATE characters SET name=?, sheet=?, controller_user_id=?, state=?, updated_at=? WHERE id = ?', name, J(sheet), controller, J(state), now(), id);
    // Keep a placed entity in step with its record.
    if (rec.worldId) {
      const w = this.runtime(cid).worlds.get(rec.worldId); const e = w?.state.entities[id];
      if (w && isChar(e)) {
        e.name = name; e.sheet = sheet; e.controller = controller ? { type: 'player', userId: controller } : { type: 'npc' };
        if (body.items && role === 'dm') { for (const it of carriedItems(w.state, id)) delete w.state.entities[it.id]; e.hands = { left: null, right: null }; this.spawnItems(w.state, e, state.items); }
        this.saveWorld(w);
      }
    }
    this.touch(cid); this.broadcast(cid);
    return this.charOut(this.characterRow(cid, id));
  }
  deleteCharacter(user: UserInfo, cid: string, id: string) {
    this.requireDm(cid, user.id); const r = this.characterRow(cid, id); this.assertNotUnderReview(cid, r.world_id);
    if (r.world_id) { const w = this.runtime(cid).worlds.get(r.world_id); if (w) { this.removeCharacterEntity(w, id, false); this.saveWorld(w); } }
    this.db.run('DELETE FROM characters WHERE id = ?', id); this.touch(cid); this.broadcast(cid);
  }
  assertNotUnderReview(cid: string, worldId: string | null) {
    const w = worldId ? this.runtime(cid).worlds.get(worldId) : undefined;
    if (w && w.session.phase === 'review') throw conflict('This character is in a turn under review. Approve or reopen it first.');
  }
  /** Out-of-encounter care: treatments and downtime (DM). */
  characterCare(user: UserInfo, cid: string, id: string, body: any) {
    this.requireDm(cid, user.id); const r = this.characterRow(cid, id);
    if (r.world_id) throw conflict('Remove the character from the encounter first (or use timeline tools during play)');
    const rec = this.charOut(r); const content = this.runtime(cid).content;
    const ent = makeCharacter(id, rec.name, { x: 0, y: 0 }, rec.sheet); this.applyPersistent(ent, rec.state);
    let log: string[] = [];
    if (body.healingId) { if (!has(content.healing, body.healingId)) throw bad('Unknown healing method'); log = applyHealing(content, ent, body.healingId, rec.state.clockTick); }
    if (body.hours != null) { const h = num(body.hours, 0, 24 * 365, 'hours'); const res = advanceDowntime(ent, content, h * 3600, rec.state.clockTick); log = log.concat(res.summary); rec.state.clockTick = res.endTick; }
    if (body.revive) { ent.alive = true; ent.conscious = true; ent.conditions = FULL_CONDITIONS(); log.push('revived by the DM'); }
    const state = { ...this.persistentFrom(ent, rec.state.items), clockTick: rec.state.clockTick };
    this.db.run('UPDATE characters SET state = ?, updated_at = ? WHERE id = ?', J(state), now(), id);
    this.touch(cid); this.broadcast(cid);
    return { log, character: this.charOut(this.characterRow(cid, id)) };
  }
  applyPersistent(e: CharacterEntity, s: CharacterPersistentState) {
    e.conditions = { ...FULL_CONDITIONS(), ...(s.conditions || {}) }; e.injuries = structuredClone(s.injuries || []); e.timedStatuses = structuredClone(s.timedStatuses || []);
    e.alive = s.alive !== false; e.conscious = s.conscious !== false; if (!e.alive || !e.conscious) e.posture = 'prone';
  }
  persistentFrom(e: CharacterEntity, items: PersistedItem[]): Omit<CharacterPersistentState, 'clockTick'> {
    return { conditions: { ...e.conditions }, injuries: structuredClone(e.injuries), timedStatuses: [], alive: e.alive, conscious: e.conscious, items };
  }

  // ================================================================ worlds
  insertWorld(cid: string, kind: 'encounter' | 'sandbox', name: string, state: WorldState): WorldRt {
    const t = now(); const session = newSession();
    this.db.run('INSERT INTO worlds(id,campaign_id,kind,name,state,session,initial_state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)', state.id, cid, kind, name, J(state), J(session), kind === 'sandbox' ? J(state) : null, t, t);
    const rt = this.runtimes.get(cid); const w: WorldRt = { id: state.id, campaignId: cid, kind, name, state, session, initialState: kind === 'sandbox' ? cloneWorld(state) : null, review: null };
    if (rt) { rt.worlds.set(w.id, w); rt.version++; }
    return w;
  }
  createWorld(user: UserInfo, cid: string, body: any) {
    this.requireDm(cid, user.id);
    const kind = body.kind === 'sandbox' ? 'sandbox' : 'encounter'; const name = str(body.name ?? '', 80, 'name').trim() || (kind === 'sandbox' ? 'Sandbox' : 'Encounter');
    let w: WorldState;
    if (body.mapAssetId) {
      const m = this.db.get<AssetRow>("SELECT * FROM assets WHERE campaign_id = ? AND kind = 'map' AND (id = ? OR key = ?)", cid, body.mapAssetId, body.mapAssetId);
      if (!m) throw notFound('Map not found');
      w = this.worldFromMap(cid, P(m.data), name);
    } else {
      const W = Math.round(num(body.w ?? 20, 4, 120, 'width')), H = Math.round(num(body.h ?? 14, 4, 120, 'height'));
      w = newWorld(newId('w'), name, W, H, randomBytes(6).toString('hex'));
      w.terrain.push({ id: 'floor', terrainId: 'floor', shape: { type: 'rect', x: 0, y: 0, w: W, h: H }, friction: 0.8, color: '#3a3f47', label: 'Stone floor' });
    }
    w.name = name; this.runtime(cid);
    const rt = this.insertWorld(cid, kind, name, w);
    if (kind === 'encounter' && !this.campaignRow(cid).active_world_id) this.db.run('UPDATE campaigns SET active_world_id = ? WHERE id = ?', w.id, cid);
    this.touch(cid); this.broadcast(cid);
    return { id: rt.id };
  }
  worldFromMap(cid: string, map: any, name: string): WorldState {
    const content = this.runtime(cid).content;
    const w = newWorld(newId('w'), name, map.bounds?.w ?? 20, map.bounds?.h ?? 14, randomBytes(6).toString('hex'));
    w.defaultFriction = map.defaultFriction ?? 0.8;
    w.terrain = (map.terrain || []).map((t: any, i: number) => ({ ...t, id: t.id || `t${i}` }));
    (map.objects || []).forEach((o: any, i: number) => {
      if (!has(content.objects, o.defId)) return; const id = `o${i}_${hashId(w.id, i)}`;
      w.entities[id] = makeObject(content, id, o.defId, o.pos, { rot: o.rot || 0, state: o.state || undefined, hidden: o.hidden ?? content.objects[o.defId].hiddenByDefault ?? false } as any);
      if (!w.entities[id].hasOwnProperty('state') || !(w.entities[id] as ObjectEntity).state) (w.entities[id] as ObjectEntity).state = content.objects[o.defId].initialState || 'default';
    });
    return w;
  }
  renameWorld(user: UserInfo, cid: string, wid: string, name: string) {
    this.requireDm(cid, user.id); const w = this.world(cid, wid); w.name = str(name, 80, 'name').trim() || w.name; w.state.name = w.name; this.saveWorld(w); this.touch(cid); this.broadcast(cid);
  }
  deleteWorld(user: UserInfo, cid: string, wid: string) {
    this.requireDm(cid, user.id); const w = this.world(cid, wid);
    for (const e of Object.values(w.state.entities)) if (isChar(e) && e.characterId) this.removeCharacterEntity(w, e.id, true);
    this.db.run('DELETE FROM worlds WHERE id = ?', wid); this.runtime(cid).worlds.delete(wid);
    if (this.campaignRow(cid).active_world_id === wid) this.db.run('UPDATE campaigns SET active_world_id = NULL WHERE id = ?', cid);
    for (const c of this.conns) if (c.focusWorldId === wid) c.focusWorldId = null;
    this.touch(cid); this.broadcast(cid);
  }

  runtime(cid: string): CampaignRt {
    let rt = this.runtimes.get(cid); if (rt) return rt;
    this.campaignRow(cid);
    rt = { id: cid, content: this.loadContent(cid), contentVersion: 1, worlds: new Map(), version: 1 };
    this.runtimes.set(cid, rt);
    for (const r of this.db.all<any>('SELECT * FROM worlds WHERE campaign_id = ? ORDER BY created_at', cid)) {
      const w: WorldRt = { id: r.id, campaignId: cid, kind: r.kind, name: r.name, state: P(r.state), session: { ...newSession(), ...P(r.session, {}) }, initialState: P(r.initial_state, null), review: null };
      rt.worlds.set(w.id, w);
      if (w.session.phase === 'review' && w.session.pending) this.recompute(rt, w); // restore pending review after restart
    }
    return rt;
  }
  world(cid: string, wid: string): WorldRt { const w = this.runtime(cid).worlds.get(wid); if (!w) throw notFound('World not found'); return w; }
  saveWorld(w: WorldRt) { this.db.run('UPDATE worlds SET name = ?, state = ?, session = ?, updated_at = ? WHERE id = ?', w.name, J(w.state), J(w.session), now(), w.id); }

  // ---------------------------------------------------------------- character entities in worlds
  spawnItems(state: WorldState, e: CharacterEntity, items: PersistedItem[]) {
    const content = this.runtime(this.campaignOfWorld(state.id)).content;
    for (const it of items) {
      if (!has(content.objects, it.defId) || state.entities[it.id]) continue;
      const o = makeObject(content, it.id, it.defId, e.pos, { state: it.state, durability: it.durability, hidden: false });
      state.entities[it.id] = o;
      if (it.location.type === 'held' && !e.hands[it.location.hand]) putInHand(state, e, o, it.location.hand);
      else if (it.location.type === 'equipped') o.location = { type: 'equipped', by: e.id, slot: it.location.slot };
      else o.location = { type: 'inventory', by: e.id };
    }
  }
  campaignOfWorld(wid: string): string { for (const rt of this.runtimes.values()) if (rt.worlds.has(wid)) return rt.id; const r = this.db.get<any>('SELECT campaign_id FROM worlds WHERE id = ?', wid); if (!r) throw notFound('World not found'); return r.campaign_id; }
  placeCharacter(w: WorldRt, characterId: string, pos: { x: number; y: number }) {
    const r = this.characterRow(w.campaignId, characterId); const rec = this.charOut(r);
    if (w.kind === 'encounter' && rec.worldId && rec.worldId !== w.id && this.runtime(w.campaignId).worlds.has(rec.worldId)) throw conflict(`${rec.name} is already placed in another encounter`);
    if (w.state.entities[characterId]) throw conflict(`${rec.name} is already here`);
    const id = w.kind === 'sandbox' ? `${characterId}_sb${hashId(w.id, now())}` : characterId;
    const e = makeCharacter(id, rec.name, pos, rec.sheet, { characterId: w.kind === 'encounter' ? characterId : undefined, controller: w.kind === 'encounter' && rec.controllerUserId ? { type: 'player', userId: rec.controllerUserId } : { type: 'npc' } });
    this.applyPersistent(e, rec.state);
    w.state.entities[id] = e;
    this.spawnItems(w.state, e, w.kind === 'sandbox' ? rec.state.items.map((i) => ({ ...i, id: `${i.id}_sb${hashId(id)}` })) : rec.state.items);
    if (w.kind === 'encounter') this.db.run('UPDATE characters SET world_id = ?, updated_at = ? WHERE id = ?', w.id, now(), characterId);
    return id;
  }
  syncCharacters(w: WorldRt) {
    if (w.kind !== 'encounter') return;
    for (const e of Object.values(w.state.entities)) {
      if (!isChar(e) || !e.characterId) continue;
      const items: PersistedItem[] = carriedItems(w.state, e.id).map((o) => ({ id: o.id, defId: o.defId, name: o.name, state: o.state, durability: o.durability,
        location: o.location.type === 'held' ? { type: 'held', hand: o.location.hand } : o.location.type === 'equipped' ? { type: 'equipped', slot: o.location.slot } : { type: 'inventory' } }));
      const prev = this.db.get<any>('SELECT state FROM characters WHERE id = ?', e.characterId); if (!prev) continue;
      const st = { ...this.persistentFrom(e, items), timedStatuses: structuredClone(e.timedStatuses), clockTick: w.state.tick };
      this.db.run('UPDATE characters SET state = ?, updated_at = ? WHERE id = ?', J(st), now(), e.characterId);
    }
  }
  removeCharacterEntity(w: WorldRt, entityId: string, sync: boolean) {
    const e = w.state.entities[entityId]; if (!isChar(e)) return;
    if (sync) this.syncCharacters(w);
    for (const it of carriedItems(w.state, e.id)) delete w.state.entities[it.id];
    delete w.state.entities[entityId];
    if (e.characterId) this.db.run('UPDATE characters SET world_id = NULL WHERE id = ? AND world_id = ?', e.characterId, w.id);
  }

  // ================================================================ live commands
  handleCommand(conn: Conn, cmd: Command): any {
    if (!conn.user || !conn.campaignId) throw forbidden('Not subscribed to a campaign');
    const cid = conn.campaignId; const user = conn.user; const role = this.requireMember(cid, user.id);
    const rt = this.runtime(cid);
    const dmOnly = () => { if (role !== 'dm') throw forbidden('Only the Dungeon Master can do that'); };
    const worldFor = (wid: string) => {
      const w = this.world(cid, wid);
      if (role !== 'dm' && (w.kind !== 'encounter' || this.campaignRow(cid).active_world_id !== wid)) throw forbidden('That encounter is not available to you');
      return w;
    };
    let result: any = { ok: true };
    switch (cmd.type) {
      case 'focusWorld': dmOnly(); this.world(cid, cmd.worldId); conn.focusWorldId = cmd.worldId; this.sendView(conn); return { ok: true };
      case 'setActiveWorld': {
        dmOnly(); if (cmd.worldId) { const w = this.world(cid, cmd.worldId); if (w.kind !== 'encounter') throw bad('Only encounters can be shown to players'); }
        this.db.run('UPDATE campaigns SET active_world_id = ? WHERE id = ?', cmd.worldId, cid); break;
      }
      case 'submitOrders': result = this.submitOrders(rt, worldFor(cmd.worldId), user, role, cmd); break;
      case 'setReady': {
        const w = worldFor(cmd.worldId); if (w.session.phase !== 'planning') throw conflict('The turn is being resolved');
        w.session.ready[user.id] = !!cmd.ready; this.saveWorld(w); this.maybeAutoSimulate(rt, w); break;
      }
      case 'getPlayback': return this.playbackFor(rt, worldFor(cmd.worldId), user, role, cmd.turn);
      case 'simulate': { dmOnly(); const w = this.world(cid, cmd.worldId); this.startReview(rt, w); break; }
      case 'timeline': { dmOnly(); result = this.editTimeline(rt, this.world(cid, cmd.worldId), cmd); break; }
      case 'approve': { dmOnly(); result = this.approve(rt, this.world(cid, cmd.worldId), !!cmd.reveal); break; }
      case 'reopen': { dmOnly(); const w = this.world(cid, cmd.worldId); if (w.session.phase !== 'review') throw conflict('Nothing to reopen'); w.session.phase = 'planning'; w.session.pending = null; w.review = null; w.session.ready = {}; this.saveWorld(w); break; }
      case 'editWorld': { dmOnly(); result = this.editWorld(rt, this.world(cid, cmd.worldId), cmd.ops); break; }
      case 'sandboxReset': { dmOnly(); const w = this.world(cid, cmd.worldId); if (w.kind !== 'sandbox' || !w.initialState) throw bad('Only sandboxes can be reset'); w.state = cloneWorld(w.initialState); w.session = newSession(); w.review = null; this.saveWorld(w); break; }
      case 'sandboxSave': { dmOnly(); const w = this.world(cid, cmd.worldId); if (w.kind !== 'sandbox') throw bad('Only sandboxes have a saved starting point'); w.initialState = cloneWorld(w.state); this.db.run('UPDATE worlds SET initial_state = ? WHERE id = ?', J(w.initialState), w.id); break; }
      case 'saveAsMap': { dmOnly(); const w = this.world(cid, cmd.worldId); result = this.saveAsMap(user, cid, w, cmd.name); break; }
      default: throw bad('Unknown command');
    }
    rt.version++; this.touch(cid); this.broadcast(cid);
    return result;
  }

  submitOrders(rt: CampaignRt, w: WorldRt, user: UserInfo, role: Role, cmd: Extract<Command, { type: 'submitOrders' }>) {
    // The DM may still give or revise NPC orders while reviewing; the timeline is regenerated (DM edits are kept).
    const amending = w.session.phase === 'review' && role === 'dm';
    if (w.session.phase !== 'planning' && !amending) throw conflict('Orders are closed while the DM resolves the turn');
    if (Number(cmd.turn) !== w.state.turn) throw conflict(`Stale turn: the world is on turn ${w.state.turn}`);
    const subId = str(cmd.submissionId, 80, 'submissionId');
    const prev = w.session.submissions[user.id];
    if (prev && prev.submissionId === subId) return { ok: true, duplicate: true };
    if (!Array.isArray(cmd.orders) || cmd.orders.length > 40) throw bad('orders must be a list');
    const seen = new Set<string>(); const orders: TurnOrders[] = [];
    w.session.orderCounter = (w.session.orderCounter || 0) + 1;
    for (const [i, raw] of cmd.orders.entries()) {
      const prefix = `t${w.state.turn}.${hashId(user.id, subId, i, w.session.orderCounter)}`;
      const o = sanitizeOrders(raw, w.state, rt.content, prefix);
      const c = w.state.entities[o.characterId] as CharacterEntity;
      if (role !== 'dm' && !(c.controller.type === 'player' && c.controller.userId === user.id)) throw forbidden(`You do not control ${c.name}`);
      if (seen.has(o.characterId)) throw bad('Duplicate orders for one character'); seen.add(o.characterId);
      orders.push(o);
    }
    w.session.submissions[user.id] = { orders, submissionId: subId, at: now() };
    if ((cmd as any).ready !== false && role !== 'dm') w.session.ready[user.id] = true;
    if (amending && w.session.pending) { w.session.pending.orders = this.mergedOrders(w); w.review = null; this.recompute(rt, w); }
    this.saveWorld(w); this.maybeAutoSimulate(rt, w);
    return { ok: true, accepted: orders.length };
  }

  expectedPlayers(w: WorldRt): string[] {
    const ids = new Set<string>();
    for (const e of Object.values(w.state.entities)) if (isChar(e) && !e.removed && e.alive && e.controller.type === 'player' && e.controller.userId) ids.add(e.controller.userId);
    return [...ids].filter((u) => this.role(w.campaignId, u) === 'player').sort();
  }
  maybeAutoSimulate(rt: CampaignRt, w: WorldRt) {
    if (w.kind !== 'encounter' || w.session.phase !== 'planning') return;
    const s = this.settings(w.campaignId); if (!s.autoSimulate) return;
    const online = new Set([...this.conns].filter((c) => c.campaignId === w.campaignId && c.user).map((c) => c.user!.id));
    const exp = this.expectedPlayers(w).filter((u) => online.has(u));
    if (!exp.length || !exp.every((u) => w.session.ready[u])) return;
    this.startReview(rt, w);
    if (s.autoApprove && w.review && !w.review.error) this.approve(rt, w, false);
  }

  mergedOrders(w: WorldRt): TurnOrders[] {
    const byChar = new Map<string, TurnOrders>();
    for (const [uid, s] of Object.entries(w.session.submissions).sort((a, b) => a[1].at - b[1].at)) {
      const isDm = this.role(w.campaignId, uid) === 'dm';
      for (const o of s.orders) {
        const e = w.state.entities[o.characterId];
        // Re-check control at merge time: control may have changed since the orders were submitted.
        if (isChar(e) && (isDm || (e.controller.type === 'player' && e.controller.userId === uid))) byChar.set(o.characterId, o);
      }
    }
    return [...byChar.values()];
  }
  startReview(rt: CampaignRt, w: WorldRt) {
    if (w.session.phase === 'review') throw conflict('Already reviewing this turn');
    w.session.pending = { orders: this.mergedOrders(w), interventions: [], undo: [], redo: [], ivCounter: 0 };
    w.session.phase = 'review'; w.review = null; this.recompute(rt, w); this.saveWorld(w);
  }
  recompute(rt: CampaignRt, w: WorldRt) {
    const p = w.session.pending!;
    try {
      const original = w.review && w.review.original && !w.review.error ? w.review.original : simulateTurn(w.state, p.orders, rt.content, []);
      const current = p.interventions.length ? simulateTurn(w.state, p.orders, rt.content, p.interventions) : original;
      w.review = { original, current };
    } catch (e: any) {
      console.error('simulation failed', e);
      const empty: SimResult = { events: [], frames: [], endState: cloneWorld(w.state), startTick: w.state.tick, endTick: w.state.tick, warnings: [] };
      w.review = { original: empty, current: empty, error: `Simulation failed: ${e.message}. Check recently edited assets.` };
    }
  }
  editTimeline(rt: CampaignRt, w: WorldRt, cmd: Extract<Command, { type: 'timeline' }>) {
    if (w.session.phase !== 'review' || !w.session.pending) throw conflict('No timeline under review');
    const p = w.session.pending;
    switch (cmd.op) {
      case 'add': {
        const iv = sanitizeIntervention(cmd.intervention, w.state, rt.content, w.state.tick, w.state.tick + 50, `iv${++p.ivCounter}`);
        p.undo.push(structuredClone(p.interventions)); p.redo = [];
        // A new suppress/modify on the same event replaces the previous one.
        if (iv.type === 'suppress' || iv.type === 'modify') p.interventions = p.interventions.filter((x) => !((x.type === 'suppress' || x.type === 'modify') && x.eventKey === iv.eventKey && x.type === iv.type));
        p.interventions.push(iv); break;
      }
      case 'remove': p.undo.push(structuredClone(p.interventions)); p.redo = []; p.interventions = p.interventions.filter((x) => x.id !== cmd.interventionId); break;
      case 'undo': if (!p.undo.length) throw conflict('Nothing to undo'); p.redo.push(p.interventions); p.interventions = p.undo.pop()!; break;
      case 'redo': if (!p.redo.length) throw conflict('Nothing to redo'); p.undo.push(p.interventions); p.interventions = p.redo.pop()!; break;
      case 'reset': p.undo.push(p.interventions); p.redo = []; p.interventions = []; break;
      default: throw bad('Unknown timeline operation');
    }
    p.undo = p.undo.slice(-100);
    this.recompute(rt, w); this.saveWorld(w);
    return { ok: true, interventions: p.interventions.length };
  }
  approve(rt: CampaignRt, w: WorldRt, reveal: boolean) {
    if (w.session.phase !== 'review' || !w.review || !w.session.pending) throw conflict('No timeline under review');
    if (w.review.error) throw conflict(w.review.error);
    const res = w.review.current; const start = w.state; const turn = start.turn;
    this.db.tx(() => {
      this.db.run('INSERT OR REPLACE INTO turns(id,world_id,turn,start_state,end_state,orders,interventions,events,frames,revealed,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        newId('t'), w.id, turn, J(start), J(res.endState), J(w.session.pending!.orders), J(w.session.pending!.interventions), J(res.events), J(res.frames), reveal ? 1 : 0, now());
      w.state = res.endState; w.session = { ...newSession(), lastTurn: turn, orderCounter: w.session.orderCounter };
      w.review = null; this.saveWorld(w); this.syncCharacters(w);
    });
    for (const c of this.conns) if (c.campaignId === w.campaignId && c.user) {
      const role = this.role(w.campaignId, c.user.id); if (!role) continue;
      if (role !== 'dm' && (w.kind !== 'encounter' || this.campaignRow(w.campaignId).active_world_id !== w.id)) continue;
      const pb = this.playbackFor(rt, w, c.user, role, turn); if (pb) c.send(pb);
    }
    return { ok: true, turn };
  }
  playbackFor(rt: CampaignRt, w: WorldRt, user: UserInfo, role: Role, turn?: number): PlaybackMsg | null {
    const t = turn ?? w.session.lastTurn; if (t == null) return null;
    const r = this.db.get<any>('SELECT * FROM turns WHERE world_id = ? AND turn = ?', w.id, t); if (!r) return null;
    const start: WorldState = P(r.start_state), end: WorldState = P(r.end_state); let events = P<any[]>(r.events, []); let frames = P<any[]>(r.frames, []);
    const settings = this.settings(w.campaignId);
    if (role !== 'dm') {
      const mineIds = new Set([start, end].flatMap((st) => Object.values(st.entities).filter((e) => isChar(e) && e.controller.type === 'player' && e.controller.userId === user.id).map((e) => e.id)));
      events = filterEventsForPlayer(events, [start, end], !!r.revealed, { controlled: mineIds, revealConditions: settings.revealConditions });
      const hidden = new Set<string>(); for (const s of [start, end]) for (const e of Object.values(s.entities)) if (e.hidden) hidden.add(e.id);
      frames = filterFramesForPlayer(frames, hidden);
      return { t: 'playback', campaignId: w.campaignId, worldId: w.id, turn: t, startTick: start.tick, endTick: end.tick, events, frames, startState: this.playerWorld(start, user.id, settings), endState: this.playerWorld(end, user.id, settings), revealed: !!r.revealed };
    }
    return { t: 'playback', campaignId: w.campaignId, worldId: w.id, turn: t, startTick: start.tick, endTick: end.tick, events, frames, startState: start, endState: end, revealed: !!r.revealed };
  }

  /** Map edits are atomic: all operations apply (memory + database) or none do. */
  editWorld(rt: CampaignRt, w: WorldRt, ops: WorldEditOp[]) {
    const backup = cloneWorld(w.state);
    try { return this.db.tx(() => this.applyEdits(rt, w, ops)); } catch (e) { w.state = backup; throw e; }
  }
  private applyEdits(rt: CampaignRt, w: WorldRt, ops: WorldEditOp[]) {
    if (w.session.phase === 'review') throw conflict('Approve or reopen the pending timeline before editing the map');
    if (!Array.isArray(ops) || ops.length > 200) throw bad('ops must be a list (max 200)');
    const content = rt.content; const created: string[] = [];
    const s = w.state; const pt = (p: any) => ({ x: num(p?.x, 0, s.bounds.w, 'x'), y: num(p?.y, 0, s.bounds.h, 'y') });
    const ent = (id: any) => { const k = str(id, 80, 'id'); if (!has(s.entities, k)) throw notFound('Entity not found'); return s.entities[k]; };
    for (const op of ops) {
      switch (op.op) {
        case 'placeObject': { if (!has(content.objects, op.defId)) throw bad('Unknown object asset'); const id = `o_${hashId(w.id, now(), Math.random())}`;
          const o = makeObject(content, id, op.defId, pt(op.pos), { rot: op.rot ? num(op.rot, -10, 10) : 0 }); if (op.hidden != null) o.hidden = !!op.hidden;
          if (op.state && content.objects[op.defId].states?.some((x) => x.id === op.state)) o.state = op.state; s.entities[id] = o; created.push(id); break; }
        case 'placeCharacter': created.push(this.placeCharacter(w, str(op.characterId, 80, 'characterId'), pt(op.pos))); break;
        case 'placeTemplate': {
          const t = this.db.get<AssetRow>("SELECT * FROM assets WHERE campaign_id = ? AND kind = 'characterTemplate' AND (id = ? OR key = ?)", w.campaignId, op.templateId, op.templateId);
          if (!t) throw notFound('Template not found'); const td = P<any>(t.data, {});
          const id = `npc_${hashId(w.id, now(), Math.random())}`; const sheet = this.sanitizeSheet(td, undefined, content);
          const e = makeCharacter(id, op.name ? str(op.name, 60, 'name') : t.name.replace(/\s*\(NPC\)\s*/, ''), pt(op.pos), sheet); s.entities[id] = e;
          this.spawnItems(s, e, (td.startingItems || []).filter((it: any) => content.objects[it.defId]).map((it: any, i: number) => ({ id: `${id}_it${i}`, defId: it.defId, name: content.objects[it.defId].name, state: content.objects[it.defId].initialState || 'default', durability: content.objects[it.defId].durability,
            location: it.where === 'inventory' ? { type: 'inventory' } : it.where === 'equipped' ? { type: 'equipped', slot: content.objects[it.defId].armor?.slot || 'torso' } : { type: 'held', hand: it.where === 'left' ? 'left' : 'right' } })));
          created.push(id); break;
        }
        case 'moveEntity': { const e = ent(op.id); if (isObj(e) && e.location.type !== 'world') throw bad('Carried items move with their carrier'); e.pos = pt(op.pos); if (op.facing != null) e.facing = num(op.facing, -10, 10); if (op.rot != null && isObj(e)) e.rot = num(op.rot, -10, 10); e.vel = { x: 0, y: 0 }; break; }
        case 'updateEntity': {
          const e = ent(op.id); const p = op.patch || {};
          if (p.name != null) e.name = str(p.name, 60, 'name'); if (p.hidden != null) e.hidden = !!p.hidden; if (p.notes != null) e.notes = str(p.notes, 2000, 'notes');
          if (isObj(e)) { if (p.state != null) { if (!(objectDef(content, e.defId).states || []).some((x) => x.id === p.state)) throw bad('Unknown state'); e.state = p.state; } if (p.durability != null) e.durability = num(p.durability, 0, 1e6); if (p.rot != null) e.rot = num(p.rot, -10, 10); }
          if (isChar(e)) {
            if (p.controllerUserId !== undefined) { if (p.controllerUserId && !this.role(w.campaignId, p.controllerUserId)) throw bad('Not a member'); e.controller = p.controllerUserId ? { type: 'player', userId: p.controllerUserId } : { type: 'npc' }; if (e.characterId) this.db.run('UPDATE characters SET controller_user_id = ? WHERE id = ?', p.controllerUserId || null, e.characterId); }
            if (p.facing != null) e.facing = num(p.facing, -10, 10);
          }
          break;
        }
        case 'removeEntity': { const e = ent(op.id); if (isChar(e)) this.removeCharacterEntity(w, e.id, true); else { if (isObj(e)) releaseFromHolder(s, e); delete s.entities[e.id]; } break; }
        case 'addTerrain': { if (!has(content.terrains, op.terrainId)) throw bad('Unknown terrain'); const t = content.terrains[op.terrainId]; const sh = op.shape || ({} as any);
          const r = { type: 'rect' as const, x: num(sh.x, 0, s.bounds.w), y: num(sh.y, 0, s.bounds.h), w: num(sh.w, 0.1, s.bounds.w), h: num(sh.h, 0.1, s.bounds.h) };
          const id = `t_${hashId(w.id, now(), Math.random())}`; s.terrain.push({ id, terrainId: op.terrainId, label: t.label, shape: r, friction: t.friction, color: t.appearance.color, hazard: t.hazard }); created.push(id); break; }
        case 'removeTerrain': s.terrain = s.terrain.filter((t) => t.id !== op.id); break;
        case 'setBounds': s.bounds = { w: Math.round(num(op.w, 4, 120, 'width')), h: Math.round(num(op.h, 4, 120, 'height')) }; break;
        case 'giveItem': {
          const c = ent(op.characterId); if (!isChar(c)) throw bad('Not a character'); if (!has(content.objects, op.defId)) throw bad('Unknown item'); const d = content.objects[op.defId];
          const id = `it_${hashId(w.id, now(), Math.random())}`; const o = makeObject(content, id, op.defId, c.pos); o.hidden = false; s.entities[id] = o;
          if (op.where === 'left' || op.where === 'right') { if (c.hands[op.where]) throw conflict('That hand is full'); putInHand(s, c, o, op.where); }
          else if (op.where === 'equipped') { if (!d.armor) throw bad('Not wearable'); o.location = { type: 'equipped', by: c.id, slot: d.armor.slot }; }
          else o.location = { type: 'inventory', by: c.id };
          created.push(id); break;
        }
        case 'adjustCharacter': {
          const c = ent(op.id); if (!isChar(c)) throw bad('Not a character');
          if (op.conditions) for (const k of ['consciousness', 'blood', 'stamina', 'pain', 'balance'] as const) if (op.conditions[k] != null) c.conditions[k] = num(op.conditions[k], 0, 100, k);
          if (op.addInjury) { if (!has(content.injuries, op.addInjury.defId)) throw bad('Unknown injury'); if (!BODY_LOCS.includes(op.addInjury.location as BodyLoc)) throw bad('Bad location');
            c.injuries.push(newInjury(`inj_${hashId(c.id, now(), Math.random())}`, op.addInjury.defId, op.addInjury.location as BodyLoc, num(op.addInjury.severity, 0.01, 1), s.tick, 'dm')); }
          if (op.removeInjury) c.injuries = c.injuries.filter((i) => i.id !== op.removeInjury);
          if (op.healingId) { if (!has(content.healing, op.healingId)) throw bad('Unknown healing'); applyHealing(content, c, op.healingId, s.tick); }
          if (op.posture) { if (!['standing', 'crouching', 'prone'].includes(op.posture)) throw bad('Bad posture'); c.posture = op.posture as any; }
          if (op.revive) { c.alive = true; c.conscious = true; c.conditions = FULL_CONDITIONS(); }
          if (c.conditions.consciousness >= 20 && c.alive) c.conscious = true; if (c.conditions.consciousness < 1) { c.conscious = false; c.posture = 'prone'; }
          break;
        }
        case 'clearOrders': { const c = ent(op.id); if (isChar(c)) c.orders = { move: null, queue: [], active: null }; break; }
        default: throw bad('Unknown edit operation');
      }
    }
    this.saveWorld(w); this.syncCharacters(w);
    return { ok: true, created };
  }
  saveAsMap(user: UserInfo, cid: string, w: WorldRt, name: string) {
    const objects = Object.values(w.state.entities).filter((e): e is ObjectEntity => isObj(e) && !e.removed && e.location.type === 'world' && !e.airborne)
      .map((o) => ({ defId: o.defId, pos: o.pos, rot: o.rot, state: o.state, hidden: !!o.hidden }));
    return this.createAsset(user, cid, { kind: 'map', category: 'Maps & encounters', name: str(name || w.name, 80, 'name'), folder: '', tags: [],
      data: { bounds: w.state.bounds, terrain: w.state.terrain, objects, defaultFriction: w.state.defaultFriction } });
  }

  // ================================================================ views
  playerWorld(s: WorldState, userId: string, settings: CampaignSettings): WorldState {
    const out: WorldState = { ...s, entities: {} };
    for (const [id, e] of Object.entries(s.entities)) {
      if (e.hidden || e.removed) continue;
      const owns = (x: any) => isChar(x) && x.controller.type === 'player' && x.controller.userId === userId;
      if (isObj(e)) {
        if (e.location.type !== 'world') {
          const by = s.entities[(e.location as any).by]; if (!by || by.hidden) continue;
          if (e.location.type === 'inventory' && !owns(by)) continue; // other people's packs are private; held and worn items are visible
        }
        out.entities[id] = { ...e, timers: [], hazardTicks: undefined, durability: -1, notes: undefined } as ObjectEntity; continue;
      }
      const c = e as CharacterEntity;
      if (owns(c)) { // own character: full sheet, but no engine-internal bookkeeping about what was at the aim point
        const strip = (o: any) => (o ? { ...o, intended: undefined, order: o.order ? { ...o.order, intended: undefined } : o.order } : o);
        out.entities[id] = { ...c, notes: undefined, orders: { ...c.orders, active: strip(c.orders.active), queue: c.orders.queue.map((q) => ({ ...q, intended: undefined })) } }; continue;
      }
      const pub: CharacterEntity = { ...c, orders: { move: null, queue: [], active: null }, timedStatuses: [], hz: undefined,
        injuries: c.injuries.filter((i) => i.severity >= 0.05).map((i) => ({ ...i, source: undefined, lastFired: {}, fired: [] })),
        conditions: settings.revealConditions ? c.conditions : { consciousness: c.conscious ? 100 : 0, blood: 100, stamina: 100, pain: 0, balance: 100 },
        notes: undefined, sheet: { ...c.sheet, attributes: { strength: 0, agility: 0, toughness: 0, willpower: 0 }, skills: {}, notes: undefined, custom: undefined, abilities: [], movement: DEFAULT_SHEET().movement } };
      if (!settings.revealConditions) pub.injuries = pub.injuries.map((i) => ({ ...i, severity: Math.round(i.severity * 4) / 4 + 0.01 }));
      // Show only a public posture of what someone is doing (not their plan): an active action's kind once it is visible (active/recovery).
      if (c.orders.active && c.orders.active.phase !== 'windup') pub.orders.active = { ...c.orders.active, order: { id: 'hidden', actionId: c.orders.active.actionId }, aimPoint: c.pos, intended: undefined } as any;
      out.entities[id] = pub;
    }
    return out;
  }
  buildView(conn: Conn): CampaignView | null {
    if (!conn.user || !conn.campaignId) return null;
    const cid = conn.campaignId; const role = this.role(cid, conn.user.id); if (!role) return null;
    const rt = this.runtime(cid); const c = this.campaignRow(cid); const settings = this.settings(cid);
    const worlds: WorldSummary[] = role === 'dm' ? [...rt.worlds.values()].map((w) => ({ id: w.id, name: w.name, kind: w.kind, turn: w.state.turn, active: c.active_world_id === w.id, phase: w.session.phase })) : [];
    let focus = role === 'dm' ? conn.focusWorldId || c.active_world_id || worlds[0]?.id || null : c.active_world_id;
    if (focus && !rt.worlds.has(focus)) focus = null;
    const w = focus ? rt.worlds.get(focus)! : null;
    let session: SessionView | null = null; let world: WorldState | null = null;
    if (w) {
      const users = this.members(cid); const nameOf = (u: string) => users.find((m) => m.userId === u)?.name || u;
      world = role === 'dm' ? w.state : this.playerWorld(w.state, conn.user.id, settings);
      session = { phase: w.session.phase, turn: w.state.turn, ready: { ...w.session.ready }, submitted: Object.fromEntries(Object.keys(w.session.submissions).map((u) => [u, true])),
        expected: this.expectedPlayers(w), mine: w.session.submissions[conn.user.id] ? { orders: w.session.submissions[conn.user.id].orders, submissionId: w.session.submissions[conn.user.id].submissionId } : null, lastTurn: w.session.lastTurn };
      if (role === 'dm') {
        session.all = Object.fromEntries(Object.entries(w.session.submissions).map(([u, s]) => [u, { orders: s.orders, at: s.at, name: nameOf(u) }]));
        session.review = w.session.phase === 'review' && w.review && w.session.pending ? this.reviewView(w) : null;
      }
    }
    const sendContent = conn.contentVersionSent !== rt.contentVersion;
    if (sendContent) conn.contentVersionSent = rt.contentVersion;
    return {
      version: rt.version,
      campaign: { id: cid, name: c.name, joinCode: role === 'dm' ? c.join_code : undefined, settings: role === 'dm' ? settings : { ...settings, damageRules: undefined } },
      me: { userId: conn.user.id, role, name: conn.user.displayName }, members: this.members(cid), worlds, activeWorldId: c.active_world_id, focusWorldId: focus,
      world, session, characters: this.listCharacters(conn.user, cid),
      content: sendContent ? (role === 'dm' ? rt.content : playerContent(rt.content)) : (undefined as any),
    };
  }
  reviewView(w: WorldRt): ReviewView {
    const r = w.review!; const p = w.session.pending!;
    const diff = diffTimelines(r.original.events, r.current.events);
    const removed = r.original.events.filter((e) => diff.removed.includes(e.key));
    return { orders: p.orders, interventions: p.interventions, canUndo: p.undo.length > 0, canRedo: p.redo.length > 0, events: r.current.events, removedEvents: removed, diff,
      frames: r.current.frames, startTick: r.current.startTick, endTick: r.current.endTick, warnings: r.current.warnings, endState: r.current.endState, error: r.error };
  }
  sendView(conn: Conn) { const v = this.buildView(conn); if (v) conn.send({ t: 'view', view: v }); }
  broadcast(cid: string) { for (const c of this.conns) if (c.campaignId === cid) { try { this.sendView(c); } catch (e) { console.error('view failed', e); } } }

  // ---------------------------------------------------------------- campaign detail for REST
  campaignDetail(user: UserInfo, cid: string) {
    const role = this.requireMember(cid, user.id); const c = this.campaignRow(cid);
    return { id: cid, name: c.name, role, joinCode: role === 'dm' ? c.join_code : undefined, settings: role === 'dm' ? this.settings(cid) : { ...this.settings(cid), damageRules: undefined }, members: this.members(cid),
      worlds: role === 'dm' ? [...this.runtime(cid).worlds.values()].map((w) => ({ id: w.id, name: w.name, kind: w.kind, turn: w.state.turn })) : [] };
  }
  turnHistory(user: UserInfo, cid: string, wid: string) {
    this.requireDm(cid, user.id); this.world(cid, wid);
    return this.db.all<any>('SELECT turn, revealed, created_at, json_array_length(events) AS events, json_array_length(interventions) AS interventions FROM turns WHERE world_id = ? ORDER BY turn DESC LIMIT 200', wid);
  }
}
export { ValidationError, severityLabel };
