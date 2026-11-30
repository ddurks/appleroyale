// Apple Maze: your apple in a wooden box, a maze of low walls with holes in
// the floor. Tilt the phone to roll it into the basket without it dropping
// down a hole (arrow keys or WASD, or drag on the screen, without a tilt
// sensor). A handful of levels, easy to hard, then mazes made up as you go,
// bigger and with more holes.

// Needs common.js, logo.js and grass.js; askTilt and isTouch from royale.js.

(function () {
  "use strict";

  // The levels, top of the screen first, a character a unit square: # a
  // wall, o a hole (round the square's middle), S where the apple starts,
  // G the basket, anything else floor. The edge is the box's own wall.
  // Portrait-shaped; on a screen held sideways the box is turned to fit.
  const LEVELS = [
    [
      "#############",
      "#...........#",
      "#.S.........#",
      "#...........#",
      "#########...#",
      "#...........#",
      "#...........#",
      "#...........#",
      "#...#########",
      "#...........#",
      "#...........#",
      "#...........#",
      "#########...#",
      "#...........#",
      "#...........#",
      "#...........#",
      "#...#########",
      "#...........#",
      "#...........#",
      "#...........#",
      "#########...#",
      "#...........#",
      "#.G.........#",
      "#...........#",
      "#############",
    ],
    [
      "#############",
      "#..........o#",
      "#.S.........#",
      "#...........#",
      "#########...#",
      "#o..........#",
      "#...........#",
      "#...........#",
      "#...#########",
      "#..........o#",
      "#...........#",
      "#.....o.....#",
      "#########...#",
      "#o..........#",
      "#...........#",
      "#...........#",
      "#...#########",
      "#..........o#",
      "#...........#",
      "#...........#",
      "#########...#",
      "#.....o.....#",
      "#.G.........#",
      "#...........#",
      "#############",
    ],
    [
      "#############",
      "#...........#",
      "#.....S.....#",
      "#..o.....o..#",
      "#...........#",
      "#.....o.....#",
      "#...........#",
      "#o..o...o..o#",
      "#...........#",
      "#...........#",
      "#.o...o...o.#",
      "#...........#",
      "#...........#",
      "#....o.o....#",
      "#...........#",
      "#.o.......o.#",
      "#...........#",
      "#....o...o..#",
      "#...........#",
      "#o.........o#",
      "#....o.o....#",
      "#...........#",
      "#.....G.....#",
      "#...........#",
      "#############",
    ],
    [
      "#############",
      "#.....#.....#",
      "#..S..#.....#",
      "#.....#..G..#",
      "#.....#.....#",
      "#ooo..#.....#",
      "#.....#.....#",
      "#.....#..ooo#",
      "#.....#.....#",
      "#..ooo#.....#",
      "#.....#.....#",
      "#.....#ooo..#",
      "#.....#.....#",
      "#ooo..#.....#",
      "#.....#.....#",
      "#.....#..ooo#",
      "#.....#.....#",
      "#..ooo#.....#",
      "#.....#.....#",
      "#.....#ooo..#",
      "#.....#.....#",
      "#...........#",
      "#...........#",
      "#...........#",
      "#############",
    ],
    [
      "#############",
      "#...........#",
      "#.S.........#",
      "#.....o.....#",
      "#...#####...#",
      "#...#...#...#",
      "#.o.#.o.#..o#",
      "#...#...#...#",
      "#####...#...#",
      "#...........#",
      "#..........o#",
      "#...........#",
      "#...#####...#",
      "#...#...#...#",
      "#o..#.G.#.o.#",
      "#...#...#...#",
      "#...#...#...#",
      "#.......#...#",
      "#......o#...#",
      "#.......#...#",
      "#########...#",
      "#...........#",
      "#.o.........#",
      "#...........#",
      "#############",
    ],
  ];

  // The box and what's in it, in world units (the apple's body is APPLE_R
  // round, as in the other games).
  const WALL_H = 0.8; // the maze's walls, above the floor
  const RIM_H = 1.3; // the box's own
  const BOX_DEPTH = 1; // the box's sides, below the floor
  const STAND = 0.7; // how far above the grass the box's bottom is
  const HOLE_R = 0.9; // the apple drops once its middle is this near a hole's
  const GOAL_R = 0.9; // …or into the basket
  const FLOOR_PX = 32; // the floor's picture, pixels a unit

  // Rolling, in fixed steps.
  const STEP = 1 / 120;
  const ACCEL = 16; // units/s² at full tilt
  const ROLL = 0.8; // rolling resistance, units/s² against the way it rolls
  const DRAG = 0.25; // and a share of its speed, a second
  const MAX_V = 16;
  const BOUNCE = 0.35; // off a wall
  const WALL_GRIP = 0.12; // speed along a wall lost on hitting it, a share
  const BUMP = 2.5; // a hit this hard (units/s) buzzes the phone

  // The tilt: degrees from how the phone was held when the level started,
  // nothing inside DEAD, full at FULL; eased over TILT_EASE seconds.
  const TILT_DEAD = 1.5;
  const TILT_FULL = 15;
  const TILT_EASE = 0.1;
  const DRAG_PX = 70; // a drag this far tilts it all the way
  const BOARD_TILT = 0.1; // how far the box is seen to tilt, radians

  const FALL_T = 0.7; // dropping down a hole
  const WON_WAIT = 0.6; // before a tap goes on to the next
  const DROP_G = 60; // a new apple drops in (common.js DropIn)

  const FOV = 0.8;
  const PITCH = 1.35; // the camera, tipped down from level (radians)
  const HUD_PX = 78; // Menu and the time at the top of a portrait screen, kept clear

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  const wrap = (deg) => ((((deg + 180) % 360) + 360) % 360) - 180;

  // ─── Levels ──────────────────────────────────────────────────────────

  // A level from its rows: { w, h, wall(c, r), holes, start, goal }, places
  // as { x, z } in the box's units (its middle the origin, z up the screen).
  function parse(rows) {
    const h = rows.length;
    const w = rows[0].length;
    const at = (c, r) => ({ x: c + 0.5 - w / 2, z: h / 2 - r - 0.5 });
    const lv = { w, h, rows, holes: [] };
    rows.forEach((row, r) => {
      [...row].forEach((ch, c) => {
        if (ch === "o") lv.holes.push(at(c, r));
        if (ch === "S") lv.start = at(c, r);
        if (ch === "G") lv.goal = at(c, r);
      });
    });
    lv.wall = (c, r) => c < 0 || r < 0 || c >= w || r >= h || rows[r][c] === "#";
    return lv;
  }

  // The k-th made-up maze (0 the first): rooms three squares across, joined
  // by a winding way with no loops; the basket in the room farthest from the
  // start, holes in the dead ends, and more and more holes beside the way.
  function generate(k) {
    const cw = k < 3 ? 3 : 4;
    const ch = Math.min(8, 6 + Math.floor(k / 2));
    const g = Array.from({ length: 4 * ch + 1 }, () => Array(4 * cw + 1).fill("#"));
    const room = (c, r) => [4 * c + 2, 4 * r + 2]; // its middle square
    const ways = Array.from({ length: cw * ch }, () => []); // the rooms each opens onto
    const id = (c, r) => r * cw + c;
    for (let r = 0; r < ch; r++) for (let c = 0; c < cw; c++) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) g[4 * r + 2 + i][4 * c + 2 + j] = ".";
    const seen = new Set([0]);
    const stack = [[0, 0]];
    while (stack.length) {
      const [c, r] = stack[stack.length - 1];
      const next = [[c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]].filter(([a, b]) => a >= 0 && b >= 0 && a < cw && b < ch && !seen.has(id(a, b)));
      if (!next.length) {
        stack.pop();
        continue;
      }
      const [a, b] = next[Math.floor(Math.random() * next.length)];
      for (let i = -1; i <= 1; i++) {
        if (b === r) g[4 * r + 2 + i][2 * (a + c) + 2] = "."; // the wall between, opened
        else g[2 * (b + r) + 2][4 * c + 2 + i] = ".";
      }
      ways[id(c, r)].push([a, b]);
      ways[id(a, b)].push([c, r]);
      seen.add(id(a, b));
      stack.push([a, b]);
    }
    // The way from the start to every room; the basket in the farthest.
    const from = { 0: null };
    const order = [[0, 0]];
    for (let i = 0; i < order.length; i++) {
      const [c, r] = order[i];
      for (const [a, b] of ways[id(c, r)]) if (!(id(a, b) in from)) (from[id(a, b)] = [c, r]), order.push([a, b]);
    }
    const goal = order[order.length - 1];
    const path = [];
    for (let p = goal; p; p = from[id(...p)]) path.push(p);
    const onPath = new Set(path.map((p) => id(...p)));
    const put = ([x, y], ch) => (g[y][x] = ch);
    put(room(0, 0), "S");
    put(room(...goal), "G");
    // Dead ends: a hole in the middle, most of the time.
    for (const [c, r] of order) {
      if (onPath.has(id(c, r)) || ways[id(c, r)].length > 1) continue;
      if (Math.random() < 0.5 + 0.1 * k) put(room(c, r), "o");
    }
    // Beside the way: a hole against a wall, in the middle of it.
    const rooms = path.slice(1, -1).sort(() => Math.random() - 0.5);
    for (const [c, r] of rooms.slice(0, Math.min(rooms.length, 1 + k))) {
      const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dc, dr]) => !ways[id(c, r)].some(([a, b]) => a === c + dc && b === r + dr));
      if (!sides.length) continue; // open all round
      const [dc, dr] = sides[Math.floor(Math.random() * sides.length)];
      const [x, y] = room(c, r);
      put([x + dc, y + dr], "o");
    }
    return g.map((row) => row.join(""));
  }

  // ─── Pictures, drawn in code ─────────────────────────────────────────

  // The box's floor: pale boards, with the holes and the basket drawn in.
  function floorTexture(scene, lv) {
    const tex = new BABYLON.DynamicTexture("mazeFloor", { width: lv.w * FLOOR_PX, height: lv.h * FLOOR_PX }, scene, true);
    const ctx = tex.getContext();
    const W = lv.w * FLOOR_PX;
    const H = lv.h * FLOOR_PX;
    const px = (p) => [(p.x + lv.w / 2) * FLOOR_PX, (lv.h / 2 - p.z) * FLOOR_PX];
    // Boards across, each its own shade, with grain.
    const board = 1.6 * FLOOR_PX;
    for (let y = 0, i = 0; y < H; y += board, i++) {
      const l = 70 + 6 * Math.sin(i * 2.3);
      ctx.fillStyle = `hsl(33, 45%, ${l}%)`;
      ctx.fillRect(0, y, W, board);
      ctx.strokeStyle = "rgba(120, 75, 30, 0.18)";
      ctx.lineWidth = 1.5;
      for (let k = 0; k < 6; k++) {
        const gy = y + ((k + 0.5) * board) / 6;
        ctx.beginPath();
        for (let x = 0; x <= W; x += 16) ctx.lineTo(x, gy + 2.5 * Math.sin(x / (40 + 9 * k) + i + k));
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(80, 45, 15, 0.45)";
      ctx.fillRect(0, y, W, 2);
    }
    // A hole: dark all the way down, its edge worn lighter.
    for (const h of lv.holes) {
      const [x, y] = px(h);
      const r = HOLE_R * FLOOR_PX;
      const g = ctx.createRadialGradient(x, y - 0.25 * r, 0.2 * r, x, y, r);
      g.addColorStop(0, "#050302");
      g.addColorStop(0.75, "#140a04");
      g.addColorStop(1, "#4a2d14");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 235, 200, 0.5)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, r + 1, 0.15 * Math.PI, 0.85 * Math.PI); // lit on the near side
      ctx.stroke();
    }
    // The basket's inside: woven rings round a dark middle.
    const [gx, gy] = px(lv.goal);
    const gr = GOAL_R * FLOOR_PX;
    ctx.fillStyle = "#3a2410";
    ctx.beginPath();
    ctx.arc(gx, gy, gr, 0, 2 * Math.PI);
    ctx.fill();
    for (let k = 1; k <= 4; k++) {
      ctx.strokeStyle = k % 2 ? "#b98a4e" : "#8d6431";
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(gx, gy, (gr * k) / 4.6, 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    tex.update();
    return tex;
  }

  // Wicker, for the basket's rim: strands over and under.
  function wickerTexture(scene) {
    const tex = new BABYLON.DynamicTexture("wicker", { width: 256, height: 64 }, scene, true);
    const ctx = tex.getContext();
    ctx.fillStyle = "#6e4a22";
    ctx.fillRect(0, 0, 256, 64);
    for (let x = 0; x < 256; x += 16) {
      for (let y = 0; y < 64; y += 16) {
        const over = ((x + y) / 16) % 2;
        ctx.fillStyle = over ? "#c89a5a" : "#a87a3e";
        ctx.fillRect(x + 1, y + 2, 14, 12);
      }
    }
    tex.update();
    return tex;
  }

  // Boxes (no bottoms) into one mesh's data, each face's picture in world
  // units so the bark keeps its size along a long wall.
  function addBox(d, x0, x1, y0, y1, z0, z1) {
    const faces = [
      [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0]],
      [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1]],
      [[x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [0, 0, 1]],
      [[x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [-1, 0, 0]],
      [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [1, 0, 0]],
    ];
    for (const [a, b, c, e, n] of faces) {
      const first = d.positions.length / 3;
      for (const p of [a, b, c, e]) {
        d.positions.push(...p);
        d.normals.push(...n);
        const [u, v] = n[1] ? [p[0], p[2]] : n[0] ? [p[2], p[1]] : [p[0], p[1]];
        d.uvs.push(u / 3, v / 3);
      }
      d.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
  }

  // ─── The game ────────────────────────────────────────────────────────

  class Maze {
    static async create(engine, canvas) {
      const maze = new Maze(engine, canvas);
      await maze._init();
      return maze;
    }

    // Level n (0 the first): a hand-made one, then made-up ones.
    static level(n) {
      return parse(n < LEVELS.length ? LEVELS[n] : generate(n - LEVELS.length));
    }

    constructor(engine, canvas) {
      this.engine = engine;
      this.canvas = canvas;
      Object.assign(this, makeScene(engine));
      this.state = "intro"; // intro → play → fall → drop → play … → won → drop; left, once you've gone
      this.pos = { x: 0, z: 0 };
      this.vel = { x: 0, z: 0 };
      this.tilt = { x: 0, z: 0 }; // eased, in the box's directions, each −1…1
      this.raw = null; // the last tilt reading, { beta, gamma }
      this.zero = null; // …and the one it's measured from
      this.keys = new Set();
      this.drag = null; // a finger tilting the box: where it went down, and where it is
      this.acc = 0;
      this.time = 0;
      this.drop = new DropIn(DROP_G);
      this.jolt = new Jolt();
      this.made = []; // the level's meshes and pictures, gone with it
    }

    async _init() {
      const scene = this.scene;
      this.camera = new BABYLON.FreeCamera("cam", V3.Zero(), scene);
      this.camera.fov = FOV;
      this.camera.minZ = 0.1;
      this.board = new BABYLON.TransformNode("box", scene);

      this.ground = BABYLON.MeshBuilder.CreateGround("ground", { width: 400, height: 400 }, scene);
      this.ground.position.y = -BOX_DEPTH - STAND;
      this.ground.material = Grass.soil(scene);
      this.under = BABYLON.MeshBuilder.CreateGround("boxShadow", { width: 1, height: 1 }, scene);
      this.under.position.y = this.ground.position.y + 0.02;
      this.under.material = flatMaterial(scene, "boxShadowMat", "#000000");
      this.under.material.alpha = 0.35;
      this.under.material.disableLighting = true;

      const bark = new BABYLON.Texture("./assets/bark.png", scene);
      this.rimMat = new BABYLON.StandardMaterial("rim", scene);
      this.rimMat.diffuseTexture = bark;
      this.rimMat.specularColor = BABYLON.Color3.Black();
      this.rimMat.backFaceCulling = false;
      this.wallMat = this.rimMat.clone("walls");
      this.wallMat.diffuseColor = new BABYLON.Color3(1.5, 1.25, 1); // the same bark, paler
      this.floorMat = new BABYLON.StandardMaterial("floor", scene);
      this.floorMat.specularColor = BABYLON.Color3.Black();
      this.basketMat = new BABYLON.StandardMaterial("basket", scene);
      this.basketMat.diffuseTexture = wickerTexture(scene);
      this.basketMat.diffuseTexture.uScale = 6;
      this.basketMat.specularColor = BABYLON.Color3.Black();

      const apple = await BABYLON.SceneLoader.LoadAssetContainerAsync("./assets/", "apple.glb", scene);
      this._addApple(apple);
      this.shadow = blobShadow(scene);
      this.shadow.parent = this.board;

      this.intro = await Intro.create(this);
      this._bindInput();
      this.n = +store.get("maze.level", 0) || 0;
      this._load();
      this.quality = new Quality([() => this.grass.thin(0.5), () => this.engine.setHardwareScalingLevel(1.5)]);
      await new Promise((r) => scene.executeWhenReady(r));
      window.maze = this; // handy for debugging in the console
    }

    // In from the title: the logo's apple (fitted in `band`) falls onto the
    // start.
    enter(band) {
      this.active = true;
      paintApple(this.holder, appleColour());
      this._load();
      this.state = "intro";
      this.holder.setEnabled(false); // the logo's, until it lands
      this.shadow.setEnabled(false);
      this._msg("");
      this._fit();
      this.intro.start(band);
    }

    leave() {
      this.active = false;
      this.state = "left";
      this.keys.clear();
      this.drag = null;
      this._msg("");
    }

    // A frame while leaving (not drawn here: royale.js takes its picture):
    // the camera swung up to the sky, f (0 to 1) of the way.
    out(dt, f) {
      this._update(dt);
      this.camera.rotation.x -= INTRO_PITCH * fallEase(f);
    }

    // A frame: the game, then what's drawn over it (`over`), then the logo.
    frame(dt, over) {
      this._update(dt);
      this.scene.render();
      over();
      this.intro.render();
    }

    _addApple(container) {
      // holder at the body's middle (so it rolls about it) ← model at its feet
      this.holder = new BABYLON.TransformNode("apple", this.scene);
      this.holder.parent = this.board;
      const inst = container.instantiateModelsToScene((n) => `apple_${n}`, false);
      inst.rootNodes[0].parent = this.holder;
      inst.rootNodes[0].position.y = -APPLE_R;
      for (const ag of inst.animationGroups) ag.stop();
      this.holder.rotationQuaternion = BABYLON.Quaternion.Identity();
      const { min, max } = inst.rootNodes[0].getHierarchyBoundingVectors(true);
      this.appleH = max.y - min.y;
      this.face = new Face(this.holder, loadFaces(this.scene));
      this.appleMeshes = this.holder.getChildMeshes(false);
    }

    // ─── The level ─────────────────────────────────────────────────────

    // Level this.n, built: its box, and the grass round it.
    _load() {
      for (const o of this.made) o.dispose();
      this.made = [];
      const lv = (this.lv = Maze.level(this.n));
      store.set("maze.level", this.n);
      const scene = this.scene;

      const floor = BABYLON.MeshBuilder.CreateGround("floor", { width: lv.w, height: lv.h }, scene);
      floor.parent = this.board;
      const tex = floorTexture(scene, lv);
      this.floorMat.diffuseTexture = tex;
      floor.material = this.floorMat;

      const walls = { positions: [], normals: [], uvs: [], indices: [] };
      const rim = { positions: [], normals: [], uvs: [], indices: [] };
      const edge = (c, r) => c === 0 || r === 0 || c === lv.w - 1 || r === lv.h - 1;
      for (let r = 0; r < lv.h; r++) {
        for (let c = 0; c < lv.w; ) {
          if (!lv.wall(c, r)) {
            c++;
            continue;
          }
          // A run of wall along the row, the box's edge or the maze's.
          const outer = edge(c, r);
          let e = c + 1;
          while (e < lv.w && lv.wall(e, r) && edge(e, r) === outer) e++;
          const z = lv.h / 2 - r;
          if (outer) addBox(rim, c - lv.w / 2, e - lv.w / 2, -BOX_DEPTH, RIM_H, z - 1, z);
          else addBox(walls, c - lv.w / 2, e - lv.w / 2, 0, WALL_H, z - 1, z);
          c = e;
        }
      }
      for (const [name, data, mat] of [["walls", walls, this.wallMat], ["rim", rim, this.rimMat]]) {
        const mesh = new BABYLON.Mesh(name, scene);
        Object.assign(new BABYLON.VertexData(), data).applyToMesh(mesh);
        mesh.material = mat;
        mesh.parent = this.board;
        this.made.push(mesh);
      }

      const basket = BABYLON.MeshBuilder.CreateTorus("basket", { diameter: 2 * GOAL_R + 0.2, thickness: 0.3, tessellation: 40 }, scene);
      basket.position.set(lv.goal.x, 0.05, lv.goal.z);
      basket.scaling.y = 0.6;
      basket.material = this.basketMat;
      basket.parent = this.board;
      this.made.push(floor, tex, basket);

      this.under.scaling.set(lv.w + 1, 1, lv.h + 1);
      // Grass all round, sown again when the box's size changes.
      if (!this.grass || this.grassFor !== `${lv.w}x${lv.h}`) {
        if (this.grass) this.grass.dispose();
        this.grassFor = `${lv.w}x${lv.h}`;
        const [hw, hh] = [lv.w / 2 + 0.3, lv.h / 2 + 0.3];
        this.grass = Grass.field(scene, { y: this.ground.position.y, r0: Math.min(hw, hh), r1: Math.hypot(hw, hh) + 14, skip: (x, z) => Math.abs(x) < hw && Math.abs(z) < hh });
      }
      this._fresh();
    }

    // The apple back at the start, still, the clock at nought.
    _fresh() {
      this.pos = { ...this.lv.start };
      this.vel = { x: 0, z: 0 };
      this.holder.rotationQuaternion = BABYLON.Quaternion.Identity();
      this.holder.scaling.setAll(1);
      for (const m of this.appleMeshes) m.visibility = 1;
      this.time = 0;
      this.going = false;
      this.moved = false;
      this.hitT = 0;
      this.buzzT = 0;
    }

    // Rolling from here: the tilt measured from how the phone's held now.
    _play() {
      this.state = "play";
      this.zero = this.raw;
      this.acc = 0;
    }

    // The next level, the apple dropping in at its start.
    _next() {
      this.n++;
      this._load();
      this._dropIn();
    }

    _dropIn() {
      this._fresh();
      this.state = "drop";
      this.drop.start(DROP_FROM);
      this.holder.setEnabled(true);
      this.shadow.setEnabled(true);
      this.face.set("o");
      this._msg("");
    }

    _best() {
      return this.n < LEVELS.length ? +store.get(`maze.best${this.n}`, 0) : +store.get("maze.deepest", 0);
    }

    _hud() {
      const best = this._best();
      const deep = this.n >= LEVELS.length;
      const shown = best ? (deep ? ` · Best level ${best}` : ` · Best ${best.toFixed(1)} s`) : "";
      document.getElementById("soloHud").textContent = `Level ${this.n + 1} · ${this.time.toFixed(1)} s${shown}`;
    }

    _msg(text) {
      document.getElementById("msg").textContent = text;
    }

    // ─── Input ─────────────────────────────────────────────────────────

    _bindInput() {
      window.addEventListener("deviceorientation", (e) => {
        if (e.beta === null || e.gamma === null) return;
        this.raw = { beta: e.beta, gamma: e.gamma };
        if (!this.zero) this.zero = this.raw; // the first reading, if none was there as the level started
      });
      const codes = { ArrowLeft: 1, ArrowRight: 1, ArrowUp: 1, ArrowDown: 1, KeyA: 1, KeyD: 1, KeyW: 1, KeyS: 1, Space: 1, Enter: 1 };
      window.addEventListener("keydown", (e) => {
        if (!this.active || !codes[e.code]) return;
        e.preventDefault();
        if (this.state === "won") return this._onward();
        this.keys.add(e.code);
      });
      window.addEventListener("keyup", (e) => this.keys.delete(e.code));
      this.canvas.addEventListener("pointerdown", (e) => {
        if (!this.active) return;
        if (this.state === "won") return this._onward();
        this.drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY };
      });
      this.canvas.addEventListener("pointermove", (e) => {
        if (this.drag && e.pointerId === this.drag.id) Object.assign(this.drag, { x: e.clientX, y: e.clientY });
      });
      for (const ev of ["pointerup", "pointercancel"]) {
        window.addEventListener(ev, (e) => {
          if (this.drag && e.pointerId === this.drag.id) this.drag = null;
        });
      }
    }

    _onward() {
      if (this.t > WON_WAIT) this._next();
    }

    // Which way the box is tipped, on the screen (x right, y up, each −1…1
    // and no more than 1 all told): a finger dragging, else the keys, else
    // the phone's tilt.
    _wanted() {
      let x = 0;
      let y = 0;
      const k = this.keys;
      if (this.drag) {
        x = (this.drag.x - this.drag.x0) / DRAG_PX;
        y = (this.drag.y0 - this.drag.y) / DRAG_PX;
      } else if (k.size) {
        x = (k.has("ArrowRight") || k.has("KeyD")) - (k.has("ArrowLeft") || k.has("KeyA"));
        y = (k.has("ArrowUp") || k.has("KeyW")) - (k.has("ArrowDown") || k.has("KeyS"));
      } else if (this.raw && this.zero) {
        const db = wrap(this.raw.beta - this.zero.beta);
        const dg = wrap(this.raw.gamma - this.zero.gamma);
        // Degrees with the screen's right edge down (x) and its top edge
        // down (y), whichever way up the screen is.
        const angle = (((screen.orientation ? screen.orientation.angle : window.orientation) || 0) + 360) % 360;
        [x, y] = angle === 90 ? [db, dg] : angle === 180 ? [-dg, db] : angle === 270 ? [-db, -dg] : [dg, -db];
        const lean = Math.hypot(x, y);
        const f = clamp((lean - TILT_DEAD) / (TILT_FULL - TILT_DEAD), 0, 1);
        if (lean > 0) [x, y] = [(x / lean) * f, (y / lean) * f];
      }
      const len = Math.hypot(x, y);
      if (len > 1) [x, y] = [x / len, y / len];
      // The screen's way into the box's (turned on a screen held sideways).
      return this.turned ? { x: -y, z: x } : { x, z: y };
    }

    // ─── A frame ───────────────────────────────────────────────────────

    _update(dt) {
      this._fit();
      this.grass.update(dt, 0.5);
      const want = this._wanted();
      const ease = 1 - Math.exp(-dt / TILT_EASE);
      this.tilt.x += (want.x - this.tilt.x) * ease;
      this.tilt.z += (want.z - this.tilt.z) * ease;
      // The box is seen to tip the way the apple's to roll.
      this.board.rotation.x = BOARD_TILT * this.tilt.z;
      this.board.rotation.z = -BOARD_TILT * this.tilt.x;

      if (this.state === "intro") {
        this.intro.update(dt, new V3(this.lv.start.x, 0, this.lv.start.z), this.appleH);
        this.intro.aim(this.camera);
        if (!this.intro.running) {
          this.holder.setEnabled(true);
          this.shadow.setEnabled(true);
          this.drop.start(0); // just the landing's squash
          this.state = "drop";
          this._msg(isTouch() ? "Tilt to roll the apple\ninto the basket" : "Arrows or drag to tilt\nRoll into the basket");
        }
      } else if (this.state === "drop") {
        if (this.drop.update(dt) === "ready") this._play();
      } else if (this.state === "play") {
        if (this.going || (this.going = Math.hypot(want.x, want.z) > 0.05)) this.time += dt; // the clock from the first tilt
        for (this.acc += dt; this.acc >= STEP && this.state === "play"; this.acc -= STEP) this._step(STEP);
        if (!this.moved && Math.hypot(this.vel.x, this.vel.z) > 1) {
          this.moved = true;
          this._msg("");
        }
        this.hitT -= dt;
        this.face.set(this.hitT > 0 ? "grimace" : this._nearHole() ? "frown" : Math.hypot(this.vel.x, this.vel.z) > 9 ? "o" : null);
      } else if (this.state === "fall" || this.state === "won") {
        this._sink(dt);
      }
      this._place(dt);
      this.jolt.update(dt, this.camera);
      if (this.active) this._hud();
    }

    // One fixed step of rolling: the tilt pushes, the floor and the air
    // hold back, the walls bounce it; a hole or the basket takes it.
    _step(dt) {
      const v = this.vel;
      v.x += ACCEL * this.tilt.x * dt;
      v.z += ACCEL * this.tilt.z * dt;
      let s = Math.hypot(v.x, v.z);
      if (s > 0) {
        const k = (Math.min(MAX_V, Math.max(0, s - ROLL * dt)) * Math.exp(-DRAG * dt)) / s;
        v.x *= k;
        v.z *= k;
      }
      const p = this.pos;
      p.x += v.x * dt;
      p.z += v.z * dt;
      this._walls();
      for (const h of this.lv.holes) if (Math.hypot(p.x - h.x, p.z - h.z) < HOLE_R) return this._fall(h);
      const g = this.lv.goal;
      if (Math.hypot(p.x - g.x, p.z - g.z) < GOAL_R) this._won();
    }

    // Pushed out of any wall square it's in, bouncing off softly.
    _walls() {
      const { lv, pos: p, vel: v } = this;
      const c0 = Math.floor(p.x + lv.w / 2);
      const r0 = Math.floor(lv.h / 2 - p.z);
      let hit = 0;
      for (let r = r0 - 1; r <= r0 + 1; r++) {
        for (let c = c0 - 1; c <= c0 + 1; c++) {
          if (!lv.wall(c, r)) continue;
          const x0 = c - lv.w / 2;
          const z1 = lv.h / 2 - r;
          const qx = clamp(p.x, x0, x0 + 1);
          const qz = clamp(p.z, z1 - 1, z1);
          const dx = p.x - qx;
          const dz = p.z - qz;
          const d = Math.hypot(dx, dz);
          if (d >= APPLE_R || d === 0) continue;
          const [nx, nz] = [dx / d, dz / d];
          p.x = qx + nx * APPLE_R;
          p.z = qz + nz * APPLE_R;
          const vn = v.x * nx + v.z * nz;
          if (vn >= 0) continue;
          hit = Math.max(hit, -vn);
          const [tx, tz] = [v.x - vn * nx, v.z - vn * nz];
          v.x = tx * (1 - WALL_GRIP) - BOUNCE * vn * nx;
          v.z = tz * (1 - WALL_GRIP) - BOUNCE * vn * nz;
        }
      }
      if (hit > BUMP) {
        this.hitT = 0.25;
        if (this.buzzT < this.time - 0.1) {
          this.buzzT = this.time;
          navigator.vibrate?.(Math.min(30, 6 + 2 * hit));
        }
      }
    }

    _nearHole() {
      return this.lv.holes.some((h) => Math.hypot(this.pos.x - h.x, this.pos.z - h.z) < HOLE_R + 1);
    }

    _fall(hole) {
      this.state = "fall";
      this.t = 0;
      this.into = { from: { ...this.pos }, to: hole, depth: 2.2 * APPLE_R, size: 0.6 };
      this.face.set("woah");
      this.shadow.setEnabled(false);
      this.jolt.start(); // the shake, the time flashing red, a buzz
    }

    _won() {
      this.state = "won";
      this.t = 0;
      this.into = { from: { ...this.pos }, to: this.lv.goal, depth: 0.9 * APPLE_R, size: 0.85 };
      this.face.set("elated");
      this.shadow.setEnabled(false);
      navigator.vibrate?.([30, 60, 30]);
      const best = this._best();
      let news = "";
      if (this.n < LEVELS.length) {
        if (!best || this.time < best) {
          store.set(`maze.best${this.n}`, this.time.toFixed(2));
          if (best) news = "\nNew best!";
        }
      } else if (this.n + 1 > best) store.set("maze.deepest", this.n + 1);
      const then = this.n + 1 === LEVELS.length ? "\nNow mazes without end" : "";
      this._msg(`Level ${this.n + 1} done!\n${this.time.toFixed(1)} s${news}${then}\n\nTap for the next`);
    }

    // Into a hole (down and gone, then a new apple at the start) or the
    // basket (down into it, and there it stays).
    _sink(dt) {
      this.t += dt;
      const o = this.into;
      const f = Math.min(1, this.t / FALL_T);
      const slide = Math.min(1, this.t / 0.15);
      this.pos.x = lerp(o.from.x, o.to.x, slide);
      this.pos.z = lerp(o.from.z, o.to.z, slide);
      this.sunk = o.depth * f * f;
      this.holder.scaling.setAll(lerp(1, o.size, f));
      if (this.state === "fall") {
        for (const m of this.appleMeshes) m.visibility = 1 - Math.max(0, (f - 0.6) / 0.4);
        if (f >= 1) this._dropIn();
      }
    }

    // The apple where it is: rolling as it goes, dropping in, or sinking.
    _place(dt) {
      const h = this.holder;
      let y = APPLE_R;
      if (this.state === "drop") {
        const d = this.drop;
        y = APPLE_R * d.tall + d.y;
        const wide = 1 / Math.sqrt(d.tall);
        h.scaling.set(wide, d.tall, wide);
      } else if (this.state === "fall" || this.state === "won") {
        y = APPLE_R - this.sunk;
      }
      const s = Math.hypot(this.vel.x, this.vel.z);
      if (s > 1e-3 && this.state !== "drop") {
        // Rolling without slipping: about the level line across the way
        // it's going, its distance over its radius.
        const axis = new V3(this.vel.z / s, 0, -this.vel.x / s);
        const turn = BABYLON.Quaternion.RotationAxis(axis, (s * dt) / APPLE_R);
        h.rotationQuaternion = turn.multiply(h.rotationQuaternion);
        if (this.state !== "play") this.vel = { x: this.vel.x * 0.9, z: this.vel.z * 0.9 }; // a last turn or two going in
      }
      h.position.set(this.pos.x, y, this.pos.z);
      this.shadow.position.set(this.pos.x, 0.01, this.pos.z);
    }

    // The camera above the box, tipped a little towards it, near enough to
    // fill the screen with it: upright on a portrait screen, turned a
    // quarter on a screen held sideways (so the box's long side runs along
    // the screen's). Room left at the top of a portrait one for Menu and
    // the time.
    _fit() {
      const lv = this.lv;
      const aspect = this.engine.getRenderWidth() / this.engine.getRenderHeight();
      this.turned = aspect > 1 && lv.h > lv.w;
      const across = (this.turned ? lv.h : lv.w) + 1;
      const tall = (this.turned ? lv.w : lv.h) + 1;
      const cssH = this.canvas.getBoundingClientRect().height || 1;
      const used = aspect < 1 ? 1 - HUD_PX / cssH : 0.94; // the share of the screen's height the box may have
      const half = 1.08 * Math.max(tall / (2 * used), across / (2 * aspect)); // the view's half-height, at the box
      const dist = half / Math.tan(FOV / 2);
      const yaw = this.turned ? -Math.PI / 2 : 0;
      const up = new V3(Math.sin(yaw), 0, Math.cos(yaw)); // the screen's up, on the box
      const look = new V3(up.x * Math.cos(PITCH), -Math.sin(PITCH), up.z * Math.cos(PITCH));
      const target = up.scale((1 - used) * half); // the box a little down the screen
      const cam = this.camera;
      cam.position.copyFrom(target.subtract(look.scale(dist)));
      cam.rotation.set(PITCH, yaw, 0);
    }
  }

  window.Maze = Maze;
})();
