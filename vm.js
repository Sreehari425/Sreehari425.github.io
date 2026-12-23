// The real shell: Linux in v86, drawn with xterm.js.
//
// One machine, many terminals. Inside the VM a small program (deskd, in the browser-vm
// repo) opens a pty per window and sends them all down one virtio console. A message is
//   channel: u8, kind: u8, length: u16 little endian, payload
// Channel 0 is about the machine itself; every other channel is one window.

const vmEl = document.getElementById('v86-xterm-container');
const vmPanel = document.getElementById('vm-panel');
const vmLog = document.getElementById('vm-log');
const vmBoot = document.getElementById('vm-boot');
const vmTitle = document.getElementById('vm-title');
const vmNote = document.getElementById('vm-note');
const vmTray = document.getElementById('vm-tray');

const XTERM = 'https://cdn.jsdelivr.net/npm/xterm@5.3.0';
const XTERM_FIT = 'https://cdn.jsdelivr.net/npm/xterm-addon-fit@0.8.0/lib/xterm-addon-fit.min.js';

// VM to page
const HELLO = 1, APPS = 2, EXIT = 3, HALT = 4, TITLE = 5, STATS = 6, ASK = 7;
// page to VM
const OPEN = 10, RESIZE = 11, CLOSE = 12, ASK_STATS = 13;
// both ways
const DATA = 20, ACK = 21;

const PROTOCOL = 1;
const MAX_TERMS = 8;
const BOOT_LIMIT = 120000;

let emulator = null;
let v86Mode = false;   // the focused window is a Linux terminal
let vmState = 'off';   // off, loading, booting, running
let vmApps = [];       // what the VM says it can run: { id, name, comment, min }
let bootTimer = 0;
let bootStart = 0;
const terms = new Map(); // window id -> its terminal

function setVm(state) {
    vmState = state;
    vmTray.dataset.state = state;
    vmPanel.hidden = state === 'booting' || state === 'running';
    vmPanel.dataset.state = state;
    vmBoot.setAttribute('aria-disabled', String(state !== 'off'));
    document.dispatchEvent(new CustomEvent('vmchange'));
}

function vmSay(title, note = '') {
    vmTitle.textContent = title;
    vmNote.textContent = note;
}

// The ring around the power button fills as the downloads come in
const progress = {
    total: 0, got: 0, shown: 0,
    reset() { this.total = this.got = this.shown = 0; vmBoot.style.setProperty('--done', 0); },
    draw() {
        this.shown = Math.max(this.shown, this.total ? this.got / this.total : 0);
        vmBoot.style.setProperty('--done', this.shown.toFixed(3));
    },
};

function vmPrint(text) {
    const line = document.createElement('div');
    line.textContent = text;
    vmLog.append(line);
    return line;
}

function loadScript(src) {
    return new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.crossOrigin = 'anonymous';
        s.onload = resolve;
        s.onerror = () => { s.remove(); reject(new Error(`${src.split('/').pop()} didn't download`)); };
        document.head.append(s);
    });
}

function loadCss(href) {
    if (document.querySelector(`link[href="${href}"]`)) return;
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.crossOrigin = 'anonymous';
    css.href = href;
    document.head.append(css);
}

async function download(url, label) {
    const line = vmPrint(`${label.padEnd(16)} ...`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${label} didn't download (${res.status})`);
    // A compressed reply says how big it was on the way, which isn't what arrives here
    const length = res.headers.get('content-encoding') ? 0 : Number(res.headers.get('content-length'));
    progress.total += length;
    const chunks = [];
    let size = 0;
    const reader = res.body.getReader();
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        size += value.length;
        if (length) { progress.got += value.length; progress.draw(); }
        line.textContent = `${label.padEnd(16)} ${(size / 1e6).toFixed(1)} MB`;
    }
    line.textContent += '  ok';
    return new Blob(chunks);
}

// ---- the wire ----

const wire = (() => {
    const CHUNK = 4096;  // the size of one of the guest's buffers
    const IN_FLIGHT = 8; // it has 16, and the emulator drops what arrives when none is free
    let queue = [];      // encoded messages waiting to go
    let sent = 0;        // bytes, wrapping at 32 bits like the guest's own count
    let flying = [];     // the value of `sent` after each chunk the guest hasn't taken yet
    let inbox = new Uint8Array(0);

    const u16 = (n) => [n & 255, n >> 8];
    const u32 = (n) => Uint8Array.of(n, n >> 8, n >> 16, n >> 24);
    const readU32 = (b) => (b[0] | b[1] << 8 | b[2] << 16 | b[3] << 24) >>> 0;
    const join = (parts) => {
        const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
        let at = 0;
        for (const p of parts) { all.set(p, at); at += p.length; }
        return all;
    };

    function pump() {
        while (emulator && queue.length && flying.length < IN_FLIGHT) {
            const all = join(queue);
            const chunk = all.slice(0, CHUNK);
            queue = all.length > CHUNK ? [all.subarray(CHUNK)] : [];
            sent = (sent + chunk.length) >>> 0;
            flying.push(sent);
            emulator.bus.send('virtio-console1-input-bytes', chunk);
        }
    }

    return {
        reset() { queue = []; flying = []; sent = 0; inbox = new Uint8Array(0); },
        size: (cols, rows) => [...u16(cols), ...u16(rows)],
        u32,
        readU32,
        send(channel, kind, payload = []) {
            queue.push(Uint8Array.of(channel, kind, ...u16(payload.length)), Uint8Array.from(payload));
            pump();
        },
        taken(total) {
            // Signed difference, so it still works after the count wraps
            flying = flying.filter((end) => ((end - total) | 0) > 0);
            pump();
        },
        receive(bytes, handle) {
            inbox = inbox.length ? join([inbox, bytes]) : bytes;
            while (inbox.length >= 4) {
                const end = 4 + (inbox[2] | inbox[3] << 8);
                if (inbox.length < end) break;
                const [channel, kind] = inbox;
                const payload = inbox.slice(4, end);
                inbox = inbox.subarray(end);
                handle(channel, kind, payload);
            }
        },
    };
})();

// ---- terminals ----

let lastChannel = 0;
function freeChannel() {
    // Not the lowest free one: the last words of a closed window may still be on their way
    const used = new Set([...terms.values()].map((t) => t.channel));
    do lastChannel = lastChannel % 255 + 1; while (used.has(lastChannel));
    return lastChannel;
}

let lastPicked = ''; // the last text selected anywhere on the page
document.addEventListener('selectionchange', () => { lastPicked = String(getSelection()) || lastPicked; });

// Draws a terminal in `el`. It isn't connected to anything until start().
function makeTerm(id, el, min = null) {
    const fontSize = isMobile() ? 11 : 13;
    const xterm = new Terminal({
        fontFamily: '"Martian Mono", monospace',
        fontSize,
        lineHeight: 1.25,
        allowTransparency: true,
        theme: theme.xterm(),
        cursorBlink: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    });
    const fitAddon = new FitAddon.FitAddon();
    xterm.loadAddon(fitAddon);
    xterm.open(el);
    xterm.onBell(() => desktop.bell());

    // Selecting is copying, and the middle button pastes it, as on any Linux desktop. There the
    // browser does it by itself, from other programs too, so this only steps in when it doesn't.
    xterm.onSelectionChange(() => { lastPicked = xterm.getSelection() || lastPicked; });
    el.addEventListener('mousedown', (e) => {
        if (e.button === 1 && !/Linux/.test(navigator.platform)) e.preventDefault(); // or Windows starts scrolling
    });
    el.addEventListener('auxclick', (e) => {
        if (e.button !== 1 || !t.channel) return;
        if (xterm.modes.mouseTrackingMode !== 'none' && !e.shiftKey) return; // the program wants the click
        let pasted = false;
        const heard = (ev) => { pasted ||= Boolean(ev.clipboardData?.getData('text/plain')); };
        el.addEventListener('paste', heard, true);
        setTimeout(() => {
            el.removeEventListener('paste', heard, true);
            xterm.focus();
            if (!pasted && lastPicked && t.channel) xterm.paste(lastPicked);
        }, 60);
    });

    // The on-screen keyboard does the typing on phones
    if (isMobile()) {
        const textarea = el.querySelector('.xterm-helper-textarea');
        textarea?.setAttribute('inputmode', 'none');
        textarea?.setAttribute('readonly', 'readonly');
    }

    const WINDOW = 8192; // typed but not yet taken by the program
    const encoder = new TextEncoder();
    let first = '';
    let typed = [];
    let sent = 0, accepted = 0;
    let got = 0, drawn = 0, told = 0;

    const t = {
        id,
        channel: 0, // 0 while no program is attached
        fit() {
            if (!el.clientWidth || !el.clientHeight) return;
            // Some programs won't run in a small window, so they get smaller text instead
            for (let size = fontSize; size >= 6; size -= 0.5) {
                xterm.options.fontSize = size;
                const room = fitAddon.proposeDimensions();
                if (!min || !room || (room.cols >= min.cols && room.rows >= min.rows)) break;
            }
            fitAddon.fit();
        },
        focus() { xterm.focus(); },
        print(text) { xterm.write(text); },
        recolour() { xterm.options.theme = theme.xterm(); },

        // Typed as soon as there's a prompt to type it at
        run(command) { first = command; },
        start(app = '') {
            t.fit();
            typed = [];
            sent = accepted = got = drawn = told = 0;
            t.channel = freeChannel();
            wire.send(t.channel, OPEN, [...wire.size(xterm.cols, xterm.rows), ...encoder.encode(app)]);
        },
        type(data) {
            if (!t.channel) return;
            typed.push(...encoder.encode(data));
            t.pump();
        },
        pump() {
            while (typed.length && sent - accepted < WINDOW) {
                const part = typed.splice(0, Math.min(2048, WINDOW - (sent - accepted)));
                sent += part.length;
                wire.send(t.channel, DATA, part);
            }
        },
        accepted(total) { accepted = total; t.pump(); },
        output(bytes) {
            const { channel } = t;
            if (first && new TextDecoder().decode(bytes).includes('$ ')) { t.type(`${first}\r`); first = ''; }
            xterm.write(bytes, () => {
                if (t.channel !== channel) return;
                drawn += bytes.length;
                // Tell the VM now and then, so it can hold back a program that prints faster than this
                if (drawn - told < 16384) return;
                told = drawn;
                wire.send(channel, ACK, wire.u32(drawn));
            });
        },
        dispose() {
            if (t.channel) wire.send(t.channel, CLOSE);
            t.channel = 0;
            watch.disconnect();
            clearTimeout(settle);
            terms.delete(id);
            // xterm may have a redraw queued for the next frame, and trips if it's gone by then
            xterm.element.remove();
            requestAnimationFrame(() => xterm.dispose());
        },
    };

    xterm.onData((data) => {
        if (t.over) { wm.close(id); return; }
        t.type(data);
    });
    xterm.onResize(({ cols, rows }) => { if (t.channel) wire.send(t.channel, RESIZE, wire.size(cols, rows)); });
    // Windows glide to their new size, so refit once they settle
    let settle = 0;
    const watch = new ResizeObserver(() => { clearTimeout(settle); settle = setTimeout(t.fit, 80); });
    watch.observe(el);

    terms.set(id, t);
    return t;
}

const focusedTerm = () => terms.get(wm.focused());
function handleV86Input(data) { focusedTerm()?.type(data); }

// A new window with a shell in it, or one of the VM's programs
function openTerm(app = null, command = '') {
    if (vmState !== 'running') { wm.open('linux'); return; }
    if (!app && !terms.has('linux')) { wm.open('linux'); terms.get('linux')?.run(command); return; }
    if (terms.size >= MAX_TERMS) wm.settle(); // one that was just closed may still be running
    if (terms.size >= MAX_TERMS) return;

    const name = wm.uniqueName(app ? app.name.toLowerCase() : 'linux');
    let n = 1;
    while (terms.has(`term-${n}`)) n++;
    const id = `term-${n}`;
    const el = document.createElement('div');
    el.className = 'vm';
    wm.add(id, name, el);
    const t = makeTerm(id, el, app?.min);
    if (app) t.print(`Starting ${app.name}...\r\n`);
    t.run(command);
    t.start(app?.id);
    t.focus();
}

// wm.js calls these when a window appears or goes
function termShown(id) {
    if (id === 'linux' && vmState === 'running' && !terms.has('linux')) {
        const t = makeTerm('linux', vmEl);
        t.start();
        t.focus();
    }
}
function termClosed(id) {
    // Closing the window during boot only hides it
    if (vmState !== 'booting') terms.get(id)?.dispose();
}

function fromVm(channel, kind, payload) {
    if (channel === 0) {
        if (kind === ACK) wire.taken(wire.readU32(payload));
        if (kind === HELLO && payload[0] !== PROTOCOL) failBoot('This page and its Linux image are different versions. Reload the page');
        if (kind === APPS && vmState === 'booting') {
            vmApps = new TextDecoder().decode(payload).split('\n').filter(Boolean).map((line) => {
                const [id, name, comment, size] = line.split('\t');
                const [, cols, rows] = /^(\d+)x(\d+)$/.exec(size) ?? [];
                return { id, name, comment, min: cols && { cols: Number(cols), rows: Number(rows) } };
            });
            clearTimeout(bootTimer);
            setVm('running');
            // Clear the boot messages away. They're still in `dmesg`.
            const first = terms.get('linux');
            first.print('\x1bc');
            if (wm.isOpen('linux')) first.start();
            else first.dispose();
            const took = ((performance.now() - bootStart) / 1000).toFixed(1);
            desktop.notify(`Linux booted in ${took} s`, isMobile() ? '' : 'Alt D opens its programs. Or type fetch.', { icon: 'terminal', open: showLinux });
        }
        if (kind === HALT) stopLinux();
        if (kind === ASK) asked(new TextDecoder().decode(payload).split('\t'));
        if (kind === STATS) desktop.stats(new TextDecoder().decode(payload).split('\t'));
        return;
    }
    const t = [...terms.values()].find((x) => x.channel === channel);
    if (!t) return;
    if (kind === DATA) t.output(payload);
    if (kind === ACK) t.accepted(wire.readU32(payload));
    if (kind === TITLE) wm.rename(t.id, new TextDecoder().decode(payload).slice(0, 40).toLowerCase());
    if (kind === EXIT) {
        t.channel = 0;
        if (payload[0] === 126 || payload[0] === 127) {
            // It never ran, so closing the window would leave no trace of why
            t.over = true;
            t.print('\r\nThat program didn\'t start. Press any key to close this window.');
        } else {
            wm.close(t.id);
        }
    }
}

// ---- the machine ----

// Programs in the VM can ask the desktop for a few things: `notify-send` and `wallpaper` do.
// A loop could ask a thousand times a second, so each kind waits its turn and the last one wins.
const showLinux = () => wm.open(terms.has('linux') ? 'linux' : terms.keys().next().value ?? 'linux');
const ASKS = {
    notify: { every: 400, run: (title, text) => { if (title) desktop.notify(title.slice(0, 80), text?.slice(0, 240), { from: 'from linux', icon: 'terminal', open: showLinux }); } },
    wallpaper: {
        every: 700,
        run(name) {
            if (desktop.locked()) return;
            if (!name) theme.pick();
            else if (theme.walls.includes(name)) theme.set(name);
            else desktop.notify(`No wallpaper called ${name.slice(0, 40)}`, `There’s ${theme.walls.join(', ')}`, { icon: 'wallpaper', open: () => theme.pick() });
        },
    },
};
function asked([verb, ...args]) {
    const ask = Object.hasOwn(ASKS, verb) && ASKS[verb];
    if (!ask) return;
    ask.args = args;
    if (ask.timer) return;
    const go = () => {
        ask.timer = 0;
        if (!ask.args) return;
        const now = ask.args;
        ask.args = null;
        ask.timer = setTimeout(go, ask.every);
        ask.run(...now);
    };
    go();
}

const askStats = () => wire.send(0, ASK_STATS);

// The visitor's time zone, the way TZ spells it: minus means east. It only knows today's
// offset, so it won't follow a clock change while the machine is on.
function timeZone() {
    const behind = new Date().getTimezoneOffset();
    const at = Math.abs(behind);
    const [h, m] = [Math.floor(at / 60), at % 60].map((n) => String(n).padStart(2, '0'));
    return `<${behind > 0 ? '-' : '+'}${h}${m}>${behind > 0 ? '' : '-'}${h}:${m}`;
}

function failBoot(message, log = '') {
    clearTimeout(bootTimer);
    dropMachine();
    if (log) { vmLog.replaceChildren(); vmPrint(log); }
    setVm('off');
    vmSay('Linux didn’t start', `${message}.`);
}

async function bootLinux() {
    if (vmState !== 'off') return;
    setVm('loading');
    vmSay('Fetching Linux');
    vmLog.replaceChildren();
    progress.reset();
    wire.reset();

    try {
        loadCss(`${XTERM}/css/xterm.css`);
        const files = await Promise.all([
            download('vm/bzImage', 'kernel'),
            download('vm/initrd.zst', 'disk'),
            download('bios/seabios.bin', 'bios'),
            download('bios/vgabios.bin', 'video bios'),
            download('v86.wasm', 'x86 emulator'),
            typeof V86 === 'undefined' && loadScript('libv86.js'),
            typeof Terminal === 'undefined' && loadScript(`${XTERM}/lib/xterm.min.js`),
            typeof FitAddon === 'undefined' && loadScript(XTERM_FIT),
            document.fonts.load('13px "Martian Mono"').catch(() => {}),
        ]);
        const [bzimage, initrd, bios, vga] = await Promise.all(files.slice(0, 4).map((b) => b.arrayBuffer()));

        setVm('booting');
        bootStart = performance.now();
        const first = terms.get('linux') ?? makeTerm('linux', vmEl);
        first.fit();
        first.print('Starting Linux...\r\n');

        const wasmUrl = URL.createObjectURL(new Blob([files[4]], { type: 'application/wasm' }));
        const machine = new V86({
            wasm_path: wasmUrl,
            memory_size: 128 * 1024 * 1024,
            vga_memory_size: 2 * 1024 * 1024,
            bios: { buffer: bios },
            vga_bios: { buffer: vga },
            bzimage: { buffer: bzimage },
            initrd: { buffer: initrd },
            // The bigger programs. Each file is downloaded when the VM first reads it.
            filesystem: { basefs: 'vm/fs.json', baseurl: 'vm/files/' },
            virtio_console: true,
            autostart: true,
            disable_keyboard: true,
            disable_mouse: true,
            disable_speaker: true,
            cmdline: `console=ttyS0 tsc=reliable mitigations=off random.trust_cpu=on TZ=${timeZone()}`,
        });
        emulator = machine;
        machine.add_listener('emulator-started', () => URL.revokeObjectURL(wasmUrl));

        // The serial port only carries the boot messages
        let log = '';
        machine.add_listener('serial0-output-byte', (byte) => {
            if (emulator !== machine || byte === 0xFF) return; // v86 emits a stray 0xFF while the port settles
            log = (log + String.fromCharCode(byte)).slice(-2000);
            if (vmState === 'booting') first.print(Uint8Array.of(byte));
        });
        machine.add_listener('virtio-console1-output-bytes', (bytes) => {
            if (emulator === machine) wire.receive(bytes, fromVm);
        });
        bootTimer = setTimeout(() => failBoot('It got this far and stopped. Boot it again', log.trim()), BOOT_LIMIT);
        if (wm.focused() === 'linux') first.focus();
    } catch (e) {
        failBoot(`${e.message}. Check your connection and boot again`);
    }
}

function dropMachine() {
    wm.settle(); // a terminal that was just closed can't come back from this
    const old = emulator;
    emulator = null;
    vmApps = [];
    if (old) Promise.resolve(old.stop()).then(() => old.destroy?.()).catch(() => {});
    const hadFocus = terms.has(wm.focused());
    for (const t of [...terms.values()]) {
        t.channel = 0;
        if (t.id === 'linux') t.dispose(); else wm.close(t.id);
    }
    return hadFocus;
}

function stopLinux() {
    if (!emulator) return;
    const ran = Math.round((performance.now() - bootStart) / 1000);
    const picture = vmEl.querySelector('.xterm')?.cloneNode(true);
    const hadFocus = dropMachine();
    vmLog.replaceChildren();
    setVm('off');
    vmSay('Linux is off', `It ran for ${ran < 60 ? '' : `${Math.floor(ran / 60)}m `}${ran % 60}s. Booting again starts fresh, without any files you made.`);
    if (picture) switchOff(picture);
    if (hadFocus && wm.focused() === 'linux') vmBoot.focus();
}

// The screen goes the way an old monitor did: squashed to a line, then to nothing
function switchOff(picture) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !vmPanel.offsetHeight) return;
    const tube = document.createElement('div');
    tube.className = 'vm tube';
    tube.inert = true;
    tube.setAttribute('aria-hidden', 'true');
    const line = document.createElement('i');
    tube.append(picture, line);
    vmPanel.after(tube);
    picture.animate({ scale: ['1 1', '1 .004'], opacity: [1, 1, 0] }, { duration: 260, easing: 'cubic-bezier(.6, 0, .9, .4)', fill: 'forwards' });
    line.animate({ opacity: [0, 1, 1], scale: ['1 1', '1 1', '0 1'], offset: [0, 0.3, 1] }, { duration: 420, delay: 180, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'both' });
    for (const n of vmPanel.children) n.animate({ opacity: [0, 1] }, { duration: 350, delay: 480, fill: 'backwards' });
    setTimeout(() => tube.remove(), 620);
}

vmBoot.addEventListener('click', bootLinux);
document.addEventListener('themechange', () => { for (const t of terms.values()) t.recolour(); });
