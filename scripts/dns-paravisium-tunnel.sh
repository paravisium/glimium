#!/usr/bin/env bash
# Pointe paravisium.com (+ www/glimium/code) vers le tunnel paravisium-web — en CLI, sans dashboard.
# Utilise le cert cloudflared du CT 115 (zone paravisium.com).
set -euo pipefail
PVE="${PVE:-root@192.168.1.2}"
KEY="${PVE_KEY:-$HOME/.ssh/id_ed25519}"
TUNNEL_HOST="${TUNNEL_HOST:-809cf1b2-2b78-4b69-9a3c-7a149beccdea.cfargotunnel.com}"

ssh -i "$KEY" -o BatchMode=yes "$PVE" "pct exec 115 -- env TUNNEL_HOST=$TUNNEL_HOST python3" <<'PY'
import base64, json, os, re, urllib.request, urllib.error
pem = open("/root/.cloudflared/cert.pem").read()
b = re.search(r"BEGIN ARGO TUNNEL TOKEN-----(.+)-----END", pem, re.S).group(1)
data = json.loads(base64.b64decode(re.sub(r"\s", "", b)))
TOKEN, ZONE = data["apiToken"], data["zoneID"]
TARGET = os.environ["TUNNEL_HOST"]
NAMES = ["paravisium.com", "www.paravisium.com", "glimium.paravisium.com", "code.paravisium.com"]

def api(method, path, body=None):
    req = urllib.request.Request(
        f"https://api.cloudflare.com/client/v4{path}",
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"},
        method=method,
    )
    try:
        with urllib.request.urlopen(req) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        return json.loads(e.read().decode())

listed = api("GET", f"/zones/{ZONE}/dns_records?per_page=100")
assert listed.get("success"), listed.get("errors")
by_name = {}
for rec in listed["result"]:
    by_name.setdefault(rec["name"], []).append(rec)

for name in NAMES:
    existing = by_name.get(name, [])
    payload = {"type": "CNAME", "name": name, "content": TARGET, "proxied": True, "ttl": 1}
    cname = next((r for r in existing if r["type"] == "CNAME"), None)
    for r in existing:
        if r["type"] in ("A", "AAAA"):
            api("DELETE", f"/zones/{ZONE}/dns_records/{r['id']}")
    if cname:
        u = api("PUT", f"/zones/{ZONE}/dns_records/{cname['id']}", payload)
        print(("OK" if u.get("success") else "FAIL"), "UPD", name, (u.get("result") or {}).get("content") or u.get("errors"))
    else:
        c = api("POST", f"/zones/{ZONE}/dns_records", payload)
        print(("OK" if c.get("success") else "FAIL"), "ADD", name, (c.get("result") or {}).get("content") or c.get("errors"))
PY
