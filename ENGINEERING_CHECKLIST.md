# Apple Royale engineering checklist

## Quick wins done

- [x] Add a change map to `AGENTS.md` with ownership and focused checks.
- [x] Clear failed scene-build promises and recover from an online load failure.
- [x] Exclude inputs rejected during a stall or reconnect from prediction and replay.

## Paired releases

- [x] Verify the vendored rules, bot policy, and wire codec at two exact commits
  with `bash tools/check-release-pair.sh <server-repo> [page-ref] [server-ref]`.
  The check accepted page `c19b5c2` with server `37d8f80` and rejected the old
  page `c618811` with that server.
- [ ] Check the advertised fingerprints and protocol on a real connection built
  from that pair. The source check alone cannot exercise the handshake.
- [x] Add a local launcher for the paired smoke test.
  `bash tools/smoke-release-pair.sh ../drawvidverse` checks the two clean
  checkouts, starts an isolated local server, then runs a two-client public
  vote and private Stump Sumo invite through match entry. The existing
  runner also accepts `SMOKE=1` when a server is already running.
- [ ] Run a short two-client Chrome smoke test on that pair in CI. Cover a public
  vote and a private invite, then verify entry into a match.
- [ ] Generate asset URLs from build content so the HTML identifies its exact scripts.
- [ ] Record both deployed SHAs and document how to restore that pair. After a
  rollout, verify the actual online handshake as well as the health endpoints.

## Encapsulation and agent context

- [ ] Pilot separate Stump Sumo entry points for rules, rendering, and online
  snapshot handling. Preserve the current rules fingerprint and browser behavior.
- [ ] Make ordered state names and snapshot fields a single shared contract for
  the browser and server. Sync only the source files the server needs.
- [x] Extract private-room and vote UI into `room-panels.js`. It takes render
  state and emits actions. The game controller still owns the socket, room
  state, invite links, scene changes, and prediction. The deploy script ships
  the new module. Focused checks covered host and guest controls, escaped
  names, vote visibility, selection, winner reveal, and action callbacks.
- [ ] Update the change map as files move. A texture edit should have a rendering
  entry point and a visual check.

## Browser coverage and recovery

- [ ] Add real mouse and touch input to a short gesture smoke test. Cover a
  short swipe, a long swipe, a sustained steering drag, and Space doing no attack
  in Stump Sumo and Leaf Snatch.
- [ ] Add a two-client browser check for a one-shot action during a stall and
  after reconnect. The client drops inputs it cannot accept for sending.
- [ ] Cover failed scene loads through offline menus, preloads, and rematches.
- [ ] Check the lobby and its transitions in a mobile browser and on a phone.

## Resume here

The changes above are in the Apple Royale working tree. Start with
`git status --short`. The new scripts passed syntax checks, and the launcher
detected the dirty checkout. The direct browser runner could not bind a local
port in this session (`EPERM`). Chrome also confirmed the preview on 3111
was down. Commit the changes and run the paired smoke launcher in a session
that can bind local sockets. After that passes, wire it into CI and start the
Stump Sumo boundary pilot. No server changes are required for this iteration.
