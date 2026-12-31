"""Drives the simulated iPhone/iPad with the in-app robot (robot.js): reads what is on screen, taps by label, types, scrolls, takes pictures."""
import json, os, re, subprocess, time, urllib.request
U = os.environ['UDID']; OUT = os.environ.get('OUT', 'out'); os.makedirs(OUT, exist_ok=True)
LOG = open(f'{OUT}/log.txt', 'a')
def say(*a):
    line = ' '.join(str(x) for x in a); print(line, flush=True); LOG.write(line + '\n'); LOG.flush()
def sh(*a, t=40):
    try: return subprocess.run(a, capture_output=True, text=True, timeout=t)
    except subprocess.TimeoutExpired: return subprocess.CompletedProcess(a, 1, '', 'timeout')
def finger(**want):
    """Apple's own test tool, built once in the workflow."""
    try: r = subprocess.run(['xcodebuild', 'test-without-building', '-xctestrun', os.environ['SWIPE'], '-destination', f'id={U}'], env={**os.environ, **{'TEST_RUNNER_' + k: v for k, v in want.items()}}, capture_output=True, text=True, timeout=300)
    except subprocess.TimeoutExpired: return say('  FINGER TOO SLOW:', want)
    if r.returncode: say('  FINGER FAILED:', ' '.join(l for l in (r.stdout + r.stderr).splitlines() if 'error' in l.lower())[-400:])
    time.sleep(1); return r.returncode == 0
def cmd(do, **a):
    try: return json.loads(post('/__cmd', {'do': do, **a}))
    except Exception as e: return {'ok': False, 'why': str(e)[:80]}
FIELD = ['']; Y = [0]
def nodes(): return cmd('look')
def size(ns=None): z = (ns or nodes()).get('size') or {}; return (z.get('width', 402), z.get('height', 874))
def words(ns): return ('POP-UP: ' if ns.get('modal') else '') + ' | '.join(w[:46] for w in ns.get('words', [])) + ''.join(f" || ALERT {a['title']}: {a.get('message')} {a['buttons']}" for a in ns.get('alerts', []))
def find(p, ns=None): return bool(re.search(p, '\n'.join((ns or nodes()).get('words', []) + [x for a in (ns or {}).get('alerts', []) for x in (a['title'], a.get('message') or '', *a['buttons'])]), re.I | re.M))
def tap(p, last=False, wait=1.4, tries=5, need=True):
    r = {}
    for _ in range(tries):
        if nodes().get('alerts') and cmd('alert', match=p).get('ok'): time.sleep(wait); return True
        r = cmd('tap', match=p, last=last)
        if r.get('ok'): time.sleep(wait); return True
        f = cmd('type', match=p)
        if f.get('ok'): FIELD[0] = p; time.sleep(wait); return True
        time.sleep(.6)
    if need: say(f"  NOT TAPPED ({r.get('why')}): {p} :: on screen: {words(nodes())[:500]}")
    return False
def see(p, what='', tries=6, pop=False):
    for _ in range(tries):
        ns = nodes()
        if find(p, ns) and (ns.get('modal') or not pop): say(f'  ok: {what or p}'); return True
        time.sleep(.6)
    say(f'  MISSING: {what or p} :: on screen: {words(nodes())[:500]}'); return False
def gone(p, what=''): ok = not find(p, nodes()); say(f"  {'ok' if ok else 'STILL THERE'}: {what or p}"); return ok
def typ(text, submit=False): r = cmd('type', match=FIELD[0], text=text, submit=submit); time.sleep(.8); return r.get('ok') or say(f"  NOT TYPED: {text} in {FIELD[0]}: {r.get('why')}")
def drag(*n): return finger(DRAG=','.join(str(x) for x in n))
def keys(text): return finger(TYPE=text)  # Apple's own keyboard typing, into the field that has the cursor
def touch(x, y): return finger(TAP=f'{round(x)},{round(y)}')
def touch_field(p):
    """A real finger on a field, so Apple's keyboard comes up."""
    FIELD[0] = p; r = (cmd('type', match=p, focus=False).get('at') or {})
    return touch(r['x'] + r['w'] / 2, r['y'] + r['h'] / 2) if r else say(f'  NO FIELD: {p}')
def ready():
    for _ in range(3):
        if not find('Verify your number|Sign-in could not|Continue as'): return
        say('  not signed in yet, starting again'); sh('xcrun', 'simctl', 'terminate', U, 'com.cravesapp'); launch(); time.sleep(35)
def turn(way): return finger(TURN=way)
def edge():  # Apple's swipe-back from the left edge
    W, H = size(); drag(1, round(H / 2), round(W * .85), round(H / 2)); time.sleep(1)
def page(n): r = cmd('scroll', y=n); time.sleep(.7); return r.get('ok')
def down(): Y[0] += 520; page(Y[0])
def up(): Y[0] = max(0, Y[0] - 520); page(Y[0])
def scroll_to(p, pages=0): r = cmd('scroll', to=p); time.sleep(.8); return bool(r.get('ok')) or find(p, nodes())
def shot(name):
    f = f'{OUT}/{name}.png'; sh('xcrun', 'simctl', 'io', U, 'screenshot', f)
    from PIL import Image
    im = Image.open(f).convert('RGB'); big = max(im.size) > 2300
    im.thumbnail((1100, 1500)); im.save(f[:-3] + 'jpg', quality=78); os.remove(f)
def alive(where=''):
    ok = False
    for _ in range(3):  # a busy Mac answers late: that is not a closed app
        r = sh('xcrun', 'simctl', 'spawn', U, 'launchctl', 'list', t=90); ok = 'com.cravesapp' in r.stdout
        if ok or nodes().get('ok'): ok = True; break
        time.sleep(5)
    if not ok: say(f'  !!!! APP CLOSED {where}'); launch(); time.sleep(12)
    return ok
def launch(): sh('xcrun', 'simctl', 'launch', U, 'com.cravesapp')
def post(path, body=None):
    q = urllib.request.Request('http://127.0.0.1:4010' + path, json.dumps(body).encode() if body is not None else None, {'content-type': 'application/json'})
    return urllib.request.urlopen(q, timeout=10).read()
def nav(path, wait=2.2, pop=False):
    Y[0] = 0; FIELD[0] = ''
    names = [x for x in path if isinstance(x, str)]; node = next((x for x in path if isinstance(x, dict)), None)
    for i, x in enumerate(reversed(names)): node = {'name' if i == len(names) - 1 else 'screen': x, 'params': node, **({'initial': False} if i < len(names) - 1 else {})}
    for _ in range(2): post('/__nav', {**node, 'pop': pop}); time.sleep(wait)
