# Dungeon Master Guide

## Campaign setup

1. **Create a campaign.** The core rules pack is copied into its asset library, ready to edit.
2. **Invite players.** Open **Campaign** (left panel), then use **Copy invite link** or share the 8-character code. Set each member's role, or remove members, from the same panel.
3. **Create characters.** Go to **Characters**, then **New character**. Pick a template and a player. Edit attributes, body, movement, skills, campaign characteristics, appearance, skin, abilities and starting items from the same panel.
4. **Prepare encounters** under **Worlds**:
   * Choose **New encounter** (a blank map or one from a saved map), or **New sandbox**.
   * Use **Show to players** to make an encounter live. Players only ever see the live encounter.

## Building a map (left panel, Map tab)

* **Objects:**
  * Pick an asset, then click the map to place it. Placement repeats until you press Esc.
  * Select a placed object to inspect it: change its state, durability, rotation or visibility, move it, or remove it.
  * **Hidden** objects, such as traps, are invisible to players until the DM reveals them.
* **People:**
  * Place campaign characters. A character can be in only one encounter at a time.
  * Place NPCs from templates. Each one gets its template's items.
* **Terrain:** pick a surface (floor, mud, ice, embers…) and drag a rectangle.
* **Inspector, for characters:**
  * set the controller, conditions and posture;
  * add or remove injuries, apply treatments, and give items;
  * clear orders, or revive.
* **Save as map** (Worlds tab) stores the current layout as a reusable map asset.

## Running a turn

1. Players plan and commit. Their readiness appears in the top bar.
2. Plan NPCs: select an NPC and use the same planner the players use. The DM can command any character.
3. The turn simulates:
   * automatically, when every online player is ready (a campaign setting);
   * or when you click **Resolve turn**.

   You can still give or change NPC orders while you are reviewing. The timeline regenerates and keeps your edits.
4. **Review** (Timeline tab, visible only to you):
   * Scrub the time slider to preview any moment on the map.
   * Click an event to see what **caused** it and what it **led to**, with every link clickable.
   * **Suppress** an event: it does not happen, and neither do its consequences.
   * **Modify** it. Depending on the event you can change:
     * an injury's severity, type or location;
     * a hit's force, location, or whether it knocks the target down;
     * a pickup's success;
     * an object's new state;
     * a status effect's duration and intensity;
     * an explosion's magnitude and radius.
   * **Insert event:** injure, deal damage, incapacitate, knock down, shove, set an object's state, trigger a behavior, spawn, remove, apply a status, kill, or narrate.
   * **Adjust state** at a precise moment: position, motion, posture, conditions, or an object's state.
   * Every change re-runs the whole turn. Events that no longer happen show **removed**, new ones show **new**, and altered ones show **changed**. Random outcomes that the edit did not touch stay exactly the same.
   * **Undo**, **Redo** and **Reset** work at any time. **Reopen planning** discards the simulation and lets players change their orders.
5. **Approve & play** (one click when nothing changed). Tick **reveal DM edits** if players should see that the DM intervened. Otherwise your edits are indistinguishable from fate.

## Between encounters

On the **Characters** tab, for a character who is not placed in an encounter:

* apply a treatment (for example surgery);
* **Advance time** by hours or days. Bleeding continues, untreated wounds can worsen, and treated wounds heal gradually;
* revive a dead character.

## Testing content: sandboxes

A sandbox is a DM-only world that uses the same engine as live play. Typical workflow:

1. Place the asset you are testing, plus a few test NPCs.
2. Give them orders and resolve.
3. Read the timeline and approve to see the result.
4. **Reset** to return to the saved starting point. **Save start** makes the current layout the new reset point.

Sandboxes never touch the live encounter or character records. From the asset library, **Test in sandbox** jumps straight into placing the selected object there.

## The demo campaign, "The Brass Lantern"

Run `npm start -- --demo`, then log in as `dm / dungeon-master`. Alice and Bob are the players.

* **Brawl at the Brass Lantern** (22 × 14 m tavern, live):
  * People:
    * **Ana Vey** (Alice): duelist with a sword.
    * **Bram Holt** (Bob): brawler.
    * **Cora Lin**: medic with bandages, a medkit and painkillers; unassigned, so you can hand her to a player.
    * **Kesh** and **Ruk**: thugs with knives.
  * Furniture and objects:
    * the bar counter, ale keg, barrels and medkit;
    * tables with knives and an **oil lantern** that smashes into spreading fire;
    * stone pillars;
    * an **explosive barrel** near two wooden barrels and crates;
    * a fireplace fire.
  * Floor features: an oil slick, an **ice** cellar and mud by the door.
  * A **hidden spike trap** by the back door.
* **Barrel testing range** (sandbox): barrels, two explosive barrels set up for a chain reaction, a crate, a lantern, debris, a test brawler and a test dummy.
* **Ilya Marsh**: an unplaced hedge mage with the *Firebolt* ability, for trying ranged ignition.
* Custom assets to study: *Bar counter*, *Oil lantern*, *Ale keg* (a burst floods the floor and makes it slippery), and the saved *Brass Lantern tavern* map.
