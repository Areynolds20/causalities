# Causalities: Technical Architecture

## Stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript everywhere | One engine shared by server (authoritative) and client (previews and playback) |
| Server | Node.js 22, `http` + `ws` | Small surface, WebSockets for real-time sync |
| Persistence | SQLite via built-in `node:sqlite` | Zero native dependencies; transactional; one file per deployment |
| Client | React 18 + Canvas 2D, bundled by esbuild | Complex panels in React, fast map rendering on canvas |
| Tests | Vitest (unit and integration), Playwright with system Chrome (browser) | |

## Module layout

```
src/shared/            pure, deterministic, no I/O (runs in Node and browser)
  math.ts              vectors, shapes, intersection tests
  rng.ts               keyed hash RNG (cyrb128 + mulberry32)
  types.ts             all data model types
  content/core.ts      core rules pack (actions, injuries, statuses, healing, damage rules, base objects)
  engine/constants.ts  tick and turn constants
  engine/world.ts      entity helpers, cloning, item location, content lookup
  engine/physiology.ts conditions, derived status effects, capabilities, downtime
  engine/movement.ts   steering controller, reachable region, prediction
  engine/actions.ts    action catalogue for a character, volumes, phase timing
  engine/combat.ts     damage, armor, injury generation
  engine/assets.ts     object state machine and behavior effects
  engine/healing.ts    treatment application
  engine/simulate.ts   turn simulation, interventions, events, frames
  engine/timeline.ts   diffing, player filtering, explanations
  protocol.ts          WebSocket message and command types
src/server/            authoritative server
  db.ts                schema and migrations, repositories
  auth.ts              scrypt password hashing, bearer sessions
  http.ts              REST API (auth, campaigns, assets, characters, worlds)
  realtime.ts          WebSocket hub, subscriptions, per-role views
  game.ts              world session state machine (planning → review → playback)
  permissions.ts       role checks
  content.ts           builds an engine Content bundle from campaign assets
  seed.ts              demo campaign
src/client/            browser app
```

## Data flow for a turn

```
players/DM --submitOrders--> server (validates ownership, stores per-user submission, idempotent by submissionId)
                         --> broadcast readiness only
DM --simulate--> engine.simulateTurn(startState, orders, content, interventions=[])
             --> pending timeline (DM-only view): events, frames, diff, explanations
DM --timelineEdit--> interventions list (undo/redo stacks) --> full re-simulation from startState
DM --approve--> endState persisted; turn record stored; character records synced;
             --> playback {events filtered per player, frames filtered} broadcast; phase := planning, turn++
```

## Determinism

* Integer ticks, a fixed `dt`, and stable iteration order: entities are sorted by id, and actions by (start time, initiative, id).
* The engine never calls `Math.random()`. `rng(seed, ...identity)` hashes the identity of what is being decided, for example `["hit-location", turn, orderId]`. This is why DM edits leave unrelated random outcomes unchanged.
* Spawned entity ids derive from the causing event key, so a regenerated timeline reproduces the same ids.

## Authority and security

* All state changes happen on the server, and clients only send intents.
* REST and WebSocket commands are authenticated with an opaque bearer token. The server stores only a SHA-256 hash of the token, and the token expires after 30 days.
* Every campaign command checks membership and role. Player order submissions are rejected for characters the user does not control. Order payloads are schema-validated and clamped: reach, numbers and array lengths.
* Views are built per recipient. Player views remove hidden entities, other characters' exact conditions, every order, and DM-only session data.
* Command handling is synchronous, and map-edit batches are atomic: they run on a backup copy inside a database transaction. A duplicated `submissionId` is ignored, and stale `turn` numbers are rejected.
* Socket errors from malformed frames are contained per connection. Sockets whose session is revoked (logout) or expires are closed.
* Removing a member rotates the join code and releases their characters and pending orders. Join codes are 8 characters (about 40 bits) and joins are rate-limited.

## Database schema (SQLite)

```
users(id PK, username UNIQUE, display_name, pass_hash, created_at)
sessions(token_hash PK, user_id FK, created_at, expires_at)
campaigns(id PK, name, owner_id FK, join_code UNIQUE, settings JSON, active_world_id, created_at, updated_at)
campaign_members(campaign_id, user_id, role CHECK(role IN ('dm','player')), joined_at, PK(campaign_id,user_id))
assets(id PK, campaign_id FK, kind, category, name, folder, tags JSON, data JSON, version, created_at, updated_at)
characters(id PK, campaign_id FK, name, controller_user_id NULL, sheet JSON, state JSON, world_id NULL, created_at, updated_at)
worlds(id PK, campaign_id FK, kind CHECK(kind IN ('encounter','sandbox')), name, state JSON, session JSON, initial_state JSON, created_at, updated_at)
turns(id PK, world_id FK, turn, start_state JSON, end_state JSON, orders JSON, interventions JSON, events JSON, frames JSON, revealed INT, created_at)
```

A world's `session` column holds the live turn state: phase, submissions, readiness, and the pending timeline with its interventions and undo/redo stacks. That lets a server restart or a reconnect resume exactly where play left off.

## Networking

The REST API (`/api/...`) handles accounts, campaign management and asset/character CRUD. A WebSocket at `/ws` handles live play.

```
client → {t:'auth', token}                       server → {t:'authed', user}
client → {t:'sub', campaignId}                    server → {t:'view', view}       (full role-filtered snapshot)
client → {t:'cmd', id, campaignId, cmd}           server → {t:'res', id, ok, data|error}
                                                  server → {t:'playback', worldId, turn, events, frames}
                                                  server → {t:'presence', ...}
```

The server pushes a complete filtered view after every change. Views are small (tens of entities), and full snapshots make reconnection trivially consistent. Clients reconnect with exponential backoff and re-subscribe.
