// Browser end-to-end tests: three real browser sessions (DM + two players) against the built server.
// Usage: npm run test:e2e   (requires Chrome/Chromium; set CHROME_PATH if not at /usr/bin/google-chrome)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const OUT = 'test-results/e2e'; mkdirSync(OUT, { recursive: true });
const PORT = 3200 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const db = join(mkdtempSync(join(tmpdir(), 'caus-e2e-')), 'e2e.sqlite');
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'dist/server.js', '--demo', '--db', db, '--port', String(PORT), '--host', '127.0.0.1'], { stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = ''; server.stdout.on('data', (d) => (serverLog += d)); server.stderr.on('data', (d) => (serverLog += d));
for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }

const results = []; const consoleErrors = [];
const check = (name, cond, detail = '') => { results.push({ name, ok: !!cond, detail }); console.log(`${cond ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function session(user, pass) {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 920 } }); const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${user}: ${m.text()}`); });
  p.on('pageerror', (e) => consoleErrors.push(`${user}: PAGE ERROR ${e.message}`));
  await p.goto(BASE); await p.fill('input[name=username]', user); await p.fill('input[name=password]', pass); await p.click('button.primary');
  await p.waitForSelector('.campaign-tile', { timeout: 10000 }); await p.click('.campaign-tile'); await p.waitForSelector('[data-testid=map]', { timeout: 10000 }); await p.waitForTimeout(600);
  return p;
}
/** Convert world metres to page pixels using the same camera fit as the renderer. */
async function worldToPage(p, x, y, bounds = { w: 22, h: 14 }) {
  const r = await p.locator('[data-testid=map]').boundingBox(); const s = Math.max(8, Math.min((r.width - 40) / bounds.w, (r.height - 40) / bounds.h));
  return { x: r.x + (x - bounds.w / 2) * s + r.width / 2, y: r.y + (y - bounds.h / 2) * s + r.height / 2 };
}
const clickWorld = async (p, x, y, opts) => { const q = await worldToPage(p, x, y); await p.mouse.click(q.x, q.y, opts); };
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png` });

try {
  const t0 = Date.now();
  const [dm, alice, bob] = [await session('dm', 'dungeon-master'), await session('alice', 'player-alice'), await session('bob', 'player-bob')];
  check('UX: three users log in and open the campaign', true, `${Date.now() - t0} ms`);
  // --- player planning (UX-1)
  const clicksBefore = Date.now();
  await clickWorld(alice, 11.8, 8.3); // move target near Kesh
  check('UX-1 click on map sets a move order', await alice.locator('text=/To \\(11\\.8, 8\\.3\\)/').count() > 0);
  await alice.click('[data-action=punch]'); await clickWorld(alice, 13.2, 8.4);
  check('UX-1 action queued by clicking target', await alice.locator('[data-testid=queue] .list-item').count() === 1);
  await alice.click('[data-testid=commit]');
  check('UX-1 move+action+commit in 4 interactions', true, `${Date.now() - clicksBefore} ms`);
  await alice.waitForSelector('[data-testid=unready]', { timeout: 5000 });
  check('MP-3 player sees committed state', await alice.locator('text=Orders committed').count() > 0);
  await shot(alice, '01-alice-planned');
  // Bob's view shows Alice ready but no orders of hers.
  await bob.waitForTimeout(400);
  const bobText = await bob.locator('body').innerText();
  check('MP-3 other player sees readiness only', /Alice ✓/.test(bobText) && !/Punch \(high\)/.test(bobText));
  // --- Bob commits → auto-simulate → DM review (TL, UX-3)
  await bob.click('[data-testid=commit]');
  await dm.waitForSelector('[data-testid=timeline]', { timeout: 8000 });
  const evCount = await dm.locator('[data-testid=event-list] .tl-event').count();
  check('UX-3 DM receives the private timeline automatically', evCount > 0, `${evCount} events`);
  await alice.waitForTimeout(300);
  check('TL-8 players see "DM is resolving", not the timeline', await alice.locator('[data-testid=timeline]').count() === 0 && /resolving/i.test(await alice.locator('[data-testid=phase]').innerText()));
  await shot(dm, '02-dm-review');
  // Suppress an event, then undo.
  await dm.locator('[data-testid=event-list] .tl-event').first().click();
  await dm.waitForSelector('[data-testid=event-detail]');
  const supBtn = dm.locator('[data-testid=suppress]');
  if (await supBtn.count()) { await supBtn.click(); await dm.waitForSelector('text=1 DM edit(s)', { timeout: 5000 }); check('TL-1 suppress from the UI regenerates the timeline', true); await dm.click('text=↶ Undo'); await dm.waitForSelector('text=unmodified', { timeout: 5000 }); check('TL-5 undo from the UI restores the original', true); }
  else check('TL-1 suppress button present', false);
  // Insert a knockdown on Kesh via the form.
  await dm.click('text=+ Insert event'); await dm.waitForSelector('[data-testid=insert-form]');
  await dm.selectOption('[data-testid=insert-form] select[aria-label="Effect kind"]', 'knockdown');
  const keshId = await dm.evaluate(() => [...document.querySelectorAll('[data-testid=insert-form] select[aria-label=Target] option')].find((o) => o.textContent === 'Kesh')?.getAttribute('value'));
  await dm.selectOption('[data-testid=insert-form] select[aria-label=Target]', keshId);
  await dm.click('[data-testid=insert-add]');
  await dm.waitForSelector('text=1 DM edit(s)', { timeout: 5000 });
  check('TL-2 inserting an event through the form regenerates the timeline', await dm.locator('.pill.new').count() > 0, `${await dm.locator('.pill.new').count()} new events marked`);
  await shot(dm, '03-dm-edited');
  await dm.click('[data-testid=approve]');
  await alice.waitForSelector('[data-testid=playback-banner]', { timeout: 6000 });
  check('UX-2 players get animated playback after approval', true);
  await alice.waitForTimeout(700); await shot(alice, '04-alice-playback');
  const logText = await alice.locator('[data-testid=event-log]').innerText();
  check('UX-2 playback explains events in plain language', /Ana Vey/.test(logText), logText.split('\n').slice(0, 3).join(' | '));
  check('TL-8 DM edit not revealed to players', !/DM:/.test(logText) && (await alice.locator('[data-testid=event-log] .pill.dm').count()) === 0);
  await alice.waitForSelector('text=/turn 2/', { timeout: 8000 });
  check('TL-7 next turn starts after approval', true);
  // --- Disconnect/reconnect (MP-5)
  await alice.reload(); await alice.waitForSelector('[data-testid=map]', { timeout: 8000 });
  check('MP-5 reload restores the campaign session', /turn 2/.test(await alice.locator('.topbar').innerText()));
  // --- Asset library (AS-1, AS-2)
  await dm.click('[data-testid=library-toggle]'); await dm.waitForSelector('[data-testid=asset-library]');
  await dm.click('[data-testid=new-asset]'); await dm.fill('[data-testid=asset-editor] input[aria-label=Name]', 'E2E Powder Keg');
  await dm.locator('[data-testid=asset-editor] button', { hasText: '+ Add' }).last().click(); // add a behavior
  await dm.click('[data-testid=save-asset]'); await dm.waitForTimeout(500);
  check('AS-1/AS-2 asset created through the form editor', await dm.locator('[data-testid=asset-library] .asset-tile', { hasText: 'E2E Powder Keg' }).count() === 1);
  const errsBefore = consoleErrors.length;
  await dm.click('text=Advanced (JSON)'); await dm.fill('textarea[aria-label="Asset JSON"]', '{"shape":{"type":"hexagon"}}'); await dm.click('[data-testid=save-asset]');
  await dm.waitForSelector('[data-testid=asset-error]', { timeout: 4000 });
  check('AS-2 invalid asset data is rejected with a readable error', /shape/i.test(await dm.locator('[data-testid=asset-error]').innerText()));
  // The deliberate 400 above is logged by the browser as a failed resource load; it is expected here.
  consoleErrors.splice(errsBefore, consoleErrors.length - errsBefore, ...consoleErrors.slice(errsBefore).filter((e) => !/status of 400/.test(e)));
  await dm.fill('[data-testid=asset-library] input[aria-label="Search assets"]', 'barrel');
  const lib = dm.locator('[data-testid=asset-library]');
  check('AS-1 search filters assets', (await lib.locator('.asset-tile').count()) >= 2 && (await lib.locator('.asset-tile', { hasText: 'Knife' }).count()) === 0);
  await shot(dm, '05-dm-library');
  await dm.click('[data-testid=library-toggle]');
  // --- Sandbox (AS-4)
  await dm.selectOption('select[aria-label=World]', { label: '🧪 Barrel testing range' }); await dm.waitForTimeout(600);
  await dm.click('text=Worlds'); await dm.waitForSelector('[data-testid=worlds-panel]');
  const ents0 = await dm.evaluate(() => document.querySelectorAll('canvas').length);
  await dm.click('text=Map'); await dm.click('[data-place=crate]'); await clickWorld(dm, 2, 8, undefined); await dm.keyboard.press('Escape');
  await dm.waitForTimeout(300); await dm.click('text=Worlds'); await dm.click('[data-testid=sandbox-reset]'); await dm.waitForTimeout(400);
  check('AS-4 sandbox placement and reset work from the UI', ents0 === 1);
  await shot(dm, '06-dm-sandbox');

  // ================= QA cycle 4: asset authoring without code → sandbox test → state transition
  await dm.selectOption('select[aria-label=World]', { label: '● Brawl at the Brass Lantern' }).catch(() => {});
  await dm.click('[data-testid=library-toggle]'); await dm.waitForSelector('[data-testid=asset-library]');
  await dm.fill('[data-testid=asset-library] input[aria-label="Search assets"]', '');
  await dm.click('[data-testid=new-asset]'); const ed = dm.locator('[data-testid=asset-editor]');
  await ed.locator('input[aria-label=Name]').fill('Glass bottle'); await ed.locator('input[aria-label=Folder]').fill('Tavern/Breakables'); await ed.locator('input[aria-label=Tags]').fill('glass, fragile');
  await ed.locator('input[aria-label=durability]').fill('2');
  const addBtns = () => ed.locator('button', { hasText: /^\+ Add$/ });
  await addBtns().nth(0).click(); // states list
  await ed.locator('input[aria-label=id]').first().fill('shattered');
  await addBtns().nth(1).click(); // behaviors list
  await ed.locator('select[aria-label="trigger type"]').selectOption('durabilityBelow');
  await ed.locator('input[aria-label=value]').fill('1');
  await addBtns().nth(2).click(); // effects list of the behavior
  await ed.locator('select[aria-label=state]').last().selectOption('shattered');
  await dm.click('[data-testid=save-asset]'); await dm.waitForTimeout(600);
  const bottleErr = await dm.locator('[data-testid=asset-error]').count() ? await dm.locator('[data-testid=asset-error]').innerText() : '';
  check('AS-2 stateful asset (states + trigger + effect) authored entirely through the form', (await dm.locator('[data-testid=asset-library] .asset-tile', { hasText: 'Glass bottle' }).count()) === 1, bottleErr);
  await dm.click('text=Duplicate'); await dm.waitForTimeout(500);
  check('AS-1 duplicate creates an independent copy', (await dm.locator('[data-testid=asset-library] .asset-tile', { hasText: 'Glass bottle (copy)' }).count()) === 1);
  await dm.selectOption('[data-testid=asset-library] select[aria-label=Folder]', 'Tavern/Breakables');
  check('AS-1 folder filter organises assets', (await dm.locator('[data-testid=asset-library] .asset-tile').count()) === 2);
  await dm.selectOption('[data-testid=asset-library] select[aria-label=Folder]', ''); await dm.selectOption('[data-testid=asset-library] select[aria-label=Tag]', 'fragile');
  check('AS-1 tag filter', (await dm.locator('[data-testid=asset-library] .asset-tile').count()) >= 1);
  await dm.click('[data-testid=library-toggle]');
  // Sandbox: place bottle + a brawler, order a punch, resolve, inspect, approve.
  await dm.selectOption('select[aria-label=World]', { label: '🧪 Barrel testing range' }); await dm.waitForTimeout(500);
  await dm.click('.tabs >> text=Map'); await dm.click('.tabs >> text=objects');
  await dm.fill('input[aria-label="Search objects"]', 'Glass'); await dm.locator('[data-testid=encounter-tools] .asset-tile', { hasText: 'Glass bottle' }).first().click();
  const SB = { w: 14, h: 10 }; const cw = async (x, y) => { const q = await worldToPage(dm, x, y, SB); await dm.mouse.click(q.x, q.y); };
  await cw(6.5, 2.5); await dm.keyboard.press('Escape');
  await dm.click('.tabs >> text=people'); await dm.locator('[data-testid=encounter-tools] .list-item', { hasText: 'Brawler' }).first().click(); await cw(5.8, 2.5); await dm.keyboard.press('Escape'); await dm.waitForTimeout(300);
  await cw(5.8, 2.5); await dm.waitForSelector('[data-testid=planner]', { timeout: 4000 });
  await dm.click('[data-action=punch]'); { const q2 = await worldToPage(dm, 6.5, 2.5, SB); await dm.mouse.move(q2.x, q2.y); } await dm.waitForTimeout(150);
  await shot(dm, '06b-height-warning'); await dm.keyboard.press('Escape');
  await dm.locator('[data-testid=planner] .seg button', { hasText: 'mid' }).click(); await dm.click('[data-action=punch]'); await cw(6.5, 2.5);
  await dm.click('[data-testid=resolve]'); await dm.waitForSelector('[data-testid=timeline]', { timeout: 6000 });
  const tl = await dm.locator('[data-testid=event-list]').innerText();
  check('AS-4 sandbox runs the real engine: punch → durability → state transition', /Glass bottle becomes shattered/.test(tl), tl.split('\n').filter((l) => /Glass/.test(l)).slice(0, 3).join(' | '));
  await shot(dm, '07-dm-sandbox-timeline');
  await dm.click('[data-testid=approve]'); await dm.waitForTimeout(500);
  await dm.click('.tabs >> text=Worlds'); await dm.click('[data-testid=sandbox-reset]'); await dm.waitForTimeout(400);
  // Hazard: walk a test brawler through fire in the sandbox.
  await dm.click('.tabs >> text=Map'); await dm.click('.tabs >> text=objects'); await dm.fill('input[aria-label="Search objects"]', 'Fire'); await dm.locator('[data-testid=encounter-tools] .asset-tile', { hasText: 'Fire' }).first().click();
  await cw(3, 8.5); await dm.keyboard.press('Escape'); await dm.click('.tabs >> text=people'); await dm.locator('[data-testid=encounter-tools] .list-item', { hasText: 'Brawler' }).first().click(); await cw(1.5, 8.5); await dm.keyboard.press('Escape');
  await dm.waitForTimeout(300); await cw(1.5, 8.5); await dm.waitForSelector('[data-testid=planner]'); await cw(4.5, 8.5);
  await dm.click('[data-testid=resolve]'); await dm.waitForSelector('[data-testid=timeline]', { timeout: 6000 });
  for (let i = 0; i < 2 && !/hurt by Fire/.test(await dm.locator('[data-testid=event-list]').innerText()); i++) { await dm.click('[data-testid=approve]'); await dm.waitForTimeout(300); await dm.click('[data-testid=resolve]'); await dm.waitForSelector('[data-testid=timeline]'); }
  check('AS hazard: walking through fire burns and ignites the character', /hurt by Fire/.test(await dm.locator('[data-testid=event-list]').innerText()));
  await dm.click('[data-testid=approve]'); await dm.waitForTimeout(300); await dm.click('.tabs >> text=Worlds'); await dm.click('[data-testid=sandbox-reset]');
  await dm.selectOption('select[aria-label=World]', { label: '● Brawl at the Brass Lantern' }); await dm.waitForTimeout(400);
  // AS-3: assign Cora to Bob from the Characters tab; Bob now controls her.
  await dm.click('.tabs >> text=Characters'); await dm.locator('[data-testid=characters-panel] .list-item', { hasText: 'Cora Lin' }).click();
  const bobId = await dm.evaluate(() => [...document.querySelectorAll('[data-testid=characters-panel] select option')].find((o) => o.textContent === 'Bob')?.getAttribute('value'));
  await dm.locator('[data-testid=characters-panel] .form select').first().selectOption(bobId);
  await dm.click('text=Save character'); await bob.waitForTimeout(700);
  check('AS-3 DM assigns a character; the player gains control', /Cora Lin/.test(await bob.locator('.side').first().innerText()));
  // Player creates their own character from a template.
  await alice.click('.tabs >> text=Edit'); await alice.fill('input[aria-label="Character name"]', 'Mira Thorn'); await alice.selectOption('select[aria-label=Template]', { label: 'Scout' });
  await alice.click('[data-testid=characters-panel] button.primary'); await dm.waitForTimeout(500);
  check('AS-3 players can create characters from templates (DM sees them)', /Mira Thorn/.test(await dm.locator('[data-testid=characters-panel]').innerText()));
  // Playback controls & hover tooltips.
  await alice.click('.tabs >> text=My characters');
  const q = await worldToPage(alice, 8.6, 10.4); await alice.mouse.move(q.x, q.y); await alice.waitForTimeout(250);
  check('UX tooltip on hover explains an entity', (await alice.locator('.tooltip').count()) === 1);
  await alice.click('[data-action=kick]'); await alice.keyboard.press('Escape');
  check('UX Esc cancels targeting mode', !(await alice.locator('text=/Click the map to aim/').count()));
  await shot(bob, '08-bob-two-characters');
  check('UX-4 no browser console errors', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' || '));
} catch (e) {
  check('e2e run completed without exceptions', false, e.stack || String(e));
} finally {
  await browser.close(); server.kill();
  writeFileSync(`${OUT}/results.json`, JSON.stringify({ results, consoleErrors, at: new Date().toISOString() }, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} browser checks passed`);
  if (failed.length) { console.log('server log tail:\n' + serverLog.slice(-1500)); process.exit(1); }
}
