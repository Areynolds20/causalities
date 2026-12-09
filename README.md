# Causalities

Causalities is a browser-based multiplayer role-playing platform where **everyone acts at once** and the computer **simulates causes, not predetermined outcomes**.

Here is how a turn works:

* Each turn is 0.5 s of game time.
* Players declare intentions: where to move, and what to strike, grab, throw or tackle, aimed at a point in space and at a height.
* A deterministic physics-and-physiology engine resolves everything in 10 ms steps.
* The Dungeon Master gets a private, editable causal timeline. Any edit regenerates every downstream consequence.
* Everyone then watches the approved turn play back, with plain-language explanations of why things happened.

```
npm install
npm run build
npm start -- --demo        # http://localhost:3000   (demo logins: dm/dungeon-master, alice/player-alice, bob/player-bob)
```

**No computer to install on (for example, a Chromebook)?** Run it for free in GitHub Codespaces or on Render. See [Free hosting](docs/11-free-hosting.md). On any server, click **Create demo campaign** in the lobby instead of using the published demo accounts.

## What's inside

| Area | Highlights |
|---|---|
| Simulation | Geometry-based action volumes (box, sweeping arc, grab circle, body, ballistic projectile). Momentum movement with anisotropic acceleration, braking and turning, plus surface friction. Collisions with momentum transfer, balance and knockdowns. Persistent and interruptible multi-phase actions. Deterministic, with keyed RNG. |
| Health | Persistent injuries (bruise, fracture, concussion, laceration, artery, puncture, internal bleeding, burn). Conditions: consciousness, blood, stamina, pain, balance. Derived status effects such as limp, weak grip, dazed, faint, exhausted and unconscious. Delayed onset, worsening and lethality. Data-driven damage rules and armor. |
| Healing | Suppression (painkillers), stabilisation (bandage, tourniquet), basic and advanced treatment with recovery time, magical restoration, and DM downtime. All of it is configurable as assets. |
| DM timeline | Inspect events and their causes and consequences. Suppress, modify, insert, adjust state, undo, redo and reset. Diff against the original simulation. Preview on the map. Approve in one click, optionally revealing edits. |
| Assets | A per-campaign library with folders, tags and search. Definitions are separate from placed instances. States, triggers, conditions and effects, with cascades such as an explosion setting off another barrel. Form editor plus JSON, import and export, and a sandbox for testing. |
| Multiplayer | Accounts, campaigns, join codes and invite links, DM and player roles, private submissions, readiness and auto-simulation, reconnects and restarts that lose nothing, and an authoritative server that filters each player's view. |

## Scripts

| Command | Purpose |
|---|---|
| `npm run build` | Bundle the server (`dist/server.js`) and the client (`dist/public/`) with esbuild. |
| `npm start` | Run the built server. Options: `--port`, `--host`, `--db`, `--demo`. |
| `npm test` | Unit and integration tests with Vitest. |
| `npm run test:e2e` | Builds the project, then runs browser tests: three real Chrome sessions driven by Playwright. Set `CHROME_PATH` to point at your browser. |
| `npm run typecheck` | Run `tsc` in strict mode. |

## Documentation

* [Game design specification](docs/01-game-design-spec.md)
* [Technical architecture](docs/02-technical-architecture.md)
* [Milestones and acceptance criteria](docs/03-milestones-and-acceptance.md)
* [Database and networking](docs/04-database-networking.md)
* [Player guide](docs/05-player-guide.md)
* [DM guide](docs/06-dm-guide.md)
* [Setup and deployment](docs/07-setup-deployment.md)
* [Asset creation and customisation](docs/08-asset-authoring.md)
* [Requirements completion report](docs/09-requirements-report.md)
* [Known limitations and future work](docs/10-limitations.md)
* [Free hosting (Codespaces, Render, ChromeOS)](docs/11-free-hosting.md)
* QA records: [cycle 1](docs/qa/QA-cycle-1-core-simulation.md) · [cycle 2](docs/qa/QA-cycle-2-timeline-dm.md) · [cycle 3](docs/qa/QA-cycle-3-multiplayer-persistence.md) · [cycle 4](docs/qa/QA-cycle-4-assets-ux.md) · [cycle 5](docs/qa/QA-cycle-5-integration-regression.md)

## Repository layout

```
src/shared/   deterministic engine + data model + validation + wire protocol (runs on server and in the browser)
src/server/   Node HTTP/WebSocket server, SQLite persistence, game service, demo seed
src/client/   React + Canvas browser app
tests/        unit (engine), integration (server over real sockets), e2e (Playwright + Chrome)
docs/         specifications, guides, QA records, requirements report
```
