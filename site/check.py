"""Fails if a built page has a broken script, a missing local file, or loads something from another site."""
import json
import pathlib
import re
import subprocess
import sys
import tempfile

root = pathlib.Path(sys.argv[1])
SERVED_ELSEWHERE = {'/tilt.apk'}  # lives outside the site folder on the server
problems = []
pages = sorted(root.rglob('*.html'))
if not (root / 'index.html').is_file():
    problems.append('index.html is missing')
try:
    links = json.loads((root / '.well-known/assetlinks.json').read_text())
    assert links[0]['target']['package_name'] == 'com.syketex.tilt'
except (OSError, ValueError, KeyError, IndexError, AssertionError) as e:
    problems.append(f'.well-known/assetlinks.json: {e!r}')  # wallets use it to verify the app
for page in [*pages, *sorted(root.rglob('*.css'))]:
    text = page.read_text()
    name = page.relative_to(root)
    for ref in re.findall(r'(?:href|src)="(/[^"#?]*)', text) + re.findall(r'url\((/[^)]+)\)', text):
        target = root / ref.lstrip('/')
        if ref not in SERVED_ELSEWHERE and not target.is_file() and not (target / 'index.html').is_file():
            problems.append(f'{name}: {ref} does not exist')
    for ref in re.findall(r'<(?:script|link|img)[^>]+(?:src|href)="(https?://[^"]+)', text):
        problems.append(f'{name}: loads {ref} from another site')
    for code in re.findall(r'<script>(.*?)</script>', text, re.S):
        with tempfile.NamedTemporaryFile('w', suffix='.js') as f:
            f.write(code)
            f.flush()
            run = subprocess.run(['node', '--check', f.name], capture_output=True, text=True)
        if run.returncode:
            problems.append(f'{name}: {run.stderr.strip()[:400]}')
print('\n'.join(problems) or f'{len(pages)} pages ok')
sys.exit(bool(problems))
