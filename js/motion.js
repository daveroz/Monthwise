/*
 * The planner's motion, after the car's lights and its start-up: lines drawn out from the middle, frames traced by a
 * small bright point that leaves the frame's own grey line behind, the figure counting up, pages rising from the
 * bottom, a light opening along the top and gliding along the tab bar, a glint through a switch, a light running
 * once round a round button. All of it with the Web Animations API, so the page's redraws (js/morph.js rewrites
 * attributes) never cut an animation short, and every animation ends where the page already is: nothing is left
 * applied afterwards. With "reduce motion" on, nothing moves and numbers show straight away.
 */
(function (root) {
  const EASE = 'cubic-bezier(.2,.8,.2,1)';
  // an ease-out (quadratic) whose end isn't drawn out: what moves with it looks still only in its last few frames, so
  // a chart and a figure that end together are seen to end together, when they should
  const LAND = 'cubic-bezier(.5,1,.89,1)';
  const land = (t) => 1 - (1 - t) * (1 - t);
  const still = () => root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /*
   * The clock. Motion that answers a tap counts its delays from the tap itself (`at`; the app gives the moment the
   * finger touched), so the time the page takes to redraw, longer on a slow phone, comes out of the motion instead of
   * being added to it: a start-up still ends when it should. Without a tap, motion starts with the first frame it is
   * drawn in, the count-ups too.
   */
  let zero = null;
  /** Runs `fn`, timing all the motion it starts from the moment `t` (performance.now()'s clock, as an event's timeStamp). */
  function at(t, fn) {
    const before = zero;
    zero = isFinite(t) && t > 0 && t <= performance.now() ? t : null;
    try { fn(); } finally { zero = before; }
  }
  function run(el, frames, o) {
    const a = el.animate(frames, o);
    if (zero != null && root.document && document.timeline) a.startTime = zero; // the same clock as performance.now()
    return a;
  }

  /** Plays keyframes on an element after cancelling what it was playing; holds the first frame through any delay. */
  function play(el, frames, o) {
    if (!el || !el.animate || still()) return null;
    for (const a of el.getAnimations ? el.getAnimations() : []) if (!o || !o.pseudoElement || a.effect && a.effect.pseudoElement === o.pseudoElement) a.cancel();
    return run(el, frames, Object.assign({ easing: EASE, fill: 'backwards' }, o));
  }
  const fadeIn = [{ opacity: 0 }, { opacity: 1 }];
  const lightUp = [{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0)' }];

  // ---------------------------------------------------------------- numbers that count up
  const counts = new Set();
  const FRAME = 17; // ms, one frame at 60 Hz
  /** Counts an element's figure up from nothing; it reads its target from data-n each frame, so a redraw midway is fine. */
  function countUp(el, format, delay, duration) {
    if (!el) return;
    for (const c of counts) if (c.el === el) counts.delete(c);
    if (still()) return;
    // from the tap, or else from the first frame, as the animations beside it start
    const c = { el, format, from: zero, delay: delay || 0, t0: null, dur: duration || 1000 };
    counts.add(c);
    el.textContent = format(0);
    tick();
  }
  let ticking = false;
  function tick() {
    if (ticking) return;
    ticking = true;
    let prev = 0;
    requestAnimationFrame(function frame(now) {
      const gap = prev ? Math.max(FRAME, now - prev) : FRAME; // how far off the next frame is likely to be
      prev = now;
      for (const c of counts) {
        const live = c.el.isConnected ? +c.el.dataset.n : NaN;
        if (!isFinite(live)) { counts.delete(c); continue; }
        if (c.t0 == null) c.t0 = (c.from != null ? c.from : now) + c.delay;
        // the last figure is shown on the frame before the end, never on one after it
        const t = now + gap >= c.t0 + c.dur ? 1 : Math.max(0, (now - c.t0) / c.dur), k = land(t);
        c.el.textContent = c.format(live * k);
        if (t >= 1) counts.delete(c);
      }
      if (counts.size) requestAnimationFrame(frame); else ticking = false;
    });
  }

  // ---------------------------------------------------------------- the summary's chart
  /*
   * Its figure counts up, its bar lights up left to right and its category rows fill, one after another. Each starts
   * when its own `CHART` time comes, and all of them land together at SETTLED after the tap: the figure's last count,
   * every part of the bar and every row, whatever their number, so the whole chart is seen to settle at once. The
   * plan's driver display settles at the same moment, so the two pages' start-ups last as long as each other.
   */
  const SETTLED = 1200;
  const CHART = { count: 225, bar: 315, barStep: 70, rows: 390, rowStep: 60 };
  const until = (start, step) => (i) => SETTLED - start - i * step; // the duration that ends piece i at SETTLED
  function chart(root, format) {
    if (!root) return;
    countUp(root.querySelector('.sum-fig .total'), format, CHART.count, SETTLED - CHART.count);
    ignite(root.querySelectorAll('.bar span'), CHART.bar, CHART.barStep, until(CHART.bar, CHART.barStep));
    fill(root.querySelectorAll('.band-track span'), CHART.rows, CHART.rowStep, until(CHART.rows, CHART.rowStep));
  }

  // ---------------------------------------------------------------- the start-up of the driver display
  /*
   * The light appears on the inner sides of the four readouts at once, runs out along their top and bottom edges as
   * the accent lines under the figure draw out with it, and closes on their outer sides; then the words, the
   * readings and the total, which counts up.
   */
  const CLIP = { L: ['inset(0 0 0 100%)', 'inset(0 0 0 0)'], R: ['inset(0 100% 0 0)', 'inset(0 0 0 0)'],
    U: ['inset(100% 0 0 0)', 'inset(0 0 0 0)'], D: ['inset(0 0 100% 0)', 'inset(0 0 0 0)'] };
  const HEAD = { L: 'left', R: 'right', U: 'top', D: 'bottom' };
  const PHASE = [[120, 'ease-in', 0], [350, 'linear', 120], [170, 'ease-out', 470]];

  function boot(hero, format) {
    if (!hero) return;
    const D = 200;
    for (const fe of hero.querySelectorAll('.fe')) {
      const way = fe.dataset.way, [dur, easing, at] = PHASE[+fe.dataset.phase || 0], delay = D + at;
      play(fe, CLIP[way].map((c) => ({ clipPath: c })), { duration: dur, easing, delay });
      const head = fe.querySelector('.fh'), side = HEAD[way];
      if (head && !still()) {
        // the head runs with its edge's easing; its fade keeps its own linear clock: out at once at a corner, where
        // the next edge's head takes over, slowly where the light closes
        play(head, [{ [side]: '100%' }, { [side]: '0%' }], { duration: dur, easing, delay });
        run(head, [{ opacity: 1 }, { opacity: 1, offset: fe.dataset.phase === '2' ? 0.7 : 0.999 }, { opacity: 0 }], { duration: dur, delay, fill: 'backwards' });
      }
    }
    for (const line of hero.querySelectorAll('.hero-unit .line')) play(line, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 350, easing: 'linear', delay: 315 });
    for (const n of hero.querySelectorAll('.ro-name')) play(n, fadeIn, { duration: 320, easing: 'ease', delay: D + 360 });
    for (const v of hero.querySelectorAll('.ro-val')) play(v, lightUp, { duration: 360, easing: 'ease', delay: D + 390 });
    for (const w of hero.querySelectorAll('.hero-lbl, .hero-unit .unit')) play(w, fadeIn, { duration: 300, easing: 'ease', delay: 420 });
    const total = hero.querySelector('.hero-total');
    play(total, lightUp, { duration: 390, easing: 'ease', delay: 495 });
    countUp(total, format, 495, SETTLED - 495); // done as the summary's chart settles
  }

  // ---------------------------------------------------------------- pages
  /** Blocks rise into place one after another. */
  function rise(els, delay) {
    Array.from(els || []).forEach((el, i) => play(el, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 560, delay: (delay || 0) + i * 45 }));
  }
  /** A page rises from the bottom as it fades in, its blocks following one after another. */
  function pageIn(page) {
    if (!page) return;
    play(page, [{ opacity: 0, transform: 'translateY(28px)' }, { opacity: 1, transform: 'none' }], { duration: 520 });
    rise(Array.from(page.children).slice(0, 12), 0);
  }
  /** The light opening along the top from the chosen tab (`origin`, a fraction of the width), and gliding along the
   *  tab bar from the last one. */
  function navigate(sweep, glide, from, to, count, origin) {
    if (sweep) {
      sweep.style.transformOrigin = `${(origin == null ? (to + 0.5) / count : origin) * 100}% 50%`;
      play(sweep, [{ transform: 'scaleX(0)', opacity: 1 }, { transform: 'scaleX(1)', opacity: 1, offset: 0.6 }, { transform: 'scaleX(1)', opacity: 0 }], { duration: 720 });
    }
    if (glide) {
      play(glide, [{ transform: `translateX(${from * 100}%)`, opacity: 0 }, { opacity: 1, offset: 0.15 }, { transform: `translateX(${to * 100}%)`, opacity: 1, offset: 0.7 },
        { transform: `translateX(${to * 100}%)`, opacity: 0 }], { duration: 900, easing: 'ease' });
    }
  }

  // ---------------------------------------------------------------- controls
  /** A glint running through a switch's lit frame. */
  function glint(frame) {
    const g = frame && (frame.querySelector('.glint') || frame);
    play(g, [{ transform: 'translateX(0)', opacity: 1 }, { transform: 'translateX(320%)', opacity: 0 }], { duration: 760 });
  }
  /** A round button dips, and a light runs once round its ring. */
  function ring(btn) {
    if (!btn) return;
    play(btn, [{ transform: 'scale(.88)' }, { transform: 'scale(1)' }], { duration: 300 });
    play(btn, [{ opacity: 1, transform: 'rotate(-90deg)' }, { opacity: 1, offset: 0.75 }, { opacity: 0, transform: 'rotate(270deg)' }],
      { duration: 760, easing: 'ease-out', pseudoElement: '::after' });
  }
  /** A number rolls up into place. */
  function roll(el) { play(el, [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 420 }); }

  // ---------------------------------------------------------------- charts
  // a duration in ms, or for each bar its own: (i) => ms
  const lasting = (duration, i, ms) => typeof duration === 'function' ? duration(i) : duration || ms;
  /** Bars light up one after another, left to right, with a brief bright flash. */
  function ignite(spans, delay, step, duration) {
    Array.from(spans).forEach((s, i) => play(s, [{ transform: 'scaleX(0)', filter: 'brightness(2.6)' }, { transform: 'scaleX(1)', filter: 'brightness(2.2)', offset: 0.55 },
      { transform: 'scaleX(1)', filter: 'brightness(1)' }], { duration: lasting(duration, i, 760), easing: LAND, delay: (delay || 0) + i * (step == null ? 110 : step) }));
  }
  /** Bars fill from the left. */
  function fill(spans, delay, step, duration) {
    Array.from(spans).forEach((s, i) => play(s, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: lasting(duration, i, 820), easing: LAND, delay: (delay || 0) + i * (step == null ? 90 : step) }));
  }

  root.Motion = { at, boot, chart, countUp, pageIn, rise, navigate, glint, ring, roll, ignite, fill, still, SETTLED };
})(typeof window !== 'undefined' ? window : globalThis);
