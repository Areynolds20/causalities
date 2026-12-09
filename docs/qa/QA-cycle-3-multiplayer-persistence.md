# QA Cycle 3: Multiplayer and Persistence

**Scope:**

* multiple independent player and DM sessions;
* lobby creation and joining;
* synchronisation and simultaneous commitment;
* readiness;
* permissions and private information;
* disconnects and reconnects;
* saving and restoration;
* race conditions, inconsistent state, unauthorised access, and duplicated actions or objects.

**Criteria under test:** MP-1 through MP-8, plus the security and integrity points from the brief.

## 1. Test design

All tests drive the real server over HTTP and WebSockets in-process, using SQLite. Some use an in-memory database and some use a file that persists across restarts.

| Test (`tests/integration/qa3-multiplayer.test.ts`) | Adversarial angle |
|---|---|
| Four players commit at once | `Promise.all` from four sockets, plus a revision from the same player. Then two concurrent `approve` commands and a duplicate `simulate`. |
| Auto-simulate with an offline player | A disconnected player must not stall the table. |
| DM disconnects mid-review | The pending timeline and its interventions survive reconnection. |
| Hostile order payloads | Prototype keys (`constructor`, `__proto__`, `toString`, `hasOwnProperty`), foreign NPC control, NaN targets, oversized queues, out-of-bounds targets and an unknown gait. |
| REST ownership (IDOR) | Editing another player's character, self-reassignment, self-buffing attributes, self-granting items, DM-only endpoints, path traversal on the static server. |
| Information-leak audit | Searches the serialised player view and the playback for hidden entity ids, other players' and NPC orders, the join code, object timers, DM-only damage rules and explosive behaviors. |
| Session revocation and hostile sockets | Logout with a live socket; commands before auth; a forged token; invalid JSON; a 120-message flood. |
| Durable state across turns, pickups and restarts | Picks up a knife over several turns, restarts the server, verifies the state byte for byte, then moves the character between encounters while tracking item ownership. |

The earlier suites (`multiplayer.test.ts` for MP-1 to MP-8 and `qa2-dm.test.ts`) were re-run as well.

## 2. Expected outcomes

* Exactly one simulation and one approved turn per turn.
* The latest submission wins.
* Every hostile input is rejected or clamped.
* Players never receive private data.
* Logout ends all access.
* Each item exists in exactly one place.

## 3. Results (first execution)

4 of 8 tests failed. After investigation, 1 failure was a genuine product defect and 3 were mistakes in the tests:

| Failure | Classification |
|---|---|
| Latest submission did not win | **Test error.** Both of Alice's submissions used the same `submissionId`, so the server *correctly* treated the second as an idempotent duplicate (MP-7). I rewrote the test with distinct ids and a deterministic order. |
| GET request "cannot have body" | **Test error.** The helper sent a JSON body on GET. |
| Barrel definition contained "explode" | **Test too broad.** The match was the *state name* `exploded`, which players legitimately see once it happens. I narrowed the test to behavior effects (`"type":"explode"`), behavior names, and damage rules. All three were already hidden. |
| **Logout left the live socket open** | **Product defect D3-1.** |

## 4. Defects

| ID | Severity | Defect | Fix |
|---|---|---|---|
| D3-1 | High (security) | `POST /api/logout` deleted the session, but an already-authenticated WebSocket kept full access. That matters on a shared computer, or for a stolen session that the owner tries to cut off. | Each connection stores the SHA-256 hash of its session token. Logout calls `GameService.revokeSessions(hash)`, which notifies and closes every matching socket (close code 4001). The client treats this as logged out. |
| D2-3 (from cycle 2), verified from the player side | High | Prototype-key ids from players. | Confirmed fixed: all four prototype ids are rejected with a validation message. |

## 5. Retest

8 of 8 QA3 tests pass. Full unit and integration suite: **76 of 76 pass.** Notable verified facts:

* Four concurrent commits produce one review. The duplicate `simulate` returns "Already reviewing". Of two concurrent approvals, exactly one succeeds, and there is one row in `turns`.
* Out-of-bounds move targets are clamped to the map (`x: 1e9` becomes 22), and the unknown gait becomes `run`.
* A player can edit only the cosmetic fields of their own sheet. Attempts to change strength or items are ignored, and attempts to reassign the character are refused with 403.
* After a restart, the world state is byte-identical. A character removed from an encounter takes her sword, knife and bandage with her, and they appear exactly once when she is placed elsewhere.

## 6. Regression check

MP-1 to MP-8 and all QA2 server tests still pass with the logout change.

## 7. Remaining limitations

* There is no email verification or password reset flow. Accounts are username and password only.
* Rate limiting is in-memory and per process, so it does not suit a multi-process deployment without a shared store (see `docs/07-setup-deployment.md`).
* The server is a single Node process. Campaign isolation is logical. Horizontal scaling would need sticky sessions per campaign.
