# Licences: demo slide "Does it run Doom?"

Only `folie.html`, `doom.html` (start page, own code), `source-and-licences.md` and the texts of this folder are in Git. Engine and game data are not in Git: `content-quellen/demo/tools/doom/build.sh` builds them into `content-quellen/demo/build/doom/`, and the board import puts them into `public/board-content/demo/interaktiv/tour-09-doom-1/` (excluded there by `.gitignore` as well).

## Engine: `doom.js`, `doom.wasm`

- Source: [github.com/cloudflare/doom-wasm](https://github.com/cloudflare/doom-wasm), commit `65e0d3ae2ffa604155eebd96ed40da6567bd08f4` (2024-09-19). A descendant of [Chocolate Doom](https://github.com/chocolate-doom/chocolate-doom), which is based on the source code id Software published in 1997.
- Licence: GNU General Public License, version 2 or later (header of every source file, `COPYING.md` in the repository). Copyright 1993 to 1996 id Software, 2005 to 2014 Simon Howard and others, for the WebAssembly version Cloudflare.
- Changed for the slide: `content-quellen/demo/tools/doom/net_websockets_off.c` replaces `src/net_websockets.c` (no WebSocket, no multiplayer); this file is under the GPL too. Otherwise the source is unchanged, built with the options in `content-quellen/demo/tools/doom/build.sh`.
- Built in: the Emscripten ports SDL2 2.32.10 and SDL2_net (zlib licence), SDL2_mixer 2.8.0 (zlib licence) with libogg 1.3.5 and libvorbis 1.3.7 (BSD licence).

## Game data: `freedoom1.wad`

- Freedoom 0.13.0, Phase 1, from the official release: [github.com/freedoom/freedoom/releases/tag/v0.13.0](https://github.com/freedoom/freedoom/releases/tag/v0.13.0), file `freedoom-0.13.0.zip`, SHA-256 `3f9b264f3e3ce503b4fb7f6bdcb1f419d93c7b546f4df3e874dd878db9688f59` (as in the signed `freedoom-0.13.0-CHECKSUM` of the release), inside it `freedoom1.wad` with SHA-256 `7323bcc168c5a45ff10749b339960e98314740a734c30d4b9f3337001f9e703d`.
- Licence: BSD licence with three clauses, "Copyright © 2001-2024 Contributors to the Freedoom project". The full text is `COPYING.txt` in the zip and on [freedoom.github.io](https://freedoom.github.io/). Whoever passes the data on passes this text and the credits to the contributors (`CREDITS.txt`) along.
- No game data from id Software.

## On the slide

- The slide offers `source-and-licences.md` as a download (card below the slide, `kursboard-datei` in the head of `folie.html`). It names what runs, the upstream project and commit, the full text of our patch and of `build.sh`, the checksums of the three built files, the Freedoom version, and the licence texts: the GNU GPL version 2 (copy from the Homebrew package `gnupg`, `COPYING.GPL2`, identical to the FSF text), and `COPYING.txt`, `CREDITS.txt`, `CREDITS-MUSIC.txt` of `freedoom-0.13.0.zip`, each verbatim. The licence texts of the Emscripten ports (SDL2 and others) are not in it. The checksums and the patch in that file are copies: when `build.sh`, `net_websockets_off.c` or the built files change, regenerate the file.
- The slide carries the line "Not affiliated with id Software. The game shown is Freedoom. Doom is a trademark of its owner." and, in the card "What runs here", a pointer to the file.

## Local only, settle before a deploy

Engine and game data so far lie only on the computer they were built on. Whoever puts them on a server distributes a GPL program: then the source of the engine (doom-wasm at this commit together with `content-quellen/demo/tools/doom/`) must be offered as well, and the licence text of Freedoom belongs with it. The download `source-and-licences.md` on the slide does this by naming the upstream commit and carrying the patch, the build script and the licence texts; the owner still decides whether that is enough before a deploy. Without the files the slide shows the note "The game data is not on this server."
