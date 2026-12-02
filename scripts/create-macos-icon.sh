#!/usr/bin/env bash
set -euo pipefail

SOURCE="public/android-chrome-512x512.png"
ICONSET="desktop/tenvik.iconset"
OUTPUT="desktop/tenvik.icns"

if [[ ! -s "$SOURCE" ]]; then
  echo "Tenvik source icon is missing: $SOURCE" >&2
  exit 1
fi

rm -rf "$ICONSET"
mkdir -p "$ICONSET"

make_icon() {
  local size="$1"
  local name="$2"
  sips -z "$size" "$size" "$SOURCE" --out "$ICONSET/$name" >/dev/null
}

make_icon 16 icon_16x16.png
make_icon 32 icon_16x16@2x.png
make_icon 32 icon_32x32.png
make_icon 64 icon_32x32@2x.png
make_icon 128 icon_128x128.png
make_icon 256 icon_128x128@2x.png
make_icon 256 icon_256x256.png
make_icon 512 icon_256x256@2x.png
make_icon 512 icon_512x512.png
make_icon 1024 icon_512x512@2x.png

iconutil -c icns "$ICONSET" -o "$OUTPUT"
rm -rf "$ICONSET"

if [[ ! -s "$OUTPUT" ]]; then
  echo "macOS ICNS generation failed." >&2
  exit 1
fi

file "$OUTPUT"
