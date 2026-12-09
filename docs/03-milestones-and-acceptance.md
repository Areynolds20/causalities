# Milestones, Acceptance Criteria and Development Workflow

## Workflow

The project was built as a single integrated codebase with separate workstreams:

* **Architecture:** specifications in `docs/01` and `docs/02`.
* **Engine implementation and tests:** `src/shared` and `tests/unit`.
* **Server:** `src/server` and `tests/integration`.
* **Interface:** `src/client`.
* **Browser QA:** `tests/e2e`.
* **Independent review:** a separate review agent audited the code without having written it.

Each milestone closes only when its acceptance criteria have automated or browser-verified evidence. The QA records in `docs/qa/` cite criteria by ID.

## Milestones

| # | Milestone | Depends on |
|---|---|---|
| M1 | Specs and architecture | none |
| M2 | Core engine: geometry, movement, actions, collisions, physiology, assets, interventions | M1 |
| M3 | Server: DB, auth, campaigns, WebSocket turn flow, permissions, sandbox | M2 |
| M4 | Client: lobby, map, player planning, playback, DM timeline editor, asset library, characters, sandbox | M2, M3 |
| M5 | Demo campaign content | M2 to M4 |
| M6 | QA cycles 1 to 5 | M2 to M5 |
| M7 | Documentation and delivery | M6 |

## Acceptance criteria

### Simulation (SIM)

* **SIM-1** The same start state, orders, seed and interventions produce byte-identical timelines and end states.
* **SIM-2** Two characters grabbing the same knife: the earlier interaction gets it, and the later one grabs nothing, or grabs another object if one is in the volume.
* **SIM-3** Tackle versus punch exchange: if A's tackle lands before B's punch is active, B's punch is interrupted or misses, and C's punch can hit A or miss.
* **SIM-4** A strike resolves against the volume occupant at the active time: it misses a moved target, hits a bystander, and is blocked by an obstacle.
* **SIM-5** Height matters: a high strike passes over a crouching target, and a low strike hits the legs.
* **SIM-6** The reachable region is circular at rest, shifted and elongated when moving, and excludes the current position at sprint speed.
* **SIM-7** A sprinter cannot avoid an obstacle inserted after commitment. The impact causes injury or balance loss.
* **SIM-8** Ice lowers acceleration and braking, and fallen characters slide.
* **SIM-9** Persistent orders: a multi-turn move continues without new commands, and actions spanning turns complete.
* **SIM-10** Injuries produce immediate, ongoing (bleeding) and delayed effects. Bleeding progresses to faint, then unconscious, then death.
* **SIM-11** Status effects alter capabilities: a leg injury lowers acceleration, and an arm injury weakens or prevents grabbing and striking with that arm.
* **SIM-12** Treatment: suppression removes pain but not the injury. Stabilization stops bleeding. Treatment starts recovery. Restore removes the injury.
* **SIM-13** Asset behaviors: a barrel goes from intact to damaged to broken and spawns debris. Falling onto debris injures. An explosive barrel explodes and can chain-react.
* **SIM-14** Ties at the same tick resolve deterministically.

### Timeline and DM (TL)

* **TL-1** Suppressing an early event (for example a tackle hit) regenerates downstream events, so outcomes that depended on it disappear.
* **TL-2** Inserting an incapacitation before an action cancels that action and changes later interactions.
* **TL-3** Modifying an injury's severity changes its downstream physiology.
* **TL-4** Unrelated random outcomes keep their values after an edit (keyed RNG).
* **TL-5** Undo, redo and reset restore the exact earlier timelines.
* **TL-6** The diff marks added, removed and changed events.
* **TL-7** The approved timeline's end state equals the next turn's start state, and persisted character records match.
* **TL-8** Players never receive pending timelines or intervention data unless the DM reveals them.

### Multiplayer and persistence (MP)

* **MP-1** Register, log in, log out. Sessions persist across reloads.
* **MP-2** Create a campaign, then join it by code or link. The DM manages members.
* **MP-3** Order submission is private: other players only see readiness.
* **MP-4** A player cannot command characters they do not control, read DM data, or perform DM commands.
* **MP-5** Disconnecting and reconnecting restores the same view and the pending submission.
* **MP-6** A server restart preserves the campaign, world, session phase and pending timeline.
* **MP-7** Duplicate submissions and stale-turn submissions are rejected or ignored, with no duplicated items or entities.
* **MP-8** Multiple campaigns run independently.

### Assets and UX (AS / UX)

* **AS-1** Create, edit, duplicate, delete, foldering, tags and search all work in the asset library.
* **AS-2** Object states and behaviors can be authored through the form editor without code.
* **AS-3** The DM can assign a skin, items, equipment and abilities to characters.
* **AS-4** Sandbox scenarios run the real engine, can be reset and saved, and never touch the live world.
* **UX-1** A player can plan move plus action in a few clicks, with a movement region and an action-volume preview.
* **UX-2** Playback animates the turn and explains each hit or miss in plain language.
* **UX-3** The DM can approve an unmodified timeline in one click, and edit, insert or suppress from the timeline view.
* **UX-4** No browser console errors in the main flows.
