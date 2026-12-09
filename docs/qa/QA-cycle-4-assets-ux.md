# QA Cycle 4: Campaign Assets and User Experience

**Scope:**

* asset creation, editing, duplication and organisation (folders, tags, search);
* authoring stateful assets with no code;
* character assignment and player character creation;
* state transitions, configurable effects and environmental hazards;
* sandbox testing;
* complete player and DM workflows in a real browser;
* control functionality and the efficiency of frequent operations.

**Criteria under test:** AS-1 through AS-4 and UX-1 through UX-4.

## 1. Test design

`tests/e2e/run.mjs` launches the production build and drives **three real Chrome sessions** (DM, Alice and Bob) with Playwright, using real mouse clicks on the canvas at computed world coordinates. This cycle added these flows:

1. **Author a stateful asset entirely through the form.** "Glass bottle": durability 2, a `shattered` state, and a behavior `durabilityBelow 1 → setState shattered`, using only buttons, selects and inputs. Then duplicate it and filter by folder and by tag.
2. **Test the asset in the sandbox.** Place the bottle and an NPC from a template, order a punch, resolve, and read the regenerated timeline. Then approve and reset the sandbox.
3. **Hazard.** Walk a test character through a fire placed in the sandbox.
4. **Assignment.** The DM assigns Cora to Bob, and Bob's panel gains her. Alice creates "Mira Thorn" from the Scout template, and the DM's roster shows her.
5. **UX details.** The hover tooltip explains an entity, Esc cancels targeting, and the targeting preview shows the height band.

The flows from cycles 2 and 3 also run in the same browser session: planning, commit, auto-simulate, suppress/undo/insert, approve, playback, reload/reconnect, invalid JSON, and search. Results are written to `test-results/e2e/results.json` with screenshots `01`–`08`.

## 2. Expected outcomes

* Each workflow completes through visible controls alone.
* The sandbox shows the bottle's state transition in the DM timeline.
* No browser console errors.
* Move, attack and commit take at most 4 interactions, and approving an unmodified turn takes 1.

## 3. Results (first execution)

* 30 of 31 checks passed.
* **Failed:** "sandbox runs the real engine: punch, durability, state transition". The engine explained why in the DM timeline:

  > Brawler's punch misses — the blow passed over Glass bottle

  The planner's default height is *high* (1.35–1.8 m), and the new bottle is 1.0 m tall. The simulation was right; the interface had given the DM no warning. That is defect **D4-1**.
* After switching to *mid*, the punch hit, but the bottle did not change state. Inspecting the stored asset showed it **started** in `shattered`, so the transition was a no-op. That is defect **D4-2**.

## 4. Defects

| ID | Severity | Defect | Fix |
|---|---|---|---|
| D4-1 | Medium (UX) | The targeting preview showed the height band in metres but did not say when that band could not reach what was under the cursor. Players could waste turns, which undercuts "understand why an action failed". | The targeting overlay now picks the entity under the cursor. If the strike band starts above that entity's height, the label turns red: "too high — passes over Glass bottle (1.0 m)". See screenshot `06b-height-warning.png`. |
| D4-2 | Medium (asset authoring) | An object with no explicit *initial state* started in the **first listed state**. A DM who added a "shattered" state got bottles that spawned already shattered, and their break behavior silently never fired. | Objects now start in their base form (`'default'`) unless an initial state is chosen. All core assets already name their initial state, so they are unaffected. Form hints now explain "base form" versus "states it can change into". Updated in `world.ts` and `game.ts`. |

### Earlier browser findings (first integrated browser run, before the formal cycles)

| ID | Defect | Fix |
|---|---|---|
| D0-1 | **Information leak.** An inserted DM knockdown was narrated to players as "knocked off their feet by DM". | The inserted knockdown's reason is now neutral ("a sudden loss of footing"). |
| D0-2 | The player client called a DM-only asset endpoint, which caused 403 console errors. | Added `GET /campaigns/:id/templates`, which members can read and which filters out NPC templates for players. |
| D0-3 | The asset editor was clipped horizontally when the right sidebar was visible. | The library takes the full centre and right width, and editor headers wrap. |
| D0-4 | The browser tests' own selectors counted asset tiles in two panels. This was a test fault. | Selectors are scoped to `[data-testid=asset-library]`. |

## 5. Retest

All **31 of 31** browser checks pass on a fresh build, including:

* `AS-4 sandbox runs the real engine: punch → durability → state transition`. The DM timeline shows "Glass bottle becomes shattered".
* `AS hazard: walking through fire burns and ignites the character`.
* `UX-4 no browser console errors`. The only exception is the deliberate HTTP 400 from the invalid-JSON test, which the script explicitly excludes.

Measured efficiency:

* Move, punch and commit take **4 interactions** (about 0.7 s of scripted input).
* Approving an unmodified turn takes **1 click**.
* The DM receives the review automatically when the last online player commits.

Unit and integration suite: 76 of 76.

## 6. Regression check

All cycle 2 and 3 browser flows still pass, and the engine suites are unaffected by the initial-state change: QA1 fuzz, barrel and fuse scenarios.

## 7. Remaining limitations

* The interface is designed for desktop browsers, about 1280 px wide or more. It works on tablets in landscape but has no dedicated phone layout.
* Complex behaviors are easier to author in the JSON view. The form editor supports every field, but deep nesting gets long.
* There is no drag-to-rotate on the map. Rotation is in 45° steps from the inspector.
