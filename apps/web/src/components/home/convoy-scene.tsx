'use client';
import { useEffect, useRef, useState } from 'react';

/**
 * The hero graphic: a company drawn as a convoy. A formation of lights travels a winding route past five gates
 * (join, attendance, leave, payroll, hiring). Moving the pointer tilts the view; scrolling speeds the convoy up.
 *
 * Decorative only (aria-hidden): everything it says is also said in the page's text. three.js is loaded on demand,
 * the loop stops when the hero is off screen or the tab is hidden, and with "reduce motion" one still frame is drawn.
 * If WebGL is missing the CSS backdrop underneath simply stays.
 */
export function ConvoyScene() {
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    let cleanup = () => {};

    void import('three').then((THREE) => {
      if (disposed) return;
      let renderer: import('three').WebGLRenderer;
      try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' }); } catch { return; }
      const still = window.matchMedia('(prefers-reduced-motion: reduce)');
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      renderer.setClearColor(0x000000, 0);
      el.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(38, 2, 0.1, 80);

      // ---- the route: a smooth road that winds across the view, entering and leaving off screen ----
      const route = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-17, 0, -5), new THREE.Vector3(-10, 0, -1.2), new THREE.Vector3(-4.5, 0, -4.2), new THREE.Vector3(0.5, 0, -0.6),
        new THREE.Vector3(5.5, 0, -3.6), new THREE.Vector3(10.5, 0, -0.4), new THREE.Vector3(17, 0, -3.4),
      ], false, 'catmullrom', 0.5);
      const roadMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.2, depthWrite: false });
      const road = new THREE.Mesh(new THREE.TubeGeometry(route, 240, 0.62, 6, false), roadMat);
      road.scale.y = 0.02; scene.add(road);
      const lineMat = new THREE.LineDashedMaterial({ dashSize: 0.34, gapSize: 0.3, transparent: true, opacity: 0.75 });
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(route.getPoints(320)), lineMat);
      line.computeLineDistances(); line.position.y = 0.02; scene.add(line);

      // ---- five gates along the way ----
      const GATES = [0.2, 0.34, 0.5, 0.66, 0.8];
      const gateMat = GATES.map(() => new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5 }));
      const gateGeo = new THREE.TorusGeometry(1.05, 0.035, 8, 56, Math.PI);
      const gates = GATES.map((t, i) => {
        const g = new THREE.Mesh(gateGeo, gateMat[i]);
        const p = route.getPointAt(t); const dir = route.getTangentAt(t);
        g.position.copy(p); g.rotation.y = Math.atan2(dir.x, dir.z);
        scene.add(g); return g;
      });

      // ---- the convoy: a leader and rows behind it, each unit a small light ----
      // Two teams half a lap apart, so there is always one in view.
      const ROWS = 9; const LAP = 1.2; const START = -0.04; const TEAMS = [0, LAP / 2];
      const units: Array<{ lag: number; side: number; phase: number; team: number; lead: boolean }> = [];
      for (const team of TEAMS) for (let r = 0; r < ROWS; r++) { const n = r === 0 ? 1 : r < 3 ? 2 : 3; for (let c = 0; c < n; c++) units.push({ lag: r * 0.015, side: (c - (n - 1) / 2) * 0.56, phase: r * 0.7 + c * 1.9 + team, team, lead: r === 0 }); }
      const headOf = (head: number, team: number) => START + ((((head - START + team) % LAP) + LAP) % LAP);
      const unitMat = new THREE.MeshBasicMaterial();
      const convoy = new THREE.InstancedMesh(new THREE.SphereGeometry(0.17, 20, 16), unitMat, units.length);
      const haloMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.14, depthWrite: false });
      const halo = new THREE.InstancedMesh(new THREE.SphereGeometry(0.36, 14, 12), haloMat, units.length);
      scene.add(halo, convoy);

      // ---- dust in the air, for depth ----
      const DUST = 260; const dustPos = new Float32Array(DUST * 3);
      for (let i = 0; i < DUST; i++) { dustPos[i * 3] = (Math.random() - 0.5) * 34; dustPos[i * 3 + 1] = Math.random() * 5.5 + 0.2; dustPos[i * 3 + 2] = (Math.random() - 0.5) * 16 - 3; }
      const dustGeo = new THREE.BufferGeometry(); dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
      const dustMat = new THREE.PointsMaterial({ size: 0.045, transparent: true, opacity: 0.55, depthWrite: false });
      const dust = new THREE.Points(dustGeo, dustMat); scene.add(dust);

      // ---- colours follow the site's theme ----
      const brand = new THREE.Color(); const brand2 = new THREE.Color(); const ok = new THREE.Color(); const mix = new THREE.Color();
      const paint = () => {
        const css = getComputedStyle(document.documentElement); const v = (n: string, d: string) => css.getPropertyValue(n).trim() || d;
        brand.set(v('--brand', '#4a43e0')); brand2.set(v('--brand-2', '#7a3ff0')); ok.set(v('--ok', '#0b7548'));
        roadMat.color.copy(brand); lineMat.color.copy(brand); haloMat.color.copy(brand2); dustMat.color.copy(brand2);
        const per = units.length / TEAMS.length;
        units.forEach((u, i) => { mix.copy(brand).lerp(brand2, (i % per) / (per - 1)); if (u.lead) mix.copy(ok); convoy.setColorAt(i, mix); });
        if (convoy.instanceColor) convoy.instanceColor.needsUpdate = true;
      };
      paint();
      const themeWatch = new MutationObserver(paint); themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      const scheme = window.matchMedia('(prefers-color-scheme: dark)'); scheme.addEventListener('change', paint);

      // ---- sizing: narrow screens look from further back so the whole formation still fits ----
      let narrow = false;
      const resize = () => {
        const w = el.clientWidth || 1; const h = el.clientHeight || 1;
        renderer.setSize(w, h, false); camera.aspect = w / h; narrow = w < 760;
        camera.fov = narrow ? 52 : 38; camera.updateProjectionMatrix();
      };
      resize(); const sizer = new ResizeObserver(resize); sizer.observe(el);

      // ---- pointer and scroll ----
      const pointer = { x: 0, y: 0 }; const eased = { x: 0, y: 0 };
      const onMove = (e: PointerEvent) => { const r = el.getBoundingClientRect(); pointer.x = ((e.clientX - r.left) / r.width - 0.5) * 2; pointer.y = ((e.clientY - r.top) / r.height - 0.5) * 2; };
      window.addEventListener('pointermove', onMove, { passive: true });
      let lastScroll = window.scrollY; let boost = 0;
      const onScroll = () => { boost = Math.min(3.2, boost + Math.abs(window.scrollY - lastScroll) * 0.012); lastScroll = window.scrollY; };
      window.addEventListener('scroll', onScroll, { passive: true });

      const m = new THREE.Matrix4(); const pos = new THREE.Vector3(); const tan = new THREE.Vector3(); const nrm = new THREE.Vector3(); const sc = new THREE.Vector3(); const q = new THREE.Quaternion();
      let head = 0.3; let raf = 0; let last = performance.now(); let onScreen = true;

      const frame = (now: number) => {
        const dt = Math.min(0.05, (now - last) / 1000); last = now; const time = now / 1000;
        head += dt * 0.034 * (1 + boost); boost *= 0.94;

        units.forEach((u, i) => {
          const t = headOf(head, u.team) - u.lag; const tt = Math.min(0.999, Math.max(0.001, t));
          route.getPointAt(tt, pos); route.getTangentAt(tt, tan); nrm.set(-tan.z, 0, tan.x);
          pos.addScaledVector(nrm, u.side); pos.y = 0.2 + Math.sin(time * 2.4 + u.phase) * 0.045;
          const edge = Math.min(1, Math.max(0, Math.min(t - 0.02, 0.98 - t) * 12));   // shrink to nothing at both ends
          const s = edge * (u.lead ? 1.45 : 1);
          m.compose(pos, q, sc.setScalar(s)); convoy.setMatrixAt(i, m);
          m.compose(pos, q, sc.setScalar(s * (1 + Math.sin(time * 3 + u.phase) * 0.12))); halo.setMatrixAt(i, m);
        });
        convoy.instanceMatrix.needsUpdate = true; halo.instanceMatrix.needsUpdate = true;

        // A gate lights up as the convoy passes through it.
        GATES.forEach((t, i) => {
          const near = Math.max(...TEAMS.map((team) => Math.max(0, 1 - Math.abs(headOf(head, team) - 0.05 - t) * 9)));
          gateMat[i]!.color.copy(brand).lerp(ok, near); gateMat[i]!.opacity = 0.32 + near * 0.6; gates[i]!.scale.setScalar(1 + near * 0.16);
        });

        dust.rotation.y = Math.sin(time * 0.05) * 0.06; dust.position.y = Math.sin(time * 0.3) * 0.12;
        eased.x += (pointer.x - eased.x) * 0.045; eased.y += (pointer.y - eased.y) * 0.045;
        const back = narrow ? 14.5 : 10.4;
        camera.position.set((narrow ? 0 : -2.6) + eased.x * 1.5, 4.5 - eased.y * 0.7 + Math.min(1.6, window.scrollY * 0.0022), back);
        camera.lookAt((narrow ? 0 : -2.6) + eased.x * 0.5, narrow ? 1.6 : 0.5, -2.2);
        renderer.render(scene, camera);
        if (!still.matches && onScreen && !document.hidden) raf = requestAnimationFrame(frame);
        else raf = 0;
      };
      const wake = () => { if (!raf && onScreen && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } };
      const seen = new IntersectionObserver(([e]) => { onScreen = !!e?.isIntersecting; wake(); }, { rootMargin: '80px' });
      seen.observe(el);
      document.addEventListener('visibilitychange', wake); still.addEventListener('change', wake);
      head = 0.62; frame(performance.now()); setReady(true);

      cleanup = () => {
        cancelAnimationFrame(raf); seen.disconnect(); sizer.disconnect(); themeWatch.disconnect();
        scheme.removeEventListener('change', paint); still.removeEventListener('change', wake); document.removeEventListener('visibilitychange', wake);
        window.removeEventListener('pointermove', onMove); window.removeEventListener('scroll', onScroll);
        scene.traverse((o) => { const g = (o as { geometry?: { dispose(): void } }).geometry; if (g) g.dispose(); });
        [roadMat, lineMat, unitMat, haloMat, dustMat, ...gateMat].forEach((x) => x.dispose());
        renderer.dispose(); renderer.domElement.remove();
      };
    }).catch(() => { /* no WebGL or the chunk failed to load: the CSS backdrop stays */ });

    return () => { disposed = true; cleanup(); };
  }, []);

  return <div ref={host} className={`cv-scene ${ready ? 'on' : ''}`} aria-hidden="true" />;
}
