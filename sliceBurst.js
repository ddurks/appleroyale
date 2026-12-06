// The apple slice burst: a knocked-out apple flies apart in slices.
(function () {
  // Speeds tuned to match an old physics version, where the overlapping
  // pieces shoved each other at the start: they share one upward speed and
  // lose some of their push.
  const HAND_UP = 0.88; // of the upward impulse, shared by the whole burst
  const HAND_UP_SPREAD = 0.8; // ± per piece (m/s)
  const HAND_OUT = 0.72; // of each piece's sideways impulse
  const HAND_SPIN_MIN = 0.3; // rad/s; most pieces barely turn, a few tumble
  const HAND_SPIN_MORE = 4.4;
  const HAND_SPIN_DAMPING = 0.15; // per second
  // How a burst goes, unless told otherwise: an apple knocked out of a
  // party game (the other games give their own).
  const BURST = { lifetimeMs: 1800, radialMin: 0.6, radialMax: 1.6, upMin: 3.5, upMax: 5.5, gravity: -26, mass: 0.18, planarJitter: 0.35 };

  class AppleSliceBurstEffect {
    constructor(scene, options = {}) {
      this.scene = scene;
      this.assetRoot = options.assetRoot || "./assets/";
      this.fileName = options.fileName || "appleslices.glb";

      this.templateRoot = null;
      this._loadPromise = null;
      this._failed = false; // (the model wouldn't load: not tried again)
    }

    async preload() {
      if (this.templateRoot || this._failed) return this.templateRoot;
      if (this._loadPromise) return this._loadPromise;

      this._loadPromise = BABYLON.SceneLoader.ImportMeshAsync(
        "",
        this.assetRoot,
        this.fileName,
        this.scene,
      )
        .then((res) => {
          this.templateRoot = res.meshes[0] || null;
          if (!this.templateRoot) return null;

          this.templateRoot.setEnabled(false);
          this.templateRoot.isVisible = false;

          return this.templateRoot;
        })
        .catch((err) => {
          console.warn("Could not load appleslices.glb", err);
          this._failed = true;
          return null;
        })
        .finally(() => {
          this._loadPromise = null;
        });

      return this._loadPromise;
    }

    _selectBurstMeshes(burstRoot) {
      const allRenderableMeshes = burstRoot
        .getChildMeshes(false)
        .filter(
          (m) =>
            typeof m.getTotalVertices === "function" &&
            m.getTotalVertices() > 0,
        );

      const hasPrimitiveSuffix = allRenderableMeshes.some((m) =>
        /_primitive\d+$/i.test(m.name),
      );

      let burstMeshes = allRenderableMeshes;
      if (hasPrimitiveSuffix) {
        burstMeshes = allRenderableMeshes.filter((m) =>
          /_primitive0$/i.test(m.name),
        );

        for (const shell of burstMeshes) {
          const gutsName = shell.name.replace(/_primitive0$/i, "_primitive1");
          const guts = allRenderableMeshes.find((m) => m.name === gutsName);
          if (guts && guts.parent !== shell) {
            guts.setParent(shell);
          }
        }
      }

      return burstMeshes;
    }

    // Knock the apple apart at `center`: each piece flies on its own arc and
    // tumbles; nothing collides.
    burst(options = {}) {
      options = { ...BURST, ...options };
      if (!this.templateRoot) {
        void this.preload();
        return null;
      }

      const center = (options.center || BABYLON.Vector3.Zero()).clone();
      const burstRoot = this.templateRoot.clone("appleSlicesBurst", null);
      if (!burstRoot) return null;

      burstRoot.setEnabled(true);
      burstRoot.isVisible = true;
      burstRoot.position.copyFrom(center);
      // The skin in the apple's colour (common.js).
      if (options.colour) {
        for (const m of burstRoot.getChildMeshes(false)) {
          if (m.material && /applered/.test(m.material.name)) m.material = appleSkin(m.material, options.colour);
        }
      }
      const meshes = this._selectBurstMeshes(burstRoot);

      const { lifetimeMs, completeBelowY, mass, gravity, planarJitter } = options;
      const lerp = BABYLON.Scalar.Lerp;
      const planarDir = options.planarDir || null;
      const up = (lerp(options.upMin, options.upMax, Math.random()) / mass) * HAND_UP;

      const pieces = meshes.map((mesh) => {
        mesh.isVisible = true;
        mesh.setEnabled(true);
        const p = mesh.getAbsolutePosition();
        let outward;
        if (planarDir && planarDir.lengthSquared() > 0.0001) {
          outward = planarDir.clone();
          outward.y = 0;
          outward.x += (Math.random() - 0.5) * planarJitter;
          outward.z += (Math.random() - 0.5) * planarJitter;
        } else {
          outward = p.subtract(center);
          outward.y = 0;
        }
        if (outward.lengthSquared() < 0.0001) outward.set(Math.random() - 0.5, 0, Math.random() - 0.5);
        const out = (lerp(options.radialMin, options.radialMax, Math.random()) / mass) * HAND_OUT;
        const vel = outward.normalize().scale(out);
        vel.y = up + (Math.random() - 0.5) * 2 * HAND_UP_SPREAD;
        const axis = new BABYLON.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        const r = Math.random();
        mesh.setParent(null); // moves in world space from here
        return { mesh, vel, axis, spin: HAND_SPIN_MIN + HAND_SPIN_MORE * r * r };
      });

      let finished = false;
      let observer = null;
      let onSceneDispose = null;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(cleanupTimer);
        this.scene.onDisposeObservable.remove(onSceneDispose);
        this.scene.onBeforeRenderObservable.remove(observer);
        for (const piece of pieces) piece.mesh.dispose();
        burstRoot.dispose();
      };
      observer = this.scene.onBeforeRenderObservable.add(() => {
        const dt = Math.min(this.scene.getEngine().getDeltaTime() / 1000, 0.05);
        let allBelow = typeof completeBelowY === "number";
        for (const piece of pieces) {
          piece.vel.y += gravity * dt;
          piece.vel.scaleAndAddToRef(dt, piece.mesh.position); // (its velocity's dt added on, nothing made new)
          piece.mesh.rotate(piece.axis, piece.spin * dt, BABYLON.Space.WORLD);
          piece.spin *= 1 - HAND_SPIN_DAMPING * dt;
          if (piece.mesh.position.y >= completeBelowY) allBelow = false;
        }
        if (allBelow) finish();
      });
      const cleanupTimer = setTimeout(finish, lifetimeMs);
      onSceneDispose = this.scene.onDisposeObservable.addOnce(finish);

      return { root: burstRoot, dispose: finish };
    }
  }

  window.AppleSliceBurstEffect = AppleSliceBurstEffect;
})();
