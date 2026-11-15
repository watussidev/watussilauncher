'use strict';
/**
 * Minecraft skin viewer in plain CSS 3D (no WebGL, no libraries): every body part is a box of 6 divs that crop the
 * skin with background-position. Drag to rotate; arms and legs swing slowly.
 * Skin UVs per box at (u, v) with size w×h×d: top (u+d, v), bottom (u+d+w, v), right (u, v+d), front (u+d, v+d),
 * left (u+d+w, v+d), back (u+2d+w, v+d).
 */
const Skin3D = (() => {
  const K = 8; // screen px per skin pixel

  function face(url, u, v, w, h, transform) {
    const f = document.createElement('div');
    f.className = 's3d-face';
    Object.assign(f.style, {
      width: w * K + 'px', height: h * K + 'px', left: (-w * K) / 2 + 'px', top: (-h * K) / 2 + 'px',
      backgroundImage: `url("${url}")`, backgroundSize: `${64 * K}px ${64 * K}px`,
      backgroundPosition: `${-u * K}px ${-v * K}px`, transform,
    });
    return f;
  }

  /** A box centred on its own origin; {@code grow} > 0 makes the outer (hat/jacket) layer slightly bigger. */
  function box(url, u, v, w, h, d, grow) {
    const b = document.createElement('div');
    b.className = 's3d-node';
    const W = (w * K) / 2, H = (h * K) / 2, D = (d * K) / 2;
    b.append(
      face(url, u + d, v + d, w, h, `translateZ(${D}px)`),
      face(url, u + 2 * d + w, v + d, w, h, `rotateY(180deg) translateZ(${D}px)`),
      face(url, u, v + d, d, h, `rotateY(-90deg) translateZ(${W}px)`),
      face(url, u + d + w, v + d, d, h, `rotateY(90deg) translateZ(${W}px)`),
      face(url, u + d, v, w, d, `rotateX(90deg) translateZ(${H}px)`),
      face(url, u + d + w, v, w, d, `rotateX(-90deg) translateZ(${H}px) scaleY(-1)`),
    );
    if (grow) b.style.transform = `scale3d(${(w + grow) / w}, ${(h + grow) / h}, ${(d + grow) / d})`;
    return b;
  }

  /** Part = base + overlay box, hung from a pivot (x, y) in skin pixels; the box hangs {@code drop} px below it. */
  function part(url, base, over, w, h, d, x, y, drop, grow) {
    const pivot = document.createElement('div');
    pivot.className = 's3d-node';
    pivot.style.transform = `translate3d(${x * K}px, ${y * K}px, 0)`;
    const inner = document.createElement('div');
    inner.className = 's3d-node';
    inner.style.transform = `translateY(${drop * K}px)`;
    inner.append(box(url, base[0], base[1], w, h, d, 0), box(url, over[0], over[1], w, h, d, grow));
    pivot.append(inner);
    pivot.dataset.base = pivot.style.transform;
    return pivot;
  }

  /** Mounts a viewer in {@code host}; returns a function that removes it. */
  function mount(host, url, slim) {
    host.replaceChildren();
    const a = slim ? 3 : 4;
    const scene = document.createElement('div');
    scene.className = 's3d-scene s3d-node';
    // y = 0 at the hips; the model is 32 px tall (-16 … 16).
    const head = part(url, [0, 0], [32, 0], 8, 8, 8, 0, -12, -4, 1);
    const body = part(url, [16, 16], [16, 32], 8, 12, 4, 0, -12, 6, 0.5);
    const rArm = part(url, [40, 16], [40, 32], a, 12, 4, -(4 + a / 2), -12, 6, 0.5);
    const lArm = part(url, [32, 48], [48, 48], a, 12, 4, 4 + a / 2, -12, 6, 0.5);
    const rLeg = part(url, [0, 16], [0, 32], 4, 12, 4, -2, 0, 6, 0.5);
    const lLeg = part(url, [16, 48], [0, 48], 4, 12, 4, 2, 0, 6, 0.5);
    // body hangs from the neck like the limbs; head sits on top of it
    head.style.transform = head.dataset.base = 'translate3d(0px, ' + (-12 * K) + 'px, 0)';
    scene.append(body, head, rArm, lArm, rLeg, lLeg);
    host.append(scene);

    let ry = -25, rx = -8, drag = null, last = performance.now(), idle = 0, raf = 0;
    host.onpointerdown = (e) => { drag = { x: e.clientX, y: e.clientY, ry, rx }; host.setPointerCapture(e.pointerId); host.classList.add('grabbing'); };
    host.onpointermove = (e) => {
      if (!drag) return;
      ry = drag.ry + (e.clientX - drag.x) * 0.6;
      rx = Math.max(-60, Math.min(60, drag.rx - (e.clientY - drag.y) * 0.4));
    };
    host.onpointerup = host.onpointercancel = () => { drag = null; idle = 0; host.classList.remove('grabbing'); };

    const swing = (el, deg) => (el.style.transform = `${el.dataset.base} rotateX(${deg}deg)`);
    function frame(now) {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (!drag) { idle += dt; if (idle > 2) ry += dt * 20; } // slow turntable after 2 s without touching
      const t = now / 1000, s = Math.sin(t * 2.2) * 18;
      swing(rArm, s); swing(lArm, -s); swing(rLeg, -s); swing(lLeg, s);
      head.style.transform = `${head.dataset.base} rotateY(${Math.sin(t * 0.7) * 12}deg)`;
      scene.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); host.replaceChildren(); };
  }

  return { mount };
})();
