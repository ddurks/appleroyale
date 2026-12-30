# The games

How each game plays and is drawn: the design notes behind the code. For
where the files are and how to run them, see the [README](../README.md);
for online play, [online.md](online.md).

## Branch Climber (Royale)

10 apples, 1 you + 9 bots. The screen scrolls up, faster as the round
goes on — stay in frame to stay alive. The top of the screen is a ceiling
(you bonk off it), so nobody escapes the pack. Last apple standing wins.

- **A/D** move · **SPACE** is the one action button · **R** restart
  - Tap on a branch → jump.
  - Hold on a branch, then release → charged jump (up to ~2× as high). You
    can't move while crouching, and a ground-pound onto you cancels it.
  - Press in the air → ground-pound. Keep holding through the landing and
    the charge starts as you touch down; release to launch.
- On touch screens, as on a keyboard (`Stick` in `input.js`, `arrows`;
  Big Apple's the same): lean the phone to move, faster the further you
  lean; a finger anywhere on the view is Space, held till it lifts (a drag
  never steers). Tilt needs https (iOS asks as a game is picked); without
  it, ◀ ▶ in the bottom left steer, one thumb sliding across them. A
  charge fills a ring round your apple. A tap also restarts. Portrait
  phones zoom out so the whole field is visible, the play in the middle
  of the screen: under it the lobby's grass on down the screen, bigger
  the lower (nearer) it is, under ◀ ▶ and kept under the floor as the
  round climbs; over it the sky's fog, thick a few units over the ceiling
  (`_buildTall` in `royale.js`).
- Bounce into another apple → you bounce off each other.
- Land on another apple's **head** → you bounce up and they get squished flat
  and knocked down. Ground-pound onto a head for a harder knockdown.
- The lobby: Apple Toss's grass (`grass.js`) seen side on, covering the
  ground in front of the apples from the bottom of the screen up to the
  top of the green and no higher, with a row behind them standing on the
  green two thirds of the way up them, and clouds drifting through the
  sky under the tree.
- The tree is the Apple Toss tree opened down its middle
  (`assets/treecolumn.glb`, the **RoyaleColumn** scene in
  `appletree.blend`): whole on the title and in the lobby, its near half
  fading away as a round begins to show the inside, whose leaves darken
  the deeper in they are. Its leafy wall repeats on up for ever.
- The platforms are the tree's bark (`RoyaleBranch`).
- **Menu** is the small red button at the top left (in the solo games
  too), half the size of the title's buttons.
- Win and you get the trophy in the middle of the screen, in place of any
  words: a golden apple on a low block of wood with gold plaques engraved
  "apple royale", turning in a gold glow under the title's "apple royale"
  (`Trophy` in `royale.js`).
- The solid top is the top of the play, `VIEW_HEIGHT` over the floor
  (the core's `ceiling`): the top of the screen on a wide one, where the
  fog starts on a portrait phone. Below the play, an apple stays in until
  its leaves pass the fully opaque end of the fog. The server uses the same
  boundary.
- Faces react: grimace when stomped, yell while pounding, frown near the
  bottom of the screen, "o" while rising, grin near the top.
- The screen shakes when you're stomped on, thumps when you stomp, and
  shakes hardest when you're knocked out.
- The rules live in `core.js` (no graphics; fixed 1/60 s steps), shared by
  the game, the bot lab and the multiplayer server. `royale.js` feeds it
  inputs and draws it.
- The title screen: two buttons, one over the other as an apple's leaf
  over its fruit: **Single player** (green; **S**) and **Multiplayer**
  (red; **Enter** or **M**), one apple on the first and three on the
  second. Each button fades the title away and its
  choice of games in, in the same sky, each game with its picture;
  **Back** (or **Esc**) returns.
  Multiplayer's has your apple, with arrows either side that change its
  colour (`APPLE_COLOURS` in `common.js`: remembered, the logo's apple's
  and yours in every game, and seen by the others online), and your name
  (shown under your apple), then **online** (**Play online**, **Enter**;
  **Private lobby**; **Join with code**: see [online.md](online.md)) and, below,
  **Practice vs bots**: the bots' difficulty **Easy / Normal / Hard** (keys
  **1–3**), then **Random** (a different game each round) or any one game,
  played here against bots; all remembered. Royale falls into the tree's lobby; a 3D game fades into its
  own lobby. Played out, it's on to the next (the same, or at random
  another). Single player's is Apple Toss, Apple Run, Apple Ninja, Apple Maze, Apple
  Copter and Apple Flight (the
  first time, they load; `SOLOS` in `royale.js`). On touch screens, Branch Climber, Big Apple and
  Apple Flight steer by tilt; the 3D games by a drag.
  **Menu** (or **Esc**) in a lobby goes back. The 3D title is `assets/title.glb`, built
  from the font by `tools/title_glb.py` (see its header). The bots run
  the trained policy in `bots.js` (see `bots/TIERS.md`).
- The menus' pictures (`assets/thumbs/*.webp`: each game's, the title
  buttons' apples, your apple in each colour) are taken from the game
  itself by `node tools/thumbs.js` (headless Chrome, no packages; a minute
  or so). A new game: add it as usual, then `node tools/thumbs.js <its id>`
  (and `random`, for a multiplayer one, whose picture is made from the
  others'); see the tool's header for catching it at a better moment.

## Party 3d

The 3D games for ten apples (you and
nine bots at the title's difficulty), each three files in `modes/` (rules
and bots, drawing, online part: [adding-a-game.md](adding-a-game.md))
signing up with `PARTY3D.add` (`arena3d.js`), and run as
the solo games are, each with its own lobby; names under the apples as in
Royale (`NameTags`: each under its apple's outline on the screen, at any
camera, or over it if under is on another apple; a bot's with no room
fades out), yours with the yellow cone over it and a yellow glow behind
it (`youCone`, `youGlow` in `common.js`; the Big Apple's own glow is red),
the bots in Royale's colours (`otherColour` in
`common.js`), and Royale's words at the end (`wonWords`: tap, or **R**, to
play again). Drag, or use WASD/arrows, to move (tilt never steers them:
too fiddly in every direction). Each game explains its action control. Each file's rules run headless in node (`module.exports`), with no
Babylon, in fixed steps, and were tuned by playing bots against exploit
bots.
Flap Clash and Keepy Uppy have sections of their own below; Big Apple's
rules and drawing are described at the top of `modes/bigapple.js` and
`modes/bigapple-view.js`.

- **stump sumo** (`sumo.js` rules, `sumo-view.js` drawing, `sumo-online.js`): drag to move, flick with a finger or mouse to lunge in that
  direction: a fresh flick, or one off the end of a drag, so one thumb
  does both (a finger slowing to lift doesn't lunge). A longer flick hits
  harder and takes longer to wind up. Apples have weight: speed builds
  and keeps, turns and brakes grip, letting go of the stick plants your
  feet (braced, heavier), a lunge keeps part of your run-up, and hits and
  shoves trade momentum by stance. Knock
  them off a big old stump in the orchard, whose rings crack away round an off-centre heart.
- **timber!** (`timber.js` rules, `timber-view.js`, `timber-online.js`): trees round a clearing shake, show where
  they'll land, and fall; some roll on as logs to jump.
- **VineTron** (`vine.js`, `vine-view.js`, `vine-online.js`): apples leave vines behind them in a rectangular
  clearing that fills the screen. Drag or use the stick to make a right-angle
  turn. The apple keeps moving when you release the controls. Touch any vine
  (yours too) or the edge of the clearing and you're out. Vines have gaps to
  slip through. Tap to hop a vine (then a 4 s wait as the ring at your feet
  fills). At four and two apples left, a warning outline marks the next
  smaller rectangle, then the walls close to it and the camera zooms in.
  Faster as it goes
  on, and the vines longer: each withers away behind its tip, the length
  it's allowed growing through the round (an apple out, its vine withers
  away fast). Each vine is one mesh per apple, written into as it grows,
  never made again. Online the vines are sent as they're laid (`vine.js`,
  "The vines, sent": some two bytes a piece), and every length of vine
  again in turn through each second, so a page that missed any (still
  loading, its tab hidden) is whole again in a second or two; one back
  from a lost connection gets them all at once. Your own vine is laid as
  your apple's predicted, the server's pieces taking its place as they
  come.

- **Balance** (`balance.js`, `balance-view.js`, `balance-online.js`): roll on a tilting platform and bump opponents
  off. The platform stays full-size, leans more strongly at four players
  left, and starts rocking when only two remain.

## Apple Toss

`toss.js` (**Apple Toss** on the title screen): flick the apple into the
bucket under the tree, Paper Toss style. Only the flick's direction counts;
the wind (the arrow and number, and the loose leaves) pushes the apple
sideways in flight, so aim into it. Buckets in a row are the score; a miss
starts over. **Near / Mid / Far** moves the bucket, each with its own best.
The bucket (wooden staves, iron hoops, textures drawn in code) is built by
sweeping outlines round its axis, and the apple collides with those same
outlines, so what it hits is exactly what you see. The apple is a rigid
body whose hull is its own vertices in the pose it was thrown in: it can
glance off the rim, bounce in or out, and only counts once it comes to rest
inside. It opens on the logo, the apple falling from it onto the stump
(`logo.js` Intro); each apple after drops onto the stump stretched and
squashes as it lands.
A miss bursts into slices where it hits the ground; they fall back into
the grass and are gone.
The grass is single blades bent by the wind in a shader (`grass.js`, also
the Royale lobby's grass); far blades are drawn in fewer pieces.
The apple waits on a stump among four trees (the nearer two always kept
clear of the throw's way, so on a phone only their edges show), under the title screen's
clouds. The tree (`assets/tosstree.glb`: a simple trunk under a ball of
shingled leaves, as one mesh with lighter leaves), the stump
(`assets/stump.glb`) and the loose leaf (`assets/leaf.glb`) come from the
**TossTree** scene in `appletree.blend`; the bark is `assets/bark.webp`.
The leaves are vertex-painted (the `LeafPaint` colour attribute and the
`leaf_painted` material: lighter blade, darker edges, a dark crease down the
midrib and fainter ones along the veins) so their shape shows under plain
lighting. The trees are exported with each leaf decimated to 70 vertices
(`Cube.005_lo`, `Cube.100_lo`), joined into one mesh and raised so the
trunk's foot is at 0; `tosstree_inside.glb` is the same without the ball
and trunk and with the leaves turned in. Each tree skips the leaves round
its back, hidden from the camera by its dark ball. `leaf.glb` is the same
light leaf (`Cube.005_lo`), so every tree in the game has the same leaves.

## Apple Run

`run.js` (**Apple Run** on the title screen): roll along the tree's
branches, Temple Run style. The apple rolls on by itself, faster and faster,
along straights laid out at random that end in a corner. Swipe left / right
to take a corner, up to jump a gap, down to duck a leafy bough (arrow keys
or WASD on a keyboard). The score is how far you got. The apple stretches
tall as it leaves the branch on a jump. Every way out ends in slices, as
in Royale: at once against a bough, against the cut end of the branch
across a gap, and tossed back up into view after falling off a corner.
You're a small apple deep inside the tree: the branches are bark-textured
limbs built in `run.js` (`limbMesh`), with twigs, smooth bends at the corners
and great limbs rising out of the dark, each joined to the branch by a
smaller one: more often than not forking off the limb well below and
climbing at a slant to meet the branch from underneath, otherwise curving
across into its side; the leaves (`assets/leaf.glb`,
big: two and a half apples long) grow along the twigs' outer halves one
after another, turning round the twig as they go, with a fan at the tip
(`leafSprig`), and elsewhere in clumps laid like the Apple Toss tree's,
faces out and tips hanging, so they overlap like shingles. All round is the Apple Toss tree
from inside (`assets/tosstree_inside.glb`: no solid ball or trunk, each
leaf mirrored through the canopy so its face turns in, tip still hanging)
seen from the middle of its canopy, drawn once into a cube when the page
loads: sky through the gaps above, grass far below. The wood and
leaves fade into it with distance, sooner the deeper they are. It opens on the logo, the apple falling from
it onto the branch (`logo.js` Intro); each apple after drops onto the
branch stretched and squashes as it lands.

## Apple Ninja

`ninja.js` (**Apple Ninja** on the title screen): apples are tossed up
against the sky, Fruit Ninja style; swipe across them to slice them in two.
Each one sliced is a point, and three or more in one go are a combo worth as
many again. Let three fall, or slice a bomb, and the game's over: under
the score a crossed-out apple pops in for each one let fall, the first at
the right and the next to its left, and the bomb if that's what ended it
(the models drawn once into pictures, `_strikeArt`). The waves
get bigger and closer together, and bombs more likely, the further you get
(the numbers are at the top of `ninja.js`).

The apples are `apple.glb` baked to plain triangles, standing still, with the
body's colour painted on for each variety (`VARIETIES`). A slice cuts those
triangles along the blade's line through the apple's middle, closes the
body's cut with a flat face, and sends the halves apart, turning their cut
faces to you. The bomb is `assets/bomb.glb` (from `tools/bomb/bomb.blend`):
the ball's middle at the origin, 0.85 in radius like the apple's body. A
mesh with "spark" in its name flickers; nothing else about it is assumed, so
another model exported over it just works.

## Apple Maze

`maze.js` (**Maze** under single player): your apple in a wooden box, a
maze of low walls with holes in the floor, seen from above. Tilt the phone
to roll it into the basket; the box stays still on the screen, over a sky
of drifting clouds, and only the apple feels the tilt. The tilt (`Tilt` in
`arena3d.js`) tips from how the phone is
held as each level starts; iOS is asked for it by the tap that starts the
game. Without a tilt sensor: the arrow keys or WASD, or drag on the
screen (70 px is all the way). The apple rolls in fixed steps, slowed by
the floor, bouncing softly off the walls (a phone buzzes on a hard knock),
and drops once its middle is over a hole: it sinks out of sight, the
screen shakes, and a new one drops in at the start. The clock runs from
your first tilt; each hand-made level keeps your best time. Five levels,
easy to hard (`LEVELS`: a row of characters for each row of squares, `#`
wall, `o` hole, `S` start, `G` basket), then mazes made up as you go
(`generate`), bigger and with more holes; you carry on at the level you
reached. Held sideways, the box turns a quarter to fit the screen.

## Flap

`copter.js` (**Copter** under single player): Flappy Bird with a
helicopter apple. Your apple, in your colour, flies sideways through the
orchard, its leaves spinning on its stem like a rotor, between little
trees standing up from the grass and boughs hanging down from above, each
with the round crown of Apple Toss's tree as the ones behind have (those a
little hazy, so the ones to fly between stand out), as big as there's room
for. The grass (`grass.js`) leans in the wind you fly into and flattens
under the rotor. Tap anywhere
(or **Space**, **↑**, **W**) for a beat of the rotor: a lift up, as Flappy
Bird's flap (a tap is the cleanest thing to do on a phone, and each one
feels the same). Gravity pulls it down meanwhile. Touch a crown, its wood or
the ground, or fly off the top, and the run's over: knocked off
it tumbles down, eyes rolling, and bursts into slices on the ground. The
score is gaps passed; it gets faster, the gaps smaller and closer, and
further up or down from one to the next, the more you pass (the numbers
are at the top of `copter.js`). Tap to go again.

The apple faces you the whole way: its own face, focused, unless "o" on a
good climb, "woah" falling fast, a grimace close by the wood, a frown low
over the ground, elated every ten gaps, a grimace once it's knocked; its
eyes on the next gap. It leans forward as it flies, back as it climbs, and
wobbles, squashes and whirrs its rotor faster with each beat. The rotor is
the model's leaves, which hang off two bones (named for eyebrows), turned
together about the stem. Behind: the field, a row of Apple Toss's trees
(`tosstree.glb`) and the clouds, passing slower the farther they are.

## Flap Clash

Flap for ten, one of the multiplayer screen's party games
(online too). Every apple is a helicopter apple in
its colour, its name under it, all flying the same orchard of trees up
from the grass and boughs down from above, laid from the round's seed. A
tap anywhere (or **Space**, **W**, **↑**) beats your rotor; tilt, or ◀ ▶
on a phone without it, or **A**/**D** and the arrows, moves you along the
screen. The orchard goes by at the round's pace. Touch wood, the ground or
the top of the screen, or fall behind off its left edge, and you're out:
knocked, you tumble down and burst into slices. Nobody goes further on
than a little short of the right edge. Apples bounce off each other both
ways, and in a bump the one on top shoves the one under it down, into a
crown, or back off the screen. It gets faster, the gaps smaller and
further up or down from one to the next as the round goes on (the numbers
are at the top of `modes/copterclash.js`), so a round of bots lasts a
minute or so. The last apple flying wins.

- `modes/copterclash.js`: the rules and bots, headless as the other party
  games' (`Round(seed, levels)`, `lobby`, `start`, `step` in fixed steps;
  `fingerprint` for `modes/digest.js`). The course has its own rng from
  the seed, so it's the same whoever's playing. A bot flies for the middle
  of the gap it's in or coming to (its own lane in it, a little high or
  low), holds its own spot along the screen, keeps out from under an
  apple over it, and now and then comes down on one under it; easy looks
  less often, misses beats and misjudges heights more.
- `modes/copterclash-view.js`: the drawing. The field, its grass, the trees
  behind and the trees and boughs to fly between are Flap's,
  built by `copter.js`'s own methods (`Copter.prototype`); each apple flies
  as Copter's (its leaves the rotor, lean, squash, faces, eyes on the next
  gap). The screen's left edge is the rules' (`LEFT`); a screen held up
  shows less ahead and, over the top, shaded sky.
- `modes/copterclash-online.js`: its online part and signing it up with
  `PARTY3D`. The server (`sims/copterclash.ts`) sends `ca` (each apple, [x,
  y, vx, vy, state], 0 once it's burst), `cp` (the posts as laid) and `cx`
  (how far the screen has come); its round has no lobby online, so the
  server calls the rules' `start()` as its 3-2-1 ends. Yours is played
  ahead from your taps and stick (`_fly`) against the screen at your own
  step (the newest snapshot's `cx` and `rc`, and the inputs since), not as
  drawn; bumps are the server's. A burst the page works out from `ca`.
- `node tools/copterclash-check.js`: practice in headless Chrome, on a
  desktop and a phone: a click, Space and a tap beat the rotor, D and ▶
  move you on, the bots fly and are knocked out, a winner, no errors.

## Keepy Uppy

Ten apples each keeping their own ball up, one of the multiplayer screen's
party games (`juggle`; online too). Side on
against the sky, as Apple Ninja: a box of the rules' (16 across, 22 up), its
sides and top bouncy, its bottom open. Every player has a ball (an apple
in their colour, tumbling with its face, which has moods of its own: elated
sent up hard, "o" rising fast, "woah" falling fast, a frown low, a grimace
knocked or going out, its eyes on its bumper, rolling when it spins fast;
yours ringed in gold, the cone over it, the yellow glow behind it) and a
bumper (their own apple, face and all), there only while a finger (or the
mouse's button) is down: under it, following it (a finger's is drawn
`LIFT` over it, so the thumb doesn't hide it), gone when it lifts. The
others' bumpers are drawn all the time, see-through (more solid while
pressed), easing after their fingers. **Space** holds one too, the arrows or WASD moving it. A ball
bounces off its own bumper where the circles meet, the bumper's speed
added (flick up to send it high), and touches no other bumper. Balls
bounce off each other and the walls, and tumble: friction at every contact
spins them, so a glancing hit sets one turning. A ball that falls off the
bottom bursts there, and its player is out. Gravity creeps up through the
round (11 to 26 over 50 s, and on), so a bot lasts about 30 s on easy,
55 on medium and 110 on hard (ten of a level together; `node
tools/juggle-bots.js` measures them). The last ball up wins.

- `modes/juggle.js`: the rules and bots, headless as the other party
  games' (`Round(seed, levels)`, `lobby`, `start`, `step` in fixed steps,
  four collision steps each; `fingerprint` for `modes/digest.js`). Input
  per step `{ x, y, button }`: the bumper's place in the world while
  held. The bumper goes there no faster than `BUMP_V_MAX` (as Pogo
  Peter's bumper, so a finger jumping can't send it through a ball), and
  its speed is how far it went in the step. A hit: the closing speed along
  the circles' normal, bounced (`HIT_E`) off a bumper that doesn't give,
  and friction along the tangent (at most `MU` of that) spinning the
  ball; speed and spin capped. In the lobby a ball that falls comes down
  again from its spot; `start()` drops them all from their spots. A bot
  meets its ball on the way down as high as it can: the first place along
  its fall, under a height of its own, its finger gets to in time (else
  the last before the bottom, so a knocked ball is chased), on the line
  from the ball's way in to the way out it wants (up, and back over the
  place round its own spot with the most room); it presses just before
  they meet and flicks along that line, seen through. Easier bots meet it
  lower, look less often, move slower, aim and judge heights worse, and
  miss more (all of them more as gravity grows).
- `modes/juggle-view.js`: the drawing, and its own pointer handling (one
  pointer, its place on the screen turned into the world's; `Stick`
  gives no places). The camera fits the box and room under it for a
  finger; a wider screen shows sky either side, a taller one more over
  the top, the sky outside the box shaded.
- `modes/juggle-online.js`: its online part and signing it up with
  `PARTY3D`. The server (`sims/juggle.ts`) sends `ka` (each apple, [x, y,
  vx, vy, a, w, bx, by, on]: its ball, then its bumper while pressed, else
  its finger, a bot's `fx`, `fy`; 0 once it's out). Your input, where your
  bumper's held, goes as the stick does (each part -1..1: the rules'
  `toStick`, turned back on the server by `fromStick`), so the wire's
  unchanged. Yours (ball and bumper) is played ahead with the rules' own
  `_move`, alone, at your own step's gravity; other balls knocking it are
  the server's, eased in. Who's out the page works out from `ka`.
- `node tools/juggle-check.js`: practice in headless Chrome on a desktop
  (the mouse, Space), a phone held up and one held sideways (a finger):
  a drag up under your ball hits it up, a ball not touched puts you out,
  the bots juggle and go out, a winner, no errors.

## Apple Flight

`flight.js` (**Flight** under single player): the helicopter apple seen
from behind, flying on by itself low over the grass through a wood
without end, between the trunks and under the crowns. You only steer, left and right: lean the phone (on a
touch screen; iOS is asked by the tap that picks the game), or drag a finger left or
right from wherever it went down (60 px is a full turn; dragged on past
that, its middle comes along, so turning back is never far), or the arrow
keys or **A** and **D**. Steering sets how fast it goes across (11 a
second, to 17 at its hardest), eased over 0.09 s; the apple banks into the
turn (half a radian at full turn) and the camera a little with it,
following across a moment behind so the apple leads. Tap anywhere (or
**Space**) to set off, and to go again.

The trees are Apple Toss's (`tosstree.glb`), big: 35 to 46 tall, the
apple 1.7, their crowns' lowest leaves 10 to 13 up, a roof over the apple
flying at 2.4. It's the trunks that are flown between: touched within 1.9
to 2.5 of their middle, their size at the apple's height (the apple, 0.72
from its middle; both measured flat on the ground). Touch one and the
run's over: knocked back and aside, cartwheeling, to slices on the ground.
The score is how far you've flown, and 5 more for each trunk passed within
0.45 of touching ("+5 close!" under the score).

The course (`Course` in `flight.js`) is rows of trees across the way, each
tree in its own stretch of its row (or none there) and a little before or
behind it, the same for the same seed however far across you fly. What
keeps it fair: no two trees of a row are nearer than the row's gap, so
every gap can be flown, and rows are far enough apart for the speed to get
from a gap of one to a gap of the next. It gets harder the farther you go
(`hardness`: two thirds of the way by 900): 14 to 30 a second, rows 22 to
19 apart, a tree to every 12 to 9 across with 40% to 12% of those
missing, gaps of at least 5.5 to 3.6. Checked without a screen (`Flight.Course`
flown in node, 100 seeds): no gap under its row's, to 5200 along. When the
trees grew from crowns to trunks, a simple bot (making for the nearest gap
of the next row only) flew it about as far as the orchard before: medians
720 steering at once, 797 at 250 ms late and 323 at 400 ms (the orchard:
882, 739, 303); one that never steers, 84 (85).

The camera keeps under the lowest crown, 8 behind the apple and 4.2 up,
and a tree the apple's gone by that would come between the two fades out
of the way (each pixel drawn or not by a pattern over the screen,
`TreeBlend`, on copies of the materials so only those trees pay for
discarding); trees behind the camera are drawn while
their crowns can still reach over it. The trees cast no shadows, and there
are no clouds (they'd only show as specks between the trunks); the ball
inside each crown glows a little, so it's not black from underneath. So the apple's face is turned from you as it flies: it looks
back over its shoulder at you after a near miss ("woah") and every 250
along (elated), turns to face you, grimacing, eyes rolling, when it's
knocked, and faces you while it waits to set off.

Every tree in sight is the same few meshes, drawn once for each (thin
instances), the same near and far. All but a few thousand of the model's
137,000 triangles are its 813 leaves, so each leaf is a kite of two
triangles (those round the back left out), over a plain green ball. (Near
trees in their own leaves and farther ones in kites flickered, however the
change from one to the other was made: at once, or dithered.) Trees come out of a haze in the sky's colour, 42 to 120 off:
the scene's fog on the trees, and, as `grass.js` takes no fog, a sheet in
the sky's colour just over the blades, clear near the camera and solid from
120 on. The grass is three sowings, each a square of blades drawn wherever
the camera sees ground within its reach, as many of its blades as suit how
far off it is (about 60,000 in sight on a wide screen); it leans in the wind
the apple flies into and flattens under the rotor. On a device that can't
keep up: half the grass, then fewer
pixels.

## Shared: files, models and frame rate

What the games share:

- `common.js`: the engine and scene set up and lit alike, the render loop,
  plain materials, the blob shadow, faces, a new apple dropping in,
  clouds, `Quality`, `store` (localStorage that never throws), and `Jolt`:
  what the solo games do when you lose what you'd built up (Toss's buckets
  in a row on a miss, Run's and Ninja's game as it ends): the camera
  shakes, the score flashes red and rattles, and a phone that can buzzes.
  Its header lists its globals.
- `logo.js`: the logo (the 3D "apple royale" over an idling apple) and the
  apple's fall from it. The title's logo sends its apple into every game:
  into Royale the camera falls from the sky down the tree to the lobby;
  into Toss or Run the title's picture fades away (`Fader` in `common.js`)
  while their camera tips down from the sky (or the leaves overhead), the
  logo drawn over them where it was (`Intro`), the apple riding down and
  landing on the stump or the branch. **Menu** fades a solo game back out
  over the title.
- `common.css`: the font, the page pinned to the screen, every word shown
  in lowercase as the logo's are (names too), the red **Menu** button and
  the choice pills.
- `index.css`: the page's own screens (title, game select, HUD, rooms and
  votes). `grass.js`: the grass, single blades bent by the wind in a shader;
  `sliceBurst.js`: an apple bursting into slices.

The tree models (`tosstree.glb`, `tosstree_inside.glb`, `treecolumn.glb`)
are Draco-compressed (Blender's glTF export, Draco on); Babylon fetches the
Draco decoder from `build/` (`tools/build-babylon.js` puts it there) the
first time one loads.
Bake lighter foliage from a full-detail export with
`node tools/leaf/bake.js source.glb output.glb`. Pass `strong` after the
output path for Branch Climber's tree column.

After rebuilding the 3D title, simplify and quantize its main model with
glTF Transform 4.5.1:

```sh
gltf-transform simplify assets/title.glb /tmp/apple-royale-title.glb --ratio .45 --error .0006 --lock-border true
gltf-transform quantize /tmp/apple-royale-title.glb assets/title.glb --quantize-normal 10 --quantize-position 14
```

All three games watch their frame rate (`Quality` in `common.js`): when it stays under
40 a second for a couple of seconds they step down, one step at a time and
never back up: Apple Toss thins its grass, then draws fewer pixels (2/3 of
them across), then thins the grass again; Royale and Apple Run draw fewer
pixels. A phone capping the frame rate at 30 (iPhone Low Power Mode) steps
down too.
