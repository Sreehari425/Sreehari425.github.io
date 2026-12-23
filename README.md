# Sreehari425.github.io

a portfolio that got out of hand.

started as a fake terminal.
then i added a real linux kernel.
because why not.

## Running locally
```bash
python -m http.server # or use npx serve
# then open http://localhost:8000
```

> A local HTTP server is required (not `file://`) for the Service Worker and SharedArrayBuffer used by v86 to work.

## What's where

| File | What it does |
|---|---|
| `index.html`, `style.css` | the windows and how they look |
| `wm.js` | the tiling window manager |
| `theme.js`, `wallpapers/` | the wallpaper switcher, and the colours it generates |
| `vm.js` | the real Linux (v86 + xterm.js), one VM shared by every terminal window |
| `desk.js` | clock and calendar, control center, notifications, lock screen |
| `404.html` | what you see when a page doesn't exist |
| `search.js` | how the launcher finds things |
| `overview.js` | every workspace at once |
| `story.js` | how each project went, told by its commits |
| `spring.js` | the bounce in everything you can grab, push or flip |
| `sound.js` | volume and the desktop's sounds |
| `weather.js` | the weather, from [Open-Meteo](https://open-meteo.com) |
| `shapes.js` | the shapes your password turns into |
| `images/card.png` | the picture chat apps show when someone shares the link |
| `vm/` | the kernel, its disk, and the programs it downloads when opened |
| `script.js` | the fake shell and the on-screen keyboard |

## Getting the v86 assets

Source for the binary blobs for refrence :)

```bash
# js + wasm. Needs a build from after 2026-04-20: older ones crash when Helix runs
curl -L -o libv86.js https://github.com/copy/v86/releases/download/latest/libv86.js
curl -L -o v86.wasm https://github.com/copy/v86/releases/download/latest/v86.wasm

# bios
mkdir -p bios
curl -L -o bios/seabios.bin  https://copy.sh/v86/bios/seabios.bin
curl -L -o bios/vgabios.bin  https://copy.sh/v86/bios/vgabios.bin
```

The Linux image comes from [browser-vm](https://github.com/Sreehari425/browser-vm):

```bash
nix build github:Sreehari425/browser-vm#web
cp -rL --no-preserve=mode result/. vm/
```

## Third-party credits & licenses

This project ships the following binary assets:

| Asset | Project | License |
|---|---|---|
| `libv86.js`, `v86.wasm` | [v86](https://github.com/copy/v86) by Fabian Hemmer | [MIT](https://github.com/copy/v86/blob/master/LICENSE) |
| `bios/seabios.bin` | [SeaBIOS](https://www.seabios.org) | LGPL v3 |
| `bios/vgabios.bin` | [LGPL VGA BIOS](https://www.nongnu.org/vgabios/) | LGPL v2 |
| `vm/bzImage` | Linux 6.12 | GPL v2 |
| `vm/initrd.zst`, `vm/files/` | BusyBox, Vim, htop, nano, nnn, Helix, NetHack and others | see `vm/licenses.tar.gz` |
| `shapes.js` | outlines and typing animation from [Lucid](https://github.com/Sn3akyy1/lucid) by Sn3akyy1 | [MIT](https://github.com/Sn3akyy1/lucid/blob/main/LICENSE) |
| `coi-serviceworker.js` | [coi-serviceworker](https://github.com/gzuidhof/coi-serviceworker) by Guido Zuidhof | [MIT](https://github.com/gzuidhof/coi-serviceworker/blob/master/LICENSE) |

The lock screen and control center layouts are inspired by Lucid too. Weather data is by [Open-Meteo](https://open-meteo.com), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Icons are [Material Symbols](https://fonts.google.com/icons), Apache 2.0.

Source code for GPL/LGPL components:
- Linux kernel source: https://kernel.org
- BusyBox source: https://busybox.net
- SeaBIOS source: https://github.com/coreboot/seabios
- The recipe for the whole image, with every source pinned: https://github.com/Sreehari425/browser-vm

## SOURCES & CREDITS

The Linux image in the repo was built using the following open-source projects:

  Browser VM (the Nix flake that builds it)
    https://github.com/Sreehari425/browser-vm
    (Forked/Based on https://github.com/humphd/browser-vm)

  Nix and nixpkgs
    https://nixos.org

  v86 (x86 emulator in WebAssembly)
    https://github.com/copy/v86

  SeaBIOS
    https://www.seabios.org

  Linux Kernel (6.12)
    https://kernel.org

  BusyBox
    https://busybox.net

  musl, Vim, htop, nano, nnn, Helix, NetHack
    links in /etc/sources.txt inside the VM

Customized and maintained by Sreehari
  https://github.com/Sreehari425


## inspiration

[adpandey.com](https://www.adpandey.com/): an earlier version borrowed its nav bar design and general vibe.
go check it out, it's sick.
