// A small tiling window manager.
//
// Each workspace is a binary tree. A leaf is a window id. A split is
// { dir: 'row' | 'col', ratio, a, b }. Opening a window splits the focused
// leaf along its longer side; closing one gives the space back to its sibling.
// On small screens there is no tiling: the focused window gets everything.

const wm = (() => {
    const GAP = 14; // same as --gap in style.css
    const MIN_W = 270, MIN_H = 190;
    const desk = document.getElementById('desk');
    const empty = document.getElementById('empty');
    const tiling = matchMedia('(min-width: 760px) and (min-height: 480px)');
    const wins = Object.fromEntries([...document.querySelectorAll('.win')].map((el) => [el.dataset.win, el]));
    const nameOf = (id) => wins[id].getAttribute('aria-label');
    const HOME_SPACE = { saeos: 2, fakesh: 3, history: 3 };

    const spaces = {
        1: { root: { dir: 'row', ratio: 0.46, a: 'home', b: { dir: 'col', ratio: 0.56, a: 'linux', b: 'projects' } }, focus: 'home' },
        2: { root: 'saeos', focus: 'saeos' },
        3: { root: { dir: 'row', ratio: 0.58, a: 'fakesh', b: 'history' }, focus: 'fakesh' },
    };
    for (let n = 4; n <= 9; n++) spaces[n] = { root: null, focus: null };
    let current = 1;
    let previous = 1;    // where you were before that
    let full = false;
    let rects = {};
    let drawn = null;    // the workspace on screen
    let alone = null;    // the window you were in last
    let fresh = null;    // a window that was just opened
    let origin = null;   // where on screen it was opened from
    let gone = null;     // the window closed last, while that can still be undone

    const bar = document.getElementById('spaces');
    const tabs = Object.keys(spaces).map(Number).map((n) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.hidden = true;
        b.append(String(n), document.createElement('span'));
        // The one you're on has nowhere to take you, so it shows you all of them
        b.addEventListener('click', () => { if (n === current && !view.on()) lookAll(); else toSpace(n); });
        bar.append(b);
        return { n, b };
    });

    const ws = () => spaces[current];
    // Workspaces in use, the one on screen, and the next free one, so there's always somewhere to go
    const shownSpaces = () => {
        const free = tabs.find(({ n }) => !spaces[n].root && n !== current)?.n;
        return tabs.map(({ n }) => n).filter((n) => spaces[n].root || n === current || n === free);
    };
    const isTerm = (id) => id === 'linux' || id.startsWith('term-');
    const leaves = (n) => (!n ? [] : typeof n === 'string' ? [n] : [...leaves(n.a), ...leaves(n.b)]);
    // Phones have the real Linux, and one shell is plenty on a small screen
    const usable = (id) => tiling.matches || id !== 'fakesh';
    const inOrder = () => Object.values(spaces).flatMap((s) => leaves(s.root)).filter(usable);
    const spaceOf = (id) => Object.keys(spaces).map(Number).find((s) => leaves(spaces[s].root).includes(id));
    const mapLeaves = (n, f) => (typeof n === 'string' ? f(n) : { ...n, a: mapLeaves(n.a, f), b: mapLeaves(n.b, f) });
    const without = (n, id) => {
        if (n === id) return null;
        if (typeof n === 'string') return n;
        const a = without(n.a, id), b = without(n.b, id);
        return !a ? b : !b ? a : { ...n, a, b };
    };

    // ---- drawing ----

    function measure(node, x, y, w, h, out, handles) {
        if (typeof node === 'string') { out[node] = { x, y, w, h }; return; }
        const row = node.dir === 'row';
        const first = Math.round(((row ? w : h) - GAP) * node.ratio);
        handles.push({ node, row, x: row ? x + first : x, y: row ? y : y + first, w: row ? GAP : w, h: row ? h : GAP, from: row ? x : y, span: (row ? w : h) - GAP });
        if (row) {
            measure(node.a, x, y, first, h, out, handles);
            measure(node.b, x + first + GAP, y, w - first - GAP, h, out, handles);
        } else {
            measure(node.a, x, y, w, first, out, handles);
            measure(node.b, x, y + first + GAP, w, h - first - GAP, out, handles);
        }
    }

    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const SPRING = 'cubic-bezier(.2, 1.25, .35, 1)';
    const EASE = 'cubic-bezier(.05, .9, .1, 1.05)';

    const popIn = (el, delay = 0) => {
        if (calm.matches) return;
        el.animate({ opacity: [0, 1], scale: [0.8, 1] }, { duration: 380, delay, easing: SPRING, fill: 'backwards' });
    };
    // Out of the row or link that opened it
    const growIn = (el, r) => {
        if (calm.matches) return;
        const box = desk.getBoundingClientRect();
        const dx = origin.x + origin.width / 2 - (box.x + r.x + r.w / 2);
        const dy = origin.y + origin.height / 2 - (box.y + r.y + r.h / 2);
        const from = Math.min(0.5, Math.max(0.12, origin.height / r.h));
        el.animate({ opacity: [0, 1] }, { duration: 160 });
        el.animate({ translate: [`${dx}px ${dy}px`, '0px 0px'], scale: [from, 1], zIndex: [2, 2] }, { duration: 420, easing: 'cubic-bezier(.2, .9, .2, 1)' });
    };
    const slideIn = (el, by) => el.animate({ translate: [`${by}px`, '0px'] }, { duration: 450, easing: EASE });

    // Windows have some weight. They trail behind the mouse, tilt with speed, and settle when let go.
    const bodies = new WeakMap();
    const FOLLOW = { x: [620, 38], y: [620, 38], sx: [300, 24, 0.001], sy: [300, 24, 0.001] };
    const LAND = { x: [230, 22], y: [230, 22], sx: [230, 21, 0.001], sy: [230, 21, 0.001] };
    function body(el) {
        if (bodies.has(el)) return bodies.get(el);
        const b = spring({ x: 0, y: 0, sx: 1, sy: 1, r: 0 }, (at, v) => {
            const held = el.classList.contains('dragging');
            b.goal.r = held ? within(-7, v.x * 0.005, 7) : within(-1.5, v.x * 0.0012, 1.5);
            el.style.translate = `${at.x}px ${at.y}px`;
            el.style.rotate = `${at.r}deg`;
            el.style.scale = `${at.sx} ${at.sy}`;
        }, { ...LAND, r: [170, 11, 0.02] }, (at) => {
            if (at.x || at.y || at.sx !== 1 || at.sy !== 1) return; // held somewhere, not home
            for (const p of ['translate', 'rotate', 'scale', 'transformOrigin']) el.style[p] = '';
            el.classList.remove('landing');
        });
        bodies.set(el, b);
        return b;
    }
    // Nothing that way: it leans over, and comes back
    function lean(dir) {
        const el = wins[ws().focus];
        if (!el) return;
        const [x, y] = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[dir];
        body(el).kick({ x: x * 480, y: y * 480 });
    }

    // A window that has left is already gone; what you see leaving is a picture of it
    function ghost(el, frames, duration, easing) {
        if (calm.matches || el.hidden) return;
        const copy = el.cloneNode(true);
        for (const n of [copy, ...copy.querySelectorAll('[id]')]) n.removeAttribute('id');
        delete copy.dataset.win;
        copy.classList.add('ghost');
        copy.inert = true;
        copy.setAttribute('aria-hidden', 'true');
        desk.append(copy);
        const [from, to] = [el, copy].map((w) => w.querySelectorAll('.pad, .list, .screen'));
        from.forEach((n, i) => { to[i].scrollTop = n.scrollTop; });
        copy.animate(frames, { duration, easing, fill: 'forwards' });
        setTimeout(() => copy.remove(), duration);
    }

    const put = (el, r) => Object.assign(el.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });

    // Only the sizes, for every step of dragging a gap
    function reshape() {
        const handles = [];
        rects = {};
        if (ws().root) measure(ws().root, 0, 0, desk.clientWidth, desk.clientHeight, rects, handles);
        for (const [id, r] of Object.entries(rects)) put(wins[id], r);
        desk.querySelectorAll('.gap').forEach((g, i) => { if (handles[i]) put(g, handles[i]); });
    }

    function render() {
        if (!usable(ws().focus)) {
            const next = leaves(ws().root).find(usable) ?? inOrder()[0];
            if (next) { current = spaceOf(next); ws().focus = next; }
        }
        const { root, focus } = ws();
        placeKeyboard(); // first, because it takes some of the room
        const W = desk.clientWidth, H = desk.clientHeight;
        const handles = [];
        rects = {};
        if (root) measure(root, 0, 0, W, H, rects, handles);

        const single = !tiling.matches || full;
        const first = drawn === null;
        if (first) document.documentElement.classList.remove('starting');
        // On a phone the windows are side by side, in the order they have on the bar
        const order = inOrder();
        const step = tiling.matches ? current - drawn : order.includes(alone) && focus !== fresh ? order.indexOf(focus) - order.indexOf(alone) : 0;
        const slide = first || calm.matches ? 0 : Math.sign(step) * innerWidth;
        alone = focus;
        if (!first && drawn !== current) previous = drawn;
        drawn = current;
        let nth = 0;
        if (view.on()) {
            view.layout();
            for (const [id, el] of Object.entries(wins)) el.classList.toggle('focused', id in rects && id === focus);
        } else for (const [id, el] of Object.entries(wins)) {
            const shown = id in rects && (!single || id === focus) && usable(id);
            const wasHidden = el.hidden;
            if (!shown && slide) ghost(el, { translate: ['0px', `${-slide}px`] }, 450, EASE);
            el.hidden = !shown;
            el.classList.toggle('focused', shown && id === focus);
            if (!shown) continue;
            const r = single ? { x: 0, y: 0, w: W, h: H } : rects[id];
            if (wasHidden) { el.classList.add('placing'); requestAnimationFrame(() => el.classList.remove('placing')); }
            put(el, r);
            if (!wasHidden && !first) continue;
            if (first) popIn(el, 70 * nth++);
            else if (slide) slideIn(el, slide);
            else if (id === fresh && origin) growIn(el, r);
            else if (id === fresh) popIn(el);
        }
        fresh = null;

        desk.querySelectorAll('.gap').forEach((g) => g.remove());
        if (!single && !view.on()) handles.forEach(addHandle);
        empty.hidden = Boolean(root && usable(focus)) || view.on();

        drawSpaces();
        phoneBar.draw(inOrder().map((id) => ({ id, name: nameOf(id), icon: wins[id].dataset.icon ?? 'terminal' })), focus);
        document.title = root && focus !== 'home' ? `${nameOf(focus)} · Sreehari Anil` : 'Sreehari Anil';
        save();
    }

    // ---- remembering the layout ----

    // Terminals aren't kept: the machine behind them starts afresh on every visit
    const KEY = 'layout';
    let saving = 0;
    function save() {
        clearTimeout(saving);
        if (tiling.matches) saving = setTimeout(saveNow, 300);
    }
    function saveNow() {
        const kept = {};
        for (const [n, s] of Object.entries(spaces)) {
            const root = leaves(s.root).filter((id) => id.startsWith('term-')).reduce(without, s.root);
            if (root) kept[n] = { root, focus: leaves(root).includes(s.focus) ? s.focus : leaves(root)[0] };
        }
        try { localStorage.setItem(KEY, JSON.stringify({ current, spaces: kept })); } catch { /* blocked: lasts until reload */ }
    }
    function restore() {
        if (!tiling.matches) return;
        try {
            const was = JSON.parse(localStorage.getItem(KEY));
            const seen = new Set();
            // It may be from an older version of this page, so check every part of it
            const sound = (n) => (typeof n === 'string'
                ? Object.hasOwn(wins, n) && !seen.has(n) && Boolean(seen.add(n))
                : ['row', 'col'].includes(n.dir) && n.ratio >= 0.1 && n.ratio <= 0.9 && sound(n.a) && sound(n.b));
            const all = Object.entries(was.spaces);
            // Someone who closed everything last time still wants to see something this time
            if (!all.length || !all.every(([n, s]) => spaces[n] && sound(s.root) && leaves(s.root).includes(s.focus))) return;
            for (const n of Object.keys(spaces)) spaces[n] = was.spaces[n] ?? { root: null, focus: null };
            current = spaces[was.current]?.root ? was.current : Number(all[0][0]);
        } catch { /* nothing saved, or not ours */ }
    }
    function resetLayout() {
        clearTimeout(saving);
        removeEventListener('pagehide', saveNow);
        try { localStorage.removeItem(KEY); } catch { /* nothing to forget */ }
        location.reload();
    }

    // Each is named after the window you were last in
    function drawSpaces() {
        desktop.space(current);
        const listed = shownSpaces();
        for (const { n, b } of tabs) {
            const { root, focus } = spaces[n];
            const show = listed.includes(n);
            if (show && b.hidden && drawn !== null) popIn(b);
            b.hidden = !show;
            b.lastChild.textContent = root ? nameOf(focus) : '';
            const inside = root ? leaves(root).map(nameOf).join(', ') : 'empty';
            b.title = n === current ? `${inside}. Click to see every workspace (Alt O)` : inside;
            b.setAttribute('aria-label', `Workspace ${n}: ${inside}`);
            b.setAttribute('aria-current', String(n === current));
        }
        // Name them all only if the whole bar fits and the clock stays in the middle
        bar.classList.remove('many');
        bar.classList.toggle('many', bar.offsetWidth > innerWidth / 2 - 200 || bar.closest('.bar').scrollWidth > innerWidth);
        moveBlob();
    }

    // The mark behind the current workspace is one blob. Its front edge pulls harder than its back,
    // so it stretches on the way and squashes against wherever it stops.
    const blob = document.createElement('i');
    blob.className = 'blob';
    bar.prepend(blob);
    const aim = () => {
        const { b } = tabs[current - 1];
        return b.offsetWidth ? { l: b.offsetLeft, r: b.offsetLeft + b.offsetWidth } : null;
    };
    const slime = spring({ l: 0, r: 0 }, ({ l, r }) => {
        // The tabs are still changing width themselves, so keep looking where it should be
        const goal = aim();
        if (goal) Object.assign(slime.goal, goal);
        const from = Math.max(3, l), to = Math.max(from + 10, Math.min(bar.clientWidth - 3, r));
        const wide = (to - from) / Math.max(1, slime.goal.r - slime.goal.l);
        blob.style.width = `${to - from}px`;
        blob.style.transform = `translateX(${from}px) scaleY(${within(0.6, wide ** -0.5, 1.12)})`;
    }, {}, () => bar.classList.remove('moving'));
    let blobAt = null;
    function moveBlob() {
        const goal = aim();
        if (!goal) { blobAt = null; return; }
        if (blobAt === null) { blobAt = current; slime.set(goal); return; }
        if (blobAt !== current) { slime.until = performance.now() + 450; bar.classList.add('moving'); }
        blobAt = current;
        const right = goal.l > slime.at.l;
        const front = [430, 31], back = [190, 21];
        slime.to(goal, { l: right ? back : front, r: right ? front : back });
    }
    document.fonts.ready.then(moveBlob);

    const MIN = 0.18, MAX = 0.82; // how far a gap goes
    let snap = null;
    function addHandle(h) {
        const g = document.createElement('div');
        g.className = `gap ${h.row ? 'gap-row' : 'gap-col'}`;
        put(g, h);
        g.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            snap?.end();
            const box = desk.getBoundingClientRect();
            document.body.classList.add('resizing');
            // Keep hold of it where you took it
            const off = h.row ? e.clientX - box.left - h.x : e.clientY - box.top - h.y;
            const move = (ev) => {
                const at = (h.row ? ev.clientX - box.left : ev.clientY - box.top) - off - h.from;
                const stop = within(MIN, at / h.span, MAX);
                h.node.ratio = stop + rubber(at - stop * h.span, Math.min(60, h.span * 0.07)) / h.span;
                reshape();
            };
            const up = () => {
                const settled = () => { snap = null; render(); document.body.classList.remove('resizing'); };
                const stop = within(MIN, h.node.ratio, MAX);
                if (stop === h.node.ratio) {
                    settled();
                } else {
                    snap = spring({ r: h.node.ratio }, ({ r }) => { h.node.ratio = r; reshape(); }, { r: [420, 17, 0.0004] }, settled);
                    snap.to({ r: stop });
                }
                removeEventListener('pointermove', move);
                removeEventListener('pointerup', up);
                removeEventListener('pointercancel', up);
            };
            addEventListener('pointermove', move);
            addEventListener('pointerup', up);
            addEventListener('pointercancel', up);
        });
        desk.append(g);
    }

    // The phone keyboard sits under a terminal
    function placeKeyboard() {
        const id = ws().root && ws().focus;
        document.body.classList.toggle('shell-open', Boolean(id) && isTerm(id));
    }

    // ---- actions ----

    // Give the keyboard to whatever in the window wants it
    function enter(id) {
        if (view.still()) view.focus();
        else if (terms.has(id)) terms.get(id).focus();
        else if (id === 'linux' && !vmBoot.hidden) vmBoot.focus({ preventScroll: true });
        else if (id === 'fakesh') input.focus({ preventScroll: true });
        else if (id === 'projects') wins.projects.querySelector('.list button').focus({ preventScroll: true });
        else wins[id].focus({ preventScroll: true });
    }

    function focus(id, take = true) {
        const s = spaceOf(id);
        if (!s) return;
        if (view.still()) { dive(s, id); return; }
        if (s !== current) full = false;
        current = s;
        ws().focus = id;
        render();
        if (take) enter(id);
    }

    function open(id, from) {
        if (!usable(id)) id = 'linux';
        if (spaceOf(id)) { focus(id); return; }
        origin = from?.getBoundingClientRect() ?? null;
        place(id, HOME_SPACE[id] ?? current);
        origin = null;
        termShown(id);
    }

    // Go to a workspace and fit a window in next to the focused one
    function place(id, target) {
        current = target;
        full = false;
        render();
        const s = ws();
        if (!s.root) {
            s.root = id;
        } else {
            // Make room: if a split would leave slivers, retire the oldest project window
            const tooSmall = () => { const r = rects[s.focus]; return r.w >= r.h ? r.w / 2 < MIN_W : r.h / 2 < MIN_H; };
            if (tiling.matches && tooSmall()) {
                const old = leaves(s.root).find((l) => 'detail' in wins[l].dataset);
                if (old) { s.root = without(s.root, old); if (s.focus === old) s.focus = leaves(s.root)[0]; render(); }
                if (tooSmall()) s.focus = Object.entries(rects).sort((p, q) => q[1].w * q[1].h - p[1].w * p[1].h)[0][0];
            }
            const r = rects[s.focus];
            s.root = mapLeaves(s.root, (l) => (l === s.focus ? { dir: r.w >= r.h ? 'row' : 'col', ratio: 0.5, a: l, b: id } : l));
        }
        fresh = id;
        focus(id);
        if (gone?.id === id) settle();
    }

    // Terminals come and go, unlike the windows in index.html
    function add(id, name, body) {
        const el = document.createElement('section');
        el.className = 'win dark';
        el.dataset.win = id;
        el.setAttribute('aria-label', name);
        el.hidden = true;
        el.append(body);
        desk.append(el);
        wins[id] = el;
        frame(id, el);
        open(id);
    }

    // A name no other window has. Terminals keep a claim on their own name while a program borrows the title.
    function uniqueName(label, id) {
        const taken = new Set(Object.entries(wins).filter(([k]) => k !== id).flatMap(([k, el]) => [nameOf(k), el.dataset.name]));
        let name = label;
        for (let n = 2; taken.has(name); n++) name = `${label} ${n}`;
        return name;
    }

    // Named after what's running in it, or back to its own name
    function rename(id, label) {
        const el = wins[id];
        const name = label ? uniqueName(label, id) : el.dataset.name;
        if (nameOf(id) === name) return;
        setName(el, name);
        render();
    }
    function setName(el, name) {
        el.setAttribute('aria-label', name);
        el.querySelector('.title span').textContent = name;
        el.querySelector('.t-full').setAttribute('aria-label', `Fill the screen with ${name}`);
        el.querySelector('.t-close').setAttribute('aria-label', `Close ${name}`);
    }

    // For good: its program has ended, or nobody took the closing back
    function discard(id) {
        termClosed(id);
        if (id.startsWith('term-')) { wins[id].remove(); delete wins[id]; }
        else setName(wins[id], wins[id].dataset.name);
    }

    function close(id = ws().focus, keep = false) {
        const space = spaceOf(id);
        if (!space) { if (gone?.id === id) settle(); return; }
        const s = spaces[space];
        const active = space === current && s.focus === id;
        const order = leaves(s.root);
        ghost(wins[id], { opacity: [1, 0], scale: [1, 0.8] }, 200, 'ease-in');
        s.root = without(s.root, id);
        if (!keep) discard(id);
        if (active) full = false;
        if (s.focus === id) s.focus = order[order.indexOf(id) - 1] ?? order[1] ?? null;
        if (!active) { render(); return; }
        // Nothing left on a phone screen means going back, not staring at the wallpaper
        if (!s.root && !tiling.matches) {
            const next = Object.keys(spaces).map(Number).find((n) => spaces[n].root);
            if (next) current = next;
        }
        render();
        if (inOrder().includes(ws().focus)) enter(ws().focus); else document.getElementById('empty-open').focus();
    }

    // Closed by hand, so it can be taken back for a few seconds. What runs in it keeps running until then.
    const undo = document.getElementById('undo');
    function dismiss(id = ws().focus) {
        const space = spaceOf(id);
        if (!space) return;
        settle();
        const s = spaces[space];
        const before = s.root;
        document.getElementById('undo-name').textContent = `Closed ${nameOf(id)}`;
        close(id, true);
        gone = { id, space, before, after: s.root };
        undo.hidden = false;
        if (!calm.matches) undo.animate({ opacity: [0, 1], translate: ['-50% 20px', '-50% 0'] }, { duration: 300, easing: EASE });
        waitUndo();
    }
    function waitUndo() {
        clearTimeout(undo.timer);
        undo.timer = setTimeout(settle, 6000);
    }
    function settle() {
        if (!gone) return;
        const { id } = gone;
        gone = null;
        clearTimeout(undo.timer);
        undo.hidden = true;
        if (!spaceOf(id)) discard(id);
    }
    function undoClose() {
        if (!gone) return;
        const { id, space, before, after } = gone;
        gone = null;
        clearTimeout(undo.timer);
        undo.hidden = true;
        if (spaces[space].root === after) {
            // Nothing has moved since, so it gets its old place back
            full = false;
            spaces[space].root = before;
            fresh = id;
            focus(id);
        } else {
            place(id, space);
        }
        termShown(id);
    }
    document.getElementById('undo-go').addEventListener('click', undoClose);
    undo.addEventListener('pointerenter', () => clearTimeout(undo.timer));
    undo.addEventListener('focusin', () => clearTimeout(undo.timer));
    undo.addEventListener('pointerleave', waitUndo);
    undo.addEventListener('focusout', () => { if (gone) waitUndo(); });

    function toSpace(n) {
        if (view.still() && dive(n)) return;
        view.finish();
        full = false;
        current = n;
        render();
        if (ws().root) enter(ws().focus);
    }

    // Take the focused window along to another workspace
    function send(n) {
        const s = ws();
        const id = s.focus;
        if (!s.root || n === current) return;
        const order = leaves(s.root);
        s.root = without(s.root, id);
        s.focus = order[order.indexOf(id) - 1] ?? order[1] ?? null;
        place(id, n);
    }

    // ---- every workspace at once ----

    const view = overview({
        desk, wins, put,
        render: () => render(),
        current: () => current,
        shown: shownSpaces,
        names: (n) => leaves(spaces[n].root).map(nameOf),
        box: () => { const r = desk.getBoundingClientRect(); return { x: r.x, y: r.y }; },
        rects(n) {
            const out = {};
            if (spaces[n].root) measure(spaces[n].root, 0, 0, desk.clientWidth, desk.clientHeight, out, []);
            return out;
        },
        go: (n, id) => { if (id) spaces[n].focus = id; dive(n); },
        move,
    });
    function lookAll() {
        if (!tiling.matches || view.still()) return;
        snap?.end();
        for (const el of Object.values(wins)) bodies.get(el)?.end();
        full = false;
        view.open();
    }
    function dive(n, id) {
        if (n !== current) previous = current;
        if (id) spaces[n].focus = id;
        current = drawn = n;
        if (!view.leave(n)) return false;
        if (inOrder().includes(ws().focus)) enter(ws().focus); else document.activeElement?.blur();
        return true;
    }
    // Drop a window on another: they trade places, or it moves in next to it
    function move(id, n, near) {
        const from = spaces[spaceOf(id)], to = spaces[n];
        if (from === to) {
            if (near) to.root = mapLeaves(to.root, (l) => (l === id ? near : l === near ? id : l));
        } else {
            const order = leaves(from.root);
            from.root = without(from.root, id);
            if (from.focus === id) from.focus = order[order.indexOf(id) - 1] ?? order[1] ?? null;
            const all = {};
            if (to.root) measure(to.root, 0, 0, desk.clientWidth, desk.clientHeight, all, []);
            const [beside, r] = Object.entries(all).sort(([a, p], [b, q]) => (b === near) - (a === near) || q.w * q.h - p.w * p.h)[0] ?? [];
            to.root = beside ? mapLeaves(to.root, (l) => (l === beside ? { dir: r.w >= r.h ? 'row' : 'col', ratio: 0.5, a: l, b: id } : l)) : id;
            to.focus = id;
        }
        render();
    }

    function neighbour(dir) {
        const from = rects[ws().focus];
        if (!from) return null;
        const c = (r) => [r.x + r.w / 2, r.y + r.h / 2];
        const [fx, fy] = c(from);
        const past = {
            left: (r) => r.x + r.w <= from.x, right: (r) => r.x >= from.x + from.w,
            up: (r) => r.y + r.h <= from.y, down: (r) => r.y >= from.y + from.h,
        }[dir];
        const sideways = dir === 'left' || dir === 'right';
        const score = (r) => { const [x, y] = c(r); return sideways ? Math.abs(x - fx) + 2 * Math.abs(y - fy) : Math.abs(y - fy) + 2 * Math.abs(x - fx); };
        return Object.entries(rects).filter(([, r]) => past(r)).sort((p, q) => score(p[1]) - score(q[1]))[0]?.[0] ?? null;
    }

    function swap(a, b) {
        if (!a || !b || a === b) return;
        ws().root = mapLeaves(ws().root, (l) => (l === a ? b : l === b ? a : l));
        render();
    }

    function toggleFull() {
        if (!ws().root) return;
        full = !full;
        render();
        enter(ws().focus);
    }

    // ---- window frames ----

    function frame(id, el) {
        el.tabIndex = -1;
        el.dataset.name = el.getAttribute('aria-label');
        const title = document.createElement('div');
        title.className = 'title';
        title.innerHTML = '<span></span><button type="button" class="t-full">fill</button><button type="button" class="t-close">close</button>';
        title.querySelector('.t-full').addEventListener('click', () => { ws().focus = id; toggleFull(); });
        title.querySelector('.t-close').addEventListener('click', () => dismiss(id));
        el.prepend(title);
        setName(el, el.dataset.name);

        const mark = () => { if (ws().focus !== id) { ws().focus = id; render(); } };
        el.addEventListener('pointerdown', mark);
        el.addEventListener('focusin', mark);

        title.addEventListener('pointerdown', (e) => {
            if (e.target.closest('button') || !tiling.matches || full) return;
            e.preventDefault();
            view.finish();
            // Another window to swap with, or a workspace to go to
            const under = (ev) => document.elementsFromPoint(ev.clientX, ev.clientY).map((n) => n.closest?.('.win, .spaces button')).find((w) => w && w !== el);
            let over = null;
            const b = body(el);
            const box = desk.getBoundingClientRect();
            const home = rects[id];
            // Where in the window you grabbed it. It shrinks and lands around that point.
            const fx = (e.clientX - box.x - home.x) / home.w, fy = (e.clientY - box.y - home.y) / home.h;
            const small = within(0.35, 420 / home.w, 0.8);
            let lifted = false;
            const lift = () => {
                lifted = true;
                el.classList.add('dragging');
                el.style.transformOrigin = `${fx * 100}% ${fy * 100}%`;
            };
            // The one it would swap with makes way a little
            const nudge = (w, on) => {
                w?.classList.toggle('drop', on);
                if (!w?.dataset.win) return;
                const r = rects[w.dataset.win];
                if (!on || !r) { body(w).to({ x: 0, y: 0, sx: 1, sy: 1 }); return; }
                const dx = r.x + r.w / 2 - home.x - home.w / 2, dy = r.y + r.h / 2 - home.y - home.h / 2;
                const far = Math.hypot(dx, dy) || 1;
                body(w).to({ x: dx / far * 12, y: dy / far * 12, sx: 0.965, sy: 0.965 });
            };
            const trail = []; // where the mouse has just been, to know how hard it was thrown
            // Flicked at the edge of the screen: how fast, and which way
            const thrown = (ev) => {
                const last = trail.filter((p) => ev.timeStamp - p.t < 90);
                if (!lifted || last.length < 2) return 0;
                const time = Math.max(8, last.at(-1).t - last[0].t);
                const vx = (last.at(-1).x - last[0].x) / time, vy = (last.at(-1).y - last[0].y) / time;
                const end = ev.clientX + vx * 260;
                return Math.abs(vx) > 1.1 && Math.abs(vx) > 1.3 * Math.abs(vy) && (end < 0 || end > innerWidth) ? vx : 0;
            };
            const move = (ev) => {
                trail.push({ x: ev.clientX, y: ev.clientY, t: ev.timeStamp });
                if (trail.length > 40) trail.shift();
                const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
                if (!lifted && Math.hypot(dx, dy) < 4) return;
                if (!lifted) lift();
                const next = under(ev);
                if (next !== over) { nudge(over, false); nudge(next, true); over = next; }
                // Over a workspace it gets out of the way, so you can see which one
                const s = next && !next.dataset.win ? Math.min(small, 150 / home.w) : small;
                b.to({ x: dx, y: dy, sx: s, sy: s }, FOLLOW);
            };
            // Its place may be another size by now. Start from what's on screen and settle into that.
            const land = (act) => {
                if (!lifted) { act(); return; }
                const seen = { x: home.x + fx * home.w + b.at.x, y: home.y + fy * home.h + b.at.y, w: home.w * b.at.sx, h: home.h * b.at.sy };
                el.classList.add('placing', 'landing');
                el.classList.remove('dragging');
                act();
                const r = rects[id];
                if (r && !calm.matches) {
                    Object.assign(b.at, { x: seen.x - r.x - fx * r.w, y: seen.y - r.y - fy * r.h, sx: seen.w / r.w, sy: seen.h / r.h });
                    Object.assign(b.v, { x: within(-2500, b.v.x, 2500), y: within(-2500, b.v.y, 2500), sx: 0, sy: 0 });
                }
                b.to({ x: 0, y: 0, sx: 1, sy: 1 }, LAND);
                if (!calm.matches) el.style.translate = `${b.at.x}px ${b.at.y}px`, el.style.scale = `${b.at.sx} ${b.at.sy}`;
                void el.offsetWidth;
                el.classList.remove('placing');
            };
            const end = (ev) => {
                nudge(over, false);
                removeEventListener('pointermove', move);
                removeEventListener('pointerup', end);
                removeEventListener('pointercancel', end);
                const speed = ev.type === 'pointerup' ? thrown(ev) : 0;
                if (speed) b.v.x = speed * 1000;
                const tab = tabs.find(({ b }) => b === over) ?? (speed ? tabs.find(({ n }) => n === current + Math.sign(speed)) : null);
                ws().focus = id;
                land(() => {
                    if (tab && ev.type === 'pointerup') send(tab.n);
                    else if (ev.type !== 'pointerup' || !over || speed) render();
                    else swap(id, over.dataset.win);
                });
                enter(id);
            };
            addEventListener('pointermove', move);
            addEventListener('pointerup', end);
            addEventListener('pointercancel', end);
        });
    }
    for (const [id, el] of Object.entries(wins)) frame(id, el);

    // The window under the mouse gets the keyboard. Only when the mouse itself crosses into it:
    // a window that moves under a mouse lying still doesn't steal anything.
    let mouse = null;
    addEventListener('pointermove', (e) => {
        const was = mouse;
        mouse = { x: e.clientX, y: e.clientY };
        if (e.pointerType !== 'mouse' || e.buttons || !was || !tiling.matches || full || view.on() || !hints.hidden) return;
        const id = e.target.closest?.('.win')?.dataset.win;
        if (!id || id === ws().focus || !(id in rects) || document.querySelector('.panel:popover-open, .context:popover-open')) return;
        if (document.elementFromPoint(was.x, was.y)?.closest('.win') === wins[id]) return;
        ws().focus = id;
        render();
        enter(id);
    });

    // ---- the "open anything" menu ----

    const menu = document.getElementById('menu');
    const filter = document.getElementById('menu-filter');
    const list = document.getElementById('menu-list');

    const icon = (name) => {
        const i = document.createElement('i');
        i.className = 'ms';
        i.setAttribute('aria-hidden', 'true');
        if (name === 'seashell') i.classList.add(name); else i.textContent = name; // the font has no such thing
        return i;
    };

    const phoneBar = dock(document.getElementById('tasks'), (id) => open(id), icon);

    // What you opened lately comes first, so Alt+D and Enter goes back to the last thing
    let recent = [];
    try { recent = JSON.parse(localStorage.getItem('recent')).filter((n) => typeof n === 'string').slice(0, 3); } catch { /* nothing yet */ }
    function remember(name) {
        recent = [name, ...recent.filter((n) => n !== name)].slice(0, 3);
        try { localStorage.setItem('recent', JSON.stringify(recent)); } catch { /* lasts until reload */ }
    }

    function everything(q) {
        const items = Object.entries(wins).filter(([id]) => usable(id)).map(([id, el]) => ({
            icon: el.dataset.icon ?? 'terminal',
            name: nameOf(id),
            also: el.dataset.name, // so `linux` still finds the terminal that has vim in it
            words: id === 'projects' ? 'work code' : id === 'home' ? 'about contact me' : id === 'credits' ? 'licenses sources thanks open source' : '',
            comment: spaceOf(id) ? `on workspace ${spaceOf(id)}` : '',
            run: (row) => open(id, row),
        }));
        const room = terms.size < MAX_TERMS;
        if (vmState === 'running') {
            // The VM sends this list when it boots
            items.push(...[{ name: 'new terminal', comment: 'Another shell in the same Linux' }, ...vmApps].map((app) => ({
                icon: 'terminal',
                name: app.name.toLowerCase(),
                words: app.id ? 'linux program' : 'shell',
                comment: room ? app.comment : 'Close a terminal first',
                off: !room,
                run: () => openTerm(app.id ? app : null),
            })));
        }
        const flip = (name, id, glyph, words) => ({ icon: glyph, name, words, comment: desktop.isOn(id) ? 'On' : 'Off', run: () => desktop.flip(id) });
        items.push(
            { icon: 'tune', name: 'control center', words: 'settings volume brightness notifications', comment: 'Alt A', run: () => desktop.center() },
            { icon: 'grid_view', name: 'all workspaces', words: 'overview windows zoom', comment: 'Alt O', off: !tiling.matches, run: lookAll },
            { icon: 'wallpaper', name: 'wallpaper', words: 'theme colours colors background', comment: 'Alt W', run: () => theme.pick() },
            { icon: 'lock', name: 'lock', words: 'screen password', comment: 'Alt Esc', run: () => desktop.lock() },
            flip('night light', 'night', 'bedtime', 'dark warm blue'),
            flip('silence', 'silence', 'do_not_disturb_on', 'notifications quiet disturb'),
            flip('keep awake', 'awake', 'coffee', 'caffeine sleep'),
            { icon: 'volume_off', name: desktop.muted() ? 'unmute' : 'mute', words: 'sound volume', comment: 'Alt M', run: () => desktop.mute() },
            { icon: 'restart_alt', name: 'reset layout', words: 'windows', comment: 'Every window back where it started', run: resetLayout },
        );
        if (document.fullscreenEnabled) items.push(flip('full screen', 'full', 'fullscreen', 'browser hide'));
        for (const a of document.querySelectorAll('.me-card a')) {
            items.push({ icon: 'arrow_outward', name: a.textContent.toLowerCase(), words: 'link code profile', comment: a.host, run: () => a.click() });
        }
        // Whatever else you typed might be a command. It is a real Linux, after all
        if (q && vmState === 'running' && room) {
            items.push({ icon: 'play_arrow', name: `run ${q}`, always: true, comment: 'in Linux', run: () => openTerm(null, q) });
        }
        return items;
    }

    function fillMenu() {
        const q = filter.value.trim();
        const found = q ? search(everything(q), q) : everything('').map((item) => ({ item, hits: [] }))
            .sort((a, b) => ((recent.indexOf(a.item.name) + 1) || 9) - ((recent.indexOf(b.item.name) + 1) || 9));
        list.replaceChildren(...found.map(({ item, hits }) => {
            const li = document.createElement('li');
            const b = document.createElement('button');
            b.type = 'button';
            b.disabled = Boolean(item.off);
            const name = document.createElement('span');
            // The letters that matched stand out
            [...item.name].forEach((c, i) => {
                if (hits.includes(i)) name.append(Object.assign(document.createElement('mark'), { textContent: c }));
                else name.append(c);
            });
            name.normalize();
            b.append(icon(item.icon), name);
            if (item.comment) b.append(Object.assign(document.createElement('small'), { textContent: item.comment }));
            b.addEventListener('click', () => {
                if (!item.always) remember(item.name);
                closeMenu(item.run, b);
            });
            li.append(b);
            return li;
        }));
        if (!list.children.length) list.innerHTML = '<li class="none">Nothing by that name.</li>';
        list.scrollTop = 0;
        pick();
        if (sheet.place) sheet.place.h = sheet.offsetHeight;
        // The box follows the results
        if (stage === 'full') fly.to({ h: sheet.offsetHeight }, { h: [330, 27] });
    }

    // The highlight is one thing that glides to whatever Enter would open
    const glide = spring({ t: 0, b: 0, push: 0 }, ({ t, b, push }) => {
        list.style.setProperty('--top', `${t}px`);
        list.style.setProperty('--tall', `${Math.max(12, b - t)}px`);
        list.style.translate = `0 ${push}px`;
    }, { push: [460, 15] });
    const rows = () => [...list.querySelectorAll('button:enabled')];
    function pick(jump = false, at = document.activeElement) {
        const all = rows();
        const row = all.includes(at) ? at : all[0];
        list.querySelector('.picked')?.classList.remove('picked');
        list.classList.toggle('nothing', !row);
        if (!row) return;
        row.classList.add('picked');
        const goal = { t: row.offsetTop, b: row.offsetTop + row.offsetHeight };
        if (jump) { glide.set({ ...goal, push: 0 }); return; }
        const down = goal.t > glide.at.t;
        const front = [620, 38], back = [330, 29];
        glide.to(goal, { t: down ? back : front, b: down ? front : back });
    }
    menu.addEventListener('focusin', (e) => pick(false, e.target));

    // The launcher is the button from the bar. It flies out as the circle it already is, opens up
    // into a search box, and that unrolls the results. You can type from the first moment.
    // The part that flies lives in the dialog while it's open, and flies home on its own, so the
    // keyboard is back in your window at once.
    const sheet = document.getElementById('menu-body');
    const flyer = document.getElementById('flyer');
    const [dim, skin, badge] = flyer.children;
    const logo = document.getElementById('logo');
    const me = document.getElementById('menu-open');
    const ROW = 58; // the search box, same as .menu input
    let stage = 'home'; // out, wide, full, leaving
    let steps = [];
    let still = null; // a picture of the results, fading while the box folds up
    const near = 0.4;
    const fly = spring({ x: 0, y: 0, w: 38, h: 38, s: 25, turn: 0, dim: 0, show: 0 }, (at) => {
        const w = Math.max(0, at.w), h = Math.max(0, at.h);
        const left = at.x - w / 2, top = at.y - Math.min(h, ROW) / 2;
        const round = Math.min(h / 2, w / 2, within(20, 29 - (h - ROW) / 6, 29));
        Object.assign(skin.style, { width: `${w}px`, height: `${h}px`, transform: `translate(${left}px, ${top}px)`, borderRadius: `${round}px` });
        const size = Math.max(0, at.s);
        badge.style.transform = `translate(${left + Math.min(w, ROW) / 2}px, ${at.y}px) rotate(${at.turn}deg) scale(${size / 25})`;
        dim.style.opacity = within(0, at.dim, 1);
        if (stage === 'leaving') { if (still) still.style.opacity = within(0, at.show, 1); }
        else sheet.style.opacity = within(0, at.show, 1);
        const box = still ?? sheet;
        const r = box.place;
        if (r) box.style.clipPath = `inset(${top - r.y}px ${r.x + r.w - left - w}px ${r.y + r.h - top - h}px ${left - r.x}px round ${round}px)`;
    }, { dim: [170, 26, 0.01], show: [260, 32, 0.01], turn: [120, 19, 0.5] }, () => { if (stage === 'leaving') landed(); });

    // Where it lives. On a phone there's no such button, and it comes out of nothing instead
    const home = () => {
        const r = me.getBoundingClientRect();
        return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2, w: 38, h: 38, s: 25 } : null;
    };
    const dress = () => { const b = badge.firstChild; b.style.clipPath = logo.style.clipPath; b.style.rotate = logo.style.rotate; };
    new MutationObserver(dress).observe(logo, { attributes: true, attributeFilter: ['style'] });

    function landed(bounce = true) {
        stage = 'home';
        steps.forEach(clearTimeout);
        still?.remove();
        still = null;
        flyer.classList.remove('up');
        document.body.append(flyer);
        me.classList.remove('away');
        if (bounce && !calm.matches) me.animate({ scale: [0.86, 1.09, 1] }, { duration: 260, easing: 'ease-out' });
    }

    const wide = () => {
        if (stage !== 'out') return;
        stage = 'wide';
        fly.to({ w: menu.offsetWidth, s: 27, show: 1 }, { w: [300, 25, near], s: [300, 24, near] });
    };
    const unroll = () => {
        if (stage !== 'wide') return;
        stage = 'full';
        fly.to({ h: sheet.offsetHeight }, { h: [250, 23, near] });
    };

    function openMenu() {
        if (menu.open) { closeMenu(); return; }
        if (terms.size >= MAX_TERMS) settle();
        steps.forEach(clearTimeout);
        still?.remove();
        still = null;
        const back = stage === 'leaving'; // caught on its way home
        stage = 'out';
        filter.value = '';
        fillMenu();
        menu.prepend(flyer);
        flyer.classList.add('up');
        menu.showModal();
        filter.focus();
        list.scrollTop = 0;
        pick(true);
        const m = menu.getBoundingClientRect();
        sheet.place = { x: m.x, y: m.y, w: m.width, h: m.height };
        me.classList.add('away');
        dress();
        const to = { x: m.x + m.width / 2, y: m.y + ROW / 2, w: ROW, h: ROW, s: 34, dim: 1 };
        if (!back) fly.set({ ...(home() ?? { ...to, w: 0, h: 0, s: 0 }), turn: 0, dim: 0, show: 0 });
        if (calm.matches) { fly.set({ ...to, w: m.width, h: sheet.offsetHeight, s: 27, show: 1, turn: 0 }); stage = 'full'; return; }
        // Sideways first, then down: an arc rather than a line
        fly.to({ ...to, turn: 360 }, { x: [250, 25, near], y: [170, 20, near], w: [300, 24, near], h: [300, 24, near], s: [260, 19, near] });
        steps = [setTimeout(wide, 190), setTimeout(unroll, 290)];
    }

    function closeMenu(then, from) {
        if (!menu.open) return;
        steps.forEach(clearTimeout);
        stage = 'leaving';
        if (!calm.matches) {
            still = sheet.cloneNode(true);
            still.removeAttribute('id');
            still.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
            still.querySelector('input').value = filter.value;
            still.inert = true;
            still.place = sheet.place;
            still.classList.add('still');
            Object.assign(still.style, { left: `${still.place.x}px`, top: `${still.place.y}px`, width: `${still.place.w}px` });
        }
        const scrolled = list.scrollTop;
        document.body.append(flyer);
        if (still) { flyer.insertBefore(still, badge); still.querySelector('ul').scrollTop = scrolled; }
        // The window it opens grows out of the row you picked, so that has to be measured first
        const row = from?.getBoundingClientRect();
        menu.close();
        if (calm.matches) { landed(false); then?.({ getBoundingClientRect: () => row }); return; }
        const to = home() ?? { w: 0, h: 0, s: 0 };
        // Rolls up first, then heads home
        fly.to({ h: ROW, show: 0, dim: 0 }, { h: [620, 46, near], show: [700, 52, 0.01], dim: [240, 31, 0.01] });
        steps = [
            setTimeout(() => fly.to({ w: ROW }, { w: [620, 46, near] }), 50),
            setTimeout(() => fly.to({ ...to, turn: 0 }, { x: [330, 32, near], y: [250, 29, near], w: [420, 38, near], h: [420, 38, near], s: [330, 32, near], turn: [190, 26, 0.5] }), 130),
        ];
        if (!then && ws().root) enter(ws().focus);
        then?.({ getBoundingClientRect: () => row });
    }
    // The lock screen closes it without asking
    menu.addEventListener('close', () => { if (!menu.open && stage !== 'leaving' && stage !== 'home') { fly.end(); landed(false); } });
    addEventListener('resize', () => {
        if (!menu.open) return;
        const m = menu.getBoundingClientRect();
        sheet.place = { x: m.x, y: m.y, w: m.width, h: m.height };
        fly.to({ x: m.x + m.width / 2, y: m.y + ROW / 2, ...(stage === 'full' ? { w: m.width, h: sheet.offsetHeight } : {}) });
    });
    menu.addEventListener('cancel', (e) => { e.preventDefault(); closeMenu(); });
    // Typing doesn't wait for it to finish unfolding
    filter.addEventListener('input', () => { wide(); unroll(); fillMenu(); });
    menu.addEventListener('keydown', (e) => {
        const buttons = rows();
        const bump = (way) => { if (!e.repeat) glide.kick({ push: way * 190 }); };
        const at = buttons.indexOf(document.activeElement);
        if (e.key === 'Enter' && at < 0) { e.preventDefault(); buttons[0]?.click(); }
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            // While you type, the first one is already picked
            const next = buttons[Math.max(at, 0) + 1];
            if (next) { next.focus(); pick(); } else bump(1);
        }
        if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (at > 1) { buttons[at - 1].focus(); pick(); }
            else if (at < 0) bump(-1);
            else { filter.focus(); pick(); list.scrollTop = 0; }
        }
    });
    menu.addEventListener('pointerdown', (e) => { if (e.target === menu) closeMenu(); });
    me.addEventListener('click', openMenu);
    document.getElementById('empty-open').addEventListener('click', openMenu);

    // ---- keys ----

    const DIRS = { KeyH: 'left', KeyJ: 'down', KeyK: 'up', KeyL: 'right', ArrowLeft: 'left', ArrowDown: 'down', ArrowUp: 'up', ArrowRight: 'right' };

    addEventListener('keydown', (e) => {
        if (desktop.locked()) return; // it takes every key itself
        // Alt+1 to 9 belongs to the browser's own tabs, so workspaces use Ctrl+Alt.
        // On some keyboards AltGr looks the same, and there it types characters.
        const digit = /^Digit([1-9])$/.exec(e.code);
        if (digit && e.altKey && e.ctrlKey && !e.metaKey && !e.getModifierState('AltGraph')) {
            e.preventDefault();
            e.stopPropagation();
            if (menu.open || theme.isOpen()) return;
            const n = Number(digit[1]);
            if (e.shiftKey) send(n);
            else toSpace(n === current ? previous : n); // the same key again goes back
            return;
        }
        if (view.still() && !e.metaKey && !e.ctrlKey && !document.querySelector('dialog[open], .panel:popover-open')) {
            const dir = DIRS[e.code];
            const plain = /^Digit([1-9])$/.exec(e.code);
            let act = null;
            if (dir) act = () => view.step(dir);
            else if (e.altKey ? e.code === 'KeyO' : ['Enter', ' '].includes(e.key)) act = () => { if (!e.repeat) toSpace(view.marked()); };
            else if (!e.altKey && plain) act = () => toSpace(Number(plain[1]));
            else if (!e.altKey && e.key === 'Escape') act = () => toSpace(view.from());
            if (act) { e.preventDefault(); e.stopPropagation(); act(); return; }
            if (e.altKey && e.key !== 'Alt' && e.key !== 'Shift') toSpace(current); // then do what the key says
        }
        if (e.altKey && !e.ctrlKey && !e.metaKey) {
            const dir = DIRS[e.code];
            let act = null;
            if (e.code === 'KeyD' && !theme.isOpen()) act = openMenu;
            else if (menu.open) return;
            else if (e.code === 'KeyW') act = theme.pick;
            else if (theme.isOpen()) return;
            else if (dir && e.shiftKey) act = () => { const n = full ? null : neighbour(dir); if (n) swap(ws().focus, n); else if (!e.repeat) lean(dir); };
            else if (dir) act = () => { const n = neighbour(dir); if (n) focus(n); else if (!e.repeat) lean(dir); };
            else if (e.code === 'KeyO') act = () => { if (!e.repeat) { lookAll(); peeked = e.timeStamp; } };
            else if (e.code === 'KeyC') act = desktop.calendar;
            else if (e.code === 'KeyA') act = desktop.center;
            else if (e.code === 'Escape') act = desktop.lock;
            else if (e.code === 'KeyF') act = toggleFull;
            else if (e.code === 'KeyQ') act = () => dismiss();
            else if (e.code === 'KeyZ' && gone) act = undoClose;
            else if (e.code === 'Enter') act = () => openTerm();
            if (act) { e.preventDefault(); e.stopPropagation(); act(); }
            return;
        }
        // Vim keys and arrows walk the project list
        const row = document.activeElement?.closest?.('.list li');
        if (row && !e.ctrlKey && !e.metaKey && ['j', 'k', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
            e.preventDefault();
            const next = e.key === 'j' || e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling;
            next?.querySelector('button').focus();
        }
    }, true);

    // Held rather than tapped, Alt+O is a peek: let go and you're in the one you picked
    let peeked = 0;
    addEventListener('keyup', (e) => {
        if (e.code !== 'KeyO' && e.key !== 'Alt') return;
        if (view.still() && peeked && e.timeStamp - peeked > 450) toSpace(view.marked());
        peeked = 0;
    }, true);

    // Hold Alt and every key shows up on the thing it works on
    const hints = document.getElementById('hints');
    const KEY_OF = { left: 'H', down: 'J', up: 'K', right: 'L' };
    let holding = 0;
    const key = (...names) => names.map((n) => Object.assign(document.createElement('kbd'), { textContent: n }));

    function drawHints() {
        const box = desk.getBoundingClientRect();
        const all = [];
        const put = (x, y, kind, ...what) => {
            const el = document.createElement('div');
            el.className = kind;
            el.style.left = `${x}px`;
            el.style.top = `${y}px`;
            el.append(...what);
            all.push(el);
        };
        const under = (el, ...names) => {
            const r = el.getBoundingClientRect();
            put(r.x + r.width / 2, r.bottom + 3, 'hint', ...key(...names));
        };
        under(document.getElementById('menu-open'), 'D');
        under(bar, 'Ctrl', '1 – 9');
        under(document.getElementById('clock'), 'C');
        under(document.getElementById('center-open'), 'A');
        if (ws().root) {
            const { x, y, w } = full ? { x: 0, y: 0, w: box.width } : rects[ws().focus];
            const title = wins[ws().focus].querySelector('.title').getBoundingClientRect();
            for (const [cls, name] of [['.t-full', 'F'], ['.t-close', 'Q']]) {
                const r = wins[ws().focus].querySelector(cls).getBoundingClientRect();
                // The window may still be gliding, so measure from its own corner
                put(box.x + x + w - (title.right - r.x - r.width / 2), box.y + y + title.height + 3, 'hint', ...key(name));
            }
            const next = {};
            if (!full) for (const [dir, name] of Object.entries(KEY_OF)) { const n = neighbour(dir); if (n) (next[n] ??= []).push(name); }
            for (const [id, names] of Object.entries(next)) {
                const r = rects[id];
                put(box.x + r.x + r.w / 2, box.y + r.y + r.h / 2, 'hint big', ...key(...names));
            }
        }
        const rest = [['Enter', 'terminal'], ['O', 'all workspaces'], ['W', 'wallpaper'], ['–', 'quieter'], ['=', 'louder'], ['Esc', 'lock']];
        if (gone) rest.unshift(['Z', 'undo close']);
        put(innerWidth / 2, innerHeight - 24, 'hint rest pill', ...rest.map(([k, what]) => {
            const s = document.createElement('span');
            s.append(...key(k), what);
            return s;
        }));
        hints.replaceChildren(...all);
    }
    function hideHints() {
        clearTimeout(holding);
        hints.hidden = true;
        document.body.classList.remove('hinting');
    }
    addEventListener('keydown', (e) => {
        if (e.key === 'Alt') {
            if (e.repeat || e.ctrlKey || e.shiftKey || e.metaKey) return;
            clearTimeout(holding);
            holding = setTimeout(() => {
                if (!tiling.matches || view.on() || desktop.locked() || menu.open || theme.isOpen() || document.querySelector('.panel:popover-open, .osd:popover-open')) return;
                drawHints();
                hints.hidden = false;
                document.body.classList.add('hinting');
            }, 400);
            return;
        }
        clearTimeout(holding);
        if (hints.hidden) return;
        // Walking between windows: the keys move along
        if (DIRS[e.code] || e.key === 'Shift') setTimeout(() => { if (!hints.hidden) drawHints(); });
        else hideHints();
    }, true);
    addEventListener('keyup', (e) => {
        if (e.key !== 'Alt') return;
        if (!hints.hidden) e.preventDefault(); // or some browsers open their own menu
        hideHints();
    }, true);
    addEventListener('blur', hideHints);
    addEventListener('pointerdown', hideHints, true);

    // Scrolling over the workspaces walks through the ones in use
    let scrolled = 0;
    bar.addEventListener('wheel', (e) => {
        e.preventDefault();
        const by = Math.sign(e.deltaY || e.deltaX);
        if (!by || e.timeStamp - scrolled < 180) return;
        const used = tabs.map(({ n }) => n).filter((n) => spaces[n].root || n === current);
        const next = used[used.indexOf(current) + by];
        scrolled = e.timeStamp;
        if (!next) { slime.kick({ l: by * 420, r: by * 420 }); return; }
        toSpace(next);
    }, { passive: false });

    // ---- start ----

    restore();
    addEventListener('pagehide', saveNow);

    document.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => open(b.dataset.open, b)));
    new ResizeObserver(render).observe(desk);
    tiling.addEventListener('change', () => { full = false; view.finish(); render(); });

    function fromHash() {
        const id = { terminal: 'linux', work: 'projects', about: 'home' }[location.hash.slice(1)] ?? location.hash.slice(1);
        if (Object.hasOwn(wins, id)) open(id);
    }
    addEventListener('hashchange', fromHash);
    setTimeout(fromHash); // once `wm` itself exists
    removeEventListener('load', noDesktop); // see index.html

    return {
        open,
        menu: openMenu,
        all: lookAll,
        add,
        close,
        settle,
        uniqueName,
        rename,
        refocus: () => { if (ws().root) enter(ws().focus); },
        focused: () => (ws().root ? ws().focus : null),
        isOpen: (id) => Boolean(spaceOf(id)),
    };
})();

// Fetch and boot the kernel straight away, so it's ready by the time anyone looks.
// Phones and people saving data get a button instead: it's about 10 MB.
setVm('off');
if (isMobile() || navigator.connection?.saveData) {
    vmSay('Linux is off', 'It’s a real kernel, about 10 MB to download.');
} else if (document.readyState === 'complete') {
    bootLinux();
} else {
    addEventListener('load', bootLinux, { once: true });
}
