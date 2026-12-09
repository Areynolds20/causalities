# QA Cycle 1: Core Simulation and Mechanics

**Scope:** event ordering, simultaneous actions, geometry interactions, momentum, collisions, interruption, injuries, status effects, healing, determinism, boundary conditions and unexpected action combinations.

**Criteria under test:** SIM-1 through SIM-14 (`docs/03-milestones-and-acceptance.md`).

## 1. Test design

| Suite | Kind | What it adds |
|---|---|---|
| `tests/unit/simulation.test.ts` | Scenario tests | One or more scenarios for each SIM criterion. Some scenarios come straight from the brief: the contested knife and the tackle/punch triangle. |
| `tests/unit/qa1-adversarial.test.ts`, fuzz | Randomised invariants | 250 random worlds × 3 turns = 750 simulated turns. Characters, objects, orders, terrain and starting velocities are all random. Each turn is checked for 12 invariants (listed below). |
| `tests/unit/qa1-adversarial.test.ts`, boundaries | Edge cases | Sprint into the map edge, a punch aimed at oneself, a three-way grab, treating the dead, acting while unconscious, a 10-barrel chain reaction, a head-on sprint collision, an airborne item that must not be duplicated, a 40-character/100-object performance turn. |
| `scripts/calibrate-duels.ts` | Calibration probe | Median time to incapacitation for five duel types over 12 seeds each. This checks the "lethal, fast combat" goal. |

The 12 invariants checked on every fuzz turn:

1. Simulating the same turn twice gives identical events and end state.
2. Event keys are unique.
3. Events fall inside the turn.
4. Events are in chronological order.
5. No event precedes its cause.
6. Summaries contain no `undefined` or `NaN`.
7. Every miss carries an explanation.
8. All positions and velocities are finite.
9. Every entity is within the map bounds.
10. Every condition except balance stays in 0–100, and injury severity stays in 0–1.
11. Hands and item locations reference each other consistently, and no dead character is conscious.
12. No character ends the turn embedded in a fixed solid.

## 2. Expected outcomes

Every scenario test matches its criterion. The fuzz run finds no invariant violations. A typical armed duel incapacitates someone within about 10–20 s of game time (20–40 turns), and an unarmed head-striking fight within about 10 s. Injury lists stay readable.

## 3. Results (first execution)

* Scenario tests: 27 written in the engine milestone, all passing after test-geometry fixes during development. Three scenario setups were physically impossible (for example, expecting a stationary target to dodge), so I corrected the setups, not the engine.
* Fuzz: **failed on the first seed.** Item `o0` was marked as held by `c1`, but `c1`'s hand was empty (defect D1-1).
* Boundary tests: 9 of 9 passed.
* Calibration probe (before fixes):

| Duel | Median to incapacitation | Notes |
|---|---|---|
| Fists, high (head) | 9.0 s | Concussions. Acceptable. |
| Fists, mid (body) | never, within 60 s | Neither fighter falls. **18 separate "bruise" records** per character (D1-2). |
| Sword vs knife | 13.0 s | Blood loss. |
| Knife vs knife | 14.0 s | Blood loss. |
| Club vs fists | 6.5 s | Acceptable. |

## 4. Defects

| ID | Severity | Defect | Root cause | Fix |
|---|---|---|---|---|
| D1-1 | Medium (data integrity) | A consumed item (potion, bandage) stayed in the end state with `location: held`, although the hand had been cleared. Any client reading ownership from the item would show a phantom held item. | `removeEntity` released the hand but did not clear the item's location. | `simulate.ts` `removeEntity` now sets the location to `world` when an item is removed. |
| D1-2 | Medium (design) | Repeated hits to one body part created a new injury record per hit, so a duel produced 18 "bruise" entries. That breaks the requirement for an organised injury list. Body blows also had too little consequence. | Every hit appended a record. | Added a data-driven `stacking` property to injuries. Blunt trauma (`merge`) escalates the existing untreated record as `1-(1-a)(1-b)`, and the timeline says "worsens to serious". Cuts and punctures (`separate`) still add distinct wounds, because each one bleeds on its own. Torso bruises now feed **Winded**. Ongoing bruise pain went from 12 to 24. Overwhelming pain (above 85) now drains consciousness. |

## 5. Retest

* Fuzz, after D1-1: 750 turns, all invariants hold. The fuzz was then *strengthened* with invariants 4, 5, 7 and 12 and rerun: still clean.
* Regression tests added: `D1-1 consumed items leave no stale ownership` and `D1-2 repeated blunt trauma escalates one record; stab wounds stay separate`. Both pass.
* Calibration probe, after the fixes:

| Duel | Median | Injury records |
|---|---|---|
| Fists, high | 9.0 s | 2 |
| Fists, mid | Both fighters exhausted at about 30 s, then stalled (no KO) | 2 |
| Sword vs knife | 13.0 s | about 10 separate cut and puncture wounds |
| Knife vs knife | 14.0 s | about 15 |
| Club vs fists | 6.5 s | 2 |

* Full unit suite: **46 of 46 pass.** Typecheck is clean.

## 6. Regression check

All previously passing scenario and timeline tests still pass after the stacking change. The tackle-triangle, knife-race and TL-1 to TL-6 outputs are unchanged.

## 7. Remaining limitations

* An unarmed fight made only of body blows ends in mutual exhaustion and pain, not a knockout. I judged this realistic. A DM who wants faster outcomes can raise bruise `pain` or the `winded` modifiers in the asset library without touching code.
* Bodies are circles, so two characters cannot grapple or interpenetrate in anatomically detailed ways.
