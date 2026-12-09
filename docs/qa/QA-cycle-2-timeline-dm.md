# QA Cycle 2: Causal Timeline and DM Controls

**Scope:** timeline generation, event modification, insertion and suppression, state restoration, undo/redo/reset, downstream regeneration, stability of unrelated outcomes, and whether the finalised timeline matches the resulting world state.

**Criteria under test:** TL-1 through TL-8.

## 1. Test design

| Suite | New in this cycle |
|---|---|
| `tests/unit/qa2-timeline.test.ts` (engine) | Cascading invalidation: removing a barrel before the punch that would rupture it must erase the whole two-barrel chain reaction. Zero-force modification. A harmless narration must change *nothing* else, byte for byte. Unrelated-fight stability. Suppressing a death or unconsciousness. Severity set to 0. Stale interventions (unknown keys, removed targets). Teleporting into a pillar. Interventions at the first and last tick, including a fall that straddles the turn boundary. A fuzz of 50 random interventions per turn × 20 seeds, checked for determinism and finiteness. |
| `tests/integration/qa2-dm.test.ts` (server) | Audit reproducibility: re-simulate a stored approved turn from its `start_state`, `orders` and `interventions` and compare with its `end_state` and `events`. 60-edit undo/redo stacks, where a new edit must clear redo. Hostile intervention payloads, including prototype-pollution keys, unknown effect kinds, NaN ticks and out-of-range values. Asset edits made during review. |
| `tests/e2e/run.mjs` (browser) | Suppress, then undo, then insert, then approve, all through the real timeline UI. |

## 2. Expected outcomes

* Downstream events that depend on a changed event disappear or regenerate.
* Unrelated events and their random outcomes are byte-identical.
* Approved end states are exactly reproducible from the stored inputs.
* Hostile payloads are rejected or clamped, and never crash the server.

## 3. Results (first execution)

* 12 of 14 new tests passed.
* **Failed:** the cascading-invalidation test. The consequences of the punch formed only a short chain, so the explosion and its injuries were not reachable from the punch. Investigation found defect D2-1.
* **Failed:** the stale-intervention test. A DM `setState` aimed at a barrel removed earlier in the turn still changed its state, so a removed object could still have "exploded". Defect D2-2.
* **Failed:** the hostile-payload test. An intervention that spawned asset `__proto__` was *accepted*. A code audit then found that the same lookup pattern applies to **player** order submissions: `actionId: "constructor"` passes `content.actions[...]` and would crash the simulation when it reads the action's timing. Defect D2-3.

## 4. Defects

| ID | Severity | Defect | Fix |
|---|---|---|---|
| D2-1 | High (core DM feature) | The causal graph had gaps. Behavior effects (explosion, VFX, SFX) and blast victims were emitted with `causes: []`, or with intermediate keys that were not events. In the DM editor, "Led to" lists stopped at "barrel: Ruptures", and the explosion appeared causeless. | `emit()` now resolves every cause to its nearest *recorded* ancestor, walking up the hierarchical event key (`k:hit:od:bar:b1:bar:e1:x:ana` resolves to `…:e1`). An event with no explicit cause inherits its parent's. |
| D2-2 | Medium | Interventions and state changes could act on entities that were already removed. | DM inserts and adjustments targeting a removed entity are now recorded as "no effect (no longer present)". `setObjState` and `damageObject` ignore removed objects. |
| D2-3 | High (security / availability) | Lookups keyed by user input resolved prototype members (`__proto__`, `constructor`). A player could submit an order that crashed the turn simulation, which is denial of service for the campaign. | Added `has()`, an own-property check, in `validate.ts`. It is used for every user-supplied id: actions, healing methods, injuries, statuses, assets, entities and modify fields. Ten server-side lookups in `game.ts` were converted the same way. |

## 5. Retest

* All 14 QA2 tests pass. The cascading test now also asserts that *every* explosion, effect, injury, knockdown and state change caused by the punch is reachable from it and has at least one cause.
* Full suite: **68 of 68 pass** (unit and integration). Browser checks: 21 of 21, re-run at the end of cycle 4.
* Audit reproducibility: the re-simulated end state and events match the stored values byte for byte.

## 6. Regression check

The QA1 fuzz (750 turns) and every TL-1 to TL-8 test still pass after the causal-resolution change. Event keys are unchanged; only the `causes` arrays are now complete.

## 7. Remaining limitations

* Suppressing a *collision* removes its consequences (injury and balance loss) but not the physical contact itself, because bodies still cannot pass through each other. The DM can use "Adjust state" to move bodies.
* Modifying an event that only exists because of an earlier modification is keyed by its event key. If a later edit makes that event disappear, the modification stays in the list with no effect. It is still visible, and the DM can remove it.
