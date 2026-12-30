"""Drives the simulated iPhone/iPad with AXe: reads what is on screen, taps by label, types, scrolls, takes pictures."""
import json, os, re, subprocess, time, urllib.request
U = os.environ['UDID']; OUT = os.environ.get('OUT', 'out'); os.makedirs(OUT, exist_ok=True)
LOG = open(f'{OUT}/log.txt', 'a')
def say(*a):
    line = ' '.join(str(x) for x in a); print(line, flush=True); LOG.write(line + '\n'); LOG.flush()
def sh(*a, t=40):
    try: return subprocess.run(a, capture_output=True, text=True, timeout=t)
    except subprocess.TimeoutExpired: return subprocess.CompletedProcess(a, 1, '', 'timeout')
def axe(*a):
    t = time.time(); r = sh('axe', *[str(x) for x in a], '--udid', U, t=20)
    if r.returncode or time.time() - t > 12: say(f"  AXE FAILED {a[0]} after {round(time.time() - t)} s: {(r.stderr or r.stdout)[-160:].strip()}")
    return r
def nodes():
    for _ in range(3):
        r = axe('describe-ui')
        try: tree = json.loads(r.stdout[r.stdout.index('['):])
        except ValueError: time.sleep(1); continue
        out = []
        def walk(n):
            f = n.get('frame') or {}
            out.append(dict(l=n.get('AXLabel') or '', v=str(n.get('AXValue') or ''), t=n.get('type') or '', x=f.get('x', 0), y=f.get('y', 0), w=f.get('width', 0), h=f.get('height', 0), id=n.get('AXUniqueId') or ''))
            for c in n.get('children') or []: walk(c)
        for n in tree: walk(n)
        return out
    say('  no screen tree:', r.stderr[-200:]); return []
def size(ns=None):
    a = [n for n in (ns or nodes()) if n['t'] == 'Application']
    return (a[0]['w'], a[0]['h']) if a else (402, 874)
def words(ns): return ' | '.join(dict.fromkeys((n['l'] or n['v'])[:46] for n in ns if (n['l'] or n['v']).strip() and n['t'] != 'Application'))
def find(p, last=False, ns=None):
    ns = ns or nodes(); W, H = size(ns); rx = re.compile(p, re.I)
    m = [n for n in ns if (rx.search(n['l']) or rx.search(n['v'])) and n['w'] > 0 and n['h'] > 0 and n['t'] != 'Application' and 0 <= n['x'] + n['w'] / 2 <= W and 0 <= n['y'] + n['h'] / 2 <= H]
    # a control before the words that name it, then the smallest: not the card around it
    m.sort(key=lambda n: (n['t'] not in ('TextField', 'TextArea', 'Button', 'CheckBox', 'RadioButton', 'Switch', 'SecureTextField'), n['w'] * n['h']))
    return (m[-1] if last else m[0]) if m else None
def xy(x, y, wait=1.2): axe('tap', '-x', round(x), '-y', round(y)); time.sleep(wait)
def tap(p, last=False, wait=1.4, tries=6, need=True):
    for _ in range(tries):
        n = find(p, last)
        if n: xy(n['x'] + n['w'] / 2, n['y'] + n['h'] / 2, wait); return True
        time.sleep(.7)
    if need: say(f'  NOT FOUND to tap: {p} :: on screen: {words(nodes())[:700]}')
    return False
def see(p, what='', tries=6):
    for _ in range(tries):
        if find(p): say(f'  ok: {what or p}'); return True
        time.sleep(.7)
    say(f'  MISSING: {what or p} :: on screen: {words(nodes())[:700]}'); return False
def gone(p, what=''):
    ok = not find(p); say(f"  {'ok' if ok else 'STILL THERE'}: {what or p}"); return ok
def typ(text): axe('type', text); time.sleep(.8)
def swipe(y1, y2, d=.45):
    W, H = size(); axe('swipe', '--start-x', round(W / 2), '--start-y', round(H * y1), '--end-x', round(W / 2), '--end-y', round(H * y2), '--duration', d); time.sleep(1.1)
def edge():  # Apple's swipe-back from the left edge
    W, H = size(); axe('swipe', '--start-x', 1, '--start-y', round(H / 2), '--end-x', round(W * .85), '--end-y', round(H / 2), '--duration', .35); time.sleep(2)
def down(): swipe(.72, .3)
def up(): swipe(.32, .75)
def scroll_to(p, pages=7):
    for _ in range(pages):
        ns = nodes(); n = find(p, ns=ns); H = size(ns)[1]
        if n and 90 < n['y'] + n['h'] / 2 < H - 120: return True
        down()
    return bool(find(p))
def shot(name):
    f = f'{OUT}/{name}.png'; sh('xcrun', 'simctl', 'io', U, 'screenshot', f)
    from PIL import Image
    im = Image.open(f).convert('RGB'); big = max(im.size) > 2300
    im.thumbnail((1100, 1500)); im.save(f[:-3] + 'jpg', quality=78); os.remove(f)
def alive(where=''):
    ok = 'com.cravesapp' in sh('xcrun', 'simctl', 'spawn', U, 'launchctl', 'list').stdout
    if not ok: say(f'  !!!! APP CLOSED {where}'); launch(); time.sleep(12)
    return ok
def launch(): sh('xcrun', 'simctl', 'launch', U, 'com.cravesapp')
def post(path, body=None):
    q = urllib.request.Request('http://127.0.0.1:4010' + path, json.dumps(body).encode() if body is not None else None, {'content-type': 'application/json'})
    return urllib.request.urlopen(q, timeout=10).read()
def nav(path, wait=2.2):
    names = [x for x in path if isinstance(x, str)]; node = next((x for x in path if isinstance(x, dict)), None)
    for i, x in enumerate(reversed(names)): node = {'name' if i == len(names) - 1 else 'screen': x, 'params': node}
    for _ in range(2): post('/__nav', node); time.sleep(wait)
def audit(ns):
    W, H = size(ns); r = set()
    for n in ns:
        l = (n['l'] or n['v'])[:50]
        if n['y'] < 0 or n['y'] + n['h'] > H - 8 or n['w'] <= 0: continue
        if n['t'] in ('Button', 'Switch', 'CheckBox', 'RadioButton', 'Link') and min(n['w'], n['h']) < 40: r.add(f"small {round(n['w'])}x{round(n['h'])} '{l}'")
        if n['t'] == 'Button' and not l: r.add(f"no label: button {round(n['x'])},{round(n['y'])} {round(n['w'])}x{round(n['h'])}")
        if l and n['t'] != 'Application' and (n['x'] < -1 or n['x'] + n['w'] > W + 1): r.add(f"past the edge '{l}' x={round(n['x'])} w={round(n['w'])}")
    return sorted(r)
