// Material 3 Expressive shapes, for the lock screen and the avatar.
//
// The outlines and the way typed keys melt into dots come from Lucid, a Hyprland shell:
// https://github.com/Sn3akyy1/lucid, MIT License, Copyright (c) 2026 Sn3akyy1
// Lucid made the outlines from androidx's Material shapes, Copyright The Android Open Source
// Project, Apache License 2.0 (LICENSES/Apache-2.0.txt). Here they're resampled to 72 points.
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
//
// Each shape is the distance from its centre at 72 angles, so any two can morph.

const shapes = (() => {
    const RADII = {
        circle: '100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100',
        slanted: '95 94 94 95 97 100 103 107 111 113 113 111 107 103 100 97 95 94 94 94 95 97 99 103 108 114 119 121 121 119 115 109 104 101 98 96 95 94 94 95 97 100 103 107 111 113 113 111 107 103 100 97 95 94 94 94 95 97 99 103 108 114 119 121 121 119 115 109 104 101 98 96',
        arch: '100 100 102 104 106 110 115 122 128 130 128 122 115 110 106 104 102 100 100 100 102 104 106 110 115 122 128 130 128 122 115 110 106 104 102 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100',
        fan: '88 91 95 99 104 109 115 122 128 129 128 122 115 110 106 104 102 100 100 100 102 104 106 110 115 122 127 129 127 122 115 110 106 104 102 100 100 100 102 104 106 110 115 122 127 129 127 122 115 109 104 99 95 91 88 85 82 80 78 77 76 75 75 75 75 75 76 77 78 80 82 85',
        arrow: '78 83 89 96 104 110 114 117 117 117 114 110 104 96 91 86 82 80 79 80 82 86 90 96 103 110 114 117 117 117 114 110 104 96 88 82 78 74 71 69 68 67 67 67 68 69 70 72 75 78 81 85 88 90 90 90 88 85 81 78 75 72 70 69 68 67 67 67 68 70 72 74',
        semiCircle: '93 96 99 103 106 110 110 106 97 88 82 76 72 69 67 65 63 63 62 63 63 65 67 69 72 76 82 88 97 106 110 110 106 103 99 96 93 90 86 84 81 78 76 74 72 70 68 67 66 65 64 63 63 63 62 63 63 63 64 65 66 67 68 70 72 74 76 78 81 84 86 90',
        triangle: '68 72 77 83 92 103 115 121 123 122 118 110 104 100 96 93 92 91 90 91 92 93 96 100 104 110 118 122 123 121 115 103 92 83 77 72 68 65 63 61 60 59 59 59 60 61 63 65 68 72 77 83 87 90 90 90 87 83 77 72 68 65 63 61 60 59 59 59 60 61 63 65',
        diamond: '84 83 82 79 76 75 74 73 73 73 75 76 79 82 86 91 96 99 100 99 96 91 86 82 79 76 75 73 73 73 74 75 76 79 82 83 84 83 82 79 76 75 74 73 73 73 75 76 79 82 86 91 96 99 100 99 96 91 86 82 79 76 75 73 73 73 74 75 76 79 82 83',
        clamShell: '100 99 96 94 92 91 91 91 91 90 87 83 79 75 73 71 69 69 68 69 69 71 73 75 79 83 87 90 91 91 91 91 92 94 96 99 100 99 96 94 92 91 91 91 91 90 87 83 79 75 73 71 69 69 68 69 69 71 73 75 79 83 87 90 91 91 91 91 92 94 96 99',
        pentagon: '97 95 93 92 92 93 94 96 99 103 106 107 106 104 100 97 96 94 94 94 96 97 100 104 106 107 106 103 99 96 94 93 92 92 93 95 97 100 101 101 99 96 92 88 86 84 83 83 84 84 86 89 92 93 94 93 92 89 86 84 84 83 83 84 86 88 92 96 99 101 101 100',
        gem: '93 94 96 100 103 105 106 106 105 102 99 97 96 95 96 97 98 100 100 100 98 97 96 95 96 97 99 102 105 106 106 105 103 100 96 94 92 92 92 92 93 94 94 93 92 90 89 89 90 91 92 95 98 99 100 100 98 95 93 91 90 89 89 90 92 93 94 94 94 92 92 92',
        sunny: '100 98 93 88 85 85 88 93 98 100 98 93 88 85 85 88 93 98 100 98 93 88 85 85 88 93 98 100 98 93 88 85 85 88 93 98 100 98 93 88 85 85 88 93 98 100 98 93 88 85 85 88 93 98 100 98 93 88 85 85 88 93 98 100 98 93 88 85 85 88 93 98',
        verySunny: '100 98 91 83 79 79 83 91 98 100 98 91 83 79 79 83 91 98 100 98 91 83 79 79 83 91 98 100 98 91 83 79 79 83 91 98 100 98 91 83 79 79 83 91 98 100 98 91 83 79 79 83 91 98 100 98 91 83 79 79 83 91 98 100 98 91 83 79 79 83 91 98',
        cookie4: '88 89 92 98 105 110 115 118 119 120 119 118 115 110 105 98 92 89 88 89 92 98 105 110 115 118 119 120 119 118 115 110 105 98 92 89 88 89 92 98 105 110 115 118 119 120 119 118 115 110 105 98 92 89 88 89 92 98 105 110 115 118 119 120 119 118 115 110 105 98 92 89',
        cookie9: '98 95 93 94 97 101 102 102 100 96 94 95 99 102 103 102 100 96 94 96 100 102 103 102 99 95 94 96 100 102 102 101 97 94 93 95 98 100 101 99 96 92 91 93 97 99 99 98 95 91 90 92 96 98 99 98 96 92 90 91 95 98 99 99 97 93 91 92 96 99 101 100',
        ghostish: '100 100 102 104 106 110 115 121 124 125 124 121 115 108 97 89 84 82 81 82 84 89 97 108 115 121 124 125 124 121 115 110 106 104 102 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100 100',
        softBurst: '79 82 90 99 99 92 83 79 81 88 98 100 94 85 79 80 87 96 100 96 86 80 79 85 94 100 98 88 81 79 83 92 100 99 90 82 79 82 90 99 99 92 83 79 81 88 98 100 94 85 79 80 87 96 100 96 86 80 79 85 94 100 98 88 81 79 83 92 100 99 90 82',
    };

    // As a clip-path. `size` is how much of the box a radius of 1 fills.
    const clip = (name, size = 0.86) => `polygon(${RADII[name].split(' ').map((r, i, all) => {
        const a = i / all.length * 2 * Math.PI;
        return [Math.cos(a), Math.sin(a)].map((v) => `${(50 + r * size * v / 2).toFixed(1)}%`).join(' ');
    }).join(', ')})`;

    // As a small picture, for the browser tab
    function icon(name, colour, turn = 0) {
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        const g = c.getContext('2d');
        g.fillStyle = colour;
        g.beginPath();
        RADII[name].split(' ').forEach((r, i, all) => {
            const a = i / all.length * 2 * Math.PI + turn;
            g.lineTo(32 + r / 100 * 28 * Math.cos(a), 32 + r / 100 * 28 * Math.sin(a));
        });
        g.fill();
        return c.toDataURL();
    }

    // Deals them in a random order, and never the same one twice in a row
    let deck = [];
    let last = '';
    function deal() {
        if (!deck.length) {
            deck = Object.keys(RADII).filter((n) => n !== 'circle' && n !== 'cookie9');
            for (let i = deck.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [deck[i], deck[j]] = [deck[j], deck[i]];
            }
            if (deck.at(-1) === last) deck.reverse();
        }
        return last = deck.pop();
    }

    return { clip, icon, deal };
})();
