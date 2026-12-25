"""Read-only: prints names, images and same/different for the 23 Dec settings. Never prints a secret or an address."""
import json, sys

apps = {a["name"]: a for a in json.load(sys.stdin)}
mode = sys.argv[1]

def env(n):
    return {e["name"]: e for c in apps[n]["properties"]["template"]["containers"] for e in (c.get("env") or [])}

def show(n, k, expect=None, hide=False):
    e = env(n).get(k)
    if e is None:
        print(f"{n}:{k} = NOT SET"); return
    if e.get("secretRef"):
        print(f"{n}:{k} = secret {e['secretRef']}"); return
    v = e.get("value") or ""
    if expect is not None:
        print(f"{n}:{k} = " + ("as set on 23 Dec" if v == expect else "DIFFERENT from 23 Dec"))
    elif hide:
        print(f"{n}:{k} = set")
    else:
        print(f"{n}:{k} = {v[:40]}")

if mode == "apps":
    for n in sorted(apps):
        p = apps[n]["properties"]
        img = p["template"]["containers"][0]["image"].split("/")[-1]
        ok = "latest=ready" if p.get("latestRevisionName") == p.get("latestReadyRevisionName") else "NOT READY"
        print(n.ljust(17), img[-42:].ljust(43), str(p.get("runningStatus", "?")).ljust(8), ok, p.get("latestRevisionName", "").split("--")[-1])
else:
    nurl = "https://" + apps["notification"]["properties"]["configuration"]["ingress"]["fqdn"]
    for n in ("user-chef", "order", "subscription"):
        show(n, "CRAVES_NOTIFICATION_INTERNAL_BASE_URL", nurl)
        show(n, "CRAVES_NOTIFICATION_INTERNAL_KEY")
    for n in ("user-chef", "order"):
        show(n, "CRAVES_NOTIFICATION_OUTBOX_DISPATCHER_ENABLED")
    show("notification", "CRAVES_AUTH_INTERNAL_SERVICE_SECRET")
    for k in ("CRAVES_NOTIFICATION_DELIVERY_WORKER_ENABLED", "CRAVES_NOTIFICATION_PUSH_ENABLED", "CRAVES_NOTIFICATION_EMAIL_ENABLED"):
        show("notification", k)
    show("notification", "CRAVES_NOTIFICATION_TEAM_EMAIL_ADDRESSES", hide=True)
    show("order", "CRAVES_CHEF_ACCEPTANCE_WORKER_ENABLED")
    show("user-chef", "CRAVES_KITCHENLAUNCHALERTS_RADIUSMETERS")
    show("user-chef", "CRAVES_CHEF_SIGNUP_ALERT_EMAIL", hide=True)
