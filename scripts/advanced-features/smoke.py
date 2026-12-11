#!/usr/bin/env python3
"""Read-only live check of every advanced-features route through https://api.craves.in.

Routes come from the generated contracts (contracts/openapi/advanced/*.yaml, x-craves-auth per operation):
- user/staff routes called without a token must answer the service's own 401 envelope (route deployed and protected);
- public routes must answer 200 or the service's own error envelope (route deployed and reaching the database);
- /api/v1/advanced/features must list every module and show it available.
Nothing is created or changed. With --wait N it waits up to N minutes for a release to show every module.
If the gateway does not know /api/v1/advanced at all, the one-time setup has not run yet: it says so and exits 0.
"""
import argparse
import datetime
import os
import json
import pathlib
import sys
import time
import urllib.error
import urllib.request

import yaml

ROOT = pathlib.Path(__file__).resolve().parents[2]
API = 'https://api.craves.in'
PLACEHOLDER = '00000000-0000-4000-8000-000000000000'


def call(method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(API + path, data=data, method=method,
                                     headers={'Accept': 'application/json', 'Content-Type': 'application/json',
                                              'User-Agent': 'craves-advanced-smoke/1'})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return response.status, response.read().decode('utf-8', 'replace')
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode('utf-8', 'replace')
    except Exception as error:  # network trouble is a failure, not a crash
        return 0, str(error)


def build_time():
    """X-Craves-Build-Time of the running release (None before releases that send it)."""
    try:
        request = urllib.request.Request(API + '/api/v1/advanced/features', headers={'User-Agent': 'craves-advanced-smoke/1'})
        with urllib.request.urlopen(request, timeout=20) as response:
            return parse_time(response.headers.get('X-Craves-Build-Time'))
    except Exception:
        return None


def parse_time(value):
    try:
        return datetime.datetime.fromisoformat(value.replace('Z', '+00:00')) if value else None
    except ValueError:
        return None


def merged_service_change(event):
    """Time of the pushed head commit (a release must follow it), else None.
    The workflow's paths filter already limits pushes to service or contract changes, and Actions push events
    carry no per-commit file lists, so every push waits.
    shortcut: uses the commit timestamp, which equals the merge time for squash merges (this repo's rule); a merge or rebase keeps older dates."""
    return parse_time(((event or {}).get('head_commit') or {}).get('timestamp'))


def released_after(merged_at, reads=5):
    """True when several reads in a row all reach a build newer than the merge (one lucky read could be the 10 % canary)."""
    for i in range(reads):
        built = build_time()
        if built is None or built < merged_at:
            return False
        if i < reads - 1:
            time.sleep(2)
    return True


def envelope(text):
    try:
        return json.loads(text).get('code')
    except Exception:
        return None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--wait', type=int, default=0, help='minutes to wait for every module to be available')
    args = parser.parse_args()
    contracts = sorted((ROOT / 'contracts/openapi/advanced').glob('*-v1.yaml'))
    modules = [c.name[:-len('-v1.yaml')] for c in contracts if c.name != 'advanced-v1.yaml']

    event = None
    if os.environ.get('GITHUB_EVENT_NAME') == 'push' and os.environ.get('GITHUB_EVENT_PATH'):
        event = json.loads(pathlib.Path(os.environ['GITHUB_EVENT_PATH']).read_text())
    merged_at = merged_service_change(event)
    print(f'event {os.environ.get("GITHUB_EVENT_NAME")}: head commit {((event or {}).get("head_commit") or {}).get("id")}, waiting for a build after {merged_at}')
    deadline = time.time() + args.wait * 60
    while True:
        status, text = call('GET', '/api/v1/advanced/features')
        if status == 404 and envelope(text) is None:
            print('::warning::https://api.craves.in/api/v1/advanced is not published yet: run infra/advanced-features/setup-once.sh once.')
            return 0
        listed = {}
        if status == 200:
            listed = {f['id']: f for f in json.loads(text)}
        missing = [m for m in modules if not listed.get(m, {}).get('available')]
        built = build_time() if merged_at else None
        stale = merged_at is not None and not released_after(merged_at)
        if (not missing and not stale) or time.time() > deadline:
            break
        print(f'waiting for release: features status {status}, not yet available: {missing}, running build {built}, merge {merged_at}')
        time.sleep(60)

    failures, passed = [], 0
    if missing:
        failures.append(f'features endpoint: not available {missing} (status {status})')
    if stale:
        failures.append(f'release not seen: running build {built} is older than the merge at {merged_at}')
    for contract in contracts:
        spec = yaml.safe_load(contract.read_text())
        for path, operations in spec.get('paths', {}).items():
            url = path
            for parameter in [p for p in path.split('/') if p.startswith('{')]:
                url = url.replace(parameter, PLACEHOLDER)
            for method, operation in operations.items():
                auth = operation.get('x-craves-auth', 'user')
                body = {} if method in ('post', 'put', 'patch') else None
                status, text = call(method.upper(), url, body)
                code = envelope(text)
                ok = (status == 401 and code == 'AUTHENTICATION_REQUIRED') if auth in ('user', 'staff') \
                    else (status == 200 or (status in (400, 404, 422) and code is not None))
                if ok:
                    passed += 1
                else:
                    failures.append(f'{method.upper()} {url} [{auth}] -> {status} {code or text[:120]}')
    for failure in failures:
        print('FAIL', failure)
    print(f'{passed} routes passed, {len(failures)} failed')
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
