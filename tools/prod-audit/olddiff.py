#!/usr/bin/env python3
"""Compare the old production's settings (the docker compose file archived at the 28 Nov move) with the live apps.
Never prints a value that could be a secret: only names, and values that are plainly flags, numbers, short words or URLs."""
import json, os, re, sys, glob

SENS = re.compile(r"(KEY|SECRET|HMAC|TOKEN|PASS|PWD|CERT|SIGNATURE|CREDENTIAL|BASE64|_PEM|PRIVATE|SIGNING|SALT|ENDPOINT_VALUE|CONNECTION_STRING|WHITELIST|TEST_CODE|DSN|SAS|_ID$|ACCOUNT)", re.I)
SAFEVAL = re.compile(r"^[A-Za-z0-9_.,:/|=;*+@ -]{0,110}$")
LONGRUN = re.compile(r"[A-Za-z0-9+/=_-]{28,}")
W = 196

def safe(name, val):
    if val is None: return "<none>"
    val = str(val)
    if val == "": return '""'
    if "<secret:" in val: return "<secret>"
    if SENS.search(name) and val.lower() not in ("true", "false"): return "<hidden>"
    if not SAFEVAL.match(val) or LONGRUN.search(val.split("://")[-1].split("/")[0]) or "password" in val.lower() or "@" in val and "://" in val: return "<hidden>"
    return val

def dense(items):
    out, line = [], ""
    for it in items:
        if len(line) + len(it) + 3 > W and line:
            out.append(line); line = ""
        line += (" | " if line else "") + it
    if line: out.append(line)
    return "\n".join(out)

def old_services(path):
    doc = json.load(open(path))
    svcs = doc.get("services", doc)
    res = {}
    for name, s in svcs.items():
        if not isinstance(s, dict): continue
        env = s.get("environment") or {}
        if isinstance(env, list):
            env = dict((e.split("=", 1) + [""])[:2] for e in env)
        res[name] = ({k: ("" if v is None else str(v)) for k, v in env.items()}, s.get("image", ""))
    return res

def live(env_dir):
    res = {}
    for f in glob.glob(os.path.join(env_dir, "*.tsv")):
        d = {}
        for line in open(f):
            p = line.rstrip("\n").split("\t")
            if p and p[0]: d[p[0]] = p[1] if len(p) > 1 else ""
        res[os.path.basename(f)[:-4]] = d
    return res

def match(old_name, live_names):
    n = old_name.lower().replace("craves-", "").replace("-service", "").replace("_", "-")
    alias = {"customer-web-next": "web", "customer-web": "web", "admin-web": "admin", "advanced-features": "advanced", "caddy": "gateway",
             "voice-support-gateway": "voice", "delivery-intelligence-admin": "delivery-intel"}
    n = alias.get(n, n)
    for c in (n, n.rstrip("-1"), re.sub(r"-\d+$", "", n)):
        if c in live_names: return c
    return None

def main():
    compose, env_dir = sys.argv[1], sys.argv[2]
    mode = sys.argv[3] if len(sys.argv) > 3 else "summary"
    only = sys.argv[4] if len(sys.argv) > 4 else None
    olds, lives = old_services(compose), live(env_dir)
    if mode == "secretcount":
        # counts only: how many secret-named settings in the archived file hold a literal value (never prints one)
        n = sum(1 for v in olds.values() for k, val in v[0].items() if SENS.search(k) and len(val) > 12 and not val.startswith("${") and val.lower() not in ("true", "false"))
        print(f"archived file: {n} secret-named settings hold a literal value, across {len(olds)} services")
        return
    if mode == "names":
        print("old services: " + dense([f"{k} ({len(v[0])} settings, image {v[1].split('/')[-1][:50]})" for k, v in sorted(olds.items())]))
        print("live apps: " + dense(sorted(lives)))
        return
    for oname in sorted(olds):
        app = match(oname, lives)
        oenv = olds[oname][0]
        if only and only not in (oname, app): continue
        if not app:
            print(f"== {oname}: no live app with this name ({len(oenv)} old settings)"); continue
        lenv = lives[app]
        lost = sorted(set(oenv) - set(lenv)); new = sorted(set(lenv) - set(oenv))
        changed = [k for k in sorted(set(oenv) & set(lenv)) if "<secret:" not in lenv[k] and oenv[k] != lenv[k]]
        if mode == "summary":
            print(f"== {oname} -> {app}: old {len(oenv)}, live {len(lenv)}, lost {len(lost)}, new {len(new)}, changed {len(changed)}")
        elif mode == "lost":
            print(f"== {oname} -> {app} LOST (was set before the move, not set now): " + (dense([f"{k}={safe(k, oenv[k])}" for k in lost]) or "(none)"))
        elif mode == "changed":
            print(f"== {oname} -> {app} CHANGED old -> live: " + (dense([f"{k}: {safe(k, oenv[k])} -> {safe(k, lenv[k])}" for k in changed]) or "(none)"))
        elif mode == "new":
            print(f"== {oname} -> {app} NEW (set now, not before): " + (dense([f"{k}={safe(k, lenv[k])}" for k in new]) or "(none)"))

if __name__ == "__main__":
    main()
