# 🔥 Wild Canvas

[Русский](README.ru.md)

A Foundry VTT 14 module that brings scene regions to life. A shader draws over
the map image on every player's screen:

- **water** — ripples, glints on the bottom, foam along the shore, and now and then a fish swims by: river fish (trout, perch, carp, pike), sea fish (mackerel, sea bream, cod, herring shoals), ornamental koi or no fish at all. Pick them with "Fish kind" in the region window or in the settings. Where they swim depends on the scene seed (the `seed` flag written by Kartograf; without it, the scene id), so every map has its own fish and all players see the same ones;
- **lava** — breathing glowing veins, sparks, heat along the shore;
- **swamp** — creeping murk and bubbles;
- **ice** — laid over painted water: frost, old cracks, frozen bubbles. Small cracks spread underfoot, a heavy token breaks through, broken pieces float in the hole, and it freezes over in about a minute and a half. "Breaks under" is the size of token it gives way to, and anything bigger; sliders: Frost (0 if the ice is already painted on the map) and Cracks;
- **fog** — slowly drifting wisps; it covers objects on the floor, is thinner over treetops and roofs, and tokens stay above it; it parts around a moving token and slowly closes (the "Parts around tokens" checkbox). It stays out of houses: under roofs, ceilings and in rooms behind a door the air is clear. That is "Outdoors only" in the "Where" setting; "Everywhere" lets fog inside too, for ruins, and "Cave" is heavy cold vapour that creeps in smooth folds, thickest along the walls;
- **fire and smoke** — a campfire seen from above: the flame is frames of a gas simulation with hot gas and a halo around it and embers glowing below; logs pop with a burst of sparks, coals crackle; hot air shimmers and bends everything under it — floor, tiles, tokens (except in Foundry's low performance mode); smoke drifts with the wind. Sliders: Flame, Air distortion, Sparks, Smoke; Hearth is either on the map or its own (stones, logs, coals). The "Wildfire" slider: 0 is a campfire in the middle of the region, from 0.5 up the whole region burns: flames of a second simulation over the area with a ragged edge, scorched ground and glowing embers below, more bald patches closer to 0.5; flames are thinner over tokens. At night the fire lights the ground around it. A regular Foundry light source is placed along with the fire: it follows the region, goes out and is deleted with the fire, and its position, colour and radius can be changed. If a lamp already burns at that spot, no second light is placed;
- **waterfall** — streams run along the region's "Direction" (90° is down), foam churns at the bottom edge, mist creeps past it and spray flickers; louder than a stream and heard four squares away;
- **fountain** — for a round fountain in three bowls (Kartograf's built-in one): a low jet with drops in the middle, water spills over each rim with foam below, rings spread from the middle to the edge; babbles three squares away; a token stepping into a bowl splashes;
- **neon floor seams** — for tiles with neon seams: light glows along the lines of the scene's square grid, and pulses with a tail run along some of them. Colour: cyan, magenta or amber. On a hex grid the seams stay square;
- **wind in the crowns** — tree crowns (tiles) sway, gusts roll through the forest;
- **ship underway** — water has "Current" and "Current direction": the ship stands still, tokens walk the deck, and the water runs past the hull. The pattern and whitecaps drift, foam piles up at the bow, a churned wake and diverging arms trail behind the stern. The hole in the water region is the hull (Kartograf cuts water out under the deck and walls). Bottom glints and fish fade out underway — there is no bottom to see at sea;
- **river brush** — Wild Canvas window, "Water" or "Lava", "Brush": draw along the river painted on the map, and the current turns with the bed. A line that starts or ends on such a river becomes its tributary. Shift and the mouse wheel change the width (0.5 to 12 squares), Ctrl+Z removes the last line, Esc finishes. "Current" in the region window sets the strength; there is no "Current direction" here, because the line sets it;
- **hammocks** — sway with the ship's roll: the hooks on the posts stay put, the canvas swings from side to side, all hammocks nearly in step. The tile flag `swing` holds the hook ends as fractions of the image from its middle; Kartograf sets it on hammocks itself;
- **hover** — an airship or a balloon (tile) slowly drifts in a figure eight, turns a little and rises and sinks, while a soft shadow crawls over the ground and roofs below. In the tile window, "Appearance" tab, "Hover" — strength from 0 to 3. The gnome airship from Kartograf's steampunk set also spins its propellers and its runes pulse with light;
- **afloat** — a sheet of paper, a float, a chip of wood (tile) lies on the water and barely bobs: it drifts a few hundredths of a cell and turns a couple of degrees, each tile in its own rhythm. In the tile window, "Appearance" tab, "Afloat" — strength from 0 to 3. Kartograf flags sheets of paper lying on water;
- **burning tiles** — the tile itself burns (a house, a tree, a cart): in the tile window, "Appearance" tab, "Fire" — smouldering, burning, ablaze or burnt. The flames are those of a region wildfire and lick over the edges of the image; the image itself chars, with embers glowing in the cracks. Small things burn with small tongues, a roof with large ones; a baked shadow does not burn. The fire sways with the crown, parts over a token standing on the tile and glows in the dark; the air above it shimmers, sparks fly, smoke drifts with the fire wind, with Foundry light and the crackle of a large bonfire around it. It burns in patches, with blackened gaps and rolling smoke between them. "Burnt" means the fire is out: a black, ashy image with no light or sound, for a doused tile or an old ruin.
- **soft light** — light from windows, doors and burning houses no longer ends in a ruler-straight edge: the farther from the opening, the wider the penumbra, until it fades out. This works for any Foundry light that meets a wall. Which tokens are lit is still decided by Foundry. Each player can turn it off in the settings;
- **chimney smoke** — puffs rise from the chimneys on roofs, grow, lighten and drift with the scene wind ("Wind in tree crowns" settings) over the neighbouring roofs too; when a token walks into the house and the roof fades, its smoke fades too. Kartograf marks the chimneys on the roof tile itself (flag `chimneys`: middle and size in scene pixels);
- **windsock** — the striped cone bends away from its pole in the wind, and ripples run along the cloth (tile flag `sock`, the pole on the left of the image; Kartograf sets it itself);
- **signal beacon** — on the steampunk beacon from Kartograf's set, branching discharges like on a Tesla coil jump from the lens to the brass ring, a new pattern several times a second, and the lens flickers with them.
- **river and canal** — a water region with a current runs, and a rock standing in it (a hole in the region) gets foam at its upstream side and a churned trail with diverging arms behind it, so the water flows round the rock. The outer banks of the region stay clean: foam and wake come only from holes inside the region. Kartograf gives a canal its own region with its own current (`flows`), while the harbour beside it stands still;
- **slewing crane** — the steam crane slowly turns on its platform by the given angle and back, with stops, and its shadow turns with it (tile flag `slew`: the axis as fractions of the image and the angle in degrees, plus is clockwise). Kartograf picks the side where the boom does not swing over houses;
- **mine carts** — carts ride along a rail path (tile flag `rail`: `path` in scene pixels, the first point is the depot in the dark of the mine, `lag` — how far the cart trails the head of the train, `cargo` — ore that is unloaded at the far end). The train rolls out of the dark, stops at the end, the ore disappears, and the empty carts go back into the mine and wait. Nearby you hear a low rumble and the double knock of the wheels on rail joints, a heavy knock at the stop — synthesised, on the "Ambient" volume slider, heard by the same listeners as scene sounds and through walls the same way, seven squares away.

The water or lava itself must already be painted on the map: the module adds
motion, not a fill.

## Marking regions

- **Kartograf** turns everything painted with a living material (water, lava,
  swamp — by texture name or by hand in the "Floor" panel) into regions on export.
- **By hand** — the usual Foundry region tool: draw a region and add a
  "Wild Canvas effect" behavior to it; pick the effect, the fish and the speed there.
  A region can carry several effect behaviors, each one switches off on its own.
  Older regions with the effect set in the region window are turned into
  behaviors by the GM's client when the scene loads.

Players don't see the region as a region — only as the effect.

The wind sways tiles flagged `flags.burn-living-map.wind`: Kartograf sets it
on tree crowns on export. Flag your own tile from the console:
`tile.document.setFlag("burn-living-map", "wind", 1)`.

Tiles flagged `flags.burn-living-map.hover` (a number, the strength) float:
Kartograf sets it on airships and balloons on export.

Machines on a tile: fans spin, lamps smoulder and flare, leds blink. The module knows the assets of
Kartograf's cyberpunk set by itself (flag `flags.burn-living-map.machine`, tile window, "Appearance"
tab, "Machines"). Any other tile comes alive with its own layout, the flag `flags.burn-living-map.layout`:
`{"fans": [[cx, cy, radius, speed]], "lamps": [[x, y, radius, "#rrggbb"]], "leds": [x, y, colour, …],
"ledSize": 0.006}` — fractions of the picture (`leds`: x and y in thousandths, colour 0 cyan, 1 magenta).
Kartograf 0.2.41 takes the layout from `live.json` in the asset folder.

Tiles flagged `flags.burn-living-map.afloat` (a number, the strength) bob on the water:
Kartograf sets it on paper and floats lying on water.

Crowns flagged `flags.burn-living-map.particles` emit particles: `leaves` —
falling leaves (their colour is taken from the crown image; in water a leaf makes
ripples, floats with the wind and sinks, in swamp it gets stuck, in lava and fire
it burns up), `fireflies` — fireflies. Kartograf sets it by the forest's
season; it exports a winter forest with Foundry's own snow. Density is the
"Falling leaves and fireflies" setting. By hand:
`tile.document.setFlag("burn-living-map", "particles", "leaves")`.

Tokens in effect regions: splashes on entering water, waves and foam behind them,
a furrow in the duckweed and bubbles in swamp; lava is thick — red-hot shows through under the
token, a dark crust spreads and the tracks cool down; in lava and fire the token
burns: flames along its edges, smoke, sparks (the "Tokens in water, swamp and
lava" setting). Out of the fire, it keeps burning for about four seconds and then
smokes; in water and swamp it goes out almost at once, with steam.

Fireflies are bugs with a lantern on the belly: they flash every 1.5–4 s, glow
faintly in between and light the ground under them. Their light is drawn over
Foundry lighting, so it shows at night too, and fog of war hides it.

## Weather and time-of-day ring

The GM presses **T** away from tokens (over a token T still targets it; rebind in "Configure Controls") and a ring opens under the cursor. Time of day sits at the top; clear, clouds, fog, rain, storm, snow and wind go around it. Hover a sector for its name.

- **Time of day** — an ordinary clock face: drag the hand or scroll the wheel (5-minute steps by mouse, 15 by wheel). The sky band around the edge shows which half of the day it is: it runs clockwise from the mark at 12, with a sunrise or sunset icon at 6. Time sets the scene darkness: light by day, dusk from 17:30 to 20:30, dawn from 5:00 to 7:30. While the GM drags the hand, the scene darkens and brightens for them at once, and smoothly for the players when the GM stops; Esc brings the old time back. The ring does not touch Foundry world time. If the scene darkness is locked, the time does not change.
- **Weather** — a strength scale from 0 to 100 %. Rain, storm, snow and fog are the scene's core weather, and strength dims it; 0 % removes it. Puddles, water from roof scuppers and snow drifts weaken with it. Another weather picked in the scene window starts at full strength. Clouds are Wild Canvas cloud shadows, wind is the wind in the treetops.
- **Clear** — one click removes weather and clouds.

Time, weather and clouds are saved to the scene, and the wind is shared by all scenes of the world; players see the same. Close it with T again, Esc or a click outside the ring. The clock format (23:00 or 11:00 PM) is in the Wild Canvas window, Scene tab.

## Weather on the ground

Snow and rain fall on their own (Foundry scene weather); the module adds what they leave on the floor:

- **snow, blizzard** — snow drifts up here and there: heaped in lumps or drawn out in long streaks along the wind, with a dusting around. No two drifts are alike, and every scene has its own pattern and its own wind. Drifts grow slowly, and melt just as slowly once the snow is turned off; a blizzard brings more snow and stronger streaks. Snow does not cling to cliffs: the rock face stays bare, with a bank at its foot. The module knows cliffs by scene walls that block movement but let sight and light through;
- **rain, downpour** — the floor gets wet: puddles lie unevenly, with the floor almost dry in places; they faintly reflect the sky, raindrops make rings, small splashes on the wet ground;
- **storm** — lightning and thunder. The farther the lightning, the later and duller the thunder; a stronger storm brings more of both. Under a roof the flashes barely show.

**Relief.** On a Kartograf map with relief, water first gathers at the bottom of pits and ruts and grows towards their edges, then dries from the edges to the bottom. Snow fills pits sooner and thicker and is blown off humps.

**Sound.** Everyone hears rain, blizzard and thunder: muffled under a roof. In a "Suppress Weather" region only a dull distant thunder gets through. Volume follows the "Environment" slider and the weather strength. Turn it off for yourself with "Weather sounds" and "Lightning"; Foundry's photosensitive mode also removes the flashes and keeps the thunder.

**Objects.** Snow covers the ground, paths and rugs but lies under objects: carts, crates, bushes. The module tells ground from objects by itself, also for FA Nexus tiles and Boundless maps. If it got a tile wrong, pick "covers the tile" or "lies under the tile" in the tile window, "Appearance" tab, "🔥 Snow".

**Height.** The module finds cliffs by scene walls on its own. If there are no walls or it got one wrong, outline the top edge of the cliff, hill or pit with a region that has the "Height" effect: pick the "Height" card in the Wild Canvas window and press "Draw region". A window opens, and while it is open the cliff face is highlighted orange on the map and the snow bank blue.

- **High ground or pit** — height in grid spaces: above zero is higher than the ground, below zero is a pit. The cliff face lies on the lower side and is as wide as the drop. Regions can sit side by side and on top of each other: terraces of the same height have no cliff between them, and a smaller region lies on top of a larger one.
- **Gentle slope, no cliff** — for ramps and stairs: no cliff face inside. It also helps where the module took window bars for a cliff.
- **Bottomless chasm** — no snow and no puddles.

Nothing appears under roofs (tiles that block weather), under a ceiling (a region with a "Define Surface" behavior above the floor), in a region with a "Suppress Weather" behavior, in water, lava or swamp. Turn it off for yourself with the client setting "Weather on the ground".

## Roofs

A roof is a tile with fade occlusion and a light or weather restriction (the way the
Kartograf exports them). A roof whose edge a token can see is shown whole from the
street: house walls no longer hide it in fog. Once the street at its edge is explored, the
closed roof stays on the map dimmed, while the rooms under it stay unexplored until
someone goes in. You cannot look under it: tokens and doors
inside are still seen only along a real line of sight. Door leaves lie on the floor of their level,
under roofs, and a door icon under an opaque roof is hidden from everyone, the GM too.
Doors in outer walls stay visible. On the Walls layer all icons show.
Only the opaque part of the picture is revealed: the clear corners of a tent, the notch of an
L-shaped roof and an open courtyard stay in fog. The `outline` flag sets a contour of your own.

## Depth

In deep water the token is covered from its edges, with foam along the waterline, and in the deepest places it swims: only the face stays above. This follows the token's size: a human wades where a goblin already swims. The name, bars and status icons stay above the water. Flying tokens and tokens on a bridge stay dry, murky swamp hides more, lava and fire are unchanged.

Kartograf maps carry the depth. On your own map, set the "Depth" field of a water or swamp region, in scene units; 0 means waves and splashes only.

## Tracks

Tokens leave tracks on snow, sand and mud, and in snow drifted up by the weather, even over grass. The size follows the token. Tracks last half an hour; rain and snowfall wipe them in a few minutes. Flying, burrowing and teleported tokens leave none. A player sees tracks wherever their token is looking, even if it never saw who walked there. Only the GM sees the tracks of a hidden token.

Tracks are stored in the scene (the `tracks` flag, written by the GM's client). To erase them, open the scene window, "Environment" tab, "Tracks". The "Token tracks" setting turns them off for the whole world.

## Burrows

When a token burrows (the "Burrow" movement action), a hole and a pile of what it dug up stay where it went underground, and another where it came out. The floor tint decides what the hole is dug in: sand on sand, snow on snow, stone chips on grey rock, earth in grass and on bare ground. A marked surface (see "Footsteps") wins over the tint, but the colour still comes from the map. Burrows are stored in the scene (the `burrows` flag, written by the GM), visible to everyone and survive a reload. Fill them in from the scene window, "Ambience" tab, or with `game.modules.get("burn-living-map").api.clearBurrows()`. No burrow is left in water, lava or swamp.

While the token burrows, a mound of broken earth, sand or snow moves across the floor in its place, and the furrow behind it closes within a few seconds. Only the GM and the owner see the token through the ground. The rules are not affected: the mound is visible to exactly those who would see the token, and it does not give away a hidden one. There is no mound in water, lava or swamp. The "Mound over burrowing tokens" setting turns it off for the whole world.

## Rifts

Anomalies in the floor: tears in reality. A rift is the "Rift" region effect. Nothing needs to be painted on the map, because the shader draws the whole thing.

- **Look.** A torn gap runs along the long side of the region with a black void inside, full of stars and wisps of nebula. The rim is white-hot and has colour fringes. Around it the floor is scorched, cracks spread from the rim, and waves of light run along them. Rings of time spread out from the gap, and motes get pulled in. Every few seconds time glitches: for a third of a second everything rewinds and then jumps forward, and the rim splits into colours. Colour: violet, cyan, gold or crimson.
- **Opening and closing.** The gap grows from the middle to the ends in about 2 s and closes the same way. Everyone with the scene on screen sees it.
- **By hand.** Draw a region of any shape and add a "Wild Canvas effect" behavior with the "Rift" effect. The gap follows the region's main axis. A circle gets a random direction, the same for every player.
- **With a brush.** Wild Canvas window, "Rift", "Brush": hold the left button and draw, and the gap follows your line, be it an arc, a spiral, a zigzag or a ring. A line that starts or ends on a painted rift becomes its branch. Shift and the mouse wheel change the width, Ctrl+Z removes the last line, Esc finishes. A painted rift is a region: it moves and rotates like any other, and lights stand along the gap. The "Remove rifts" button closes every rift on the scene and stops the anomaly storm.
- **With the macro** ("Rift" in the Paradigma world):
  - **Open rifts with the mouse.** Drag across the floor and a rift lies along the drag. A click opens a rift in a random direction. You can place several in a row; Esc or right-click stops.
  - **Anomaly storm.** Rifts open and fade by themselves in the visible part of the scene, around tokens or inside a selected region. You set how many at once, how often a new one appears and how long each lasts.
  - **Stop the storm** or **close every rift on the scene.**
- **Pull.** An open rift draws in everything light within five squares: leaves, snowflakes, sparks, smoke from campfires and chimneys. Leaves drop into the gap, smoke turns towards it. Water nearby is sucked in: it streams towards the gap and pours into it, and takes along the fish that swim close. The "Pull" slider sets the strength, 0 turns it off. To leave only the water alone, untick "Suck in water".
- **Light.** A rift from the macro has a Foundry light. It shows in the dark, lights up nearby tokens and goes away with the rift.
- **Lifetime.** A rift with a lifetime closes by itself. After a reload the active GM picks the timers up again. A storm stops when the GM reloads, and rifts already open live out their time.

From the console or your own macro: `game.modules.get("burn-living-map").api.rift`.

| Function | What it does |
|---|---|
| `open({x, y, length, width, angle, color, life, light})` | Open a rift. Position in scene pixels, sizes in grid squares, angle in degrees, `color` from 0 to 3, `life` in seconds (0 means it stays until closed) |
| `place(opts)` | Place a rift with the mouse |
| `brush({size, color, light})` | Paint rifts with a brush; `size` is the width of the gap in grid squares, from 0.15 to 2 |
| `close(region)` | Close one rift |
| `closeAll({storm})` | Close every rift on the scene |
| `storm({count, every, life, length: [min, max], area: "view" \| "tokens" \| "region", radius})` | Start an anomaly storm |
| `calm()` | Stop the storm |

## Footsteps

When a token walks, everyone hears footsteps on what it steps on. The surface is decided in order:

1. **A region with the "Footsteps: surface" behaviour** — hand marking, wins over everything: metal, stone, gravel, earth, grass, sand, snow, wood, creaky wood, water, ice, mud, burning ground.
2. **Wild Canvas regions**: water, waterfall and fountain — water (the first step splashes; where it is deep and the token swims, strokes), swamp — squelching bog, ice — crunching and crackling, and it breaks under a heavy token, fire — crackling embers; lava gives no footsteps, it rumbles on its own; a cut-out (a bridge) — wood.
3. **The floor of a Kartograf map**: on export it writes the `surfaces` flag to the scene — a letter per square, from the top floor layer (a road over a room floor, a room floor over terrain). Nothing to mark.
4. Otherwise silence: other maps without marking are not guessed.

The weather lies on top of all that: a token splashes through rain puddles and crunches on drifted snow, even on a map without marking. A puddle is seen as well as heard: splashes and ripples around the token. A burning token goes out in a puddle faster than on dry land, but not at once as in water.

A flying token (above 1 foot over the floor of its level or "Fly"), a burrowing one and a teleported one make no steps. Only the GM hears a hidden token walk. The pace is a calm walk, not one step per square. Steps come from the side of the screen where the token walks, and fade the farther it is from the middle. Turn it off for yourself with the "Footsteps" setting; volume is the "Environment" slider.

Moved here from the "Location Misc" module (formerly footstep-sounds). The behaviour is now `burn-living-map.surface`, declared in `module.json`: Foundry 14 did not accept the old `footstep-sounds.surfaceType`, and no world had regions with it.

### Footstep sound credits

- Stone, gravel, metal: [Footsteps on different surfaces](https://opengameart.org/content/footsteps-on-different-surfaces), congusbongus (CC BY 3.0; stone — swuing, gravel — Ali_6868 CC0, metal — Eelke)
- Earth (also heard on grass), wood: [Different steps on wood, stone, leaves, gravel and mud](https://opengameart.org/content/different-steps-on-wood-stone-leaves-gravel-and-mud) (CC0)
- Creaky wood: [100 CC0 metal and wood SFX](https://opengameart.org/content/100-cc0-metal-and-wood-sfx) (CC0); wood variants — [100 CC0 SFX #2](https://opengameart.org/content/100-cc0-sfx-2) (CC0)
- Water and mud — cut and mixed from Freesound recordings: "SPLASH.wav" — petenice, CC0, <https://freesound.org/s/9508/>; "footstepswetgrass.WAV" — stomachache, CC0, <https://freesound.org/s/48248/>; "walk-mud01.wav" — JanKoehl, CC BY 4.0, <https://freesound.org/s/85604/>; "Water slosh spashing-9.wav" — AGFX, CC BY 4.0, <https://freesound.org/s/20439/>
- Swimming — made from the same water steps, slowed down, with the highs cut
- Swamp — cut from "MuddyFootsteps2.WAV", OldGrump, CC0, <https://freesound.org/s/579766/>.
- Ice — steps from "Footsteps on frozen lake", SoundsLikeYukon, CC0, <https://freesound.org/s/732880/>; cracking — "Crack and Crunch", Aurelon, CC0, <https://freesound.org/s/422623/>; breaking — "SFX_Destruction_Ice_x04.wav", Euphrosyyn, CC0, <https://freesound.org/s/380493/>; highs cut.
- Puddles — cut from "footsteps in a water puddle", launemax, CC0, <https://freesound.org/s/249911/>, and [42 Snow and Gravel Footsteps](https://opengameart.org/content/42-snow-and-gravel-footsteps) (thump of the foot), CC0.
- Sand — mixed from "Soft sand steps", 200221-WeanBekker, CC0, <https://freesound.org/s/543714/>, [Fantozzi's Footsteps](https://opengameart.org/content/fantozzis-footsteps-grasssand-stone), Fantozzi (CC0), and the thump of the snow steps below
- Snow — [42 Snow and Gravel Footsteps](https://opengameart.org/content/42-snow-and-gravel-footsteps), Corsica_S, cut by Iwan Gabovitch (CC0)
- Burning ground — synthesised on the fly (`scripts/steps-synth.js`), no files.

## Settings

All module settings live in their own window, not in the game settings. With BurnHub, the "Wild Canvas" tile opens it; without BurnHub, a "Wild Canvas settings" button in the game settings does.

- **Effects** — a card for every effect with a picture of it. Pick one: on the right are its sliders (the default look for all such regions) and a **Draw region** button — outline a spot with the region polygon tool and it comes to life at once, no region window needed. A search field filters the cards; a badge shows how many regions of that effect the scene has.
- **Scene** — what applies to all effects: strength, speed, splashes, wind in the crowns, falling leaves.
- **Bottom bar** — switches for this computer: Wild Canvas on or off (for a weak computer), place sounds, footsteps, weather on the ground, weather sounds, lightning, object shadows.

A user who may not change world settings sees only the Scene tab with their own effect strength, and the switches.

Sliders take effect at once; closing the window without saving brings everything back.

## Object shadows

Tiles flagged `flags.burn-living-map.shadow` (Kartograf 0.2.43+ exports every object this way, its picture without a shadow) get a shadow from the scene's sun: `flags.burn-living-map.shadows` — `angle` (where the shadow falls, degrees clockwise from "right"), `dist` and `blur` (grid cells), `opacity`, `fade` (0 — even, 1 — fades towards its end). The shadow is the tile's silhouette, black and blurred, baked once per picture (a hundred identical barrels share one texture); it lies right under its tile and follows it when the tile is moved, turned or hidden. On this computer only: "Object shadows" in the settings window.

## Cloud shadows

Scene window, "Ambience" tab: strength (0 is off) and density. Soft cloud shadows drift over the scene with the Wild Canvas wind; every 1–3 minutes a cloud covers the sun for a few seconds and the whole scene dims. Foundry lighting is unchanged: it is a layer of its own above the map, roofs and tokens. Shadows fade at night, soften in rain, snow and fog, and never reach cellars. Kartograf sets them for forests and town quarters.

## Place sounds

**Scene sound** — scene window, "Miscellaneous" tab, next to the playlist: "Place sound". Seasonal forest, desert, cave, dungeon, town, station, tavern, house. It loops over the whole scene. Kartograf sets it on export.

**Sound inside** — any region can get a "Sound inside (Wild Canvas)" behavior (tavern, house…): while a token is in it, that sound plays and the scene sound fades; at the threshold they cross over within half a square. Kartograf outlines the rooms of houses and taverns this way and sets the seasonal forest as the scene sound.

**Area sound** — lava, water and swamp are heard over the region and within two squares of its edge, a fountain within three, a waterfall within four, a campfire within five; a rift hums quietly, is heard within five and has a sound of its own as it opens; closer is louder. Not heard from another floor. Tokens listen, as with Foundry ambient sounds (for the GM, the selected ones). The recording is chosen in the region window, along with "Silent". "Volume" next to it (0–2, 1 is as recorded) sets how loud this region is — the sound inside it too; it is heard at once while the slider moves, before saving.

**Bells** — a button in the GM's sound panel: they ring for everyone.

The overall volume is the "Environment" slider (a region's own volume is multiplied by it); turn it off for yourself with the "Place sounds" setting. Loops are stitched with a 3 s crossfade. Recordings are Freesound HQ previews (mp3), long ones trimmed to 2.5–3 minutes; loudness is levelled with multipliers in `scripts/ambience.js`.

### Recording credits

The same list, with the fonts and images, is in [NOTICE.md](NOTICE.md).

- `lava-loop.mp3` — "Lava loop.wav", Audionautics, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), <https://freesound.org/s/133901/>
- `forest-summer.mp3` — "BirdSongEaster2002NL.wav", HerbertBoland, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), <https://freesound.org/s/28312/>
- `forest-spring.mp3` — "birds-in-spring.aif", sverga, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), <https://freesound.org/s/16726/>
- `forest-autumn.mp3` — "Autumn wind grabbs the trees.wav", straget, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/403764/>
- `forest-winter.mp3` — "Forest snow falling and birds", xkeril, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/673266/>
- `forest-magic.mp3` — "eerie_forest.mp3", gregswinford, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), <https://freesound.org/s/70100/>
- `desert-wind.mp3` — "Desert binaural Wind.WAV", Benbojangles, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/457159/>; 100 seconds of it, low rumble removed, gusts evened out
- `cave.mp3` — "Ambience_Cave_00.wav", LittleRobotSoundFactory, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), <https://freesound.org/s/270387/>
- `cave-creepy.mp3` — "Creepy Dungeon Ambience", DrMinky, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), <https://freesound.org/s/166187/>
- `cave-drips.mp3` — "Water Dripping in Cave.wav", Sclolex, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/177958/>
- `dungeon-air.mp3` — "Dungeon Air", Flamiffer, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/530161/>
- `dungeon-dark.mp3` — "Dark Dungeon Ambience", Kinoton, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/516566/>
- `town-square.mp3` — "CROWD village square.wav", nicoproson, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/648483/>, a 95 s excerpt
- `town-village.mp3` — "medieval_village_atmosphere.wav", ramonmineiro, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/578072/>
- `town-bells.mp3` — "Rostrenen bells market day", bruno.auzet, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/826902/>
- `tavern.mp3` — "Tavern_Ambience_Inside_Laughter.WAV", ivolipa, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/326313/>
- `house-fireplace.mp3` — "Aachen_Burning Fireplace Crackling Fire Sounds.wav", visionear, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/501417/>
- `station-vent.wav`, `station-core.wav` — a station's ventilation hum and reactor hum: synthesized, no recordings
- `water-stream.mp3` — "Stream River Water Up Close", jackthemurray, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/433589/>
- `water-brook.mp3` — "Woodland Stream March 2016.wav", plantmonkey, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), <https://freesound.org/s/376709/>
- `swamp-night.mp3` — "Lake At Night.aif", timgormly, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/148318/>
- `swamp-lilypads.mp3` — "Lilipads and frogs at night.wav", Danjocross, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/503206/>
- `swamp-frogs.mp3` — "swamp frogs.wav", Tomlija, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), <https://freesound.org/s/99193/>
- `swamp-april.mp3` — "swamp April SHORT NL 01 130416_00.wav", klankbeeld, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), <https://freesound.org/s/193032/>
- `rift-open.ogg` — "Rift Activation", Takimeko, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/770574/>; the first 6 s, softened
- `rift-hum.mp3` — "Ominous Rumble", steaq, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/593785/>; a 72 s excerpt, evened out
- `fire-campfire.mp3` — "campfire_01.wav", matucha, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), <https://freesound.org/s/170247/>
- `fire-bonfire.mp3` — "Nighttime Bonfire 2", samararaine, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/187079/>

Weather sounds (`sounds/weather/`), trimmed, low rumble and harsh highs reduced:

- `rain.mp3` — "Rain Loop 1", richwise, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/584945/>
- `rain-heavy.mp3` — "Heavy Rain Long", presidentevil4zombie, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/241196/>; layered into a stereo loop
- `blizzard.mp3` — "Snowy Wind", codgold2, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/792516/>
- `blizzard.mp3` — "Storm_Boelo_Heavy_Wind_Gusts_Whistling_5", SignatureSoundsOrg, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/875997/>; slowed down, laid under the wind as the howl
- `thunder-near1.mp3` — "Some_Thunders", Samot_Ekschotz, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/375999/>
- `thunder-near2.mp3`, `thunder-near3.mp3`, `thunder-far3.mp3` — "Lightning", johnnydekk, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/625354/>
- `thunder-far1.mp3` — "THUNDER long rumbling - no Rain", BlueDelta, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/367702/>
- `thunder-far2.mp3` — "Booming Thunder in Distance", Fugeni, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), <https://freesound.org/s/559804/>

### Hint clip maps

The maps in the hint clips (`assets/clips`) were created using assets from [Forgotten Adventures](https://www.forgotten-adventures.net).

### Ring fonts

- DSEG7 Classic — keshikan, [SIL OFL 1.1](licenses/DSEG-OFL.txt), <https://github.com/keshikan/DSEG>
- Alegreya — The Alegreya Project Authors, [SIL OFL 1.1](licenses/Alegreya-OFL.txt), <https://github.com/huertatipografica/Alegreya>
