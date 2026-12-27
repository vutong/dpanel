#!/usr/bin/env python3
"""Catch-all rule of a Cloudflare Tunnel (host-tunnel-host.sh).

The rule is stored at Cloudflare, not on this server: the tunnel token can only read it, changing it
needs an API token (Account → Cloudflare Tunnel → Edit).

  tunnel_catchall.py ensure <tunnel-uuid> <tunnel .env file> <api token file>
      Point the catch-all to http://127.0.0.1:80 when it is anything else. Other rules and settings
      are sent back unchanged. Prints JSON {ok, changed, previous, service} or {ok:false, error}.
  tunnel_catchall.py from-log
      stdin: cloudflared log lines. Prints the catch-all of the last configuration received.
"""
import base64
import copy
import json
import re
import sys
import urllib.error
import urllib.request

TARGET = "http://127.0.0.1:80"
NOT_FOUND = "http_status:404"
API = "https://api.cloudflare.com/client/v4"
LOG_RE = re.compile(r'Updated to new configuration config=("(?:[^"\\]|\\.)*")')


class TunnelError(Exception):
    pass


def is_catch_all(rule):
    return isinstance(rule, dict) and rule.get("hostname") in (None, "", "*") and not rule.get("path")


def catch_all_service(config):
    """Service of the catch-all; without one cloudflared answers 404 (503 on some versions)."""
    ingress = (config or {}).get("ingress") or []
    if ingress and is_catch_all(ingress[-1]):
        return str(ingress[-1].get("service") or NOT_FOUND)
    return NOT_FOUND


def with_catch_all(config):
    """Copy of the configuration whose last rule sends everything else to nginx."""
    new = copy.deepcopy(config or {})
    ingress = list(new.get("ingress") or [])
    if ingress and is_catch_all(ingress[-1]):
        ingress[-1]["service"] = TARGET
    else:
        ingress.append({"service": TARGET})
    new["ingress"] = ingress
    return new


def service_from_log(text):
    found = LOG_RE.findall(text)
    if not found:
        return ""
    try:
        config = json.loads(json.loads(found[-1]))
    except ValueError:
        return ""
    return catch_all_service(config) if isinstance(config, dict) else ""


def account_tag(env_file):
    with open(env_file) as f:
        for line in f:
            if line.startswith("TUNNEL_TOKEN="):
                raw = line.split("=", 1)[1].strip().replace("-", "+").replace("_", "/")
                try:
                    tag = str(json.loads(base64.b64decode(raw + "=" * (-len(raw) % 4))).get("a") or "")
                except (ValueError, AttributeError):
                    break
                if re.fullmatch(r"[0-9a-fA-F]{32}", tag):
                    return tag.lower()
    raise TunnelError("Could not read the Cloudflare account from the tunnel token")


def request(method, url, token, body=None):
    req = urllib.request.Request(
        url,
        method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={
            "Authorization": "Bearer " + token,
            "Content-Type": "application/json",
            "User-Agent": "curl/8.5.0",  # the default Python-urllib agent is often blocked
        },
    )
    status = 200
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            raw = res.read()
    except urllib.error.HTTPError as e:
        status, raw = e.code, e.read()
    except OSError as e:
        raise TunnelError("Could not reach the Cloudflare API: %s" % getattr(e, "reason", e))
    try:
        data = json.loads(raw)
    except ValueError:
        data = {}
    if not isinstance(data, dict):
        data = {}
    if status >= 400 or not data.get("success"):
        errors = data.get("errors") or []
        detail = "; ".join(str(e.get("message")) for e in errors if isinstance(e, dict)) or "HTTP %d" % status
        if status in (400, 401, 403):
            detail += " (the API token needs the permission Account > Cloudflare Tunnel > Edit on this account)"
        raise TunnelError("Cloudflare API: " + detail)
    return data.get("result") or {}


def ensure(tunnel_id, env_file, api_file):
    with open(api_file) as f:
        token = f.read().strip()
    url = "%s/accounts/%s/cfd_tunnel/%s/configurations" % (API, account_tag(env_file), tunnel_id)
    config = request("GET", url, token).get("config") or {}
    previous = catch_all_service(config)
    changed = previous != TARGET
    if changed:
        request("PUT", url, token, {"config": with_catch_all(config)})
    return {"ok": True, "changed": changed, "previous": previous, "service": TARGET}


def main(argv):
    if argv[:1] == ["from-log"]:
        print(service_from_log(sys.stdin.read()))
        return 0
    if argv[:1] == ["ensure"] and len(argv) == 4:
        try:
            print(json.dumps(ensure(*argv[1:])))
            return 0
        except (TunnelError, OSError) as e:
            print(json.dumps({"ok": False, "error": str(e)}))
            return 1
    print(json.dumps({"ok": False, "error": "Unknown action"}))
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
