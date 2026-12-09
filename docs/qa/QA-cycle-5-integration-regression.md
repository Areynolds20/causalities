# QA Cycle 5: Full Integration, Regression and Reliability

**Scope:**

* complete multiplayer sessions that use every major system together;
* complex cascades;
* regression testing against every earlier defect;
* performance, reliability, security, data integrity and usability;
* verification against the full specification.

## 1. Test design

| Activity | Description |
|---|---|
| **Integrated soak session** (`tests/integration/qa5-soak.test.ts`) | 30 turns of the demo tavern brawl over real sockets. Alice (Ana) and Bob (Bram) plan each turn with a rule-based script. The DM plans the NPCs Kesh, Ruk and Cora (who bandages wounded allies). DM edits happen on 12 of the turns: modify an injury, suppress a hit, ignite the explosive barrel, smash the lantern into fire. **The server is restarted at turn 12** and every client reconnects. After *every* turn the test checks four things: the stored turn re-simulates to an identical end state; hand and item ownership is consistent; character records match world entities; the player playback contains no suppressed events or DM adjustments. |
| **Independent code review** | A separate review agent that had not seen the work audited authorization, information leaks, input validation, integrity and races. It proved each finding with a script. |
| **Regression** | All suites re-run: unit (QA1 fuzz included), integration (MP, TL, QA2, QA3, soak, review) and the 31-check browser run. The full suite was then repeated 12 times to find flaky tests. |
| **Usability pass** | Screenshots at 1280 × 760 of planning, the targeting preview and review. |

## 2. Expected outcomes

* The soak finishes with no command errors and every per-turn check holds.
* Every kind of system event occurs: hits, injuries, knockdowns, explosions, state changes, treatments, misses, collisions and hazards.
* Every reviewer finding is either fixed with a regression test or documented.
* The suite is green and stable across repeated runs.

## 3. Results (first execution)

| Activity | First result |
|---|---|
| Soak | **Failed.** 12 command errors, including "Orders are closed while the DM resolves the turn" from the DM (defect **D5-1**). A second, intermittent failure came from the test acting on a stale DM view right after approval. That was a test synchronisation fault. |
| Independent review | **11 findings plus 1 low-severity note.** One critical, three high, five medium, two low. Listed in section 4. |
| Repeated full-suite runs | 1 intermittent failure in 12 runs. Its cause was fixed `sleep()` calls before asserting on asynchronous socket messages, which is fragile when the 2-core machine is busy. |
| 1280 px usability pass | The side panels left a small map. |

## 4. Defects and fixes

| ID | Severity | Defect | Fix | Regression test |
|---|---|---|---|---|
| D5-1 | Medium | Auto-simulation counts only players. When a player's last character died, the remaining player's "ready" started simulation *before the DM had submitted NPC orders*, so those orders were refused. | The DM may now submit or revise NPC orders **during review**. The pending orders are re-merged and the timeline regenerates, keeping DM edits. The UI shows "Update NPC orders & regenerate". | QA3 `the DM can add NPC orders during review` |
| R1 | **Critical** | Without logging in, anyone could **crash the server process** with one malformed WebSocket frame, because no `'error'` listener was registered. | Added `ws.on('error', terminate)`, a `wss` error handler, and a `clientError` handler on the HTTP server. | `R1` sends a raw unmasked frame. With the fix removed, the test reproduces `WS_ERR_EXPECTED_MASK` as an unhandled error. |
| R2 | High | A player-controlled `templateId` was stored raw. Unlimited characters could bloat every DM view until updates stopped. | `templateId` is now set only by the server. Sheets are limited to 900 KB. Players may have at most 8 characters. | `R2/R10` |
| R3 | High | **Hidden entities leaked** through a player's own action summaries ("begins kick toward Hidden Assassin"), through `intended` on the player's own entity, and through hazard summaries. | `occupantNear` ignores hidden entities. `intended` is stripped from player views. Player playback replaces hidden names with "someone" or "something". | `R3/R4/R5` |
| R4 | Medium | Player playbacks leaked exact injury severities of other characters, `dm:` keys and causes, and "[force ×3]" markers. | Severities are dropped for characters the player does not control, unless conditions are revealed. Unrevealed DM keys are re-keyed to opaque ids, and dangling causes are removed. The force marker was removed from summaries. | `R3/R4/R5` |
| R5 | Medium | Player views included DM-only entity notes, other characters' packs, NPC abilities and movement, and the campaign's custom damage rules (through settings). | Fields are now allow-listed: no notes, no other characters' inventory (held and worn items stay visible), NPC abilities and movement masked, `damageRules` removed from player settings (view and REST). | `R3/R4/R5` |
| R6 | Medium | Editing or deleting a character during review was undone or ghosted by the approval. | These edits are refused with 409 while that character's world is under review, matching map edits. | `R6` |
| R7 | Medium | A removed member could rejoin with the old code, and their queued orders still ran. | Removal now rotates the join code, releases the member's characters, drops their submissions, and re-merges any pending review. `mergedOrders` re-checks control. | `R7/R8` |
| R8 | Medium | Join codes (about 31 bits) could be brute-forced with no rate limit. | Codes are now 8 characters from a 32-letter alphabet (40 bits). Joins are throttled per IP and per user. | `R7/R8` |
| R9 | Low/medium | Throttle keys made from multi-megabyte usernames were kept in memory forever. | Over-long usernames are rejected. Keys are truncated to 80 characters, and expired entries are evicted. | `R9` |
| R10 | Low | An unknown `skinId` such as `constructor` crashed map rendering for other viewers. | The server validates skins. The renderer looks skins up by own property only. | `R2/R10` |
| R11 | Low | `editWorld` batches were not atomic. | Edits run on a backup copy inside a database transaction, so either all apply or none do. | `R11` |
| R12 | Low | Sockets stayed open after their session expired. | The heartbeat closes sockets whose session is no longer valid. | `R12` |
| D5-T | Test infrastructure | (a) Fixed sleeps before asynchronous assertions. (b) Found while verifying a fresh install: tests could reason from a *stale* view that was sent before the other users came online. (c) The soak's event-coverage check depended on per-campaign random seeds. | (a) An `until()` polling helper and longer `waitView` timeouts. (b) `demoSetup` waits until every client has seen every member online. Disconnect tests poll the server's connection set. (c) The core systems (hit, injury, explosion, state change, spawn) are always required, plus at least 3 of 6 incidental event kinds. | 20 full-suite repetitions clean, plus a fresh `npm ci` install |
| D5-U | Usability | At 1280 px the map was cramped. | Side panels are narrower below 1440 px. | Visual check |

## 5. Retest

* **Soak:** passed 8 consecutive runs after the fixes. In the latest run:
  * 30 turns and 286 events of 22 kinds, including hit, injury, knockdown, explosion, state change, spawn, hazard, treatment, miss, collision and drop;
  * stored turns re-simulated byte-identically on 30 of 30 turns, including the 18 after the restart;
  * 0 command errors.
  * Final state: Ana up with 5 injuries; Bram up with 11 injuries and 67 % blood, after Cora's bandages stabilised him.
* **Performance:** median **38 ms** from a DM timeline edit to the regenerated review. Median **11 ms** from approval to the next turn's view. The player view is about **41 KB** per update (content is sent only on change). A 40-character, 100-object turn simulates in about 0.4 s on the CI-class machine.
* **Full suite:** **86 of 86** unit and integration tests pass, stable across 20 repetitions and in a fresh install from the delivered archive. Browser: **31 of 31** checks pass. `tsc` strict: clean.

## 6. Regression check against earlier cycles

Every earlier defect has a regression test that still passes:

* D1-1, D1-2;
* D2-1, D2-2, D2-3;
* D3-1;
* D4-1, D4-2;
* D0-1 to D0-3, exercised by the browser run.

## 7. Verification against the specification

See `docs/09-requirements-report.md`, which links each requirement in the brief to the code and the test evidence.

## 8. Remaining limitations

See `docs/10-limitations.md`. The most significant:

* 2.5D bodies instead of articulated 3D;
* simplified grappling;
* a single-process deployment model;
* no password-reset flow.
