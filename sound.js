// The desktop's sounds. They're all made on the spot, so there's nothing to download.

const sound = (() => {
    let ctx = null;
    let master = null;
    let volume = 0;
    const last = {}; // when each sound last played

    // Browsers keep a page silent until someone clicks or types on it
    function ready() {
        if (!ctx) {
            if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return false;
            ctx = new AudioContext();
            master = ctx.createGain();
            master.gain.value = volume;
            master.connect(ctx.destination);
        }
        if (ctx.state === 'suspended') ctx.resume();
        return true;
    }

    // One note: starts at `from` Hz, slides to `to`, and fades out
    function note(from, to, { at = 0, long = 0.12, loud = 0.3, type = 'sine' } = {}) {
        const start = ctx.currentTime + at;
        const osc = ctx.createOscillator();
        const fade = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(from, start);
        osc.frequency.exponentialRampToValueAtTime(to, start + long * 0.6);
        fade.gain.setValueAtTime(0, start);
        fade.gain.linearRampToValueAtTime(loud, start + 0.006);
        fade.gain.exponentialRampToValueAtTime(0.0001, start + long);
        osc.connect(fade).connect(master);
        osc.start(start);
        osc.stop(start + long + 0.02);
    }

    const sounds = {
        // A bubble that climbs with the volume
        level(part) { const f = 320 * 2 ** (part * 1.5); note(f, f * 1.5, { long: 0.13, loud: 0.45 }); },
        // Already as far as it goes
        end() { note(190, 120, { long: 0.09, loud: 0.5 }); note(190, 120, { at: 0.08, long: 0.09, loud: 0.4 }); },
        notify() { note(660, 660, { long: 0.3, loud: 0.2 }); note(990, 990, { at: 0.09, long: 0.45, loud: 0.2 }); },
        lock() { note(520, 500, { long: 0.12, loud: 0.25 }); note(330, 310, { at: 0.08, long: 0.22, loud: 0.25 }); },
        unlock() { note(390, 400, { long: 0.12, loud: 0.22 }); note(590, 600, { at: 0.08, long: 0.14, loud: 0.22 }); note(780, 790, { at: 0.16, long: 0.3, loud: 0.22 }); },
        plug() { note(440, 450, { long: 0.14, loud: 0.22 }); note(660, 680, { at: 0.1, long: 0.35, loud: 0.22 }); },
        unplug() { note(560, 550, { long: 0.14, loud: 0.2 }); note(370, 360, { at: 0.1, long: 0.3, loud: 0.2 }); },
        bell() { note(800, 790, { long: 0.18, loud: 0.25, type: 'triangle' }); },
    };

    function play(name, ...args) {
        const now = performance.now();
        if (!volume || now - (last[name] ?? -1000) < 55 || !ready()) return;
        last[name] = now;
        sounds[name](...args);
    }

    // 0 to 1. Ears hear loudness on a curve, so the middle of the slider sounds like the middle
    function level(part) {
        volume = part ** 2;
        if (ctx) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.015);
    }

    return { play, level };
})();
