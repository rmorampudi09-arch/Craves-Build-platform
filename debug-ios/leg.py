"""leg.py LEG_JSON APP: runs the parts of one leg, each with a fresh sample server and a fresh install."""
import json, os, subprocess, sys, time, urllib.parse
leg, app = json.loads(sys.argv[1]), sys.argv[2]; U = os.environ['UDID']
def sim(*a): return subprocess.run(['xcrun', 'simctl', *a], capture_output=True, text=True)
for part in leg['parts']:
    out = f"out/{part['name']}"; os.makedirs(out, exist_ok=True)
    env = {**os.environ, 'ROLE': part['role'], 'IMG_HOST': '127.0.0.1', 'SCENARIO': part.get('data', 'normal'), 'OUT': out}
    server = subprocess.Popen(['node', 'debug-ios/mock/server.js', '4010'], env=env, stdout=open(f'{out}/server.log', 'w'), stderr=subprocess.STDOUT); time.sleep(2)
    if part.get('qa'): subprocess.run(['curl', '-s', 'http://127.0.0.1:4010/__qa?' + part['qa']])
    sim('terminate', U, 'com.cravesapp'); sim('uninstall', U, 'com.cravesapp'); sim('keychain', U, 'reset'); sim('install', U, app)
    for what in ('location', 'photos', 'camera'): sim('privacy', U, 'grant', what, 'com.cravesapp')
    for d in ('com.apple.keyboard.preferences', 'com.apple.Preferences'): sim('spawn', U, 'defaults', 'write', d, 'DidShowContinuousPathIntroduction', '-bool', 'true')
    sim('launch', U, 'com.cravesapp'); time.sleep(9 if part['role'] == 'NONE' else 30)
    print('=====', part['name'], flush=True)
    subprocess.run([sys.executable, *part['run'].split(' ')], env={**env, 'PYTHONPATH': 'debug-ios'})
    server.kill(); server.wait()
    if os.path.exists('debug-ios/mock/requests.log'): os.replace('debug-ios/mock/requests.log', f'{out}/requests.log')
