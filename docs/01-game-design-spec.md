# Causalities: Game Design Specification

Version 1.0. Status: implemented (see `docs/09-requirements-report.md` for verification status).

> Guiding philosophy: **simulate causes, not predetermined outcomes.**

## 1. Core loop

A *turn* is **0.5 s of in-game time**. It is simulated at 100 Hz, so one turn is 50 ticks of 10 ms.

1. **Inspect.** Everyone sees the current world state, filtered by role.
2. **Plan.** Each player privately queues intentions for the characters they control. The DM does the same for NPCs. Orders persist, so a character with a running order keeps going without new input.
3. **Commit.** Each player commits and marks themselves *Ready*. Submissions go into the shared action pool on the server, and nobody else can see them.
4. **Simulate.** The server runs the deterministic causal engine from the start-of-turn state with all orders and produces a chronological event timeline, plus per-tick frames for playback.
5. **Review.** Only the DM sees the timeline. The DM can approve it in one click, or edit it with interventions, which re-simulates everything after the edit.
6. **Approve.** The finalized events and frames go to everyone for animated playback, with plain-language explanations.
7. **Continue.** The end state becomes the next turn's start state.

## 2. Space and geometry (2.5D)

* The world is a top-down 2D plane measured in metres, plus a vertical **z** axis used for bodies and action volumes.
* **Characters** have a circular footprint (default radius 0.3 m) and a vertical span that depends on posture:
  * standing: 1.8 m
  * crouching: 1.15 m
  * prone: 0.4 m, with a 0.45 m footprint
  * falling: transitional, 0.9 m
* Body regions are fractions of current height:
  * legs: 0 to 0.48
  * torso: 0.48 to 0.82
  * head: 0.82 to 1.0
  * arms: overlap the torso band and are chosen by the side of the hit.
* **Objects** have circle or rectangle footprints, a height, mass, and a *solid* flag. Non-solid objects act as areas: puddles, debris, fire.
* **Terrain regions** are rectangles or polygons with a friction coefficient and an optional hazard.
* **Walls** are solid, immovable objects.

### Action volumes

Physical actions target space, not entities.

| Shape | Used by | Description |
|---|---|---|
| `box` | punch, kick, stab, push | Forward rectangle from `near` to `far` metres along the aim, with a given `width`. The z band comes from the chosen height. |
| `arc` | weapon swing | Annular sector that sweeps from one side to the other over the active window. |
| `circle` | grab, pick up, treat, interact | Small sphere-like area at the chosen point, clamped to reach. |
| `body` | tackle | The attacker's own moving body during the active window. |
| `projectile` | throw | A ballistic object: 2D velocity plus vertical motion under gravity. |

The player chooses a height: **low** (0.15 to 0.7 m), **mid** (0.75 to 1.35 m), **high** (1.35 to 1.8 m), or an exact metre value. A high punch passes over a crouching target, and only a low strike can reach a prone one.

The action resolves against whatever occupies the volume **at the moment it is active**. If several entities intersect, the one nearest the attacker along the aim is struck. This is how characters miss a target that moved, hit a bystander who stepped in, strike an obstacle, or grab the wrong object.

## 3. Time, initiative and action phases

* Every action has **windup, active and recovery** phases in seconds, scaled by weapon speed and status effects.
* **Initiative** is a reaction delay applied to the *first new action of a turn*. It is roughly 0.18 s, adjusted by agility and pain, plus a seeded jitter of ±30%. Initiative never grants exclusive turns; it only shifts when an action starts inside the interval.
* Actions can begin, overlap, complete, or be interrupted at any tick. Long actions such as standing up, treating a wound or a heavy swing carry across turns automatically.
* **Interruptions.** A windup is aborted if the actor is knocked down, falls unconscious, loses the required item or hand, or is grabbed (for interruptible actions). An active action stops if the actor falls.
* **Same-tick ties.** These resolve by exact sub-tick start time, then by initiative score, then by entity id. The result is fully deterministic.

## 4. Momentum-based movement

Each character has an acceleration *a*, a braking deceleration *b*, a top speed *vmax* per gait, and a mass. Control is **anisotropic**, which is why the movement region is distorted rather than circular:

* forward thrust (along the current velocity) is `a × (1 − 0.85·speed/vmax)`;
* braking (against the velocity) is `b`;
* lateral (turning) acceleration is `a × (1.1 − 0.7·speed/vmax)`.

All three are multiplied by **surface grip** `min(1, μ/0.8)` and by status modifiers such as limping or exhaustion.

Move orders take a **destination**, a **gait** (walk 1.6 m/s, run 4.2 m/s, sprint 7 m/s) and a **stop/through** flag. A steering controller decelerates early so the character can stop on the point (`v = √(2·b·d)`). Destinations beyond one turn persist over several turns.

The **reachable region** is computed by simulating a full 0.5 s turn under maximum control effort in 48 directions:

* stationary: roughly a circle of radius `½·a·T²` (about 1 m);
* moving: shifted by `v·T` and elongated, with braking clearly limited;
* at sprint speed the region no longer contains the current position, so the character cannot stop within one turn.

Without a working controller (prone, falling, unconscious), only friction slows the body, so characters slide on ice.

Collisions exchange momentum, using mass-weighted impulses with low restitution. High-speed impacts with walls, objects or characters cause blunt injuries and balance loss. A wall or object placed in front of a committed sprinter cannot be avoided.

## 5. Health: injuries, conditions and status effects

There are no hit points. Each character tracks **conditions** from 0 to 100:

| Condition | Meaning |
|---|---|
| `consciousness` | Falls from head trauma, severe pain and blood loss. At 0 the character is unconscious. |
| `blood` | Percentage of blood volume. Below 60 the character feels faint. Below 35 they are unconscious. Below 20 they are dead. |
| `stamina` | Spent by actions and sprinting, regained while resting. |
| `pain` | Derived from injuries and reduced by analgesia. |
| `balance` | Knocked down by impacts and regenerated over time. Below 0 the character falls. |

**Injuries** are persistent records with a definition, a body location, a severity from 0 to 1, a creation time, and a treatment state. Severity labels are: minor below 0.25, moderate below 0.5, serious below 0.75, and critical from 0.75. An injury definition (data, editable per campaign) declares:

* *immediate* effects: an instant hit to pain, consciousness, balance or stamina, scaled by severity;
* *ongoing* effects: bleeding (% blood per second) and pain;
* *status contributions*: which status effects it feeds, with an optional limb filter;
* *progression*: rules that change severity over time while untreated or unstabilized, plus delayed status onsets such as a concussion that "settles in";
* *treatment*: the minimum treatment level needed, and recovery days per unit of severity.

**Status effects** are mechanical consequences derived every tick from three sources:

1. Injury contributions (intensity = Σ severity × weight, reduced by treatment).
2. Condition thresholds, such as faint, agony, exhausted or unconscious.
3. Explicit timed effects, from asset effects or DM edits.

Each status declares multiplicative modifiers on acceleration, top speed, braking, reaction time, strike force, grip, balance regeneration, action speed and aim. It can also declare `canAct` or `canMove` flags. Limb-scoped statuses only affect actions that use that limb. One injury can feed many statuses, and many injuries can feed one status.

Damage becomes injuries through data-driven **damage rules** keyed by damage type (blunt, cut, pierce, burn, crush). These are bands of magnitude giving an injury definition, a severity formula and a chance, plus a location filter. Armor reduces magnitude by location and damage type.

## 6. Healing and treatment

**Healing methods** are campaign assets. Each one has a duration, an optional consumed item, a target filter (injury tags and a maximum severity), and effects:

| Effect | Description |
|---|---|
| `suppress` | Applies a timed status, for example analgesia that removes 70% of pain. |
| `stabilize` | Bleeding drops by 90% and progression stops. |
| `treat` (basic or advanced) | Stops bleeding and halves (basic) or quarters (advanced) status contributions. Starts the recovery clock. |
| `restore` | Magical or technological severity reduction. Removes the injury at 0. |
| `restoreCondition` | Restores blood, stamina or consciousness. |
| `removeStatus` | Removes a named status. |

In play, treatment is an action: a `circle` volume on the patient, held for the method's duration and interrupted if the patient leaves reach. Outside play, the DM's **downtime** tool advances recovery for days or hours, and untreated injuries can worsen.

## 7. The DM timeline editor

The timeline is an ordered list of events. Each event has a stable `key`, a `tick`, a type, an actor and a target, data, a list of `causes` (keys) and a human-readable summary. The DM edits it through **interventions** that the engine applies *during* re-simulation:

| Intervention | Effect |
|---|---|
| `suppress(eventKey)` | The event and its consequences do not happen. A suppressed hit becomes a "deflected" miss. |
| `modify(eventKey, changes)` | Changes the outcome: injury severity, type or location, a hit's force multiplier, a knockdown or no knockdown, pickup success. |
| `insert(tick, effect)` | Adds an event: injure, incapacitate, knockdown, impulse, set object state, trigger asset behavior, spawn, remove, apply status, kill, narrate. |
| `setEntity(tick, entity, patch)` | Adjusts position, velocity, posture, conditions or object state at a given moment. |

After any change, the whole turn is **re-simulated from the start state**, so causally affected events regenerate and outcomes that no longer make sense disappear. Randomness is **keyed**: every random draw is `hash(seed, turn, stable-identity, purpose)`, so unrelated outcomes are identical across regenerations. The editor shows NEW, CHANGED and REMOVED badges against the original simulation, and offers undo, redo and reset. Approval can optionally reveal DM edits to players.

## 8. Assets and behaviors

All campaign content is data in the campaign's **asset library**. Every asset has a kind, a category, a folder, tags, a name and data. Kinds:

* `object`: items, weapons, armor, consumables, furniture, obstacles, traps, environmental objects, hazards and debris
* `terrain`
* `injury`
* `status`
* `healing`
* `ability`: action definitions
* `characterTemplate`
* `skin`
* `vfx`
* `sfx`
* `map`

**Definitions are separate from instances.** Ten barrels in a map are ten entities that point at one definition, each with its own position, state and durability.

Object definitions have physical properties, a set of **states** (appearance, collision and hazard for each state), and **behaviors**:

* **trigger:** `damaged`, `durabilityBelow`, `stateEnter`, `contact`, `fallOnto`, `enterArea`, `interact` or `timer`
* **conditions:** current state, chance, damage type
* **effects:** `setState`, `damageSelf`, `spawn`, `remove`, `explode`, `injure`, `applyStatus`, `impulse`, `vfx`, `sfx`, each with an optional delay

Behavior effects become ordinary timeline events with causes, so cascades work. For example, a punch breaks a barrel, which spills debris, a tackled character falls onto the debris, and a laceration follows. An explosion can damage another explosive barrel, which explodes in turn.

## 9. Characters and items

Characters are persistent campaign records with:

* a sheet: attributes (strength, agility, toughness, willpower), skills, body dimensions, movement capabilities, token skin, abilities and notes;
* a persistent state: conditions, injuries, items and equipment.

A character placed into an encounter becomes a world entity, and its persistent state is written back after every approved turn.

Items are world entities with a single location: on the ground, held in a hand, in an inventory, or equipped. Characters can pick up (geometric grab), drop, throw, give (hand to hand within reach), equip, unequip and use items. Weapons grant strike actions and modify reach, speed and damage.

## 10. Roles and information

* The **DM** sees everything: hidden entities, exact conditions, every submission, the pending timeline and interventions.
* **Players** see:
  * the full sheets of their own characters;
  * other characters' public appearance: posture, held items and worn equipment, and injuries described by severity label (never exact numbers, other people's packs, attributes, abilities or DM notes);
  * non-hidden objects;
  * everyone's readiness, but not anyone's orders;
  * only approved timelines, with DM edits invisible unless revealed; hidden things are referred to as "someone" or "something", and unrevealed DM edits leave no trace in event keys or cause links.

## 11. Assumptions and simplifications

1. The game is 2.5D. Vertical geometry is modelled with height bands rather than full 3D meshes, because that captures standing, crouching and prone play while keeping a readable map.
2. Turn length is fixed at 0.5 s with a 10 ms tick. Both are constants in `src/shared/engine/constants.ts`.
3. Bodies are circles. Arms and legs are regions chosen from z and side rather than separate colliders.
4. Grappling is reduced to a "held" status. A grab on a character holds them for about 1 s and slows them.
5. Ranged weapons with ammunition are not built in. Thrown objects and data-defined projectile abilities cover ranged play.
6. Sound effects are synthesized with WebAudio from parameters, or loaded from an uploaded data URL. Images are uploaded as data URLs up to 512 KB.
7. A character can be in at most one live encounter at a time. Sandbox scenarios use copies.
8. Accounts use a username and password, and there is no email verification.
