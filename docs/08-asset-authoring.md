# Asset Creation and Customisation

Everything a campaign plays with is data in its **asset library**, which the DM opens with the **Asset library** button. You never need to touch the source code.

* Each asset has a **kind** (which decides its form), a **category**, a **folder** (use `/` for nesting), **tags**, a **name**, and a stable **reference key**. Other assets use the key to refer to it, for example a behavior that spawns `debris`.
* **Definitions are separate from instances.** Ten barrels on a map share one definition, but each keeps its own position, state and durability.
* Every editor has a form and an **Advanced (JSON)** view. Invalid data is rejected with a readable message.
* **Export** downloads one kind as JSON. **Import** accepts the same format, so content can move between campaigns.

## Kinds

| Kind | What it controls |
|---|---|
| **Object** | Items, weapons, armor, consumables, furniture, obstacles, traps, hazards, debris |
| **Terrain** | Surface friction (0.8 is normal, 0.08 is ice), colour, and an optional hazard |
| **Injury** | Immediate effects, bleeding, pain, clotting, which status effects it feeds (optionally only at some locations), progression rules, stacking, and treatment needs |
| **Status effect** | Multipliers for movement, braking, reaction, strike, grip, balance, action speed and pain. Can/can't act or move. Can be applied automatically by a condition threshold. Optional damage over time. |
| **Healing method** | Duration, an item it consumes, which injuries it applies to, and effects: `suppress`, `stabilize`, `treat` (basic or advanced), `restore`, `restoreCondition`, `removeStatus` |
| **Ability / action** | Kind, timing (windup, active, recovery), interaction volume (`box`, `arc`, `circle`, `body`, `projectile`), reach, allowed heights, requirements, damage, impulse, lunge, projectile, status on hit. Mark it **must be granted** for special abilities. |
| **Character template** | Attributes, body, movement, appearance, skin, abilities, starting items |
| **Token skin**, **VFX**, **SFX** | Look and feel. Images are uploaded (up to 500 KB). Sounds are synthesised from presets, or uploaded as data. |
| **Map** | A saved layout. Create encounters from it. |

Damage *rules* (how a damage magnitude becomes injuries for each damage type) live under **Campaign → Damage rules**. Add new damage types there, for example `acid` or `laser`.

## Making an interactive object

An object has a **base form**: its shape, height, mass, solid flag, durability and appearance. On top of that, it can have **states** it changes into. Each state can override the appearance, shape, height, solidity, floor friction and **hazard**. A hazard injures someone who falls onto the object (`onFall`) or steps in at speed (`onEnter`, which can repeat), and can apply a status.

**Behaviors** connect events to changes:

* **Triggers:**
  * `damaged`, with an optional minimum magnitude and damage types;
  * `durabilityBelow`;
  * `stateEnter`;
  * `contact`, with a minimum speed;
  * `fallOnto`;
  * `enterArea`;
  * `interact`;
  * `timer`, which can start when the object enters a given state.
* **Conditions:** only in certain states, and a chance.
* **Effects:** each can have a delay.

  | Effect | What it does |
  |---|---|
  | `setState` | Switch the object to another state |
  | `damageSelf` | Reduce the object's own durability |
  | `spawn` | Create other objects, with a count, scatter radius and outward speed |
  | `remove` | Delete the object |
  | `explode` | Damage and push everything in a radius |
  | `injure` | Injure the triggerer, or everyone in an area |
  | `applyStatus` | Apply a status effect to the triggerer or an area |
  | `impulse` | Push the triggerer or everyone in an area |
  | `vfx` / `sfx` | Play a visual or sound effect |

Effects become ordinary timeline events, with causes. The DM can inspect them, suppress them or modify them, and cascades happen by themselves. For example, an explosion that damages another explosive barrel sets that one off too.

### Worked example: the oil lantern (from the demo)

* **Base:** a 0.15 m solid circle, 1.1 m tall, durability 2, with a 🏮 glyph. Its initial state is `lit`.
* **States:**
  * `lit`;
  * `smashed`: not solid, 5 cm tall, dark splash appearance.
* **Behavior:** "Smashes and spills burning oil".
  * Trigger: `durabilityBelow 1`.
  * Condition: in state `lit`.
  * Effects: `setState smashed`, then `spawn fire`, then `vfx flash`, then `sfx crack`.

The `fire` object is a non-solid hazard. Its `onEnter` does 2.5 burn to the legs every 0.5 s and applies the `burning` status. The status adds burn severity over time until the character leaves the fire or is treated.

Initial state rule: an object starts in its **base form** unless you pick an initial state. Add states for what the object can *become*.

## Testing

Use **Test in sandbox** on an object, or open the sandbox from **Worlds**. Place the object and a few NPCs, give them orders, then **Resolve turn**. Every trigger, state change and injury shows up in the timeline with its causes. **Reset** puts the sandbox back.

## Genre flexibility

Nothing in the engine is tied to fantasy. A science-fiction campaign might rename `sword` to *vibroblade* and add these:

* a `laser` damage type with its own rules;
* a *burn ward* injury;
* a *stim pack* healing method that restores stamina and suppresses pain;
* a *plasma mine* object: hidden, with an `enterArea` trigger that sets it to an `armed` state, and a `timer` on that state that runs `explode` half a second later;
* a *dash* ability with a body volume and a lunge.

All of these are made with the same editors.
