// The parts of the desktop around the windows: the clock and its calendar, the control
// center, notifications and the lock screen.

const desktop = (() => {
    const $ = (id) => document.getElementById(id);
    const calm = matchMedia('(prefers-reduced-motion: reduce)');

    // ---- panels that drop down from the bar ----

    // Firefox takes a closed popover off the screen at once, so it's held there while it leaves
    document.addEventListener('beforetoggle', (e) => {
        const el = e.target;
        if (!el.matches('.panel, .context, .osd')) return;
        clearTimeout(el.leaving);
        const leaves = e.newState === 'closed' && !calm.matches;
        // Opened again on its way out, it has to stay displayed or it would start over
        if (leaves) el.setAttribute('data-closing', '');
        else if (e.newState === 'open') el.addEventListener('toggle', () => { if (el.matches(':popover-open')) el.removeAttribute('data-closing'); }, { once: true });
        const landed = () => {
            // On a slow computer it may still be on its way
            if (el.getAnimations({ subtree: true }).some((a) => a instanceof CSSTransition && a.playState === 'running')) { el.leaving = setTimeout(landed, 30); return; }
            el.removeAttribute('data-closing');
            el.landed?.();
        };
        if (leaves) el.leaving = setTimeout(landed, 400);
        else if (e.newState === 'closed') landed();
    }, true);

    // A pill in the bar turns into its panel, face and all. See .panel in style.css
    function panel(el, button, onOpen) {
        const pill = button.closest('.pill');
        const surface = document.createElement('div');
        surface.className = 'surface';
        const face = document.createElement('div');
        face.className = 'bar pill-face';
        face.setAttribute('aria-hidden', 'true'); // the real one is still there for screen readers
        el.prepend(surface, face);
        const scroller = el.querySelector('.panel-in');
        const parts = [...pill.querySelectorAll('[data-part]')];
        const same = (to, from) => { if (to.innerHTML !== from.innerHTML) to.innerHTML = from.innerHTML; };
        const copyFace = () => {
            const copy = pill.cloneNode(true);
            for (const n of copy.querySelectorAll('[id]')) { n.dataset.id = n.id; n.removeAttribute('id'); }
            for (const b of copy.querySelectorAll('button')) { b.removeAttribute('popovertarget'); b.tabIndex = -1; }
            face.replaceChildren(copy);
        };
        // Where the pill is, and where each thing on it is going
        const measure = () => {
            const r = pill.getBoundingClientRect();
            el.style.setProperty('--under', `${r.left + r.width / 2}px`);
            el.style.setProperty('--pill-top', `${r.top}px`);
            el.style.setProperty('--pill-width', `${r.width}px`);
            el.style.setProperty('--pill-right', `${innerWidth - r.right - 14}px`);
            const view = scroller.getBoundingClientRect();
            for (const part of parts) {
                const copy = face.querySelector(`[data-part="${part.dataset.part}"]`);
                const to = el.querySelector(`[data-lands="${part.dataset.part}"]`);
                if (to && 'mirror' in to.dataset) same(to, part);
                const a = part.getBoundingClientRect();
                const b = to?.getBoundingClientRect();
                // Nothing to travel to if it's hidden or scrolled out of sight
                const goes = a.width > 0 && b?.width > 0 && b.top >= view.top && b.bottom <= view.bottom;
                copy.toggleAttribute('data-goes', goes);
                to?.toggleAttribute('data-comes', goes);
                if (!goes) continue;
                copy.style.setProperty('--dx', `${b.left + b.width / 2 - a.left - a.width / 2}px`);
                copy.style.setProperty('--dy', `${b.top + b.height / 2 - a.top - a.height / 2}px`);
                copy.style.setProperty('--ds', b.width / a.width);
                copy.style.setProperty('--to', getComputedStyle(to).color);
            }
        };
        // The clock ticks and the icons change while it's open
        const watch = new MutationObserver(() => {
            const copies = face.querySelectorAll('[data-part], [data-wx-box]');
            pill.querySelectorAll('[data-part], [data-wx-box]').forEach((from, i) => {
                copies[i].className = from.className;
                copies[i].hidden = from.hidden;
                if (from.dataset.state) copies[i].dataset.state = from.dataset.state;
                if (from.dataset.part) same(copies[i], from);
            });
            measure();
        });
        addEventListener('resize', () => { if (pill.hasAttribute('data-away')) measure(); });
        el.measure = measure;
        el.landed = () => { watch.disconnect(); pill.removeAttribute('data-away'); };

        // A second click without moving the mouse means "close", whatever is under it by now
        let spot = null;
        button.addEventListener('click', (e) => { spot = e.detail ? [e.clientX, e.clientY] : null; });
        const near = (e) => spot && Math.hypot(e.clientX - spot[0], e.clientY - spot[1]) < 6;
        addEventListener('pointermove', (e) => { if (!near(e)) spot = null; });
        el.addEventListener('click', (e) => {
            if (!near(e)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            el.hidePopover();
        }, true);

        el.addEventListener('beforetoggle', (e) => {
            if (e.newState !== 'open') {
                // You may have scrolled since, so look again where everything leaves from
                if (face.getAnimations({ subtree: true }).length) return;
                el.setAttribute('data-still', '');
                measure();
                void el.offsetWidth;
                el.removeAttribute('data-still');
                return;
            }
            onOpen();
            // It has to be displayed to be measured
            el.setAttribute('data-closing', '');
            if (!pill.hasAttribute('data-away')) {
                copyFace();
                scroller.scrollTop = 0;
            }
            measure();
            pill.setAttribute('data-away', '');
            watch.observe(pill, { subtree: true, childList: true, characterData: true, attributes: true });
        });
        // Closing it hands the keyboard back to the window you were in
        el.addEventListener('toggle', (e) => {
            const at = document.activeElement;
            if (e.newState === 'closed' && (at === button || at === document.body || el.contains(at))) wm.refocus();
        });
    }

    // ---- the clock ----

    const clock = $('clock');
    const lock = $('lock');
    const center = $('center');
    const show = (el, text) => { if (el.textContent !== text) el.textContent = text; };
    // Each digit that changed rolls up out of the way of the new one
    function roll(el, text, time = 700) {
        const slots = [...el.children];
        if (slots.length !== text.length) {
            el.replaceChildren(...[...text].map((c) => {
                const slot = document.createElement('span');
                slot.className = 'digit';
                slot.textContent = c;
                return slot;
            }));
            return;
        }
        [...text].forEach((c, i) => {
            const slot = slots[i];
            const old = slot.dataset.to ?? slot.textContent;
            if (old === c) return;
            if (calm.matches || document.hidden) { slot.textContent = c; return; }
            slot.dataset.to = c;
            const [out, into] = [old, c].map((t) => { const b = document.createElement('b'); b.textContent = t; return b; });
            slot.replaceChildren(out, into);
            const how = { duration: time, easing: 'cubic-bezier(.3, 1.25, .5, 1)', fill: 'both', delay: time / 10 * (text.length - 1 - i) };
            out.animate({ translate: ['0 0', '0 -100%'] }, how);
            into.animate({ translate: ['0 100%', '0 0'] }, how).onfinish = () => {
                if (slot.dataset.to !== c) return;
                delete slot.dataset.to;
                slot.textContent = c;
            };
        });
    }
    function tick() {
        const now = new Date();
        const parts = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' }).formatToParts(now);
        const part = (type) => parts.find((p) => p.type === type)?.value ?? '';
        const [h, m, half] = [part('hour').padStart(2, '0'), part('minute').padStart(2, '0'), part('dayPeriod').toUpperCase()];
        show($('clock-date'), now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }));
        show($('clock-time'), `${h}:${m}${half && ` ${half}`}`);
        const long = now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
        show($('center-date'), long);
        if (!lock.open) return;
        roll($('lock-hour'), h);
        roll($('lock-minute'), m);
        $('lock-time').setAttribute('aria-label', `${h}:${m} ${half}`.trim());
        show($('lock-half'), half);
        show($('lock-date'), long);
        const hour = now.getHours();
        show($('lock-hello'), hour < 5 ? 'Still up?' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening');
    }
    tick();
    setInterval(tick, 1000);

    // ---- the calendar ----

    const calendar = $('calendar');
    const weeks = $('calendar-weeks');
    let month = new Date(); // any day in the month on show
    let picked = null;      // the day you clicked, as a date string
    const title = document.createElement('span');
    $('month-now').append(title);

    // Weeks start on a different day depending on where you are. Not every browser will say.
    const locale = new Intl.Locale(navigator.language).maximize();
    const week = locale.getWeekInfo?.() ?? locale.weekInfo;
    const sundayFirst = /^(US|IN|CA|JP|KR|BR|MX|IL|PH|TW|HK|ZA|PK|BD)$/.test(locale.region);
    const firstDay = week ? week.firstDay % 7 : sundayFirst ? 0 : 1;

    function drawMonth() {
        const y = month.getFullYear(), m = month.getMonth();
        title.textContent = month.toLocaleDateString([], { month: 'long', year: 'numeric' });
        const blanks = (new Date(y, m, 1).getDay() - firstDay + 7) % 7;
        const last = new Date(y, m + 1, 0).getDate();
        const today = new Date().toDateString();
        // Always six rows, so the buttons stay put while you flick through
        weeks.replaceChildren(...Array.from({ length: 6 }, (_, w) => {
            const tr = document.createElement('tr');
            for (let d = 0; d < 7; d++) {
                const day = w * 7 + d - blanks + 1;
                const td = tr.insertCell();
                if (day < 1 || day > last) continue;
                const date = new Date(y, m, day);
                const b = document.createElement('button');
                b.type = 'button';
                b.textContent = day;
                b.dataset.date = date.toDateString();
                b.setAttribute('aria-label', date.toLocaleDateString([], { dateStyle: 'full' }));
                b.setAttribute('aria-pressed', String(b.dataset.date === picked));
                if (b.dataset.date === today) b.setAttribute('aria-current', 'date');
                td.append(b);
            }
            return tr;
        }));
    }
    // A click circles a day, and another click clears it
    weeks.addEventListener('click', (e) => {
        const day = e.target.closest('button')?.dataset.date;
        if (!day) return;
        picked = day === picked ? null : day;
        for (const b of weeks.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.date === picked));
    });
    // Months lie side by side on a strip, and a spring pulls the strip along. The one on show is
    // always the real one; the ones it leaves behind are copies, gone once the strip stops.
    let page = 0;
    let past = []; // { page, weeks, title }
    let width = 0;
    const strip = spring({ at: 0 }, ({ at }) => {
        for (const p of [{ page, weeks, title }, ...past]) {
            const off = p.page - at;
            p.weeks.style.translate = off ? `${off * width}px` : '';
            p.title.style.translate = off ? `${off * 60}px` : '';
            p.title.style.opacity = off ? Math.max(0, 1 - Math.abs(off) * 2.2) : '';
        }
    }, { at: [210, 23, 0.001] }, () => leave(() => true));
    function leave(gone) {
        past = past.filter((p) => {
            if (!gone(p)) return true;
            p.weeks.remove();
            p.title.remove();
            return false;
        });
    }
    function copy(el) {
        const c = el.cloneNode(true);
        c.removeAttribute('id');
        c.classList.add('past');
        c.setAttribute('aria-hidden', 'true');
        c.inert = true;
        el.after(c);
        return c;
    }
    function turnMonth(by) {
        if (weeks.contains(document.activeElement)) calendar.focus(); // that day is about to go
        const was = month;
        month = by ? new Date(was.getFullYear(), was.getMonth() + by, 1) : new Date();
        // However far away today is, it's one slide
        const way = Math.sign((month.getFullYear() - was.getFullYear()) * 12 + month.getMonth() - was.getMonth());
        if (way) {
            width = calendar.offsetWidth;
            past.push({ page, weeks: copy(weeks), title: copy(title) });
            page += way;
            leave((p) => p.page === page); // turned back before it was gone
        }
        drawMonth();
        if (way) strip.to({ at: page });
    }
    function openMonth() {
        picked = null;
        month = new Date();
        drawMonth();
        strip.set({ at: page });
        leave(() => true);
    }
    for (let d = 0; d < 7; d++) {
        const th = document.createElement('th');
        th.scope = 'col';
        const day = new Date(2023, 0, 1 + firstDay + d); // the 1st was a Sunday
        th.textContent = day.toLocaleDateString([], { weekday: 'short' }).slice(0, 2);
        th.setAttribute('aria-label', day.toLocaleDateString([], { weekday: 'long' }));
        $('calendar-days').append(th);
    }
    $('month-back').addEventListener('click', () => turnMonth(-1));
    $('month-next').addEventListener('click', () => turnMonth(1));
    $('month-now').addEventListener('click', () => turnMonth(0));
    calendar.addEventListener('keydown', (e) => {
        const by = { ArrowLeft: -1, ArrowRight: 1, h: -1, l: 1 }[e.key];
        if (by && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); turnMonth(by); }
    });
    panel(calendar, clock, openMonth);

    // ---- Linux, wherever it's shown ----

    let asking = 0;

    function ring(name, part, value, note) {
        const el = $(`ring-${name}`);
        el.style.setProperty('--part', Math.round(part * 100));
        el.querySelector('b').textContent = value;
        el.querySelector('small').textContent = note;
    }

    function drawLinux() {
        const on = vmState === 'running';
        const words = { off: 'Off', loading: 'Downloading', booting: 'Starting', running: 'Running' }[vmState];
        show($('tile-linux'), words);
        show($('chip-linux'), words);
        show($('lock-linux'), 'Linux');
        show($('center-up'), on ? 'Linux is running' : 'Linux is off');
        show($('lock-stats'), on ? 'Running in this tab' : vmState === 'off' ? 'Off. The power button starts it' : `${words}...`);
        $('lock-bar').hidden = !on;
        $('center-term').disabled = on && terms.size >= MAX_TERMS;
        ring('terms', terms.size / MAX_TERMS, terms.size, `of ${MAX_TERMS}`);
        if (!on) ring('memory', 0, '0', 'MB');
        drawToggles();
        clearInterval(asking);
        if (on && (lock.open || center.matches(':popover-open'))) {
            askStats();
            asking = setInterval(askStats, 1000);
        }
    }
    function stats([kernel, uptime, total, available]) {
        const up = Number(uptime);
        const [h, m, s] = [Math.floor(up / 3600), Math.floor(up / 60) % 60, up % 60];
        const mb = (kb) => Math.round(kb / 1024);
        const time = h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
        const used = total - available;
        const version = kernel.split('-')[0];
        show($('tile-linux'), version);
        show($('chip-linux'), `up ${time}`);
        show($('center-up'), `Linux up ${time}`);
        show($('lock-linux'), `Linux ${version}`);
        show($('lock-stats'), `up ${time}, ${mb(used)} of ${mb(total)} MB`);
        $('lock-bar').max = total;
        $('lock-bar').value = used;
        ring('memory', used / total, mb(used), `of ${mb(total)} MB`);
    }
    document.addEventListener('vmchange', drawLinux);

    // ---- switches ----

    const KEY = 'shell';
    const set = { night: false, silence: false, bright: 100, volume: 50, muted: false, auto: true, phase: '' };
    try { Object.assign(set, JSON.parse(localStorage.getItem(KEY))); } catch { /* first visit */ }
    let stayUp = false;
    let awake = null; // the browser's promise to keep the real screen on, which it drops when you leave the tab
    async function hold() {
        if (!stayUp) { await awake?.release(); awake = null; return; }
        if ('wakeLock' in navigator && !document.hidden) awake = await navigator.wakeLock.request('screen');
    }
    document.addEventListener('visibilitychange', () => { if (stayUp && !document.hidden) hold().catch(() => {}); });

    const switches = {
        linux: { on: () => vmState !== 'off', flip: () => (vmState === 'off' ? bootLinux() : stopLinux()) },
        full: {
            on: () => Boolean(document.fullscreenElement),
            can: () => document.fullscreenEnabled,
            flip: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()),
        },
        awake: {
            on: () => stayUp,
            flip: () => { stayUp = !stayUp; return hold(); },
        },
        night: {
            on: () => set.night,
            // Turning it off by hand also stops it coming back every sunset. Turning it on undoes that
            flip: () => { set.night = !set.night; set.auto = set.night; },
        },
        silence: { on: () => set.silence, flip: () => { set.silence = !set.silence; } },
    };
    function drawToggles() {
        for (const b of document.querySelectorAll('[data-toggle]')) {
            const s = switches[b.dataset.toggle];
            b.hidden = s.can ? !s.can() : false;
            b.setAttribute('aria-pressed', String(s.on()));
        }
        show($('tile-full'), switches.full.on() ? 'On' : 'Hide the browser');
        show($('bell'), set.silence ? 'do_not_disturb_on' : 'notifications');
    }
    for (const b of document.querySelectorAll('[data-toggle]')) {
        b.addEventListener('click', async (e) => {
            if (lock.open && e.detail) lock.focus(); // so typing goes back to the password
            try { await switches[b.dataset.toggle].flip(); } catch { /* the browser said no */ }
            keep();
        });
    }
    // Hold a switch and it swells while the ones beside it give way. Flip it and it wobbles.
    for (const [row, wide] of [['.tiles', 0], ['.rounds', 46], ['.lock-acts', 40]]) {
        const group = document.querySelector(row);
        const all = [...group.children];
        const keys = all.flatMap((_, i) => [`p${i}`, `r${i}`]);
        const s = spring(Object.fromEntries(keys.map((k) => [k, 0])), (at) => {
            const shown = all.map((b, i) => [b, i]).filter(([b]) => !b.hidden);
            const swell = shown.map(([, i], n) => at[`p${i}`] - 0.45 * ((at[`p${shown[n - 1]?.[1]}`] ?? 0) + (at[`p${shown[n + 1]?.[1]}`] ?? 0)));
            shown.forEach(([b, i], n) => {
                const icon = b.querySelector('.ms');
                icon.style.rotate = `${at[`r${i}`]}deg`;
                if (wide) (row === '.rounds' ? icon : b).style.width = `${wide + 10 * swell[n]}px`;
            });
            if (!wide && shown.length > 1) group.style.gridTemplateColumns = swell.map((p) => `${1 + 0.09 * p}fr`).join(' ');
        }, Object.fromEntries(keys.map((k) => [k, k[0] === 'p' ? [430, 15, 0.004] : [330, 11, 0.05]])), () => {
            if (keys.some((k) => s.goal[k])) return;
            group.style.gridTemplateColumns = '';
            for (const b of all) { b.style.width = ''; Object.assign(b.querySelector('.ms').style, { rotate: '', width: '' }); }
        });
        all.forEach((b, i) => {
            b.addEventListener('pointerdown', () => { if (!calm.matches && !b.disabled) s.to({ [`p${i}`]: 1 }); });
            // A quick tap, or the keyboard, gets the whole wobble too
            b.addEventListener('click', () => s.kick({ [`p${i}`]: 13, [`r${i}`]: b.getAttribute('aria-pressed') === 'true' ? -330 : 330 }));
        });
        for (const end of ['pointerup', 'pointercancel']) {
            addEventListener(end, () => { if (keys.some((k) => s.goal[k])) s.to(Object.fromEntries(keys.map((k) => [k, 0]))); }, true);
        }
    }
    function keep() {
        try { localStorage.setItem(KEY, JSON.stringify(set)); } catch { /* lasts until reload */ }
        drawToggles();
        drawShade();
    }

    // Night light and brightness are a tint over everything. To cover dialogs too it has to be
    // the last thing put in the browser's top layer, so it steps back in whenever one opens.
    const shade = $('shade');
    let hiding = 0;
    let dim = 0; // how far it has dimmed because nobody's there
    function drawShade() {
        const on = set.night || set.bright < 100 || dim > 0;
        // Even at 0 the page stays readable enough to find the slider again
        shade.style.setProperty('--dark', 1 - (1 - (100 - set.bright) / 100 * 0.72) * (1 - dim));
        shade.style.setProperty('--warm', set.night ? 1 : 0);
        clearTimeout(hiding);
        if (on && !shade.matches(':popover-open')) shade.showPopover();
        if (!on && shade.matches(':popover-open')) hiding = setTimeout(() => shade.hidePopover(), 400); // after it fades
    }
    function raiseShade() {
        if (!shade.matches(':popover-open')) return;
        shade.classList.add('still'); // no fading in again
        shade.hidePopover();
        shade.showPopover();
        shade.getBoundingClientRect();
        shade.classList.remove('still');
    }
    document.addEventListener('toggle', (e) => { if (e.target !== shade && e.newState === 'open') raiseShade(); }, true);

    // ---- brightness and volume ----

    const osd = $('osd');
    let osdGone = 0;
    const levels = {
        bright: {
            get: () => set.bright,
            put: (v) => { set.bright = v; drawShade(); },
            icon: (v) => (v > 66 ? 'brightness_high' : v > 33 ? 'brightness_medium' : 'brightness_low'),
        },
        volume: {
            get: () => (set.muted ? 0 : set.volume),
            put: (v) => { set.volume = v; set.muted = false; sound.level(v / 100); },
            icon: (v) => (set.muted ? 'volume_off' : v > 50 ? 'volume_up' : v > 0 ? 'volume_down' : 'volume_mute'),
        },
    };
    const sliders = {}; // their springs
    function drawLevel(name) {
        const v = levels[name].get();
        const slider = document.querySelector(`[data-level="${name}"]`);
        const input = slider.querySelector('input');
        if (Number(input.value) !== v) input.value = v;
        const s = sliders[name];
        if (!s) slider.style.setProperty('--at', v / 100);
        else if (slider.classList.contains('drag')) s.follow(v / 100);
        else s.to({ at: v / 100 });
        slider.classList.toggle('low', v < 14);
        show(slider.querySelector('.ms'), levels[name].icon(v));
        $('mute').setAttribute('aria-pressed', String(set.muted));
    }
    let saving = 0;
    function saveSoon() { clearTimeout(saving); saving = setTimeout(keep, 250); }

    function setLevel(name, v, loud = true) {
        const next = Math.max(0, Math.min(100, Math.round(v)));
        const stuck = next === levels[name].get();
        levels[name].put(next);
        drawLevel(name);
        if (name === 'volume' && loud) sound.play(stuck ? 'end' : 'level', next / 100);
        saveSoon();
    }
    function mute() {
        set.muted = !set.muted;
        if (!set.muted && !set.volume) set.volume = 30;
        sound.level(levels.volume.get() / 100);
        drawLevel('volume');
        if (!set.muted) sound.play('level', set.volume / 100);
        saveSoon();
    }
    // What pops up when you use the keys. The level is a string: every press plucks it, harder
    // the higher it is, and it settles on a spring. The shape beside it turns a notch each time
    // and grows more points on the way up.
    const pluck = {
        at: 0, atV: 0, goal: 0,     // where the grip is, its speed, and where it's going
        ring: 0, phase: 0,          // how hard the string still swings
        turn: 0, turnV: 0, turnTo: 0,
        push: 0, pushV: 0,          // the whole pill, when it hits either end
        last: 0, frame: 0,
    };
    const POINTS = ['circle', 'cookie4', 'cookie9', 'sunny', 'verySunny'];
    const LONG = 180, MID = 20;
    function drawString() {
        const p = pluck;
        const x = 6 + Math.max(0, Math.min(1, p.at)) * (LONG - 12);
        const end = x - 8;
        const swing = 9 * p.ring * (0.35 + 0.65 * Math.max(0, Math.min(1, p.goal)));
        let d = '';
        for (let i = 4; i <= end; i += 2) {
            // Tied down at both ends, like a real one
            const tied = Math.min(1, (i - 4) / 18, (end - i) / 18);
            d += `${d ? 'L' : 'M'}${i} ${(MID + swing * tied * Math.sin(i / 5.2 - p.phase)).toFixed(2)}`;
        }
        $('osd-wave').setAttribute('d', d);
        $('osd-rest').setAttribute('d', x + 8 < LONG - 4 ? `M${x + 8} ${MID}H${LONG - 4}` : '');
        // Moving fast stretches the grip thin, stopping squashes it
        const tall = 13 + Math.max(-4, Math.min(5, Math.abs(p.atV) * 2.2 - p.ring * 3));
        $('osd-grip').setAttribute('d', `M${x} ${MID - tall}V${MID + tall}`);
        $('osd-shape').style.rotate = `${p.turn}deg`;
        osd.style.transform = `translateX(${p.push}px) scale(${1 + Math.abs(p.push) / 260}, ${1 - Math.abs(p.push) / 160})`;
    }
    function swing(now) {
        const p = pluck;
        let left = Math.min(0.05, (now - p.last) / 1000);
        p.last = now;
        // Small steps, so it moves the same at 60 and 240 frames a second
        for (; left > 0; left -= 1 / 240) {
            const dt = Math.min(left, 1 / 240);
            p.atV += ((p.goal - p.at) * 320 - p.atV * 15) * dt;
            p.at += p.atV * dt;
            p.turnV += ((p.turnTo - p.turn) * 210 - p.turnV * 11) * dt;
            p.turn += p.turnV * dt;
            p.pushV += (-p.push * 520 - p.pushV * 14) * dt;
            p.push += p.pushV * dt;
            p.ring *= Math.exp(-2.6 * dt);
            p.phase += (9 + 16 * p.ring) * dt;
        }
        drawString();
        p.frame = osd.matches(':popover-open') ? requestAnimationFrame(swing) : 0;
    }
    function showOsd(name, from) {
        // Its slider is already moving, or has nowhere left to go
        if (center.matches(':popover-open')) { if (from === levels[name].get()) sliders[name].bump(from ? 1 : -1); return; }
        const p = pluck;
        const v = levels[name].get();
        const opening = !osd.matches(':popover-open');
        const changed = osd.dataset.name !== name;
        const silent = name === 'volume' && set.muted;
        osd.dataset.name = name;
        osd.classList.toggle('muted', silent);
        show($('osd-icon'), levels[name].icon(v));
        roll($('osd-num'), String(v), 380);
        show($('osd-said'), `${name === 'volume' ? 'Volume' : 'Brightness'} ${silent ? 'muted' : v}`);
        $('osd-shape').style.clipPath = shapes.clip(POINTS[Math.ceil(v / 25)], 0.8);

        p.goal = v / 100;
        const way = Math.sign(v - from);
        if (calm.matches) {
            Object.assign(p, { at: p.goal, atV: 0, ring: 0, turn: 0, turnTo: 0, push: 0 });
            drawString();
        } else {
            if (opening || changed) Object.assign(p, { at: from / 100, atV: 0, ring: 0 });
            if (opening) Object.assign(p, { push: 0, pushV: 0 });
            p.ring = silent ? p.ring * 0.3 : Math.min(1, p.ring + 0.6);
            p.turnTo += 360 / 8 * way;
            // Already at the end: the pill runs into it instead
            if (!way && !silent) p.pushV = (v ? 1 : -1) * 330;
            if (silent) $('osd-icon').animate({ rotate: ['0deg', '-22deg', '18deg', '-12deg', '6deg', '0deg'] }, { duration: 420 });
            else if (way) $('osd-icon').animate({ scale: [1, 1 + 0.28 * way, 1] }, { duration: 320, easing: 'cubic-bezier(.2, 1.6, .4, 1)' });
            drawString();
            if (!p.frame) { p.last = performance.now(); p.frame = requestAnimationFrame(swing); }
        }
        if (opening) osd.showPopover();
        clearTimeout(osdGone);
        osdGone = setTimeout(() => osd.hidePopover(), 1500);
    }

    // A notch of a mouse wheel is 5, and a trackpad moves it bit by bit
    function wheelStep(e) {
        const by = e.deltaMode ? 5 * Math.sign(e.deltaY) : Math.max(-5, Math.min(5, e.deltaY / 8));
        return -(Math.round(by) || Math.sign(by));
    }
    $('center-open').addEventListener('wheel', (e) => {
        e.preventDefault();
        if (!e.deltaY) return;
        const from = levels.volume.get();
        setLevel('volume', set.volume + wheelStep(e));
        showOsd('volume', from);
    }, { passive: false });

    for (const slider of document.querySelectorAll('[data-level]')) {
        const name = slider.dataset.level;
        const input = slider.querySelector('input');
        input.addEventListener('input', () => setLevel(name, Number(input.value)));
        // The grip squashes under your finger and stretches at speed. Past either end the whole
        // slider gives a little, then springs back.
        const grip = slider.querySelector('.grip');
        const s = spring({ at: levels[name].get() / 100, grab: 0, fast: 0, push: 0 }, ({ at, grab, fast, push }, v) => {
            slider.style.setProperty('--at', within(-0.015, at, 1.015));
            const tall = Math.min(0.2, Math.abs(v.at) * 0.05 + Math.abs(fast));
            grip.style.scale = `${1 + 0.8 * grab} ${1 - 0.2 * grab + tall}`;
            slider.style.transformOrigin = push > 0 ? 'left' : 'right';
            slider.style.transform = push ? `scale(${1 + Math.abs(push) / 340}, ${1 - Math.abs(push) / 130})` : '';
        }, { at: [300, 21, 0.0005], grab: [480, 17, 0.004], fast: [260, 26, 0.004], push: [520, 15] });
        s.follow = (at) => {
            const by = Math.abs(at - s.at.at);
            s.set({ at });
            s.kick({ fast: Math.min(3, by * 40) });
        };
        s.bump = (way) => { if (Math.abs(s.at.push) < 3) s.kick({ push: way * 330 }); };
        sliders[name] = s;
        // Follow the finger exactly while dragging, spring the rest of the time
        let from = null;
        input.addEventListener('pointerdown', (e) => { from = e.clientX; s.to({ grab: 1 }); });
        addEventListener('pointermove', (e) => {
            if (from === null) return;
            if (Math.abs(e.clientX - from) > 3) slider.classList.add('drag');
            const r = slider.parentElement.getBoundingClientRect(); // this one doesn't stretch
            const past = e.clientX > r.right - 12 ? e.clientX - r.right + 12 : Math.min(0, e.clientX - r.left - 12);
            s.to({ push: calm.matches ? 0 : rubber(past, 26) });
        });
        const letGo = () => {
            if (from === null) return;
            from = null;
            slider.classList.remove('drag');
            s.to({ grab: 0, push: 0 });
        };
        for (const end of ['pointerup', 'pointercancel']) addEventListener(end, letGo, true);
        input.addEventListener('lostpointercapture', letGo);
        const atEnd = (way) => levels[name].get() === (way > 0 ? 100 : 0);
        input.addEventListener('keydown', (e) => {
            const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
            if (way && !e.altKey && !e.repeat && atEnd(way)) s.bump(way);
        });
        slider.addEventListener('wheel', (e) => {
            e.preventDefault();
            const by = wheelStep(e);
            if (by && atEnd(by)) s.bump(Math.sign(by));
            setLevel(name, levels[name].get() + by);
        }, { passive: false });
        levels[name].put === levels.volume.put ? sound.level(levels.volume.get() / 100) : drawShade();
        drawLevel(name);
    }
    $('mute').addEventListener('click', mute);

    // Most systems keep the real volume keys to themselves. When one does reach the page it works
    // here too, and the system still gets it. Alt with - and = always works, even when locked.
    addEventListener('keydown', (e) => {
        const alt = e.altKey && !e.ctrlKey && !e.metaKey;
        const way = { AudioVolumeUp: 1, BrightnessUp: 1, AudioVolumeDown: -1, BrightnessDown: -1 }[e.key]
            ?? (alt ? { '=': 1, '+': 1, '-': -1, _: -1 }[e.key] ?? { Equal: 1, NumpadAdd: 1, Minus: -1, NumpadSubtract: -1 }[e.code] : 0);
        const muting = e.key === 'AudioVolumeMute' || (alt && !e.shiftKey && e.code === 'KeyM');
        if (!way && !muting) return;
        if (alt) e.preventDefault();
        e.stopImmediatePropagation();
        const name = !muting && (e.key.startsWith('Brightness') || (alt && e.shiftKey)) ? 'bright' : 'volume';
        const from = levels[name].get();
        if (!muting) setLevel(name, (name === 'volume' ? set.volume : set.bright) + 5 * way);
        else if (e.repeat) return;
        else mute();
        showOsd(name, from);
    }, true);

    document.addEventListener('fullscreenchange', () => {
        // The full screen page lands on top of an open lock screen
        if (lock.open) { lock.close(); lock.showModal(); lock.focus(); }
        drawToggles();
        raiseShade();
    });

    const LOW = 20;
    let warned = false;
    navigator.getBattery?.().then((b) => {
        // Brave and ungoogled Chromium keep the battery private, and computers without one have
        // nothing to say. All of them answer this. So does a full laptop on its charger, which
        // loses its icon until it's unplugged: better none than a made-up number.
        const unknown = () => b.charging && b.level === 1 && b.chargingTime === 0;
        const draw = () => {
            document.querySelectorAll('[data-battery]').forEach((el) => { el.hidden = unknown(); });
            if (unknown()) return;
            const n = Math.round(b.level * 100);
            show($('chip-battery'), `${n}%`);
            const icon = b.charging ? 'battery_charging_full' : n <= LOW ? 'battery_alert' : n > 80 ? 'battery_full' : n > 40 ? 'battery_4_bar' : 'battery_2_bar';
            document.querySelectorAll('.battery').forEach((el) => show(el, icon));
            ring('battery', b.level, n, b.charging ? 'charging' : '%');
            if (b.charging || n > LOW + 5) warned = false;
            else if (n <= LOW && !warned) { warned = true; notify('Battery is low', `${n}% left. Time to find the charger.`, { icon: 'battery_alert' }); }
        };
        b.addEventListener('levelchange', draw);
        b.addEventListener('chargingchange', () => {
            draw();
            if (!set.silence) sound.play(b.charging ? 'plug' : 'unplug');
            if (calm.matches) return;
            document.querySelectorAll('.battery').forEach((el) => el.animate(b.charging
                ? { scale: [1, 1.5, 0.9, 1.2, 1], color: ['var(--accent)', 'var(--accent)', 'currentColor'] }
                : { scale: [1, 0.75, 1] }, { duration: b.charging ? 900 : 350, easing: 'ease-out' }));
        });
        draw();
    }).catch(() => {});
    function drawNet() {
        show($('chip-net'), navigator.onLine ? 'Online' : 'Offline');
        show($('chip-net-icon'), navigator.onLine ? 'wifi' : 'wifi_off');
    }
    addEventListener('online', drawNet);
    addEventListener('offline', drawNet);
    drawNet();

    // ---- nobody there ----

    // The screen dims, then locks. Phones do this themselves, and Awake turns it off.
    const DIM = 3 * 60000;
    const LOCK = 5 * 60000;
    let active = performance.now();
    let mouse = [0, 0];
    function wake() {
        active = performance.now();
        if (!dim) return;
        dim = 0;
        shade.classList.remove('slow');
        drawShade();
    }
    for (const type of ['keydown', 'pointerdown', 'wheel', 'touchmove']) addEventListener(type, wake, { capture: true, passive: true });
    addEventListener('pointermove', (e) => {
        // Browsers can report a move when only the page under the mouse changed
        if (Math.hypot(e.screenX - mouse[0], e.screenY - mouse[1]) < 3) return;
        mouse = [e.screenX, e.screenY];
        wake();
    }, { capture: true, passive: true });
    document.addEventListener('visibilitychange', wake); // time spent in other tabs doesn't count

    setInterval(() => {
        followSun();
        if (stayUp || document.hidden || isMobile()) { wake(); return; }
        const idle = performance.now() - active;
        if (idle > LOCK && !lock.open) lockUp(true);
        const next = idle > LOCK + 60000 ? 0.85 : idle > DIM ? 0.55 : 0;
        if (next <= dim) return;
        dim = next;
        shade.classList.add('slow');
        drawShade();
    }, 1000);

    // ---- night light at sunset ----

    const DAY = 86400000;
    let sunTimes = null; // one sunrise and the sunset after it
    function followSun() {
        if (!sunTimes || !set.auto) return;
        const [rise, down] = sunTimes;
        const into = (((Date.now() - rise) % DAY) + DAY) % DAY; // time since the last sunrise, near enough
        const phase = into < down - rise ? 'day' : 'night';
        if (phase === set.phase) return;
        const was = set.night;
        set.phase = phase;
        set.night = phase === 'night';
        keep();
        if (!was && set.night) {
            const until = new Date(rise).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
            notify('Night light is on', `The sun is down where you are. It goes off around ${until}.`, { icon: 'bedtime', open: () => center.showPopover() });
        }
    }
    function sun(rise, down) { sunTimes = [rise, down]; followSun(); }

    // ---- the desktop's own menu ----

    const context = $('context');
    const items = [...context.querySelectorAll('button')];
    const acts = {
        term: () => openTerm(), menu: () => wm.menu(), all: () => wm.all(), walls: () => theme.pick(), lock: () => lockUp(),
        full: () => Promise.resolve(switches.full.flip()).catch(() => {}),
    };
    function closeContext() { if (context.matches(':popover-open')) context.hidePopover(); }
    addEventListener('contextmenu', (e) => {
        if (context.contains(e.target)) { e.preventDefault(); return; }
        closeContext();
        // Windows keep the browser's menu, and Shift brings it up anywhere
        if (e.shiftKey || lock.open || e.target.closest?.('.win, .bar, dialog, [popover], .toast')) return;
        e.preventDefault();
        show($('context-full'), switches.full.on() ? 'Leave full screen' : 'Full screen');
        context.querySelector('[data-act="full"]').hidden = !document.fullscreenEnabled;
        context.style.left = context.style.top = '0'; // room to measure it at full size
        context.showPopover();
        const { offsetWidth: w, offsetHeight: h } = context;
        const [left, up] = [e.clientX + w + 8 > innerWidth, e.clientY + h + 8 > innerHeight];
        context.style.left = `${Math.max(8, left ? e.clientX - w : e.clientX)}px`;
        context.style.top = `${Math.max(8, up ? e.clientY - h : e.clientY)}px`;
        context.style.transformOrigin = `${up ? 'bottom' : 'top'} ${left ? 'right' : 'left'}`;
        context.focus();
    });
    addEventListener('pointerdown', (e) => { if (!context.contains(e.target)) closeContext(); }, true);
    addEventListener('blur', closeContext);
    addEventListener('resize', closeContext);
    context.addEventListener('keydown', (e) => {
        const seen = items.filter((b) => !b.hidden);
        const at = seen.indexOf(document.activeElement);
        const to = { ArrowDown: at + 1, j: at + 1, ArrowUp: at < 0 ? -1 : at - 1, k: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key];
        if (to !== undefined) { e.preventDefault(); seen.at(to % seen.length).focus(); }
        if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeContext(); wm.refocus(); }
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!e.repeat) seen[at]?.click(); }
    });
    for (const b of items) {
        b.addEventListener('pointerenter', () => b.focus({ focusVisible: false }));
        b.addEventListener('click', () => { closeContext(); wm.refocus(); acts[b.dataset.act](); });
    }

    // ---- the control center ----

    panel(center, $('center-open'), () => setTimeout(() => { // once it counts as open
        unseen = false;
        toasts.replaceChildren(); // they're listed in here
        drawNotes();
        drawLinux();
        center.measure(); // that may have moved things
    }));
    $('center-close').addEventListener('click', () => center.hidePopover());
    $('calendar-now').addEventListener('click', () => calendar.hidePopover());
    center.addEventListener('toggle', (e) => { if (e.newState === 'closed' && !lock.open) clearInterval(asking); });
    const leaving = (act) => () => { center.hidePopover(); act(); };
    $('center-term').addEventListener('click', leaving(() => openTerm()));
    $('center-apps').addEventListener('click', leaving(() => wm.menu()));
    document.querySelector('[data-lock]').addEventListener('click', () => lockUp());

    // ---- notifications ----

    const toasts = $('toasts');
    const notes = []; // the last few, newest first
    let unseen = false;

    // Drag something sideways to throw it away. Let go early and it springs back
    function swipe(el, away) {
        let from = null;
        let x = 0;
        let path = []; // where the finger was lately, for its speed
        el.addEventListener('pointerdown', (e) => {
            if (e.button || el.dataset.leaving) return;
            from = e.clientX;
            x = 0;
            path = [[e.timeStamp, 0]];
        });
        el.addEventListener('pointermove', (e) => {
            if (from === null) return;
            x = e.clientX - from;
            if (!el.dataset.swiping && Math.abs(x) < 5) return;
            if (!el.dataset.swiping) { el.dataset.swiping = 'true'; el.setPointerCapture(e.pointerId); }
            path = [...path.filter(([t]) => e.timeStamp - t < 90), [e.timeStamp, x]];
            el.style.translate = `${x}px 0`;
            el.style.opacity = Math.max(0.15, 1 - Math.abs(x) / el.offsetWidth);
        });
        const drop = (e) => {
            if (from === null) return;
            from = null;
            if (!el.dataset.swiping) return;
            const [t, was] = path[0];
            const speed = (x - was) / Math.max(1, e.timeStamp - t);
            const gone = e.type === 'pointerup' && (Math.abs(x) > el.offsetWidth * 0.4 || (Math.abs(speed) > 0.5 && speed * x > 0));
            const start = { translate: `${x}px 0`, opacity: el.style.opacity };
            el.style.translate = el.style.opacity = '';
            if (gone) {
                el.dataset.leaving = 'true';
                if (calm.matches) { away(); return; }
                el.animate([start, { translate: `${Math.sign(x) * (el.offsetWidth + 40)}px 0`, opacity: 0 }], { duration: 180, easing: 'ease-out', fill: 'forwards' });
                setTimeout(away, 180);
            } else if (!calm.matches) {
                el.animate([start, { translate: '0 0', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2, 1.5, .4, 1)' });
            }
            setTimeout(() => { delete el.dataset.swiping; }); // after the click this ends with
        };
        el.addEventListener('pointerup', drop);
        el.addEventListener('pointercancel', drop);
    }
    // Takes one out of a stack, and the rest slide into its place
    function pull(el) {
        if (!el.isConnected) return; // newer ones may have pushed it out already
        const rest = [...el.parentElement.children].filter((c) => c !== el);
        const tops = rest.map((c) => c.getBoundingClientRect().top);
        el.remove();
        if (calm.matches) return;
        rest.forEach((c, i) => {
            const by = tops[i] - c.getBoundingClientRect().top;
            if (by) c.animate({ translate: [`0 ${by}px`, '0 0'] }, { duration: 300, easing: 'cubic-bezier(.05, .9, .1, 1.05)' });
        });
    }

    // Who it's from, as a shape with an icon in it
    function badge(icon) {
        const el = document.createElement('span');
        el.className = 'badge';
        el.setAttribute('aria-hidden', 'true');
        const shape = document.createElement('b');
        shape.style.clipPath = shapes.clip('verySunny', 0.92);
        const i = document.createElement('i');
        i.className = 'ms';
        i.textContent = icon;
        el.append(shape, i);
        return el;
    }
    const times = (n) => (n > 1 ? `×${n}` : '');
    const part = (tag, text, name = '') => Object.assign(document.createElement(tag), { textContent: text, className: name });

    function drawNotes() {
        for (const ul of document.querySelectorAll('[data-notes]')) {
            ul.replaceChildren(...notes.map((note) => {
                const li = document.createElement('li');
                swipe(li, () => { if (notes.includes(note)) notes.splice(notes.indexOf(note), 1); drawNotes(); });
                const head = part('b', note.title);
                if (note.count > 1) head.append(part('span', times(note.count), 'times'));
                li.append(badge(note.icon), head, part('time', note.time));
                if (note.text) li.append(part('p', note.text));
                return li;
            }));
            if (!notes.length) ul.innerHTML = '<li class="none">You’re all caught up</li>';
        }
        $('notes-clear').hidden = !notes.length;
        $('bell').classList.toggle('unseen', unseen);
    }
    $('notes-clear').addEventListener('click', () => { notes.length = 0; drawNotes(); center.focus(); });

    // One drops out of the bell as a ball and rolls to the left, and the message unrolls behind
    // it. When its time is up it rolls back and hops into the bell. Coming out of the bar like an
    // island is ActivSpot's idea, counting repeats is mako's and Lucid's.
    const BALL = 54;
    const STAY = ['verySunny', 'sunny', 'cookie9', 'cookie4', 'circle']; // a point fewer every second
    const DROP = 'cubic-bezier(.3, 1.5, .5, 1)';
    const ROLL = 'cubic-bezier(.35, .8, .2, 1)';

    // From the resting place of the ball to the bell. Phones have no bell, so it comes from above
    function toBell(el) {
        const bell = $('bell').getBoundingClientRect();
        const r = el.getBoundingClientRect();
        if (!bell.width) return '0px -90px';
        return `${bell.x + bell.width / 2 - (r.right - BALL / 2)}px ${bell.y + bell.height / 2 - (r.top + BALL / 2)}px`;
    }
    function ringBell() {
        $('bell').animate({ rotate: ['0deg', '22deg', '-18deg', '12deg', '-7deg', '3deg', '0deg'] }, { duration: 800, easing: 'ease-out' });
    }
    function unroll(el, back) {
        const card = el.firstChild;
        const { offsetWidth: w, offsetHeight: h } = card;
        const ball = `inset(0 0 ${h - BALL}px ${w - BALL}px round ${BALL / 2}px)`;
        const open = `inset(0 0 0 0 round ${getComputedStyle(card).borderRadius})`;
        const far = w - BALL;
        const turns = `${far / (BALL / 2)}rad`; // as far as a wheel that size would turn
        const flip = (frames) => (back ? frames.reverse() : frames);
        el.style.transformOrigin = `${w - BALL / 2}px ${BALL / 2}px`;
        el.style.pointerEvents = 'none'; // it's over the bar's buttons for a moment
        const roll = { duration: back ? 300 : 460, delay: back ? 0 : 230, easing: ROLL, fill: 'both' };
        const hop = { duration: back ? 220 : 340, delay: back ? 260 : 0, fill: 'both' };
        const shape = el.querySelector('.badge b');
        const all = [
            card.animate({ clipPath: flip([ball, open]) }, roll),
            // The words only exist where the ball has already been
            card.lastChild.animate({ clipPath: flip([`inset(0 0 0 ${far}px)`, 'inset(0 0 0 0)']) }, roll),
            el.querySelector('.badge').animate({ translate: flip([`${far}px 0`, '0px 0']) }, roll),
            shape.animate({ rotate: flip([turns, '0rad']) }, roll),
            el.animate({ translate: flip([toBell(el), '0px 0px']), scale: flip([0.25, 1]) }, { ...hop, easing: back ? 'cubic-bezier(.5, 0, .8, .5)' : DROP }),
            el.animate({ opacity: flip([0, 1]) }, { duration: 90, delay: back ? 390 : 0, fill: 'both' }),
        ];
        // The end of the roll knocks the card a little further
        if (!back) card.animate({ scale: ['1 1', '1.035 .97', '.99 1.01', '1 1'] }, { duration: 380, delay: 560, easing: 'ease-out' });
        return Promise.all(all.map((a) => a.finished)).then(() => { if (back) return; el.style.pointerEvents = ''; all.forEach((a) => a.cancel()); }, () => {});
    }

    // from: what sent it, icon: for its badge, open: what a click does, swatches: colours to show
    function notify(title, text = '', { from = '', icon = 'notifications', open, swatches = [] } = {}) {
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const same = (n) => n && n.title === title && n.text === text;
        if (same(notes[0])) Object.assign(notes[0], { time, count: notes[0].count + 1 });
        else notes.unshift({ title, text, icon, time, count: 1 });
        notes.length = Math.min(notes.length, 3);
        unseen = !center.matches(':popover-open');
        drawNotes();
        if (set.silence) return;
        sound.play('notify');
        if (!calm.matches) ringBell();

        // Said again while it's still up: count it instead of piling up copies
        const again = [...toasts.children].find((el) => same(el.note) && !el.dataset.leaving);
        if (again) { again.repeat(); return; }

        const el = document.createElement('div');
        el.className = 'toast';
        el.note = { title, text };
        const card = part('div', '', 'toast-card');
        const words = document.createElement('div');
        const head = part('b', title);
        const count = part('span', '', 'times');
        const top = part('div', '', 'toast-head');
        top.append(head, count);
        if (from) top.append(part('small', from));
        words.append(top);
        if (text) words.append(part('p', text));
        if (swatches.length) {
            const row = part('span', '', 'palette');
            row.append(...swatches.map((name) => {
                const i = document.createElement('i');
                i.style.background = `var(${name})`;
                return i;
            }));
            words.append(row);
        }
        const mark = badge(icon);
        card.append(mark, words);
        el.append(card);

        const shape = mark.firstChild;
        let timer = 0;
        let age = 0;
        let n = 1;
        const go = async () => {
            clearTimeout(timer);
            if (!el.isConnected || el.dataset.leaving) return;
            el.dataset.leaving = 'true';
            if (!calm.matches && !document.hidden) {
                await unroll(el, true);
                $('bell').animate({ scale: [1, 1.35, 0.9, 1] }, { duration: 320, easing: 'ease-out' });
            }
            pull(el);
        };
        const wear = () => {
            shape.style.clipPath = shapes.clip(STAY[Math.min(age, STAY.length - 1)], 0.92);
            timer = setTimeout(() => { age++; if (age < STAY.length) wear(); else go(); }, age ? 1000 : 1700);
        };
        const stay = () => {
            clearTimeout(timer);
            age = 0;
            shape.style.clipPath = shapes.clip(STAY[0], 0.92);
        };
        const wait = () => { if (!el.dataset.leaving) { stay(); wear(); } };
        el.repeat = () => {
            show(count, times(++n));
            wait();
            if (calm.matches) return;
            count.animate({ scale: [1, 1.6, 0.9, 1] }, { duration: 340, easing: 'ease-out' });
            mark.animate({ rotate: ['0deg', '-14deg', '10deg', '0deg'], scale: [1, 1.18, 0.96, 1] }, { duration: 380, easing: 'ease-out' });
        };
        swipe(el, () => { clearTimeout(timer); pull(el); });
        el.addEventListener('click', () => {
            if (el.dataset.swiping || el.dataset.leaving) return;
            go();
            if (!lock.open) open?.();
        });
        el.addEventListener('pointerenter', stay);
        el.addEventListener('pointerleave', wait);

        while (toasts.children.length > 2) toasts.lastChild.remove();
        const others = [...toasts.children];
        const tops = others.map((c) => c.offsetTop);
        toasts.prepend(el);
        if (!calm.matches && !document.hidden) {
            others.forEach((c, i) => {
                if (!c.dataset.leaving) c.animate({ translate: [`0 ${tops[i] - c.offsetTop}px`, '0 0'] }, { duration: 420, easing: 'cubic-bezier(.2, 1.3, .4, 1)' });
            });
            unroll(el);
        }
        wait();
    }

    // ---- the lock screen ----

    // It's for looks: anything opens it, even nothing. Only how many keys you've pressed is
    // kept, never which ones, in case someone types a real password out of habit.
    const box = $('lock-box');
    const echo = $('echo');
    const field = $('lock-key');
    const HINT = 'Any password works. So does none';
    const COLOURS = ['--primary', '--accent', '--text'];
    const SPRING = 'cubic-bezier(.2, 1.5, .35, 1)';
    const OUT = 'cubic-bezier(.05, .7, .1, 1)';
    const DOT = 16; // the space one dot takes
    let typed = 0;
    let opening = false;
    const alive = () => [...echo.children].filter((b) => !b.dataset.going);

    // Each key lands as a random spinning shape, then melts into a dot. Lucid's idea: see shapes.js
    function press() {
        const bead = document.createElement('i');
        const shape = document.createElement('b');
        const round = shapes.clip('circle');
        shape.style.background = `var(${COLOURS[typed % COLOURS.length]})`;
        shape.style.clipPath = round;
        bead.append(shape);
        echo.append(bead);
        typed++;
        if (calm.matches) return;
        const tilt = Math.random() * 90 - 45;
        const turn = (Math.random() < 0.5 ? -1 : 1) * (150 + Math.random() * 110);
        const from = shapes.clip(shapes.deal());
        bead.animate({ width: ['0px', `${DOT * 1.5}px`, `${DOT * 1.5}px`, `${DOT}px`], offset: [0, 0.25, 0.6, 1] }, { duration: 750, easing: 'ease-out' });
        shape.animate({ opacity: [0, 1] }, 120);
        shape.animate({ scale: [0, 1.75] }, { duration: 320, easing: SPRING });
        shape.animate({ scale: [1.75, 1] }, { duration: 380, delay: 320 + 130, easing: SPRING, fill: 'backwards' });
        shape.animate({ clipPath: [from, from, round], offset: [0, 0.55, 1] }, { duration: 850, easing: 'ease-in-out' });
        shape.animate({ rotate: [`${tilt}deg`, `${tilt + turn}deg`] }, { duration: 900, easing: 'ease-out' });
    }
    function rub(bead, stay = 0) {
        typed--;
        if (calm.matches) { bead.remove(); return; }
        bead.dataset.going = 'true';
        bead.firstChild.animate({ opacity: 0, scale: 0.4 }, { duration: 180, fill: 'forwards' });
        bead.animate({ width: '0px' }, { duration: 200, delay: stay, easing: OUT, fill: 'forwards' });
        setTimeout(() => bead.remove(), 200 + stay);
    }
    // The clock and the rest step back while you type
    function typing() {
        lock.classList.toggle('typing', typed > 0);
        box.classList.toggle('blank', typed === 0);
        // Always one more than you've typed, so there's something to delete even at the start
        field.value = '•'.repeat(typed + 1);
    }
    const clear = () => { alive().forEach((b) => rub(b, 180)); typing(); };

    // The clock in the bar opens up into the whole lock screen, and folds back into the bar.
    // What's written on it goes along: every digit has a place in both.
    const pill = clock.closest('.pill');
    const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
    // Where the letters of a piece of text are
    function letters(el) {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const out = [];
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            for (let i = 0; i < n.length; i++) {
                const range = document.createRange();
                range.setStart(n, i);
                range.setEnd(n, i + 1);
                out.push({ c: n.data[i], ...rectOf(range) });
            }
        }
        return out;
    }
    // Read while the bar may be shrunk away behind the lock screen, so hold it at full size for that
    function measureClock() {
        const top = document.querySelector('header.bar');
        Object.assign(top.style, { transition: 'none', scale: '1' });
        const box = rectOf(pill);
        const m = box.w && !calm.matches && {
            box,
            chip: rectOf($('clock-time')),
            digits: letters($('clock-time')).filter(({ c }) => /\d/.test(c)),
            date: rectOf($('clock-date')),
            sky: rectOf(clock.querySelector('[data-wx="icon"]')),
            temp: rectOf(clock.querySelector('[data-wx="temp"]')),
        };
        top.style.scale = '';
        void top.offsetWidth;
        top.style.transition = '';
        return m;
    }
    // Both ways are the same picture, played forwards or backwards
    function unfold(m, back, how) {
        const cut = ({ x, y, w, h }, r) => `inset(${y}px ${innerWidth - x - w}px ${innerHeight - y - h}px ${x}px round ${r}px)`;
        const all = [];
        const run = (el, frames, more) => all.push(el.animate(back ? frames.toReversed() : frames, { ...how, ...more }));
        const travel = (el, from, more = {}) => {
            const to = rectOf(el);
            if (!from?.w || !to.w) return;
            const k = from.h / to.h;
            const at = `translate(${from.x + from.w / 2 - to.x - to.w / 2}px, ${from.y + from.h / 2 - to.y - to.h / 2}px) scale(${k})`;
            run(el, [{ transform: at, ...more }, { transform: 'none', ...Object.fromEntries(Object.keys(more).map((p) => [p, getComputedStyle(el)[p]])) }]);
        };
        const ink = getComputedStyle($('clock-time')).color;
        // Letters have different line heights in the two places, so go by the size of the type
        const big = [...$('lock-hour').children, ...$('lock-minute').children];
        const small = parseFloat(getComputedStyle($('clock-time')).fontSize);
        big.forEach((el, i) => {
            const from = m.digits[i];
            if (!from) return;
            const h = rectOf(el).h * small / parseFloat(getComputedStyle(el).fontSize);
            travel(el, { ...from, y: from.y + (from.h - h) / 2, h }, { color: ink });
        });
        travel(lock.querySelector('[data-wx="icon"]'), m.sky);
        travel(lock.querySelector('[data-wx="temp"]'), m.temp);
        travel($('lock-date'), m.date);
        // The coloured patch behind the time spreads out and is gone
        const chip = document.createElement('i');
        chip.className = 'lock-chip';
        Object.assign(chip.style, { left: `${m.chip.x}px`, top: `${m.chip.y}px`, width: `${m.chip.w}px`, height: `${m.chip.h}px` });
        lock.prepend(chip);
        run(chip, [{ opacity: 1, scale: 1 }, { opacity: 0, scale: 3, offset: 0.3 }, { opacity: 0, scale: 3 }], { fill: 'both' });
        all.at(-1).onfinish = () => { if (!back) chip.remove(); };
        const { backgroundColor } = getComputedStyle(lock);
        run(lock, [
            { clipPath: cut(m.box, m.box.h / 2), backgroundColor: getComputedStyle(pill).backgroundColor },
            { clipPath: cut({ x: -24, y: -24, w: innerWidth + 48, h: innerHeight + 48 }, 72), backgroundColor },
        ]);
        return all;
    }

    function lockUp(quiet = false) {
        if (lock.open) return;
        const m = measureClock();
        $('lock-hour').replaceChildren();
        $('lock-minute').replaceChildren();
        document.querySelectorAll('dialog[open]').forEach((d) => d.close());
        document.querySelectorAll('[popover]:popover-open').forEach((p) => { if (p !== shade) p.hidePopover(); });
        typed = 0;
        opening = false;
        echo.replaceChildren();
        typing();
        lock.classList.remove('open');
        show($('lock-hint'), HINT);
        lock.showModal();
        lock.focus();
        document.body.classList.add('locked');
        tick();
        drawLinux();
        raiseShade();
        if (!quiet) sound.play('lock');
        if (calm.matches) return;
        if (m) unfold(m, false, { duration: 620, easing: 'cubic-bezier(.45, 0, .1, 1)' });
        else lock.animate({ opacity: [0, 1] }, { duration: 350, easing: 'ease-out' });
        const arrive = (el, translate, delay) => el.animate({ opacity: [0, 1], translate: [translate, '0 0'] }, { duration: 800, delay, easing: OUT, fill: 'backwards' });
        if (!m) arrive(lock.querySelector('.lock-wx'), '0 -24px', 0);
        else arrive(lock.querySelector('.lock-wx > div'), '0 -24px', 420);
        arrive(lock.querySelector('.lock-chips'), '0 -24px', 50);
        if (!m) arrive(lock.querySelector('.lock-clock'), '-30px 22px', 90);
        else for (const el of [$('lock-half'), $('lock-hello')]) arrive(el, '0 22px', 380);
        [...lock.querySelector('.lock-cards').children].forEach((el, i) => arrive(el, '44px 0', 140 + 110 * i));
        arrive(lock.querySelector('.lock-acts'), '0 30px', 400);
    }

    function unlock() {
        if (opening) return;
        opening = true;
        sound.play('unlock');
        lock.classList.add('open');
        show($('lock-hint'), 'Welcome back');
        const dots = alive();
        if (!calm.matches) {
            dots.slice(-16).forEach((b, i) => b.animate({ translate: ['0 0', '0 -7px', '0 0'] }, { duration: 300, delay: 22 * i, easing: 'ease-in-out' }));
        }
        setTimeout(() => {
            const m = measureClock();
            document.body.classList.remove('locked');
            if (m) document.body.classList.add('folding');
            const time = m ? 480 : 320;
            const how = { duration: time, fill: 'both' };
            theme.shut(lock, () => (m ? [
                ...unfold(m, true, { ...how, easing: 'cubic-bezier(.5, 0, .15, 1)' }),
                ...[$('lock-half'), $('lock-hello'), lock.querySelector('.lock-wx > div'), lock.querySelector('.lock-chips'), lock.querySelector('.lock-cards'), lock.querySelector('.lock-acts')]
                    .map((el) => el.animate({ opacity: [getComputedStyle(el).opacity, 0] }, { duration: 160, fill: 'both' })),
            ] : [
                lock.animate({ opacity: [1, 0], scale: [1, 1.05] }, { ...how, easing: 'cubic-bezier(.3, 0, .8, .4)' }),
            ]), time, () => {
                lock.querySelector('.lock-chip')?.remove();
                document.body.classList.remove('folding');
                drawLinux();
                wm.refocus();
            });
        }, calm.matches ? 0 : 420 + 22 * Math.min(16, dots.length));
    }

    lock.addEventListener('keydown', (e) => {
        if (e.key === 'Tab' || ['Unidentified', 'Process'].includes(e.key)) return; // a phone, see below
        if (e.target.closest('button') && ['Enter', ' '].includes(e.key)) return; // the button does it
        if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key !== 'Backspace') return; // reload and friends
        if (/^F\d+$/.test(e.key)) return;
        e.preventDefault();
        if (opening) return;
        show($('lock-hint'), e.getModifierState('CapsLock') ? 'Caps Lock is on' : HINT);
        if (e.key === 'Enter' && !e.repeat) unlock();
        else if (e.key === 'Escape' || (e.key === 'Backspace' && e.ctrlKey)) clear();
        else if (e.key === 'Backspace') { const b = alive().at(-1); if (b) { rub(b); typing(); } }
        else if ([...e.key].length === 1 && !e.altKey) { press(); typing(); }
    });
    // Phones only open their keyboard for a text field, and many don't say which key it was. So this
    // counts what's in the field instead, and typing() fills it with bullets again right away.
    field.addEventListener('input', () => {
        if (!opening) {
            const more = [...field.value].length - typed - 1;
            for (let i = 0; i < Math.min(more, 64); i++) press();
            if (more < 0) alive().slice(more).forEach((b) => rub(b));
            show($('lock-hint'), HINT);
        }
        typing();
    });
    field.addEventListener('click', () => field.setSelectionRange(99, 99)); // always type at the end
    lock.addEventListener('cancel', (e) => e.preventDefault());
    lock.addEventListener('click', (e) => { if (e.target === lock && !opening) clear(); });
    $('lock-go').addEventListener('click', unlock);

    // The launcher button. Every workspace has its own shape, and it morphs between them
    const LOGOS = ['cookie4', 'pentagon', 'softBurst', 'clamShell', 'gem', 'fan', 'verySunny', 'ghostish', 'diamond'];
    const logo = $('logo');
    function space(n) {
        if (n === here) return;
        logo.style.clipPath = shapes.clip(LOGOS[n - 1], 0.95);
        logo.style.rotate = `${(n - 1) * 90}deg`;
        here = n;
        drawTab();
    }
    // The browser tab wears the same shape, in the wallpaper's colour
    let here = 0;
    function drawTab() {
        $('tab-icon').href = shapes.icon(LOGOS[here - 1], theme.scheme().vars['--primary'], (here - 1) * Math.PI / 2);
    }
    document.addEventListener('themechange', drawTab);
    space(1);

    for (const face of document.querySelectorAll('.face')) {
        face.style.clipPath = shapes.clip('cookie9', 0.97);
        // It comes from GitHub. Without it, there's still the shape
        const missing = () => { face.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'; face.style.background = 'var(--primary)'; };
        if (face.complete && !face.naturalWidth) missing(); else face.addEventListener('error', missing, { once: true });
    }
    drawNotes();
    drawShade();

    return { notify, stats, calendar: () => calendar.togglePopover(), center: () => center.togglePopover(), lock: () => lockUp(), sun, locked: () => lock.open, space, flip: (name) => document.querySelector(`.center [data-toggle="${name}"]`).click(), isOn: (name) => switches[name].on(), mute, muted: () => set.muted, bell: () => { if (!set.silence) sound.play('bell'); } };
})();
