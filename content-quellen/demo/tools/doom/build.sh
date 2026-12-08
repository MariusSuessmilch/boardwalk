#!/bin/bash
# Engine and game data for the demo slide "Does it run Doom?" (content-quellen/demo/tour/09-doom).
#
#   content-quellen/demo/tools/doom/build.sh <doom-wasm-checkout> <freedoom-0.13.0.zip>
#
# Builds the Doom engine from the source of github.com/cloudflare/doom-wasm (Chocolate Doom, GPL-2) with Emscripten to
# WebAssembly, without the WebSocket and multiplayer part (net_websockets_off.c instead of src/net_websockets.c), and
# adds freedoom1.wad from the official Freedoom release 0.13.0. Result in content-quellen/demo/build/doom/: doom.js,
# doom.wasm, freedoom1.wad and checksums.txt, not in Git. The board import copies them when they are there.
#
# Before (once, as of 2026-11-19):
#   brew install emscripten                                    # tested with emcc 7.0.0
#   git clone https://github.com/cloudflare/doom-wasm.git <doom-wasm-checkout>
#   git -C <doom-wasm-checkout> checkout 65e0d3ae2ffa604155eebd96ed40da6567bd08f4
#   download freedoom-0.13.0.zip from https://github.com/freedoom/freedoom/releases/tag/v0.13.0
# The build scripts of the repository (scripts/build.sh, autotools) are not needed: this script calls emcc directly.
# On the first run Emscripten fetches its ports (SDL2, SDL2_mixer with libogg and libvorbis, SDL2_net; into the cache of
# Emscripten under $(brew --prefix emscripten)/libexec/cache). Licences: LICENSES.md in the folder of the slide.
set -euo pipefail

COMMIT=65e0d3ae2ffa604155eebd96ed40da6567bd08f4
ZIP_SIZE=24143781
ZIP_SHA256=3f9b264f3e3ce503b4fb7f6bdcb1f419d93c7b546f4df3e874dd878db9688f59   # freedoom-0.13.0-CHECKSUM of the release
WAD_SHA256=7323bcc168c5a45ff10749b339960e98314740a734c30d4b9f3337001f9e703d   # freedoom1.wad in the zip

if [ $# -ne 2 ]; then
  echo "Usage: content-quellen/demo/tools/doom/build.sh <doom-wasm-checkout> <freedoom-0.13.0.zip>" >&2
  exit 2
fi
SOURCE=$(cd "$1" && pwd)
ZIP=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
HERE=$(cd "$(dirname "$0")" && pwd)
MODULE=$(cd "$HERE/../.." && pwd)
OUT="$MODULE/build/doom"
OBJ="$MODULE/build/doom-objects"

head=$(git -C "$SOURCE" rev-parse HEAD)
[ "$head" = "$COMMIT" ] || { echo "doom-wasm is at $head, expected $COMMIT" >&2; exit 1; }
[ -z "$(git -C "$SOURCE" status --porcelain)" ] || { echo "doom-wasm has changes in its checkout" >&2; exit 1; }
size=$(stat -f %z "$ZIP")
[ "$size" = "$ZIP_SIZE" ] || { echo "$ZIP: $size bytes, expected $ZIP_SIZE" >&2; exit 1; }
sum=$(shasum -a 256 "$ZIP" | cut -d' ' -f1)
[ "$sum" = "$ZIP_SHA256" ] || { echo "$ZIP: SHA-256 $sum, expected $ZIP_SHA256" >&2; exit 1; }

rm -rf "$OUT" "$OBJ"
mkdir -p "$OUT" "$OBJ"

# config.h replaces running autoreconf and configure: only the values the source reads. Without HAVE_MMAP the engine
# reads the WAD with fopen/fread (w_file_stdc.c).
cat > "$OBJ/config.h" <<'EOF'
#define PACKAGE_NAME "Websockets Doom"
#define PACKAGE_TARNAME "doom-ws-wasm"
#define PACKAGE_VERSION "0.0.1"
#define PACKAGE_STRING "Websockets Doom 0.0.1"
#define PROGRAM_PREFIX "websockets-"
#define HAVE_DECL_STRCASECMP 1
#define HAVE_DECL_STRNCASECMP 1
#define HAVE_DIRENT_H 1
EOF

# Source files as in src/Makefile.am, src/doom/Makefile.am, textscreen/, pcsound/ and opl/, without src/net_websockets.c.
SRC="i_main.c i_system.c m_argv.c m_misc.c aes_prng.c d_event.c d_iwad.c d_loop.c d_mode.c deh_str.c gusconf.c
i_cdmus.c i_endoom.c i_glob.c i_input.c i_joystick.c i_midipipe.c i_musicpack.c i_oplmusic.c i_pcsound.c i_sdlmusic.c
i_sdlsound.c i_sound.c i_timer.c i_video.c i_videohr.c midifile.c mus2mid.c m_bbox.c m_cheat.c m_config.c m_controls.c
m_fixed.c net_client.c net_common.c net_dedicated.c net_gui.c net_io.c net_loop.c net_packet.c net_petname.c
net_query.c net_server.c net_structrw.c sha1.c memio.c tables.c v_diskicon.c v_video.c w_checksum.c w_main.c w_wad.c
w_file.c w_file_stdc.c w_file_posix.c w_file_win32.c w_merge.c z_zone.c deh_io.c deh_main.c deh_mapping.c deh_text.c"
# One line each: source, object file (prefix by folder, names stay unique) and whether doomtype.h is included first.
LIST="$OBJ/files.txt"
: > "$LIST"
for f in $SRC; do echo "$SOURCE/src/$f $OBJ/src-${f%.c}.o yes" >> "$LIST"; done
for f in "$SOURCE"/src/doom/*.c; do echo "$f $OBJ/doom-$(basename "$f" .c).o yes" >> "$LIST"; done
for d in textscreen pcsound opl; do
  for f in "$SOURCE/$d"/*.c; do echo "$f $OBJ/$d-$(basename "$f" .c).o no" >> "$LIST"; done
done
echo "$HERE/net_websockets_off.c $OBJ/off-net_websockets.o yes" >> "$LIST"

PORTS="-sUSE_SDL=2 -sUSE_SDL_MIXER=2 -sUSE_SDL_NET=2"
export DOOM_CFLAGS="-O2 -I$OBJ -I$SOURCE/src -I$SOURCE/src/doom -I$SOURCE/textscreen -I$SOURCE/opl -I$SOURCE/pcsound $PORTS -Wno-everything"

# Ports once beforehand, so that the parallel calls do not fetch and build them at the same time.
echo 'int main(void){return 0;}' > "$OBJ/ports.c"
emcc $PORTS "$OBJ/ports.c" -o "$OBJ/ports.js"

# doomtype.h first: the headers of Emscripten 7 include <stdbool.h>. Without this step "boolean" would be a 1-byte bool
# in the files that include them before doomtype.h (g_game.c, d_main.c, d_loop.c, ...) and a 4-byte enum elsewhere;
# shared variables such as playeringame[] would then not match (symptoms: frags in single player, black floors). This
# way "boolean" is the enum everywhere, as Chocolate Doom intends.
echo "Compiling $(wc -l < "$LIST" | tr -d ' ') files ..."
xargs -P 8 -L 1 sh -c 'v=""; [ "$2" = yes ] && v="-include doomtype.h"; emcc $DOOM_CFLAGS $v -c "$0" -o "$1"' < "$LIST"

# Linking. Switched off or left out: WebSocket (see above), sound and music (start option -nosound in doom.html).
# DYNAMIC_EXECUTION=0: no eval/new Function in the JavaScript (the slide allows only 'wasm-unsafe-eval').
# MODULARIZE: doom.js only defines the function erzeugeDoom; doom.html compiles doom.wasm itself (instantiateWasm).
# The export name stays erzeugeDoom so that the files built for the course materials keep working.
emcc "$OBJ"/*-*.o -O2 $PORTS \
  -sASYNCIFY -sASYNCIFY_STACK_SIZE=65536 -sSTACK_SIZE=1048576 \
  -sINITIAL_MEMORY=67108864 -sALLOW_MEMORY_GROWTH=1 \
  -sFORCE_FILESYSTEM=1 -sEXPORTED_RUNTIME_METHODS=FS,callMain -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 \
  -sMODULARIZE=1 -sEXPORT_NAME=erzeugeDoom -sENVIRONMENT=web -sDYNAMIC_EXECUTION=0 \
  -o "$OUT/doom.js"

unzip -p "$ZIP" freedoom-0.13.0/freedoom1.wad > "$OUT/freedoom1.wad"
sum=$(shasum -a 256 "$OUT/freedoom1.wad" | cut -d' ' -f1)
[ "$sum" = "$WAD_SHA256" ] || { echo "freedoom1.wad: SHA-256 $sum, expected $WAD_SHA256" >&2; exit 1; }

{
  echo "doom-wasm $COMMIT (github.com/cloudflare/doom-wasm, GPL-2)"
  echo "$(emcc --version | head -1)"
  echo "freedoom-0.13.0.zip $ZIP_SHA256"
  (cd "$OUT" && shasum -a 256 doom.js doom.wasm freedoom1.wad)
} > "$OUT/checksums.txt"
rm -rf "$OBJ"
cat "$OUT/checksums.txt"
ls -l "$OUT"
