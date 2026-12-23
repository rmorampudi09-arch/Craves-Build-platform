#!/usr/bin/env python3
"""Compare each app's live env (names + non-secret values) with what its deployed code reads. Read-only.

usage: envdiff.py <live-env-dir> <expected-dir> [mode] [app]
  mode: summary (default) | set | defaulted | liveonly | flags | sus | secrets
"""
import os, re, sys, textwrap

live_dir, exp_dir = sys.argv[1], sys.argv[2]
mode = sys.argv[3] if len(sys.argv) > 3 else "summary"
only = sys.argv[4] if len(sys.argv) > 4 else None
W = 196
STD = re.compile(r"^(SPRING_|JAVA_|SERVER_|MANAGEMENT_|LOGGING_|APPLICATIONINSIGHTS_|OTEL_|AZURE_|TZ$|PORT$|HOSTNAME$|NODE_|NEXT_|HOME$|PATH$|LANG$|CONTAINER_APP_|WEBSITE_|PYTHON|CADDY|XDG_)")
OLD = re.compile(r"34eefd|721906|prodlow|4f897b61|kmqgfy|l3ing6|82121|azurewebsites|localhost|127\.0\.0\.1|example\.|sandbox|staging|ngrok|robotapitest|test\.", re.I)

SENS = re.compile(r"(KEY|SECRET|HMAC|TOKEN|PASSWORD|PASSWD|CREDENTIAL|JSON_BASE64|_PEM|PRIVATE|SIGNING|SALT|ENDPOINT_VALUE|CONNECTION_STRING|WHITELIST_JSON|TEST_CODE|AUTHKEY|DSN)", re.I)

def mask(n, v):
    """Never print a plain value whose name looks like a secret: say that it is plain, and how long."""
    if v.startswith("<secret:") or v == "":
        return v
    if SENS.search(n):
        extra = " has-AccountKey" if "AccountKey=" in v else ""
        return f"<PLAIN-VALUE len={len(v)}{extra}>"
    return v

def canon(s):
    return re.sub(r"[^a-z0-9]", "", s.lower())

def load(path):
    d = {}
    if os.path.exists(path):
        for line in open(path):
            p = line.rstrip("\n").split("\t")
            if p and p[0]:
                d[p[0]] = p[1] if len(p) > 1 else ""
    return d

def dense(items):
    out = " | ".join(items)
    return "\n".join(textwrap.wrap(out, W, break_long_words=False, break_on_hyphens=False)) if out else "(none)"

apps = sorted(f[:-4] for f in os.listdir(live_dir) if f.endswith(".tsv"))
for app in apps:
    if only and app != only:
        continue
    live = {n: mask(n, v) for n, v in load(os.path.join(live_dir, app + ".tsv")).items()}
    exp, keys, prefixes = {}, set(), set()
    ep = os.path.join(exp_dir, app + ".tsv")
    have_exp = os.path.exists(ep)
    if have_exp:
        for line in open(ep):
            p = line.rstrip("\n").split("\t")
            if p[0] == "E":
                exp[p[1]] = p[2] if len(p) > 2 else ""
            elif p[0] == "K":
                (prefixes if p[1].startswith("PREFIX:") else keys).add(p[1].replace("PREFIX:", ""))
    setv = {n: v for n, v in live.items() if n in exp}
    liveonly = {}
    for n, v in live.items():
        if n in exp or STD.match(n):
            continue
        c = canon(n)
        bound = c in keys or any(c.startswith(pf) for pf in prefixes)
        liveonly[n] = (v, bound)
    defaulted = {n: d for n, d in exp.items() if n not in live}
    secrets = load(os.path.join(live_dir, app + ".secrets"))
    used = {m.group(1) for v in live.values() for m in [re.match(r"<secret:(.*)>", v)] if m}
    if mode == "summary":
        print(f"{app:17s} live={len(live):3d} expected={len(exp):3d} set={len(setv):3d} defaulted={len(defaulted):3d} live-only-unbound={sum(1 for v,b in liveonly.values() if not b):3d} live-only-bound={sum(1 for v,b in liveonly.values() if b):3d} secrets={len(secrets):3d} unused-secrets={len(set(secrets)-used):2d} missing-secret-refs={len(used-set(secrets)):2d} {'' if have_exp else '(no code list)'}")
    elif mode == "set":
        print(f"== {app} SET live (code reads it): " + dense([f"{n}={v[:70]}" for n, v in sorted(setv.items())]))
    elif mode == "defaulted":
        print(f"== {app} NOT SET live, code default applies: " + dense([f"{n}={d[:60]}" for n, d in sorted(defaulted.items())]))
    elif mode == "liveonly":
        print(f"== {app} LIVE-ONLY (not read by deployed code; *=binds by Spring name): " + dense([f"{'*' if b else ''}{n}={v[:60]}" for n, (v, b) in sorted(liveonly.items())]))
    elif mode == "flags":
        fl = re.compile(r"(ENABLED|_MODE|ENVIRONMENT|_ENV$|SANDBOX|LIVE|BYPASS|TEST|SHADOW|DRY_RUN|_URL$|_HOST$|ENDPOINT|BASE_URL|ALLOWED|ORIGIN)")
        a = [f"{n}={v[:60]}" for n, v in sorted(live.items()) if fl.search(n)]
        b = [f"{n}:={d[:40]}" for n, d in sorted(defaulted.items()) if fl.search(n)]
        print(f"== {app} flags/urls SET: " + dense(a))
        print(f"   {app} flags/urls DEFAULTED: " + dense(b))
    elif mode == "sus":
        a = [f"{n}={v[:90]}" for n, v in sorted(live.items()) if OLD.search(v)]
        b = [f"{n}:={d[:70]}" for n, d in sorted(defaulted.items()) if OLD.search(d)]
        if a or b:
            print(f"== {app} suspicious SET: " + dense(a))
            print(f"   {app} suspicious DEFAULTS in use: " + dense(b))
    elif mode == "plain":
        a = [f"{n}={v}" for n, v in sorted(live.items()) if v.startswith("<PLAIN-VALUE")]
        if a:
            print(f"== {app} secret-looking settings stored as plain values: " + dense(a))
    elif mode == "secrets":
        print(f"== {app} secrets: " + dense([f"{n}({k}){'' if n in used else ' UNUSED'}" for n, k in sorted(secrets.items())]) + (" || MISSING refs: " + ",".join(sorted(used - set(secrets))) if used - set(secrets) else ""))
