# AGENTS.md

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:

- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:

- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:

- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:

- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:

```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

## Apple Royale change map

Start with the files for the change at hand. Read the neighboring implementation
when changing a shared contract.

| Change | Start here | Smallest useful check |
| --- | --- | --- |
| Branch Climber physics or bots | `core.js`, `bots/README.md` | `node bots/tools/core_check.js` |
| One party game | Rules and bots: `modes/<m>.js` (all the server copies; also its online STATES/ME lists). Drawing: `modes/<m>-view.js`. Online adapter and registration: `modes/<m>-online.js`. Files: sumo (Stump Sumo), timber, vine, bigapple, balance, copterclash and juggle (Keepy Uppy) (practice only: no `online` part, not on the server). | Visuals: practice it vs bots. Rules or lists: the fingerprint (`node -e 'console.log(require("./modes/digest.js")("<id>", require("./modes/<m>.js")))'`), then the server's sync script and tests. Gestures: `node tools/gesture-check.js`. |
| Shared gestures | `arena3d.js` and the mode's `new Stick` options | Try the changed gesture and normal movement with the relevant pointer type. `node tools/one-finger-check.js`, `node tools/gesture-check.js`, `node tools/balance-touch-check.js`. |
| Room controls and vote cards | `room-panels.js` and `#room` / `#vote` styles in `index.css` | Open a private room and vote in a public room. |
| Lobby lifecycle and physics | `royale-online.js` (rooms, the clouds, Branch Climber's snapshots), `modes/clouds.js`, server `engine.ts` in `worldserver/src/games/appleroyale` | Server `appleroyale.clouds.test.ts` and `node tools/online-check.js public` or the private mode ID. |
| Prediction, reconnects, or wire | `net.js`, `online3d.js` (party games), `royale-online.js` (Branch Climber), server `protocol.ts` and the affected `sims/` adapter | Matching server tests and `node tools/online-check.js <id> 100`. |

Checks: `tools/quick-check.sh` runs just what the changed files need, side
by side (about 30–60 s); add `--release` before a deploy. Run a single
check from the table above only to dig into one failure. The local server
at 7781 should be started with `APPLEROYALE_ROOMS_PER_ADDRESS=1000`.

`README.md` sections “Online” and “Putting a game online” cover the matching
server, sync script, and browser runner. Rules and wire changes need both repos.

Skip unless the task is about them: `bots.js` (generated from
`bots/policies/blue_g4.js`), the other `bots/policies/*` generations, and
`node_modules/`. Releases and rollback: README "Releasing" and
`ENGINEERING_CHECKLIST.md`. The current rules fingerprints are in README
"Putting a game online"; `node tools/release-status.js` checks them live.
