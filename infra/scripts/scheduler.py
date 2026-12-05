#!/usr/bin/env python3
"""dpanel scheduler (D9, docs/runtimes/manifest.md §3 "cron").

Runs in its own container (compose.yml service `scheduler`). Every minute (UTC) it reads
data/panel/site-runtime/<slug>/cron.json (written by site-deploy.sh for the active release) and
runs each due job with `docker exec <container> <run...>` (no shell), with the job timeout.

- A job is skipped while its previous run is still going (no overlap).
- Suspended / pending-delete sites and stopped containers are skipped.
- Output goes to logs/sites/<slug>/cron.log (rotated at 5 MB). Env values are never printed.
- Heartbeat: data/panel/cache/scheduler-state.json (checked by health-check.sh).
"""

import json
import os
import re
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone

STACK_ROOT = os.environ.get("STACK_ROOT", "/opt/stack")
RUNTIME_DIR = os.path.join(STACK_ROOT, "data", "panel", "site-runtime")
SITES_FILE = os.path.join(STACK_ROOT, "data", "panel", "sites.json")
STATE_FILE = os.path.join(STACK_ROOT, "data", "panel", "cache", "scheduler-state.json")
LOG_MAX_BYTES = 5 * 1024 * 1024
CONTAINER_RE = re.compile(r"^dpsite-[a-z0-9-]{1,60}$")
NAME_RE = re.compile(r"^[a-z][a-z0-9-]{0,30}$")
RANGES = [(0, 59), (0, 23), (1, 31), (1, 12), (0, 7)]

running = {}
running_lock = threading.Lock()


def log(msg):
    sys.stdout.write("[scheduler] %s %s\n" % (datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S"), msg))
    sys.stdout.flush()


# ——— cron matching (same syntax as panel/server/utils/runtime/cron.ts) ———


def parse_field(field, lo, hi):
    values = set()
    for item in field.split(","):
        rng, _, step = item.partition("/")
        step_n = int(step) if step else 1
        if step_n < 1:
            raise ValueError("bad step")
        if rng == "*":
            a, b = lo, hi
        elif "-" in rng:
            a, b = (int(x) for x in rng.split("-", 1))
        else:
            a = b = int(rng)
        if a < lo or b > hi or b < a:
            raise ValueError("out of range")
        values.update(range(a, b + 1, step_n))
    return values


def parse_schedule(expr):
    fields = expr.split()
    if len(fields) != 5:
        raise ValueError("need 5 fields")
    sets = [parse_field(f, lo, hi) for f, (lo, hi) in zip(fields, RANGES)]
    if 7 in sets[4]:
        sets[4].add(0)
    restricted_dom = fields[2] != "*"
    restricted_dow = fields[4] != "*"
    return sets, restricted_dom, restricted_dow


def is_due(expr, now):
    (mins, hours, doms, months, dows), r_dom, r_dow = parse_schedule(expr)
    if now.minute not in mins or now.hour not in hours or now.month not in months:
        return False
    dow = (now.weekday() + 1) % 7  # Monday=0 in Python → cron Sunday=0
    dom_ok = now.day in doms
    dow_ok = dow in dows
    if r_dom and r_dow:
        return dom_ok or dow_ok  # classic cron: either matches
    return dom_ok and dow_ok


# ——— jobs ———


def offline_domains():
    try:
        with open(SITES_FILE, encoding="utf-8") as f:
            sites = json.load(f)
    except (OSError, ValueError):
        return set(), set()
    known, offline = set(), set()
    for s in sites if isinstance(sites, list) else []:
        d = str(s.get("domain") or "").strip()
        if not d:
            continue
        known.add(d)
        if str(s.get("pendingDeleteAt") or "").strip() or str(s.get("suspendedAt") or "").strip():
            offline.add(d)
    return known, offline


def container_running(name):
    try:
        p = subprocess.run(
            ["docker", "inspect", "-f", "{{.State.Running}}", name],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=15,
        )
        return p.stdout.decode().strip() == "true"
    except (OSError, subprocess.TimeoutExpired):
        return False


def append_log(slug, text):
    d = os.path.join(STACK_ROOT, "logs", "sites", slug)
    os.makedirs(d, exist_ok=True)
    path = os.path.join(d, "cron.log")
    try:
        if os.path.getsize(path) > LOG_MAX_BYTES:
            os.replace(path, path + ".1")
    except OSError:
        pass
    with open(path, "a", encoding="utf-8") as f:
        f.write(text)


def run_job(slug, job):
    key = (slug, job["name"])
    started = time.time()
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    try:
        p = subprocess.run(
            ["docker", "exec", job["container"]] + job["run"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=job["timeout"],
        )
        rc = p.returncode
        out = p.stdout.decode("utf-8", "replace")[-20000:]
    except subprocess.TimeoutExpired:
        rc, out = 124, "(timeout after %ds — killed)\n" % job["timeout"]
    except OSError as e:
        rc, out = 127, "(%s)\n" % e
    took = time.time() - started
    append_log(slug, "[%s] %s exit=%d %.1fs\n%s%s" % (stamp, job["name"], rc, took, out, "" if out.endswith("\n") else "\n"))
    with running_lock:
        running.pop(key, None)


def load_jobs():
    """[(slug, domain, job)] from every cron.json, validated again (the file is root-owned data)."""
    out = []
    try:
        slugs = os.listdir(RUNTIME_DIR)
    except OSError:
        return out
    for slug in slugs:
        path = os.path.join(RUNTIME_DIR, slug, "cron.json")
        if not os.path.isfile(path):
            continue
        try:
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError):
            continue
        domain = str(data.get("domain") or "")
        for j in data.get("jobs") or []:
            try:
                job = {
                    "name": str(j["name"]),
                    "schedule": str(j["schedule"]),
                    "container": str(j["container"]),
                    "run": [str(x) for x in j["run"]],
                    "timeout": max(1, min(900, int(j.get("timeout") or 300))),
                }
            except (KeyError, TypeError, ValueError):
                continue
            if not NAME_RE.match(job["name"]) or not CONTAINER_RE.match(job["container"]) or not job["run"]:
                continue
            out.append((slug, domain, job))
    return out


def heartbeat():
    os.makedirs(os.path.dirname(STATE_FILE), exist_ok=True)
    with running_lock:
        busy = ["%s/%s" % k for k in running]
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({"lastTick": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "running": busy}, f)
    os.replace(tmp, STATE_FILE)


def tick(now):
    known, offline = offline_domains()
    for slug, domain, job in load_jobs():
        if domain not in known or domain in offline:
            continue
        try:
            if not is_due(job["schedule"], now):
                continue
        except ValueError:
            continue
        key = (slug, job["name"])
        with running_lock:
            if key in running:
                append_log(slug, "[%s] %s skipped — previous run still going\n" % (now.strftime("%Y-%m-%d %H:%M"), job["name"]))
                continue
        if not container_running(job["container"]):
            continue
        with running_lock:
            running[key] = now.isoformat()
        threading.Thread(target=run_job, args=(slug, job), daemon=True).start()


def main():
    log("started (STACK_ROOT=%s)" % STACK_ROOT)
    last_minute = None
    while True:
        now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
        if now != last_minute:
            last_minute = now
            try:
                tick(now)
            except Exception as e:  # keep the loop alive; one bad file must not stop all jobs
                log("tick error: %s" % e)
        try:
            heartbeat()
        except OSError as e:
            log("heartbeat error: %s" % e)
        time.sleep(10)


if __name__ == "__main__":
    main()
