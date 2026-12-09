# Known Limitations and Future Improvements

These are deliberate scope decisions or verified gaps. None of them is presented as working elsewhere in the documentation.

## Simulation

| Limitation | Impact | Possible improvement |
|---|---|---|
| The world is 2.5D. Bodies are circles with height bands, not articulated 3D models. | Limb-precise hits come from height band and side, not from real limb geometry. Two bodies cannot interpenetrate realistically, for example while wrestling. | Use capsule colliders per body segment. |
| Grappling is simplified. A grab on a person applies a "held" status for about 1 s. | There are no holds, throws or pins. | Add a grapple state machine with contested strength checks. |
| Dynamic objects use a bounding circle for physics. Fixed obstacles use their real shape. | A pushed crate behaves like a round object. | Add oriented-box collision for dynamic objects. |
| Nothing gives ranged weapons ammunition. Ranged play is thrown items and data-defined projectile abilities. | A bow or gun would need a projectile ability plus a DM-managed ammo item. | Add an ammo and reload action kind. |
| A thrown or carried object cannot start its own timer, so a "pull the pin, then throw" grenade is not possible. | Grenade-like items need a workaround: a hidden mine or a DM insert. | Allow `interact` or `use` on held items to trigger behaviors. |
| Fixed timestep (10 ms) with discrete collision checks. | Thin walls could be tunnelled at speeds above about 30 m/s, which humans never reach. | Swept collision tests. |
| Behavior cascades are capped at 4,000 events per turn. | Pathological content truncates with a visible warning instead of hanging the server. | None needed. |
| A fistfight made only of body blows ends in exhaustion rather than a knockout. | This is the calibrated, realistic choice. A DM can tune bruise pain or *winded* in the asset library. | None needed. |

## Timeline editing

* Suppressing a **collision** cancels its consequences but not the contact itself. Use *Adjust state* to separate bodies.
* A modification aimed at an event that a later edit removes stays in the edit list with no effect. The DM can still see it and remove it.

## Multiplayer and operations

* Runs as a single process. Live campaign state is in memory and written through to SQLite on every change. Horizontal scaling needs sticky routing per campaign and a shared rate limiter.
* There is no email verification, password reset, or OAuth. There is no spectator role.
* No dedicated phone layout. The interface is designed for desktop browsers about 1280 px wide or more.
* Chat is out of scope; most groups play over voice. The DM can narrate through inserted `narrate` events.

## Content tooling

* Deeply nested behaviors are easier to edit in the JSON view than in the form.
* Map editing places objects and rectangular terrain. There is no freehand polygon terrain painter in the UI, although the engine supports polygons through JSON and maps.
* Object rotation is in 45° steps from the inspector, with no drag handle.
