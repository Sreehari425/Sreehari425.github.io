// Finds things by name, the way you half remember them: from the start of any word, by initials
// ("nt" for new terminal), by letters in order, or with a slip of the finger.
//
// Items are { name, also, words, comment }. An `always` item is kept at the end, whatever you type.

const search = (() => {
    const range = (from, n) => Array.from({ length: n }, (_, i) => from + i);

    // How well one typed word fits a text, and which letters did it. Null when it doesn't
    function fit(q, text) {
        const t = text.toLowerCase();
        const short = 5 * q.length / Math.max(q.length, t.length); // between equals, the shorter name
        const starts = [...t.matchAll(/[a-z0-9]+/g)].map((m) => m.index);
        const at = t.indexOf(q);
        if (t === q) return { score: 100, hits: range(0, q.length) };
        if (at === 0) return { score: 85 + short, hits: range(0, q.length) };
        const word = starts.find((s) => t.startsWith(q, s));
        if (word !== undefined) return { score: 72 + short, hits: range(word, q.length) };
        if (q.length > 1 && starts.map((s) => t[s]).join('').startsWith(q)) return { score: 64 + short, hits: starts.slice(0, q.length) };
        if (at > 0) return { score: 52 + short, hits: range(at, q.length) };

        if (q.length > 3) {
            const slip = starts.find((s) => near(q, t.slice(s).match(/^[a-z0-9]+/)[0]));
            if (slip !== undefined) return { score: 38 + short, hits: [] };
        }
        // All its letters, in order, and not too scattered
        if (q.length > 2) {
            const hits = [];
            for (const c of q) {
                const next = t.indexOf(c, hits.length ? hits.at(-1) + 1 : 0);
                if (next < 0) return null;
                hits.push(next);
            }
            if (hits.at(-1) - hits[0] < q.length * 2.5 && starts.includes(hits[0])) return { score: 26 + short, hits };
        }
        return null;
    }

    // One letter wrong, missing, extra, or two swapped, while still typing the word
    function near(q, word) {
        for (const w of new Set([q.length - 1, q.length, q.length + 1].map((n) => word.slice(0, n)))) {
            if (Math.abs(w.length - q.length) > 1) continue;
            let i = 0;
            while (i < q.length && q[i] === w[i]) i++;
            const rest = (a, b) => q.slice(i + a) === w.slice(i + b);
            if (rest(1, 1) || rest(1, 0) || rest(0, 1)) return true;
            if (q[i] === w[i + 1] && q[i + 1] === w[i] && rest(2, 2)) return true;
        }
        return false;
    }

    return (items, typed) => {
        const parts = typed.toLowerCase().split(/\s+/).filter(Boolean);
        const found = [];
        items.forEach((item, order) => {
            if (item.always) { found.push({ item, order, score: 0, hits: [] }); return; }
            let score = 0;
            const hits = [];
            for (const q of parts) {
                const name = fit(q, item.name);
                const others = [[item.also, 0.95], [item.words, 0.6], [item.comment, 0.45]]
                    .map(([text, worth]) => {
                        const score = text ? fit(q, text)?.score ?? 0 : 0;
                        return { score: score > 60 ? score * worth : 0 }; // whole words only, not letters inside them
                    });
                const best = [name ?? { score: 0 }, ...others].reduce((a, b) => (b.score > a.score ? b : a));
                if (!best.score) return;
                score += best.score;
                if (best === name) hits.push(...name.hits);
            }
            found.push({ item, order, score: score / parts.length, hits });
        });
        // With a good match around, the vague ones only get in the way
        const top = Math.max(...found.map((f) => f.score));
        return found.filter((f) => f.item.always || f.score > top * 0.4).sort((a, b) => b.score - a.score || a.order - b.order);
    };
})();
