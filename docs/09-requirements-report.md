# Requirements Completion Report

Status key:

* ✅ **Implemented and verified.** Automated or browser evidence is cited.
* 🟡 **Implemented with a documented simplification.** See `docs/10-limitations.md`.
* ❌ **Not implemented.**

Evidence abbreviations:

* **U** = unit tests (`tests/unit`)
* **I** = integration tests over real sockets (`tests/integration`)
* **E** = browser e2e (`tests/e2e/run.mjs`)
* **QAn** = QA cycle record

## §3 Browser-based online multiplayer

| Requirement | Status | Evidence |
|---|---|---|
| Playable in a browser, no install | ✅ | E (Chrome sessions run the full game) |
| Accounts / persistent identities | ✅ | I `MP-1 accounts`, QA3 logout revocation |
| Create, join and manage lobbies; invitations and join codes | ✅ | I `MP-2`, E (join, invite link `/?join=CODE`), DM member management |
| Persistent campaigns; campaign and session saving | ✅ | I `MP-6 persistence across restart`, QA5 restart mid-session |
| DM and player roles; permissions | ✅ | I `MP-4`, QA3 IDOR and hostile-client suite |
| Character creation and assignment | ✅ | E `AS-3` (DM assigns; player creates from template) |
| Real-time synchronisation | ✅ | I (WebSocket views after every change), E (three live sessions) |
| Private action submissions | ✅ | I `MP-3`, QA3 leak audit, QA5 `R3/R4/R5`, E (`MP-3` other player sees readiness only) |
| Readiness indicators | ✅ | E (top-bar readiness pills); auto-simulate when all online players are ready |
| Disconnection and reconnection | ✅ | I `MP-5`, QA3 DM disconnect during review, E reload |
| Server-authoritative state; no unauthorised manipulation | ✅ | QA2 D2-3, QA3 (prototype keys, clamping, ownership), QA5 review fixes R1–R12 |
| Multiple independent campaigns | ✅ | I `MP-8` |

## §4 Simultaneous turn system

| Requirement | Status | Evidence |
|---|---|---|
| 0.5 s intervals, simultaneous planning | ✅ | `constants.ts`; U frames test |
| Loop: inspect, plan, pool, simulate, private DM timeline, review, playback, next state | ✅ | I `MP-3 … TL-7`, E full flow |
| Initiative shifts timing rather than granting exclusive turns | ✅ | `computeInitiative` (reaction delay); U `SIM-14` |
| Actions begin, overlap, complete and are interrupted | ✅ | U `SIM-3`, timeline tests |
| Actions that persist across turns; no re-entering commands | ✅ | U `SIM-9` (multi-turn move, queued combo); QA2 fall across the turn boundary |
| Fast combat, minimal manual calculation | ✅ | QA1 calibration (armed duels about 13–14 s of game time); E move + attack + commit in 4 interactions |

## §5 Causal simulation engine

| Requirement | Status | Evidence |
|---|---|---|
| Intentions, not guaranteed outcomes; evaluated at interaction time | ✅ | U `SIM-2` knife race, `SIM-4` |
| The tackle/punch example from the brief | ✅ | U `SIM-3`, TL-1 regeneration |
| Chronological resolution, dynamic state, interruption, collisions | ✅ | U, plus QA1 fuzz invariants (chronology, causes before effects) |
| Secondary and cascading events | ✅ | U `SIM-13` chain reaction; QA2 cascade invalidation |
| Deterministic, seeded or stable randomness | ✅ | U `SIM-1`; QA1 750-turn fuzz determinism; keyed RNG |
| Event dependencies; state restoration and timeline regeneration | ✅ | QA2 (cause graph D2-1; audit reproducibility) |
| Consistent near-simultaneous resolution | ✅ | U `SIM-14`, QA1 three-way grab × 20 seeds |

## §6 Geometry-based actions

| Requirement | Status | Evidence |
|---|---|---|
| Actions target volumes (box, arc, circle, body, projectile) with origin, direction, reach, height, duration, force, timing, limbs, interruptibility, recovery | ✅ | `actions.ts`, `ActionDef`; U `SIM-4`, `SIM-5` |
| Miss because the target moved, hit an unintended character, hit an obstacle | ✅ | U `SIM-4` (three cases) |
| Posture and height affect geometry | ✅ | U `SIM-5`; E height warning (D4-1) |
| Representation choice | 🟡 | 2.5D: circles plus height bands |

## §7 Momentum-based movement

| Requirement | Status | Evidence |
|---|---|---|
| Acceleration, velocity, braking and momentum; region that is a circle at rest, shifts and elongates with speed, and excludes the start position at speed | ✅ | U `SIM-6` |
| Interactive region visualisation | ✅ | E screenshots (blue region, predicted path, turn rings) |
| Friction, terrain, injuries, external forces, turning limits | ✅ | U `SIM-8`, `SIM-6` leg injury, anisotropic clamp |
| Unavoidable obstacle after commitment; stumble, fall, slide, push | ✅ | U `SIM-7`, `SIM-8`; QA1 head-on collision |

## §8 Combat philosophy

| Requirement | Status | Evidence |
|---|---|---|
| Lethal, fast, consequential; automatic rules | ✅ | QA1 calibration table; injuries in place of hit points |
| Positioning, timing and environment matter | ✅ | Scenario tests; demo tavern hazards |

## §9 and §10 Injuries, health, status effects, healing

| Requirement | Status | Evidence |
|---|---|---|
| Injuries and status effects are distinct and interconnected (many-to-many) | ✅ | `physiology.ts`; U `SIM-11` |
| Conditions: consciousness, blood, stamina, pain, balance; mobility, grip and limb function as statuses | ✅ | U `SIM-10`, `SIM-11` |
| Immediate, delayed and ongoing effects; bleeding leads to faint, then unconscious, then death | ✅ | U `SIM-10` (three tests) |
| Organised injury list: severity, location, effects, progression, treatment, recovery | ✅ | Character panel; QA1 D1-2 stacking |
| Suppression, stabilisation, basic and advanced treatment, restoration, gradual recovery, configurable magic or tech | ✅ | U `SIM-12` (two tests), downtime API, healing assets |

## §11 DM timeline editor

| Requirement | Status | Evidence |
|---|---|---|
| Inspect, preview on map, causes and consequences | ✅ | E (timeline, scrubber, event detail) |
| Modify, insert, suppress, change properties, adjust state | ✅ | U TL-1 to TL-3, QA2, E |
| Undo, redo, compare original and modified, approve, synchronised playback | ✅ | I TL-5, QA2 60-edit stacks, E |
| Regenerates causally affected events; never keeps outcomes that no longer make sense | ✅ | U TL-1, TL-2, QA2 cascade invalidation |
| Unrelated random outcomes preserved | ✅ | U TL-4, QA2 narration byte-identity |
| Fast enough for live play | ✅ | QA5: median 38 ms from edit to regenerated view |
| Players never see unapproved timelines or private edits unless revealed | ✅ | I TL-8, QA3 leak audit, E |

## §12 to §14 Asset library, stateful assets, sandbox

| Requirement | Status | Evidence |
|---|---|---|
| Per-campaign persistent library; create, import, customise, duplicate, organise; metadata, categories, tags, folders, search, previews | ✅ | E AS-1 checks, import and export |
| All listed categories | ✅ | 11 kinds mapped to the categories in the brief (`validate.ts` `ASSET_CATEGORIES`) |
| Assign token skins, items, equipment and abilities to characters | ✅ | Characters panel; E AS-3 |
| Definitions separate from instances | ✅ | `defId` plus per-instance state and durability |
| States, triggers, conditions, collision, physical properties, destruction, transformation, hazards, spawn and remove, VFX and SFX, cascades, integrated with the causal engine | ✅ | U `SIM-13`, QA2 cascade, E authored glass bottle |
| Accessible to non-programmers, extensible | ✅ | E: stateful asset authored through the form only (QA4) |
| Sandbox using the real engine, isolated from the campaign; reset, repeat, save | ✅ | E AS-4 (two flows), I `MP-4` sandbox isolation |

## §15 Character and inventory management

| Requirement | Status | Evidence |
|---|---|---|
| Appearance, dimensions, movement, attributes, skills, equipment, inventory, held items, injuries, statuses, abilities, campaign-specific fields | ✅ | Sheet editor (schema form and key-value fields) |
| Pick up, drop, hold, transfer, equip, use, throw | ✅ | U item tests, QA1 fuzz ownership invariants |
| Consistent ownership through regeneration and persistence | ✅ | QA1 D1-1, QA3 durable state, QA5 per-turn checks |

## §16 User interface

| Requirement | Status | Evidence |
|---|---|---|
| Purpose-built player UI: map, region, previews, height selection, contextual actions, inventory, injury indicators, queue, readiness, playback | ✅ | E screenshots `01`–`08` |
| DM UI: campaigns, library, map prep, NPCs, simulation, timeline, asset testing, permissions | ✅ | E |
| Plain-language causal explanations | ✅ | Every miss carries a reason (QA1 invariant); E playback log |

## §17 Extensibility

| Requirement | Status | Evidence |
|---|---|---|
| Genre-neutral, data-driven; new actions, behaviors, injuries, statuses and healing without code | ✅ | Core pack seeded as editable assets; damage rules per campaign; `docs/08` |
| Separation of simulation, presentation, networking, persistence, content and DM controls | ✅ | `src/shared` (pure engine), `src/server`, `src/client` |

## §18 and §19 Workflow and QA

| Requirement | Status | Evidence |
|---|---|---|
| Specs, milestones, acceptance criteria, early core simulation with tests | ✅ | `docs/01`–`03`; the engine was committed first with 34 tests |
| Five complete QA cycles with real defects, fixes and retests | ✅ | `docs/qa/`: 25 product defects found and fixed (plus 2 test-infrastructure faults), each with a regression test |
| Independent code review | ✅ | QA5: a separate review agent found 12 issues (1 critical). All were fixed with regression tests (`tests/integration/qa5-review.test.ts`). |

## Deliverables (§20)

All are present:

* source code, specifications, architecture, database and networking documentation, setup, player and DM guides, the asset authoring guide;
* automated tests: 86 unit and integration tests (including a 750-turn randomized fuzz and a 30-turn soak with a restart) plus 31 browser checks;
* the demo campaign with interactive assets;
* the QA records, this report, and the limitations list.
