// Wallpapers, and a colour scheme generated from whichever one is up.
// The same idea as matugen or pywal: shrink the picture, find its main hue and
// its loudest contrasting one, then build every colour on the page from those two.

const theme = (() => {
    const root = document.documentElement;
    const WALLS = ['aurora', 'dusk', 'city', 'tide', 'pines', 'dunes'];
    const KEY = 'wallpaper';
    const OWN = 'wallpaper-own';
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const solidOnly = matchMedia('(prefers-reduced-transparency: reduce)');

    const store = {
        get(k) { try { return localStorage.getItem(k); } catch { return null; } },
        set(k, v) { try { localStorage.setItem(k, v); } catch { /* full or blocked: lasts until reload */ } },
    };
    let own = store.get(OWN);

    // ---- colour maths (OKLCH, so equal lightness looks equal) ----
    // OKLab is by Björn Ottosson: https://bottosson.github.io/posts/oklab/

    const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
    const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const toGamma = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

    function toLch(rgb) {
        const [r, g, b] = rgb.map(toLinear);
        const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
        const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
        const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
        const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
        const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
        return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
    }

    // Out-of-gamut colours lose chroma until the screen can show them
    function fromLch(L, C, h) {
        const rad = h * Math.PI / 180;
        for (let c = C; ; c -= 0.005) {
            const k = Math.max(0, c), A = k * Math.cos(rad), B = k * Math.sin(rad);
            const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
            const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
            const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
            const lin = [
                4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
                -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
                -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
            ];
            if (k === 0 || lin.every((v) => v >= -0.0005 && v <= 1.0005)) return lin.map((v) => toGamma(clamp(v)));
        }
    }

    const luminance = (rgb) => { const [r, g, b] = rgb.map(toLinear); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    // Unfocused windows are shaded by this much in style.css; text has to survive that too
    const shade = (c) => c.map((v) => v * 0.9);
    const legibility = (ink, back) => Math.min(contrast(ink, back), contrast(shade(ink), shade(back)));
    const over = (top, alpha, under) => top.map((v, i) => v * alpha + under[i] * (1 - alpha));
    const css = (rgb, alpha = 1) => `rgb(${rgb.map((v) => Math.round(v * 255)).join(' ')} / ${Math.round(alpha * 100)}%)`;

    // Walk lightness one way until the colour reads on every one of these backgrounds
    function readable(L, C, h, step, backs, want) {
        let rgb = fromLch(L, C, h);
        while (backs.some((b) => legibility(rgb, b) < want) && L > 0.02 && L < 0.99) rgb = fromLch(L += step, C, h);
        return rgb;
    }

    // ---- picture in, palette out ----

    async function sample(src) {
        const img = new Image();
        img.src = src;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = 72;
        c.height = 45;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, c.width, c.height);
        const { data } = g.getImageData(0, 0, c.width, c.height);
        const px = [];
        for (let i = 0; i < data.length; i += 4) px.push([data[i] / 255, data[i + 1] / 255, data[i + 2] / 255]);
        return px;
    }

    const apart = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };

    function generate(px) {
        const BINS = 24;
        const area = Array(BINS).fill(0), loud = Array(BINS).fill(0), x = Array(BINS).fill(0), y = Array(BINS).fill(0);
        let light = 0, darkest = px[0], lightest = px[0];
        for (const p of px) {
            const [L, C, h] = toLch(p);
            light += L / px.length;
            if (luminance(p) < luminance(darkest)) darkest = p;
            if (luminance(p) > luminance(lightest)) lightest = p;
            if (C < 0.025) continue;
            const i = Math.floor(h / 360 * BINS) % BINS;
            area[i] += C ** 1.5;
            loud[i] += C ** 3;
            x[i] += C * Math.cos(h * Math.PI / 180);
            y[i] += C * Math.sin(h * Math.PI / 180);
        }
        const hueOf = (i) => (Math.atan2(y[i], x[i]) * 180 / Math.PI + 360) % 360;
        // Count neighbouring hues together, or a gradient loses to a flat colour half its size
        const wide = area.map((v, i) => v + area[(i + 1) % BINS] + area[(i + BINS - 1) % BINS]);
        const top = wide.indexOf(Math.max(...wide));
        const grey = wide[top] / px.length < 0.0008;
        const h = grey ? 280 : hueOf(top);
        const rivals = loud.map((v, i) => (v > 0 && apart(hueOf(i), h) >= 45 ? v : 0));
        const best = Math.max(...rivals);
        // Nearly one colour? Step to a neighbouring shade, towards whichever side the picture
        // leans. The opposite side of the wheel would be a colour that isn't in it at all.
        const near = loud.map((v, i) => (v > 0 && apart(hueOf(i), h) >= 15 ? v : 0));
        const lean = Math.max(...near) > 0 ? ((hueOf(near.indexOf(Math.max(...near))) - h + 540) % 360) - 180 : -1;
        const h2 = best > 0 ? hueOf(rivals.indexOf(best)) : (h + Math.sign(lean) * 50 + 360) % 360;
        const k = grey ? 0.15 : 1; // a black and white picture gets a near-grey theme

        const dark = light < 0.6;
        const solid = dark ? fromLch(0.22, 0.04 * k, h) : fromLch(0.985, 0.008 * k, h);
        const raise = dark ? fromLch(0.33, 0.055 * k, h) : fromLch(0.93, 0.032 * k, h);
        const term = dark ? fromLch(0.16, 0.035 * k, h) : fromLch(0.23, 0.07 * k, h);
        const text = dark ? fromLch(0.95, 0.018 * k, h) : fromLch(0.24, 0.07 * k, h);
        const termText = fromLch(0.95, 0.018 * k, h);

        // Windows are see-through, so check against the worst the wallpaper can do behind them.
        // They get only as opaque as the text needs.
        const behind = (c, a) => [over(c, a, darkest), over(c, a, lightest)];
        const see = (c, ink, a, want) => {
            if (solidOnly.matches) return 1;
            while (a < 1 && behind(c, a).some((b) => legibility(ink, b) < want)) a += 0.02;
            return Math.min(1, a);
        };
        const surfaceA = see(solid, text, dark ? 0.7 : 0.76, 8);
        const termA = see(term, termText, 0.7, 8);
        const onSurface = [...behind(solid, surfaceA), raise];
        const onTerm = behind(term, termA);

        const primary = readable(dark ? 0.8 : 0.5, 0.17 * k, h, dark ? 0.01 : -0.01, onSurface, 4.6);
        const accent = fromLch(dark ? 0.78 : 0.75, 0.17 * k, h2);
        const ink = fromLch(0.2, 0.05 * k, h);
        const on = (c) => (contrast(c, ink) > contrast(c, [1, 1, 1]) ? ink : [1, 1, 1]);

        return {
            dark,
            vars: {
                '--surface': css(solid, surfaceA), '--solid': css(solid), '--raise': css(raise), '--text': css(text),
                '--primary': css(primary), '--on-primary': css(on(primary)),
                '--accent': css(accent), '--on-accent': css(on(accent)),
                '--term': css(term, termA), '--term-solid': css(term), '--term-text': css(termText),
                '--term-accent': css(readable(0.76, 0.17 * k, h2, 0.01, onTerm, 4.6)),
            },
            // red, green, yellow, blue, magenta, cyan: each leaning a little towards the wallpaper
            ansi: [25, 150, 90, 255, 325, 200].map((a) => {
                const lean = ((h - a + 540) % 360 - 180) * 0.12;
                return [0.74, 0.84].map((L) => css(readable(L, 0.13, a + lean, 0.01, onTerm, 4.6)));
            }),
        };
    }

    // ---- putting it on screen ----

    const VARS = ['--surface', '--solid', '--raise', '--text', '--primary', '--on-primary', '--accent', '--on-accent', '--term', '--term-solid', '--term-text', '--term-accent'];
    const saved = (() => { try { return JSON.parse(store.get(KEY)); } catch { return null; } })();
    const known = (id) => WALLS.includes(id) || (id === 'own' && Boolean(own));
    let current = known(saved?.id) ? saved.id : WALLS[0];
    let scheme = known(saved?.id) && saved.scheme
        ? saved.scheme
        : { dark: true, vars: Object.fromEntries(VARS.map((v) => [v, getComputedStyle(root).getPropertyValue(v).trim()])), ansi: null };
    let turn = 0;

    const src = (id) => (id === 'own' ? own : `wallpapers/${id}.svg`);
    const holder = document.querySelector('.wallpaper');

    function layer(id) {
        const el = document.createElement('div');
        el.style.backgroundImage = `url("${src(id)}")`;
        holder.append(el);
        return el;
    }

    function paint(next) {
        scheme = next;
        for (const [k, v] of Object.entries(next.vars)) root.style.setProperty(k, v);
        root.style.colorScheme = next.dark ? 'dark' : 'light';
        document.querySelector('meta[name="theme-color"]').content = next.vars['--solid'];
        document.dispatchEvent(new CustomEvent('themechange'));
    }

    const cache = new Map();
    async function schemeFor(id) {
        if (!cache.has(id)) cache.set(id, generate(await sample(src(id))));
        return cache.get(id);
    }

    // Ink dropped in water: it runs out from one point with an uneven edge, and a few drops
    // land ahead of it. Every frame has the same number of points, so the browser can fill in between.
    function ink(x, y) {
        const POINTS = 56, FRAMES = 20;
        const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) * 1.36;
        const waves = [[3, 0.1], [5, 0.07], [8, 0.045], [13, 0.03]].map(([n, size]) => ({ n, size, at: Math.random() * 7, drift: Math.random() * 3 - 1.5 }));
        const drops = Array.from({ length: 9 }, () => ({ a: Math.random() * 7, d: 0.12 + Math.random() * 0.6, size: 12 + Math.random() * 34 }));
        // A closed curve through the middle of each pair of points
        const curve = (pts) => {
            const mid = (p, q) => `${((p[0] + q[0]) / 2).toFixed(1)} ${((p[1] + q[1]) / 2).toFixed(1)}`;
            return `M${mid(pts.at(-1), pts[0])}${pts.map((p, i) => `Q${p[0].toFixed(1)} ${p[1].toFixed(1)} ${mid(p, pts[(i + 1) % pts.length])}`).join('')}Z`;
        };
        const ring = (cx, cy, n, r) => Array.from({ length: n }, (_, i) => { const a = i / n * 2 * Math.PI, d = r(a); return [cx + d * Math.cos(a), cy + d * Math.sin(a)]; });
        return Array.from({ length: FRAMES + 1 }, (_, f) => {
            const t = f / FRAMES;
            const front = 1 - (1 - t) ** 1.7;
            const edge = ring(x, y, POINTS, (a) => reach * front * (1 + waves.reduce((sum, w) => sum + w.size * Math.sin(w.n * a + w.at + w.drift * t), 0)));
            const ahead = drops.map(({ a, d, size }) => {
                const grown = within(0, (front - d * 0.62) / 0.16, 1);
                return ring(x + reach * d * Math.cos(a), y + reach * d * Math.sin(a), 8, () => size * Math.sqrt(grown));
            });
            return `path("${[edge, ...ahead].map(curve).join('')}")`;
        });
    }

    // Chromium lets no click through to the page while ink is spreading. So a click finishes it, and
    // then goes where it was meant to.
    let spreading = null;
    let cut = -Infinity; // when one was last cut short
    let missed = false;
    addEventListener('pointerdown', (e) => {
        missed = Boolean(spreading) && e.target === root;
        if (missed) { cut = performance.now(); spreading.skipTransition(); }
    }, true);
    addEventListener('click', (e) => {
        if (!missed || e.target !== root) return;
        missed = false;
        const { clientX, clientY, detail } = e;
        document.elementFromPoint(clientX, clientY)?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX, clientY, detail }));
    }, true);

    // The new wallpaper runs out from wherever it was picked, and everything it passes takes its colours
    async function set(id, from, fresh = false) {
        const mine = ++turn;
        const next = await schemeFor(id);
        await spreading?.updateCallbackDone;
        if (mine !== turn) return;
        const changed = id !== current || fresh;
        current = id;
        store.set(KEY, JSON.stringify({ id, scheme: next }));
        if (!changed) { paint(next); return; }
        const { x, y } = from ?? { x: innerWidth / 2, y: innerHeight / 2 };
        const how = { duration: 1000, easing: 'linear' };
        // Cutting one of these short and starting another can crash Chromium (158). So while one is
        // spreading, or was just cut short, the next wallpaper does it the simpler way, further down.
        if (document.startViewTransition && !spreading && performance.now() - cut > 1000 && !calm.matches && !document.hidden) {
            // The browser holds a picture of the page as it was, and the page as it is spreads over it
            const change = document.startViewTransition(() => {
                root.classList.remove('themed'); // colours change at the edge of the ink, not over time
                const el = layer(id);
                while (el.previousSibling) el.previousSibling.remove();
                paint(next);
            });
            change.ready.then(() => root.animate({ clipPath: ink(x, y) }, { ...how, pseudoElement: '::view-transition-new(root)' })).catch(() => {}); // overtaken by the next one
            spreading = change;
            change.finished.catch(() => {}).finally(() => {
                spreading = null;
                root.classList.add('themed');
            });
            await change.updateCallbackDone;
            return;
        }
        paint(next);
        const el = layer(id);
        const grow = calm.matches
            ? el.animate({ opacity: [0, 1] }, 200)
            : el.animate({ clipPath: ink(x, y) }, how);
        // finish() rather than await: covered layers go even if the tab is in the background
        grow.onfinish = () => { while (el.previousSibling) el.previousSibling.remove(); };
    }

    // Any picture works. It's shrunk and kept in this browser, never uploaded.
    async function useFile(file, from) {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(bitmap.width * scale));
        c.height = Math.max(1, Math.round(bitmap.height * scale));
        c.getContext('2d').drawImage(bitmap, 0, 0, c.width, c.height);
        own = c.toDataURL('image/jpeg', 0.82);
        store.set(OWN, own);
        cache.delete('own');
        await set('own', from, true);
    }

    function xterm() {
        const v = scheme.vars;
        const t = { background: 'rgba(0, 0, 0, 0)', foreground: hex(v['--term-text']), cursor: hex(v['--term-accent']), cursorAccent: hex(v['--term-solid']), selectionBackground: `${hex(v['--term-accent'])}55` };
        // The two greys: a fill, and text that should be quiet but still readable
        const between = (k) => '#' + [1, 3, 5].map((i) => {
            const [a, b] = [t.cursorAccent, t.foreground].map((c) => parseInt(c.slice(i, i + 2), 16));
            return Math.round(a + (b - a) * k).toString(16).padStart(2, '0');
        }).join('');
        t.black = between(0.2);
        t.brightBlack = between(0.55);
        const names = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan'];
        scheme.ansi?.forEach(([a, b], i) => {
            t[names[i]] = hex(a);
            t[`bright${names[i][0].toUpperCase()}${names[i].slice(1)}`] = hex(b);
        });
        return t;
    }
    // xterm only understands the older colour notations
    function hex(c) {
        if (c.startsWith('#')) return c;
        return `#${c.match(/[\d.]+/g).slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
    }

    // ---- the switcher ----

    const picker = document.getElementById('walls');
    const strip = document.getElementById('walls-strip');
    const label = document.getElementById('walls-name');
    const file = document.getElementById('walls-file');
    const info = picker.querySelector('.walls-info');
    let before = current;

    // Dialogs vanish the moment they close, so play them out first.
    // `exit` starts the animations and returns them.
    function shut(dialog, exit, ms, then) {
        if (dialog.dataset.leaving) return;
        const done = () => {
            delete dialog.dataset.leaving;
            dialog.close();
            playing.forEach((a) => a.cancel());
            then?.();
        };
        const playing = calm.matches ? [] : exit();
        if (!playing.length) { done(); return; }
        dialog.dataset.leaving = 'true';
        setTimeout(done, ms);
    }

    // The slices deal themselves out from the chosen one, which then opens up
    function dealIn() {
        if (calm.matches) return;
        const all = [...strip.children];
        const mid = all.findIndex((b) => b.getAttribute('aria-current') === 'true');
        all.forEach((b, i) => {
            const delay = 45 * Math.abs(i - mid);
            b.animate({ opacity: [0, 1], translate: ['0 70px', '0 0'], scale: [0.85, 1] }, { duration: 420, delay, easing: 'cubic-bezier(.2, 1.25, .35, 1)', fill: 'backwards' });
        });
        const wide = getComputedStyle(all[mid]);
        const narrow = getComputedStyle(all[mid ? 0 : 1]);
        all[mid].animate({ flexGrow: [narrow.flexGrow, wide.flexGrow], width: [narrow.width, wide.width] }, { duration: 520, delay: 120, easing: 'cubic-bezier(.3, 0, .2, 1)', fill: 'backwards' });
        info.animate({ opacity: [0, 1], translate: ['0 20px', '0 0'] }, { duration: 300, delay: 220, easing: 'ease-out', fill: 'backwards' });
    }

    function leave() {
        if (picker.open && !picker.dataset.leaving && current !== before) {
            desktop.notify('Wallpaper changed', current === 'own' ? 'Colours made from your picture' : `Colours made from ${current}`, { icon: 'wallpaper', open: () => pick(), swatches: ['--raise', '--text', '--primary', '--accent', '--term-solid'] });
        }
        shut(picker, () => {
            const all = [...strip.children];
            const mid = all.findIndex((b) => b.getAttribute('aria-current') === 'true');
            const far = Math.max(mid, all.length - 1 - mid);
            return [
                info.animate({ opacity: [1, 0] }, { duration: 120, fill: 'forwards' }),
                // Outermost first, the chosen one last
                ...all.map((b, i) => b.animate({ opacity: [1, 0], translate: ['0 0', '0 50px'], scale: [1, 0.9] }, { duration: 170, delay: 20 * (far - Math.abs(i - mid)), easing: 'ease-in', fill: 'forwards' })),
            ];
        }, 300);
    }

    function fillStrip() {
        strip.replaceChildren(...[...WALLS, 'own'].map((id) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.dataset.wall = id;
            b.setAttribute('aria-label', id === 'own' ? 'your own picture' : id);
            const pic = document.createElement('span');
            if (known(id)) pic.style.backgroundImage = `url("${src(id)}")`;
            else { pic.className = 'add'; pic.textContent = '+'; }
            b.append(pic);
            b.addEventListener('click', (e) => {
                if (picker.dataset.leaving) return;
                if (id === 'own' && (!own || current === 'own')) { file.click(); return; }
                if (b.getAttribute('aria-current') === 'true') { leave(); return; }
                choose(b, e.detail ? { x: e.clientX, y: e.clientY } : undefined);
            });
            return b;
        }));
        mark();
    }

    function mark(id = current) {
        for (const b of strip.children) b.setAttribute('aria-current', String(b.dataset.wall === id));
        label.textContent = id === 'own' ? 'your own picture (it stays in this browser)' : id;
    }

    function choose(b, from) {
        b.focus({ preventScroll: true });
        b.scrollIntoView({ block: 'nearest', inline: 'center' });
        mark(b.dataset.wall);
        if (!known(b.dataset.wall)) return;
        const r = b.getBoundingClientRect();
        set(b.dataset.wall, from ?? { x: r.x + r.width / 2, y: r.y + r.height / 2 });
    }

    function pick() {
        if (picker.open) { leave(); return; }
        before = current;
        fillStrip();
        picker.showModal();
        const now = strip.querySelector('[aria-current="true"]');
        now.focus();
        now.scrollIntoView({ block: 'nearest', inline: 'center' });
        dealIn();
    }

    picker.addEventListener('keydown', (e) => {
        const step = { ArrowRight: 1, l: 1, ArrowLeft: -1, h: -1 }[e.key];
        if (!step || picker.dataset.leaving || e.altKey || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        const all = [...strip.children];
        const at = all.findIndex((b) => b.getAttribute('aria-current') === 'true');
        choose(all[(at + step + all.length) % all.length]);
    });
    picker.addEventListener('cancel', (e) => { // Esc puts the old one back
        if (e.target !== picker) return; // the file chooser sends one of these too
        e.preventDefault();
        if (picker.dataset.leaving) return;
        const back = before;
        before = current; // nothing to announce
        leave();
        set(back);
    });
    picker.addEventListener('click', (e) => { if (e.target === picker) leave(); });

    async function take(f, from) {
        if (!f) return;
        try {
            await useFile(f, from);
            if (picker.open) fillStrip();
        } catch {
            label.textContent = 'That file isn’t a picture this browser can open.';
        }
    }
    file.addEventListener('change', () => { take(file.files[0]); file.value = ''; });
    addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
    addEventListener('drop', (e) => {
        const f = [...(e.dataTransfer?.files ?? [])].find((x) => x.type.startsWith('image/'));
        if (!f) return;
        e.preventDefault();
        take(f, { x: e.clientX, y: e.clientY });
    });
    document.querySelectorAll('[data-walls]').forEach((b) => b.addEventListener('click', pick));

    document.getElementById('walls-upload').addEventListener('click', () => file.click());
    document.getElementById('walls-done').addEventListener('click', () => leave());

    // ---- start ----

    if (holder.firstChild?.dataset.wall !== current) { holder.replaceChildren(); layer(current); } // index.html got there first
    set(current)
        .catch(() => {}) // without the picture, the built-in colours stand
        .finally(() => requestAnimationFrame(() => root.classList.add('themed'))); // fade from here on
    solidOnly.addEventListener('change', () => { cache.clear(); set(current); });

    return { set, pick, shut, xterm, walls: WALLS, current: () => current, scheme: () => scheme, isOpen: () => picker.open };
})();
