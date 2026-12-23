// Every workspace at once. They all lie on one big surface, and a camera pulls back from the one
// you're on until it sees them all. Nothing here is a picture: the windows are the real ones.
//
// wm.js decides what is where. This only shows it, and says what was picked or dragged.

function overview(host) {
    const TOP = 40;        // the strip behind the bar isn't part of a card
    const GAP = 34, LABEL = 34;
    const CAM = { s: [210, 28, 0.0004], x: [210, 28, 0.4], y: [210, 28, 0.4] };
    const SHIFT = { x: [240, 24, 0.3], y: [240, 24, 0.3], sx: [240, 25, 0.002], sy: [240, 25, 0.002] };
    const stage = document.createElement('div');
    stage.className = 'overview';
    stage.setAttribute('role', 'group');
    stage.setAttribute('aria-label', 'All workspaces');
    let now = null;        // { cells, k, things, leaving, from, was }

    // ---- where things are ----

    // A thing is a card or a window: its place on its own workspace, and how far it is from there
    const cam = spring({ s: 1, x: 0, y: 0 }, () => {
        if (!now) return;
        const back = within(0, (1 - cam.at.s) / (1 - now.k), 1);
        stage.style.setProperty('--back', back);
        now.things.forEach(draw);
    }, CAM, () => { if (now?.leaving) finish(); });

    function base({ n, r }) {
        const { s, x, y } = cam.at;
        const c = now.cells[n];
        return { x: c.x / now.k * s + x + r.x * s, y: c.y / now.k * s + y + r.y * s, w: r.w * s, h: r.h * s };
    }
    function boxOf(t) {
        const b = base(t), o = t.off.at;
        return { x: b.x + o.x, y: b.y + o.y, w: b.w * o.sx, h: b.h * o.sy };
    }
    function draw(t) {
        if (!now) return;
        const b = boxOf(t);
        t.el.style.translate = `${b.x - t.r.x}px ${b.y - t.r.y}px`;
        t.el.style.scale = `${b.w / t.r.w} ${b.h / t.r.h}`;
    }
    function thing(key, el, n, r) {
        let t = now.things.get(key);
        if (!t) {
            t = { key, el };
            t.off = spring({ x: 0, y: 0, sx: 1, sy: 1 }, () => draw(t), SHIFT);
            now.things.set(key, t);
        }
        return Object.assign(t, { n, r });
    }

    // The grid that lets the cards be biggest
    function arrange() {
        const list = host.shown();
        const W = innerWidth, H = innerHeight, top = host.box().y + 6;
        let best = { k: 0 };
        for (let cols = 1; cols <= list.length; cols++) {
            const rows = Math.ceil(list.length / cols);
            const k = Math.min((W - 80 - GAP * (cols - 1)) / cols / W, (H - top - LABEL * rows - 14 * (rows - 1) - 10) / rows / (H - TOP), 0.7);
            if (k > best.k) best = { k, cols, rows };
        }
        const { k, cols, rows } = best;
        const w = W * k, h = (H - TOP) * k, line = h + LABEL + 14;
        const y0 = top + (H - top - line * rows + 14) / 2;
        now.k = k;
        stage.style.setProperty('--k', k);
        now.cells = Object.fromEntries(list.map((n, i) => {
            const row = Math.floor(i / cols);
            const across = Math.min(cols, list.length - row * cols);
            const x0 = (W - across * w - (across - 1) * GAP) / 2;
            return [n, { x: x0 + (i % cols) * (w + GAP), y: y0 + row * line - TOP * k }];
        }));
    }

    function card(n) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'card-space';
        b.dataset.space = n;
        const pic = document.createElement('i');
        pic.style.backgroundImage = document.querySelector('.wallpaper').lastElementChild.style.backgroundImage;
        b.append(pic, document.createElement('b'), document.createElement('span'));
        b.addEventListener('focus', () => mark(n));
        b.addEventListener('click', (e) => { if (!e.detail && still()) host.go(n); }); // the mouse is handled below
        stage.append(b);
        return b;
    }

    // Put everything where it belongs now. Whatever that moves glides there from where it was
    function layout() {
        const seen = new Map(now.was);
        for (const [key, t] of now.things) seen.set(key, boxOf(t));
        now.was = null;
        if (!now.leaving) arrange();

        const box = host.box();
        const kept = new Set();
        for (const n of Object.keys(now.cells).map(Number)) {
            const key = `space ${n}`;
            const t = thing(key, now.things.get(key)?.el ?? card(n), n, { x: 0, y: 0, w: innerWidth, h: innerHeight });
            const names = host.names(n);
            t.el.lastChild.textContent = names.length ? `${n}  ${names.join(', ')}` : `${n}  empty`;
            t.el.setAttribute('aria-label', `Workspace ${n}: ${names.join(', ') || 'empty'}`);
            kept.add(key);
            for (const [id, r] of Object.entries(host.rects(n))) {
                const el = host.wins[id];
                host.put(el, r);
                el.hidden = false;
                el.inert = !(now.leaving && n === host.current());
                thing(id, el, n, { ...r, x: r.x + box.x, y: r.y + box.y });
                kept.add(id);
            }
        }
        for (const [key, t] of now.things) {
            if (kept.has(key)) continue;
            now.things.delete(key);
            if (t.el.parentNode === stage) t.el.remove(); else reset(t.el);
        }
        for (const [id, el] of Object.entries(host.wins)) if (!kept.has(id)) el.hidden = true;

        if (!now.leaving) cam.to({ s: now.k, x: 0, y: 0 });
        for (const [key, t] of now.things) {
            const was = seen.get(key);
            if (!was || t.held) { draw(t); continue; }
            const b = base(t);
            if (Math.abs(was.x - b.x) + Math.abs(was.y - b.y) + Math.abs(was.w - b.w) + Math.abs(was.h - b.h) < 0.5) { draw(t); continue; }
            Object.assign(t.off.at, { x: was.x - b.x, y: was.y - b.y, sx: was.w / b.w, sy: was.h / b.h });
            draw(t);
            t.off.to({ x: 0, y: 0, sx: 1, sy: 1 }, SHIFT);
        }
    }

    // ---- in and out ----

    const still = () => Boolean(now) && !now.leaving;

    function open() {
        if (still()) return;
        if (now) { // on the way in: turn round
            now.leaving = false;
            stage.classList.remove('leaving');
        } else {
            const was = new Map();
            for (const [id, el] of Object.entries(host.wins)) if (!el.hidden) { const r = el.getBoundingClientRect(); was.set(id, { x: r.x, y: r.y, w: r.width, h: r.height }); }
            now = { things: new Map(), leaving: false, was };
            stage.replaceChildren();
            stage.classList.remove('leaving');
            host.desk.prepend(stage);
            document.body.classList.add('viewing');
            arrange();
            const c = now.cells[host.current()];
            cam.set({ s: 1, x: -c.x / now.k, y: -c.y / now.k });
        }
        now.from = host.current();
        host.render();
        focus();
    }

    // Down into one of them. False if it isn't here
    function leave(n) {
        if (!now?.cells[n]) return false;
        now.leaving = true;
        stage.classList.add('leaving');
        drop?.();
        mark(n);
        host.render();
        const c = now.cells[n];
        cam.to({ s: 1, x: -c.x / now.k, y: -c.y / now.k });
        return true;
    }

    const reset = (el) => { el.inert = false; for (const p of ['translate', 'scale']) el.style[p] = ''; };
    function finish() {
        if (!now) return;
        drop?.();
        const { things } = now;
        now = null;
        cam.set({ s: 1, x: 0, y: 0 });
        for (const t of things.values()) { t.off.set({ x: 0, y: 0, sx: 1, sy: 1 }); reset(t.el); }
        stage.remove();
        host.render();
        void host.desk.offsetWidth; // or they'd all glide to where they already are
        document.body.classList.remove('viewing');
    }

    // ---- picking ----

    const cards = () => [...stage.querySelectorAll('.card-space')];
    let marked = 0;
    function mark(n) {
        marked = n;
        for (const b of cards()) b.classList.toggle('picked', Number(b.dataset.space) === n);
    }
    function focus(n = host.current()) {
        mark(Number(n));
        stage.querySelector(`[data-space="${n}"]`)?.focus({ preventScroll: true });
    }
    function step(dir) {
        const at = now.cells[marked];
        const [dx, dy] = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[dir];
        const next = Object.entries(now.cells)
            .map(([n, c]) => ({ n, along: (c.x - at.x) * dx + (c.y - at.y) * dy, off: Math.abs((c.x - at.x) * dy) + Math.abs((c.y - at.y) * dx) }))
            .filter((c) => c.along > 1 && c.along >= c.off * 0.4)
            .sort((a, b) => a.along + 2 * a.off - b.along - 2 * b.off)[0];
        if (next) focus(next.n);
    }

    // ---- the mouse ----

    const inside = (b, x, y) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
    const windowAt = (x, y, not) => [...now.things.values()].find((t) => t.el.parentNode !== stage && t !== not && inside(boxOf(t), x, y));
    const spaceAt = (x, y) => [...now.things.values()].find((t) => {
        if (t.el.parentNode !== stage) return false;
        const b = boxOf(t);
        return inside({ ...b, y: b.y + TOP * now.k, h: b.h - TOP * now.k + LABEL }, x, y);
    })?.n;

    let near = null;
    const light = (t) => {
        if (near === t) return;
        near?.el.classList.remove('near');
        t?.el.classList.add('near');
        near = t ?? null;
    };
    let drop = null; // lets go of what is being dragged
    stage.addEventListener('pointermove', (e) => {
        if (!still() || drop) return;
        light(windowAt(e.clientX, e.clientY));
        stage.style.cursor = near ? 'grab' : '';
        const n = spaceAt(e.clientX, e.clientY);
        if (n && n !== marked && e.pointerType === 'mouse') focus(n);
    });
    stage.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });
    stage.addEventListener('pointerdown', (e) => {
        if (!still() || drop || e.button) return;
        e.preventDefault();
        const t = windowAt(e.clientX, e.clientY);
        const box = t && boxOf(t);
        // Where in the window you have hold of it
        const fx = t && (e.clientX - box.x) / box.w, fy = t && (e.clientY - box.y) / box.h;
        let over = null, onto = 0;
        const aim = (win, n) => {
            if (over !== win) { over?.el.classList.remove('drop'); win?.el.classList.add('drop'); over = win; }
            if (onto !== n) { for (const b of cards()) b.classList.toggle('drop', Number(b.dataset.space) === n); onto = n; }
        };
        const move = (ev) => {
            if (!t) return;
            if (!t.held && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return;
            if (!t.held) { t.held = true; light(null); t.el.classList.add('dragging'); stage.style.cursor = 'grabbing'; }
            const b = base(t), big = 1.05;
            t.off.to({ x: ev.clientX - fx * b.w * big - b.x, y: ev.clientY - fy * b.h * big - b.y, sx: big, sy: big }, { x: [620, 38], y: [620, 38] });
            const n = spaceAt(ev.clientX, ev.clientY);
            aim(windowAt(ev.clientX, ev.clientY, t) ?? null, n && n !== t.n ? n : 0);
        };
        const done = () => {
            for (const [type, f] of [['pointermove', move], ['pointerup', up], ['pointercancel', done]]) removeEventListener(type, f);
            drop = null;
            stage.style.cursor = '';
            aim(null, 0);
            if (!t?.held) return;
            t.held = false;
            t.el.classList.remove('dragging');
            t.off.to({ x: 0, y: 0, sx: 1, sy: 1 }, SHIFT);
        };
        const up = (ev) => {
            const held = t?.held, n = spaceAt(ev.clientX, ev.clientY), win = over?.key;
            done();
            if (held) {
                if (n) { host.move(t.key, n, win); focus(n); }
            } else if (t) host.go(t.n, t.key);
            else host.go(n ?? now.from);
        };
        drop = done;
        addEventListener('pointermove', move);
        addEventListener('pointerup', up);
        addEventListener('pointercancel', done);
    });

    return { open, leave, finish, layout, focus, step, still, on: () => Boolean(now), marked: () => marked, from: () => now?.from };
}
