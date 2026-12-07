#!/usr/bin/env bash
# Renders store + app icons from store-assets/src/*.svg (needs rsvg-convert, python3-PIL).
set -euo pipefail
cd "$(dirname "$0")"
A=../app/assets/images
r() { rsvg-convert -w "$2" -h "$3" "src/$1" -o "$4"; }
r icon.svg 512 512 icon-512.png
r banner.svg 1200 600 banner-1200x600.png
r icon.svg 1024 1024 $A/icon.png
r fg.svg 1024 1024 $A/android-icon-foreground.png
r mono.svg 1024 1024 $A/android-icon-monochrome.png
r fg.svg 1024 1024 $A/splash-icon.png
r icon.svg 48 48 $A/favicon.png
python3 - << 'PY'
from PIL import Image
Image.new('RGB', (1024, 1024), (11, 13, 16)).save('../app/assets/images/android-icon-background.png')
# store icon must have no alpha channel
for f in ['icon-512.png', 'banner-1200x600.png']:
    im = Image.open(f)
    if im.mode != 'RGB':
        bg = Image.new('RGB', im.size, (11, 13, 16)); bg.paste(im, mask=im.split()[-1] if im.mode == 'RGBA' else None); bg.save(f)
    print(f, Image.open(f).mode, Image.open(f).size)
PY
mkdir -p ../site/src && cp icon-512.png ../site/src/icon.png && cp banner-1200x600.png ../site/src/banner.png
