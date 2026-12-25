// The bar on a phone: every open window, side by side under your thumb.
//
// Behind the one you're in is a shape, and every window has its own. Tap a window and the shape
// rolls over to it. Or press and slide: it follows your thumb and says what it's over, and letting
// go opens that. Slide up and away to change your mind.

const dock = (el, open, drawIcon) => {
    const SIZE = 44;   // same as .dock-shape in style.css
    const START = 8;   // how far a thumb moves before it's sliding
    const HOLD = 320;  // or how long it stays
    const AWAY = 80;   // this far above the bar means never mind
    const SHAPES = {
        home: 'cookie9', projects: 'pentagon', saeos: 'gem', history: 'sunny',
        credits: 'verySunny', presenceforge: 'arch', q6w: 'slanted', 'ping-pong': 'circle',
    };
    const make = (tag, name) => Object.assign(document.createElement(tag), { className: name });
    const shape = make('i', 'dock-shape');
    const label = make('b', 'dock-label');
    shape.setAttribute('aria-hidden', 'true');
    label.setAttribute('aria-hidden', 'true'); // each button already has its name
    label.hidden = true;
    el.append(shape, label);

    const buttons = new Map();
    let ids = [];
    let current = null;
    let placed = false;
    let hold = null;   // a finger that's down: { pointer, x, y, timer, sliding, over }
    let slid = false;  // the click that ends a slide isn't a tap

    const ball = spring({ x: 0, y: 0, size: 1, turn: 0 }, ({ x, y, size, turn }, v) => {
        // It stretches the way it's going
        const wide = 1 + Math.min(0.22, Math.abs(v?.x ?? 0) / 5000);
        shape.style.transform = `translate(${x - SIZE / 2}px, ${y}px) scale(${size * wide}, ${size / wide}) rotate(${turn}deg)`;
        if (label.hidden) return;
        // Over the thumb, but never off the screen
        const box = el.getBoundingClientRect();
        const half = label.offsetWidth / 2;
        const mid = Math.max(half + 8, Math.min(innerWidth - half - 8, box.left + x));
        label.style.transform = `translateX(${mid - box.left - half}px)`;
    }, { x: [330, 25], y: [380, 22], size: [380, 20, 0.002], turn: [120, 19, 0.5] });

    const middle = (id) => { const b = buttons.get(id); return b.offsetLeft + b.offsetWidth / 2; };
    const wear = (id) => { shape.style.clipPath = shapes.clip(SHAPES[id] ?? 'cookie4', 0.86); };

    // Put the shape behind the window you're in
    function settle(roll = false) {
        const b = buttons.get(current);
        shape.hidden = !b;
        if (!b || !b.offsetWidth) { placed = false; return; }
        wear(current);
        const x = middle(current);
        const size = Math.max(0.68, Math.min(1, (b.offsetWidth + 10) / SIZE)); // smaller when it's crowded
        if (!placed) { placed = true; ball.set({ x, y: 0, size, turn: 0 }); return; }
        const way = Math.sign(Math.round(x - ball.at.x));
        ball.to({ x, y: 0, size, turn: ball.goal.turn + (roll ? way * 360 : 0) });
    }

    function draw(wins, id) {
        const now = wins.map((w) => w.id);
        for (const [old, b] of buttons) if (!now.includes(old)) { b.remove(); buttons.delete(old); }
        for (const { id: win, name, icon } of wins) {
            let b = buttons.get(win);
            if (!b) {
                b = make('button', '');
                b.type = 'button';
                b.append(drawIcon(icon));
                b.addEventListener('click', (e) => { if (!slid || !e.detail) open(win); });
                buttons.set(win, b);
                if (placed && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
                    b.animate({ scale: [0, 1] }, { duration: 380, easing: 'cubic-bezier(.3, 1.5, .5, 1)' });
                }
            }
            b.title = name;
            b.setAttribute('aria-label', name);
            b.setAttribute('aria-current', String(win === id));
        }
        // Moving a button would take the keyboard away from it, so only when the order changed
        if (now.join() !== ids.join()) label.before(...now.map((win) => buttons.get(win)));
        ids = now;
        const moved = id !== current;
        current = id;
        if (!hold?.sliding) settle(moved);
    }

    // ---- sliding ----

    function over(id) {
        if (hold.over === id) return;
        const first = hold.over === undefined;
        hold.over = id;
        for (const [win, b] of buttons) b.classList.toggle('over', win === id);
        label.hidden = !id;
        if (!id) { settle(); return; }
        label.textContent = buttons.get(id).title;
        wear(id);
        if (!first) navigator.vibrate?.(6); // a tick for each window you pass
    }
    function slide(x, y) {
        const box = el.getBoundingClientRect();
        if (y < box.top - AWAY) { over(null); return; }
        const at = x - box.left;
        const near = ids.reduce((a, b) => (Math.abs(middle(b) - at) < Math.abs(middle(a) - at) ? b : a));
        over(near);
        ball.to({ x: Math.max(middle(ids[0]), Math.min(middle(ids.at(-1)), at)), y: -10, size: 1.2 }, { x: [900, 50] });
    }
    function begin() {
        if (!ids.length) return;
        clearTimeout(hold.timer);
        hold.sliding = slid = true;
        el.setPointerCapture(hold.pointer);
        el.classList.add('sliding');
        slide(hold.x, hold.y);
    }
    function finish(go) {
        if (!hold) return;
        const { sliding, over: id, timer } = hold;
        clearTimeout(timer);
        hold = null;
        if (!sliding) return;
        el.classList.remove('sliding');
        label.hidden = true;
        for (const b of buttons.values()) b.classList.remove('over');
        ball.to({}, { x: [330, 25] });
        if (go && id && id !== current && buttons.has(id)) open(id); else settle();
    }
    el.addEventListener('pointerdown', (e) => {
        if (hold || e.button) return;
        slid = false;
        hold = { pointer: e.pointerId, x: e.clientX, y: e.clientY, timer: setTimeout(begin, HOLD) };
    });
    el.addEventListener('pointermove', (e) => {
        if (e.pointerId !== hold?.pointer) return;
        const far = Math.abs(e.clientX - hold.x);
        Object.assign(hold, hold.sliding || far > START ? { x: e.clientX, y: e.clientY } : {});
        if (hold.sliding) slide(e.clientX, e.clientY); else if (far > START) begin();
    });
    addEventListener('pointerup', (e) => { if (e.pointerId === hold?.pointer) finish(true); });
    addEventListener('pointercancel', (e) => { if (e.pointerId === hold?.pointer) finish(false); });
    // Holding is how you look around here, so no menu
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });

    // Turning the phone moves everything at once
    new ResizeObserver(() => { placed = false; settle(); }).observe(el);

    return { draw };
};
