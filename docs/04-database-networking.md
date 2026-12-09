# Database and Networking

## Persistence

* **Engine:** SQLite through Node's built-in `node:sqlite`, in WAL mode with foreign keys on. The database is a single file (`--db`, default `data/causalities.sqlite`).
* **Writes:** all writes are synchronous. A command handler (a WebSocket command or REST call) runs to completion before the next one starts, so there are no interleaved partial updates. Multi-row changes, such as approving a turn, run inside `BEGIN IMMEDIATE … COMMIT`.

### Tables

| Table | Key columns | Notes |
|---|---|---|
| `users` | `id`, `username` (unique, case-insensitive), `display_name`, `pass_hash` | `pass_hash` is `scrypt$salt$hash` (N=16384, r=8, p=1, 64-byte key). |
| `sessions` | `token_hash` (SHA-256 of the bearer token), `user_id`, `expires_at` | Sessions last 30 days. Logout deletes the row and closes the sockets that authenticated with it. |
| `campaigns` | `id`, `name`, `owner_id`, `join_code` (unique), `settings` (JSON), `active_world_id` | `settings` holds the auto-simulate, auto-approve, reveal-conditions, player-characters and playback-speed options, plus optional `damageRules`. |
| `campaign_members` | (`campaign_id`, `user_id`), `role` | `role` is either `dm` or `player`. |
| `assets` | `id`, `campaign_id`, `kind`, `key`, `category`, `name`, `folder`, `tags`, `data`, `version` | `(campaign_id, kind, key)` is unique. `key` is the stable reference that other assets and placed instances use. `version` provides optimistic concurrency: a mismatch returns 409. |
| `characters` | `id`, `campaign_id`, `name`, `controller_user_id`, `sheet`, `state`, `world_id` | `sheet` holds attributes, body, movement, appearance, abilities, skills and custom fields. `state` holds conditions, injuries and items. `world_id` is set while the character is placed in an encounter. |
| `worlds` | `id`, `campaign_id`, `kind` (`encounter` or `sandbox`), `state`, `session`, `initial_state` | `state` is the full `WorldState`. `session` holds the phase, submissions, readiness and the pending review (orders, interventions, and undo/redo stacks). `initial_state` is the sandbox reset point. |
| `turns` | (`world_id`, `turn`) unique, plus `start_state`, `end_state`, `orders`, `interventions`, `events`, `frames`, `revealed` | An immutable audit record of every approved turn. Re-simulating `start_state + orders + interventions` reproduces `end_state` and `events` byte for byte (verified in QA2 and QA5). |

### Character synchronisation

* When a character is placed into an encounter, the server creates a world entity from the character's sheet and state. Each carried item becomes a world entity with a single location.
* After every approved turn and every map edit, conditions, injuries and carried items are written back to the character row.
* When the character is removed from the encounter, the server writes its state back, deletes the entity and its carried items, and clears `world_id`.

### Restart behaviour

* Runtimes load lazily on first access.
* A world whose session was in `review` re-computes its pending timeline from the stored inputs, so the DM's interventions and undo/redo stacks survive a restart.

## HTTP API (`/api`)

Every endpoint except `register`, `login` and `health` needs `Authorization: Bearer <token>`. Errors come back as `{ error }` with status 400 (validation), 401, 403, 404 or 409.

| Method and path | Who | Purpose |
|---|---|---|
| `POST /register`, `POST /login` | anyone | Returns `{ token, user }`. Throttled per IP and per username. |
| `POST /logout`, `GET /me` | user | |
| `GET /campaigns`, `POST /campaigns`, `POST /campaigns/join` | user | List, create, or join by code. |
| `GET /campaigns/:cid` | member | The DM also receives the join code and the world list. |
| `PATCH /campaigns/:cid` | DM | Name, settings, `regenerateCode`. |
| `DELETE /campaigns/:cid` | owner | |
| `PATCH` / `DELETE /campaigns/:cid/members/:uid` | DM | Change a member's role or remove them. |
| `GET`, `POST /campaigns/:cid/assets` (`?kind&q&folder&tag`) | DM | List or create. |
| `PUT` / `DELETE /campaigns/:cid/assets/:aid` | DM | Edit or delete. |
| `POST /campaigns/:cid/assets/:aid/duplicate`, `POST /campaigns/:cid/assets/import` | DM | |
| `GET /campaigns/:cid/templates` | member | Players see only non-NPC templates. |
| `GET`, `POST /campaigns/:cid/characters` | member | Players list only their own characters. Players may create characters if the campaign setting allows it. |
| `PUT /campaigns/:cid/characters/:id` | DM, or the owner for appearance and notes | |
| `DELETE /campaigns/:cid/characters/:id` | DM | |
| `POST /campaigns/:cid/characters/:id/care` | DM | `{ healingId?, hours?, revive? }`. Downtime treatment and recovery. |
| `POST /campaigns/:cid/worlds` | DM | `{ kind, name, w, h, mapAssetId? }` |
| `PATCH` / `DELETE /campaigns/:cid/worlds/:wid`, `GET …/turns` | DM | |

## WebSocket protocol (`/ws`)

The socket carries JSON messages. Shapes are defined in `src/shared/protocol.ts`.

```
→ {t:'auth', token}                 ← {t:'authed', user}  |  close 4001 on a bad token
→ {t:'sub', campaignId, worldId?}   ← {t:'view', view}    (repeated after every change)
→ {t:'cmd', id, cmd}                ← {t:'res', id, ok, data | error}
                                    ← {t:'playback', worldId, turn, events, frames, startState, endState, revealed}
→ {t:'ping'}                        ← {t:'pong'}           (also server-side ws ping every 25 s)
```

**Commands (`cmd.type`):**

* Players and the DM: `submitOrders`, `setReady`, `getPlayback`.
* DM only: `focusWorld`, `setActiveWorld`, `simulate`, `timeline` (`add`, `remove`, `undo`, `redo`, `reset`), `approve`, `reopen`, `editWorld` (a batch of map operations), `sandboxReset`, `sandboxSave`, `saveAsMap`.

**Views:**

* Each view is a complete snapshot, filtered for the person receiving it (`GameService.buildView`). The asset content bundle is sent only when it changes (`contentVersion`).
* Player views exclude:
  * hidden entities and their carried items;
  * anyone else's orders;
  * other characters' attributes and exact conditions, unless the campaign reveals them;
  * object timers and object behaviors, apart from interact triggers;
  * damage rules;
  * the join code;
  * other players' submissions;
  * the pending review.

**Playback:**

* Players receive events filtered by `filterEventsForPlayer`. Suppressed events, events that involve only hidden entities, and DM adjustments are removed, along with DM markers unless the DM revealed them. The players' frames also exclude hidden entities.

**Safeguards:**

* Messages larger than 2 MB are rejected, and each connection may send at most 60 messages per second.
* Cross-origin socket connections are refused unless `ALLOW_ANY_ORIGIN` is set.
* Every command re-checks campaign membership and role.
* The server assigns order ids. Client ids are ignored.
* Submissions are idempotent by `submissionId`, and stale turn numbers are rejected.

**Reconnection:**

* The client reconnects with exponential backoff (0.4 s up to 8 s), then re-authenticates and re-subscribes.
* The first view after reconnecting contains the full current state, including the user's own pending submission.
