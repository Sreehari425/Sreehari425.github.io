// One spring for everything you can grab, push or flip.
//
//   const s = spring({ x: 0 }, ({ x }) => { el.style.translate = `${x}px`; }, { x: [300, 20] });
//   s.to({ x: 100 });    pull it somewhere
//   s.kick({ x: 500 });  hit it, and it comes back
//
// Each value has its own feel: [stiffness, damping, how close counts as there].
// With reduced motion on, everything is simply where it's going.

const spring = (() => {
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const moving = new Set();
    let last = 0;
    let frame = 0;

    function tick(now) {
        const passed = Math.min(0.05, Math.max(0, now - last) / 1000);
        last = now;
        frame = 0;
        for (const s of [...moving]) s.step(passed, now);
        if (moving.size) frame = requestAnimationFrame(tick);
    }

    return (start, draw, feel = {}, rest = () => {}) => {
        const s = {
            at: { ...start },
            goal: { ...start },
            v: Object.fromEntries(Object.keys(start).map((k) => [k, 0])),
            feel: { ...feel },
            until: 0, // keep going at least this long, for a goal that is itself still moving
            wake() {
                moving.add(s);
                if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); }
            },
            to(goal, how) {
                Object.assign(s.goal, goal);
                Object.assign(s.feel, how);
                if (calm.matches) s.end(); else s.wake();
            },
            // Put it there, without travelling
            set(values) {
                Object.assign(s.at, values);
                Object.assign(s.goal, values);
                for (const k of Object.keys(values)) s.v[k] = 0;
                draw(s.at, s.v);
            },
            kick(speeds) {
                if (calm.matches) return;
                for (const [k, v] of Object.entries(speeds)) s.v[k] += v;
                s.wake();
            },
            end() {
                moving.delete(s);
                s.set({ ...s.goal });
                rest(s.at);
            },
            step(passed, now) {
                // Small steps, so it moves the same at 60 and 240 frames a second
                for (let left = passed; left > 0; left -= 1 / 240) {
                    const dt = Math.min(left, 1 / 240);
                    for (const k in s.at) {
                        const [stiff, damp] = s.feel[k] ?? [320, 24];
                        s.v[k] += ((s.goal[k] - s.at[k]) * stiff - s.v[k] * damp) * dt;
                        s.at[k] += s.v[k] * dt;
                    }
                }
                draw(s.at, s.v);
                const there = Object.keys(s.at).every((k) => {
                    const close = s.feel[k]?.[2] ?? 0.05;
                    return Math.abs(s.goal[k] - s.at[k]) < close && Math.abs(s.v[k]) < close * 20;
                });
                if (there && now > s.until && moving.has(s)) s.end();
            },
        };
        return s;
    };
})();

// Pulled past its limit, it gives less and less
const rubber = (by, most) => Math.sign(by) * most * (1 - 1 / (Math.abs(by) * 0.5 / most + 1));
const within = (low, v, high) => Math.min(high, Math.max(low, v));
