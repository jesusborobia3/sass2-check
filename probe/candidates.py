"""Which npm packages publish Sass files? Writes data/packages.json.

1. npm search over many keywords gives names and weekly downloads.
2. jsDelivr's file listing says which of them ship .scss or .sass (no download).
"""
import json
import pathlib
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'data/packages.json'
MIN_DOWNLOADS = 2000
# Generated in series from one template: a few of them stand for the rest.
SERIES = {'@fontsource': 3, '@fontsource-variable': 3}
KEYWORDS = (ROOT / 'probe/keywords.txt').read_text().split('\n')


def get(url, tries=4):
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'sass2-check'})
            return json.load(urllib.request.urlopen(req, timeout=60))
        except urllib.error.HTTPError as e:
            if e.code in (403, 404, 400):
                return None
        except Exception:
            pass
        time.sleep(2 * (k + 1) ** 2)
    raise RuntimeError(f'no answer from {url}')


def search():
    found = {}
    for text in filter(None, map(str.strip, KEYWORDS)):
        for start in range(0, 1000, 250):
            q = urllib.parse.quote(text)
            d = get(f'https://registry.npmjs.org/-/v1/search?text={q}&size=250&from={start}&popularity=1.0&quality=0&maintenance=0')
            objects = (d or {}).get('objects', [])
            for o in objects:
                found[o['package']['name']] = (o.get('downloads') or {}).get('weekly', 0)
            if len(objects) < 250:
                break
    return found


def listing(item):
    name, weekly = item
    base = 'https://data.jsdelivr.com/v1/packages/npm/' + name
    try:
        d = get(base + '/resolved?specifier=latest')
        files = d and d.get('version') and get(f"{base}@{d['version']}?structure=flat")
    except RuntimeError:
        return {'name': name, 'failed': True}
    if not files:
        return None
    n = sum(f['name'].endswith(('.scss', '.sass')) and '/node_modules/' not in f['name'] for f in files['files'])
    return {'name': name, 'version': d['version'], 'weekly': weekly, 'sass_files': n} if n else None


def thin(rows):
    """Keeps the most downloaded packages of each scope in SERIES, and everything else."""
    seen = {}
    out = []
    for r in sorted(rows, key=lambda r: (-r['weekly'], r['name'])):
        scope = r['name'].split('/')[0]
        seen[scope] = seen.get(scope, 0) + 1
        if scope not in SERIES or seen[scope] <= SERIES[scope]:
            out.append(r)
    return out


def main():
    if len(sys.argv) > 1:
        found = json.load(open(sys.argv[1]))
    else:
        found = search()
    old = {p['name']: p['weekly'] for p in json.loads(OUT.read_text())} if OUT.exists() else {}
    for name, weekly in old.items():  # search results come and go: never lose a known package
        found.setdefault(name, weekly)
    todo = thin([{'name': n, 'weekly': w} for n, w in found.items() if w >= MIN_DOWNLOADS])
    todo = [(r['name'], r['weekly']) for r in todo]
    with ThreadPoolExecutor(24) as pool:
        rows = [r for r in pool.map(listing, todo) if r]
    failed = [r['name'] for r in rows if r.get('failed')]
    rows = [r for r in rows if not r.get('failed')]
    if len(failed) > len(todo) * 0.02:
        raise SystemExit(f'{len(failed)} listings failed, for example {failed[:5]}')
    if old and len(rows) < len(thin([{'name': n, 'weekly': w} for n, w in old.items()])) * 0.8:
        raise SystemExit(f'only {len(rows)} packages, {len(old)} before: keeping the old list')
    rows = thin(rows)
    OUT.write_text('[\n' + ',\n'.join(json.dumps(r) for r in rows) + '\n]\n')
    print(len(found), 'candidates,', len(todo), 'listed,', len(rows), 'ship Sass,', len(failed), 'failed')


if __name__ == '__main__':
    main()
