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
    const tasks = document.getElementById('tasks');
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
    let fresh = null;    // a window that was just opened
    let origin = null;   // where on screen it was opened from
    let gone = null;     // the window closed last, while that can still be undone

    // Phones have no tray, so the control center joins the switcher
    const moreTask = document.createElement('button');
    moreTask.type = 'button';
    moreTask.textContent = 'controls';
    moreTask.popoverTargetElement = document.getElementById('center');

    const bar = document.getElementById('spaces');
    const tabs = Object.keys(spaces).map(Number).map((n) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.hidden = true;
        b.append(String(n), document.createElement('span'));
        b.addEventListener('click', () => toSpace(n));
        bar.append(b);
        return { n, b };
    });

    const ws = () => spaces[current];
    const isTerm = (id) => id === 'linux' || id.startsWith('term-');
    const leaves = (n) => (!n ? [] : typeof n === 'string' ? [n] : [...leaves(n.a), ...leaves(n.b)]);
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

    function render() {
        const { root, focus } = ws();
        const W = desk.clientWidth, H = desk.clientHeight;
        const handles = [];
        rects = {};
        if (root) measure(root, 0, 0, W, H, rects, handles);

        const single = !tiling.matches || full;
        const first = drawn === null;
        const slide = first || drawn === current || !tiling.matches || calm.matches ? 0 : Math.sign(current - drawn) * innerWidth;
        if (!first && drawn !== current) previous = drawn;
        drawn = current;
        let nth = 0;
        for (const [id, el] of Object.entries(wins)) {
            const shown = id in rects && (!single || id === focus);
            const wasHidden = el.hidden;
            if (!shown && slide) ghost(el, { translate: ['0px', `${-slide}px`] }, 450, EASE);
            el.hidden = !shown;
            el.classList.toggle('focused', shown && id === focus);
            if (!shown) continue;
            const r = single ? { x: 0, y: 0, w: W, h: H } : rects[id];
            if (wasHidden) { el.classList.add('placing'); requestAnimationFrame(() => el.classList.remove('placing')); }
            el.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
            if (!wasHidden && !first) continue;
            if (first) popIn(el, 70 * nth++);
            else if (slide) slideIn(el, slide);
            else if (id === fresh && origin) growIn(el, r);
            else if (id === fresh) popIn(el);
        }
        fresh = null;

        desk.querySelectorAll('.gap').forEach((g) => g.remove());
        if (!single) handles.forEach(addHandle);
        empty.hidden = Boolean(root);

        drawSpaces();
        tasks.replaceChildren(...Object.values(spaces).flatMap((s) => leaves(s.root)).map((id) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = nameOf(id);
            b.setAttribute('aria-current', String(id === focus));
            b.addEventListener('click', () => open(id));
            return b;
        }), moreTask);
        if (!tiling.matches) tasks.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
        document.title = root && focus !== 'home' ? `${nameOf(focus)} · Sreehari Anil` : 'Sreehari Anil';
        placeKeyboard();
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

    // Workspaces in use, the one on screen, and the next free one, so there's always somewhere
    // to go with the mouse. Each is named after the window you were last in.
    function drawSpaces() {
        desktop.space(current);
        const free = tabs.find(({ n }) => !spaces[n].root && n !== current)?.n;
        for (const { n, b } of tabs) {
            const { root, focus } = spaces[n];
            const show = Boolean(root) || n === current || n === free;
            if (show && b.hidden && drawn !== null) popIn(b);
            b.hidden = !show;
            b.lastChild.textContent = root ? nameOf(focus) : '';
            const inside = root ? leaves(root).map(nameOf).join(', ') : 'empty';
            b.title = inside;
            b.setAttribute('aria-label', `Workspace ${n}: ${inside}`);
            b.setAttribute('aria-current', String(n === current));
        }
        // Name them all only if the whole bar fits and the clock stays in the middle
        bar.classList.remove('many');
        bar.classList.toggle('many', bar.offsetWidth > innerWidth / 2 - 200 || bar.closest('.bar').scrollWidth > innerWidth);
    }

    function addHandle(h) {
        const g = document.createElement('div');
        g.className = `gap ${h.row ? 'gap-row' : 'gap-col'}`;
        g.style.cssText = `left:${h.x}px;top:${h.y}px;width:${h.w}px;height:${h.h}px`;
        g.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            const box = desk.getBoundingClientRect();
            document.body.classList.add('resizing');
            const move = (ev) => {
                const at = (h.row ? ev.clientX - box.left : ev.clientY - box.top) - h.from;
                h.node.ratio = Math.min(0.82, Math.max(0.18, at / h.span));
                render();
            };
            const up = () => {
                document.body.classList.remove('resizing');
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

    // The phone keyboard sits under whichever shell is on screen
    function placeKeyboard() {
        const id = ws().root && ws().focus;
        const wasLinux = v86Mode;
        v86Mode = Boolean(id) && isTerm(id);
        const shell = v86Mode || id === 'fakesh';
        document.body.classList.toggle('shell-open', shell);
        if (isMobile() && shell && wasLinux !== v86Mode) updateMobileSuggestions(v86Mode ? 'linux' : 'mock');
    }

    // ---- actions ----

    // Give the keyboard to whatever in the window wants it
    function enter(id) {
        if (terms.has(id)) terms.get(id).focus();
        else if (id === 'linux' && !vmBoot.hidden) vmBoot.focus();
        else if (id === 'fakesh') input.focus({ preventScroll: true });
        else if (id === 'projects') wins.projects.querySelector('.list button').focus();
        else wins[id].focus({ preventScroll: true });
    }

    function focus(id, take = true) {
        const s = spaceOf(id);
        if (!s) return;
        if (s !== current) full = false;
        current = s;
        ws().focus = id;
        render();
        if (take) enter(id);
    }

    function open(id, from) {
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
        if (ws().root) enter(ws().focus); else document.getElementById('empty-open').focus();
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
            // Another window to swap with, or a workspace to go to
            const under = (ev) => document.elementsFromPoint(ev.clientX, ev.clientY).map((n) => n.closest?.('.win, .spaces button')).find((w) => w && w !== el);
            let over = null;
            el.classList.add('dragging');
            const move = (ev) => {
                const next = under(ev);
                if (next !== over) { over?.classList.remove('drop'); next?.classList.add('drop'); over = next; }
            };
            const end = (ev) => {
                el.classList.remove('dragging');
                over?.classList.remove('drop');
                removeEventListener('pointermove', move);
                removeEventListener('pointerup', end);
                removeEventListener('pointercancel', end);
                const tab = tabs.find(({ b }) => b === over);
                ws().focus = id;
                if (ev.type !== 'pointerup' || !over) { render(); enter(id); }
                else if (tab) send(tab.n);
                else { swap(id, over.dataset.win); enter(id); }
            };
            addEventListener('pointermove', move);
            addEventListener('pointerup', end);
            addEventListener('pointercancel', end);
        });
    }
    for (const [id, el] of Object.entries(wins)) frame(id, el);

    // ---- the "open anything" menu ----

    const menu = document.getElementById('menu');
    const filter = document.getElementById('menu-filter');
    const list = document.getElementById('menu-list');

    function fillMenu() {
        const q = filter.value.trim().toLowerCase();
        const items = Object.entries(wins).map(([id, el]) => ({
            name: nameOf(id),
            also: el.dataset.name, // so `linux` still finds the terminal that has vim in it
            comment: spaceOf(id) ? `on workspace ${spaceOf(id)}` : '',
            run: () => open(id),
        }));
        if (vmState === 'running') {
            const room = terms.size < MAX_TERMS;
            // The VM sends this list when it boots
            items.push(...[{ name: 'new terminal', comment: 'Another shell in the same Linux' }, ...vmApps].map((app) => ({
                name: app.name.toLowerCase(),
                comment: room ? app.comment : 'Close a terminal first',
                off: !room,
                run: () => openTerm(app.id ? app : null),
            })));
        }
        items.push(
            { name: 'control center', comment: 'Alt A', run: desktop.center },
            { name: 'wallpaper', comment: 'Alt W', run: theme.pick },
            { name: 'lock', comment: 'Alt Esc', run: desktop.lock },
            { name: 'reset layout', comment: 'Every window back where it started', run: resetLayout },
        );
        list.replaceChildren(...items.filter((i) => i.name.includes(q) || i.also?.includes(q)).map((item) => {
            const li = document.createElement('li');
            const b = document.createElement('button');
            b.type = 'button';
            b.disabled = Boolean(item.off);
            b.textContent = item.name;
            if (item.comment) {
                const note = document.createElement('small');
                note.textContent = item.comment;
                b.append(note);
            }
            b.addEventListener('click', () => closeMenu(item.run));
            li.append(b);
            return li;
        }));
        if (!list.children.length) list.innerHTML = '<li class="none">Nothing by that name.</li>';
    }
    function openMenu(from = null) {
        if (menu.open) { closeMenu(); return; }
        if (terms.size >= MAX_TERMS) settle();
        filter.value = '';
        fillMenu();
        menu.showModal();
        // Opened with the logo, it flies out of the logo
        menu.away = null;
        const r = from?.getBoundingClientRect();
        if (r?.width) {
            const m = menu.getBoundingClientRect();
            menu.away = { opacity: 0, translate: `${r.x + r.width / 2 - m.x - m.width / 2}px ${r.y + r.height / 2 - m.y - m.height / 2}px`, scale: 0.08 };
            if (!calm.matches) menu.animate([menu.away, { opacity: 1, offset: 0.35 }, { opacity: 1, translate: '0px 0px', scale: 1 }], { duration: 420, easing: 'cubic-bezier(.2, .9, .2, 1)' });
        } else {
            popIn(menu);
        }
        if (!calm.matches) menu.animate({ opacity: [0, 1] }, { duration: 200, pseudoElement: '::backdrop' });
    }
    function closeMenu(then) {
        // Nothing chosen: back to where it came from
        if (!then && menu.away) {
            theme.shut(menu, () => [
                menu.animate([{ opacity: 1, translate: '0px 0px', scale: 1 }, { opacity: 1, offset: 0.6 }, menu.away], { duration: 280, easing: 'cubic-bezier(.5, 0, .3, 1)', fill: 'forwards' }),
                menu.animate({ opacity: [1, 0] }, { duration: 280, pseudoElement: '::backdrop', fill: 'forwards' }),
            ], 280);
            return;
        }
        theme.shut(menu, () => [
            menu.animate({ opacity: [1, 0], scale: [1, 0.86] }, { duration: 180, easing: 'cubic-bezier(.4, 0, .6, 1)', fill: 'forwards' }),
            menu.animate({ opacity: [1, 0] }, { duration: 180, pseudoElement: '::backdrop', fill: 'forwards' }),
        ], 180, then);
    }
    menu.addEventListener('cancel', (e) => { e.preventDefault(); closeMenu(); });
    filter.addEventListener('input', fillMenu);
    menu.addEventListener('keydown', (e) => {
        const buttons = [...list.querySelectorAll('button:enabled')];
        const at = buttons.indexOf(document.activeElement);
        if (e.key === 'Enter' && at < 0) { e.preventDefault(); buttons[0]?.click(); }
        if (e.key === 'ArrowDown') { e.preventDefault(); buttons[Math.min(at + 1, buttons.length - 1)]?.focus(); }
        if (e.key === 'ArrowUp') { e.preventDefault(); (buttons[at - 1] ?? filter).focus(); }
    });
    menu.addEventListener('click', (e) => { if (e.target === menu) closeMenu(); });
    document.getElementById('menu-open').addEventListener('click', (e) => openMenu(e.currentTarget));
    document.getElementById('empty-open').addEventListener('click', (e) => openMenu(e.currentTarget));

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
        if (e.altKey && !e.ctrlKey && !e.metaKey) {
            const dir = DIRS[e.code];
            let act = null;
            if (e.code === 'KeyD' && !theme.isOpen()) act = () => openMenu();
            else if (menu.open) return;
            else if (e.code === 'KeyW') act = theme.pick;
            else if (theme.isOpen()) return;
            else if (dir && e.shiftKey) act = () => { if (!full) swap(ws().focus, neighbour(dir)); };
            else if (dir) act = () => { const n = neighbour(dir); if (n) focus(n); };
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
        const rest = [['Enter', 'terminal'], ['W', 'wallpaper'], ['–', 'quieter'], ['=', 'louder'], ['Esc', 'lock']];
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
                if (!tiling.matches || desktop.locked() || menu.open || theme.isOpen() || document.querySelector('.panel:popover-open, .osd:popover-open')) return;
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
        if (!next) return;
        scrolled = e.timeStamp;
        toSpace(next);
    }, { passive: false });

    // ---- start ----

    restore();
    addEventListener('pagehide', saveNow);

    document.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => open(b.dataset.open, b)));
    new ResizeObserver(render).observe(desk);
    tiling.addEventListener('change', () => { full = false; render(); });

    function fromHash() {
        const id = { terminal: 'linux', work: 'projects', about: 'home' }[location.hash.slice(1)] ?? location.hash.slice(1);
        if (Object.hasOwn(wins, id)) open(id);
    }
    addEventListener('hashchange', fromHash);
    setTimeout(fromHash); // once `wm` itself exists

    return {
        open,
        menu: () => openMenu(),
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
