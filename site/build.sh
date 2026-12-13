#!/usr/bin/env bash
# Builds the static Tilt site from site/src into $OUT (default /var/www/tilt).
#   CONTACT_EMAIL  support address shown on every page (required before dApp Store submission)
#   APK_URL        direct APK download, e.g. /tilt.apk (served from /var/www/tilt-files, outside $OUT)
#   STORE_URL      Solana dApp Store listing URL
# Screenshots: drop PNGs into site/src/shots/ (01.png, 02.png, ...).
set -euo pipefail
cd "$(dirname "$0")"
OUT=${OUT:-/var/www/tilt}
UPDATED=${UPDATED:-$(date -u +"%B %-d, %Y")}
python3 - "$OUT" "$UPDATED" << 'PY'
import os, sys, shutil, html, glob
out, updated = sys.argv[1], sys.argv[2]
email = os.environ.get('CONTACT_EMAIL', '').strip()
contact = f'<a href="mailto:{html.escape(email)}">{html.escape(email)}</a>' if email else 'the support address in our Solana dApp Store listing'
apk, store = os.environ.get('APK_URL', ''), os.environ.get('STORE_URL', '')
if store:
    cta = f'<a class="btn primary" href="{html.escape(store)}">Get it on the Solana dApp Store</a>'
elif apk:
    cta = f'<a class="btn primary" href="{html.escape(apk)}">Download for Android</a>'
else:
    cta = '<span class="btn primary" style="opacity:.75">Coming soon to the Solana dApp Store</span>'
shots = sorted(glob.glob('src/shots/*.png'))
shots_html = ''
if shots:
    imgs = ''.join(f'<img src="/shots/{os.path.basename(s)}" alt="Tilt screenshot {i+1}" loading="lazy">' for i, s in enumerate(shots))
    shots_html = f'<section><h2>Screenshots</h2><div class="shots">{imgs}</div></section>'
tmp = out + '.new'
shutil.rmtree(tmp, ignore_errors=True)
shutil.copytree('src', tmp)
for f in glob.glob(tmp + '/**/*.html', recursive=True):
    s = open(f).read()
    assert email or '{{EMAIL}}' not in s, 'CONTACT_EMAIL is required'
    s = s.replace('{{EMAIL}}', html.escape(email)).replace('{{CONTACT}}', contact).replace('{{UPDATED}}', updated).replace('{{DOWNLOAD_CTA}}', cta).replace('{{SCREENSHOTS}}', shots_html)
    assert '{{' not in s, f
    assert 'pitchook' not in s.lower(), f'brand leak in {f}'
    open(f, 'w').write(s)
if os.path.isdir(out):
    shutil.rmtree(out + '.old', ignore_errors=True); os.rename(out, out + '.old')
os.rename(tmp, out)
shutil.rmtree(out + '.old', ignore_errors=True)
print('built', out, '| contact:', email or '(none set)', '| screenshots:', len(shots))
PY
