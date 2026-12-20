#!/usr/bin/env python3
"""Runtime state / plan helper for infra/scripts (docs/runtimes/deploy.md).

The panel (TypeScript) is the only code that reads and validates dpanel.yml. This helper only
reads the plan JSON the panel wrote (data/panel/site-runtime/<slug>/plans/<release>.json),
updates data/panel/site-runtime/<slug>.json, and writes the generated compose file.

Output fields for bash are separated by \\x1f (unit separator) so empty fields survive `read`.
Never prints env values or secrets.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone

SEP = "\x1f"
KEEP_PREVIOUS = 3
STACK_ROOT = os.environ.get("STACK_ROOT", "/opt/stack")
RELEASE_RE = re.compile(r"^\d{8}-\d{6}-[a-z0-9]{1,7}$")
NAME_RE = re.compile(r"^[a-z][a-z0-9-]{0,30}$")
DOMAIN_RE = re.compile(r"^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$")


PHP_DOC_ROOTS = ("public", ".")


def php_doc_root(value):
    """PHP document root inside apps/<domain>/: 'public' or '.'; anything else (old plans) → 'public'."""
    return value if value in PHP_DOC_ROOTS else "public"


def die(msg, code=1):
    sys.stderr.write("[dpanel] ERROR: %s\n" % msg)
    sys.exit(code)


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def file_slug(domain):
    return re.sub(r"[^a-zA-Z0-9-]", "", domain.replace(".", "-"))


def runtime_dir():
    return os.path.join(STACK_ROOT, "data", "panel", "site-runtime")


def state_path(domain):
    return os.path.join(runtime_dir(), file_slug(domain) + ".json")


def site_subdir(domain):
    return os.path.join(runtime_dir(), file_slug(domain))


def plan_path(domain, release):
    if not RELEASE_RE.match(release):
        die("invalid release id")
    return os.path.join(site_subdir(domain), "plans", release + ".json")


def read_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def write_json_atomic(path, data, mode=0o644):
    d = os.path.dirname(path)
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", dir=d)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
            f.write("\n")
        os.chmod(tmp, mode)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def read_state(domain):
    st = read_json(state_path(domain))
    if not isinstance(st, dict):
        die("no runtime state for %s (site not created with the new runtime model)" % domain)
    st.setdefault("releases", [])
    st.setdefault("lastErrors", [])
    return st


def write_state(domain, st):
    st["updatedAt"] = now_iso()
    write_json_atomic(state_path(domain), st)


def read_plan(domain, release):
    plan = read_json(plan_path(domain, release))
    if not isinstance(plan, dict):
        die("plan %s not found" % release)
    if plan.get("domain") != domain or plan.get("release") != release:
        die("plan does not match site / release")
    for s in plan.get("services", []):
        if not NAME_RE.match(str(s.get("name", ""))):
            die("invalid service name in plan")
    return plan


def read_settings(domain):
    s = read_json(os.path.join(site_subdir(domain), "settings.json"), {})
    return s if isinstance(s, dict) else {}


def other_color(c):
    return "green" if c == "blue" else "blue"


def public_service(plan):
    for s in plan.get("services", []):
        if s.get("public"):
            return s
    return None


# ——— commands ———


def cmd_state_get(domain, field):
    st = read_json(state_path(domain))
    if not isinstance(st, dict):
        print("")
        return
    v = st.get(field)
    if isinstance(v, bool):
        print("1" if v else "0")
    else:
        print("" if v is None else v)


def cmd_release_get(domain, release, field):
    st = read_state(domain)
    for r in st["releases"]:
        if r.get("id") == release:
            v = r.get(field)
            print("" if v is None else v)
            return
    print("")


def cmd_release_set(domain, release, status, error="", color=""):
    st = read_state(domain)
    found = False
    for r in st["releases"]:
        if r.get("id") == release:
            r["status"] = status
            if color in ("blue", "green"):
                r["color"] = color
            if error:
                r["error"] = error[:500]
            elif "error" in r and status != "failed":
                del r["error"]
            found = True
    if not found:
        die("release %s not in state" % release)
    write_state(domain, st)


def cmd_plan_services(domain, release, color):
    """One line per service: name public port image pull container health_path health_timeout
    build_context dockerfile target memoryMb cpus."""
    plan = read_plan(domain, release)
    for s in plan.get("services", []):
        b = s.get("build") or {}
        h = s.get("health") or {}
        r = s.get("resources") or {}
        fields = [
            s["name"],
            "1" if s.get("public") else "0",
            str(s.get("port") or ""),
            s.get("image") or "",
            "1" if s.get("pull") else "0",
            (s.get("containers") or {}).get(color, ""),
            h.get("path") or "",
            str(int(h.get("timeout") or 60)),
            b.get("context") or "",
            b.get("dockerfile") or "",
            b.get("target") or "",
            str(r.get("memoryMb") or ""),
            str(r.get("cpus") or ""),
        ]
        print(SEP.join(fields))


def cmd_plan_get(domain, release, field):
    plan = read_plan(domain, release)
    if field == "static.build":
        print((plan.get("static") or {}).get("build") or "")
    elif field == "static.output":
        print((plan.get("static") or {}).get("output") or "")
    elif field == "static.spa":
        print("1" if (plan.get("static") or {}).get("spa") else "0")
    elif field == "php.docRoot":
        print(php_doc_root(plan.get("phpDocRoot")))
    elif field == "upstream":
        # Filled by the caller with the color; here only name + port of the public service.
        s = public_service(plan)
        print(SEP.join([s["name"], str(s.get("port") or "")]) if s else "")
    else:
        v = plan.get(field)
        print("" if v is None else v)


def _assert_inside(path, root):
    real = os.path.realpath(path)
    root_real = os.path.realpath(root)
    if real != root_real and not real.startswith(root_real + os.sep):
        die("path escapes the allowed folder: %s" % path)
    return real


def cmd_build_args(domain, release, service):
    """docker build args as NUL-separated argv (keys/values validated by the panel)."""
    plan = read_plan(domain, release)
    out = []
    for s in plan.get("services", []):
        if s["name"] != service:
            continue
        b = s.get("build")
        if not b:
            break
        preset_root = os.path.join(STACK_ROOT, "infra", "docker", "presets")
        app_dir = plan["appDir"]
        ctx, dockerfile = b["context"], b["dockerfile"]
        if os.path.realpath(ctx).startswith(os.path.realpath(preset_root) + os.sep):
            _assert_inside(ctx, preset_root)
        else:
            _assert_inside(ctx, app_dir)
        if not os.path.realpath(dockerfile).startswith(os.path.realpath(preset_root) + os.sep):
            _assert_inside(dockerfile, app_dir)
        out += ["-f", dockerfile]
        if b.get("target"):
            out += ["--target", b["target"]]
        for k, v in sorted((b.get("args") or {}).items()):
            out += ["--build-arg", "%s=%s" % (k, v)]
        out.append(ctx)
    sys.stdout.write("\0".join(out))


def cmd_compose(domain, release, color, out_path):
    """Write the compose file for one color of a release (architecture.md §4, isolation.md §2)."""
    plan = read_plan(domain, release)
    settings = read_settings(domain)
    ns = plan["nameSlug"]
    slug = plan["slug"]
    if plan.get("runtime") == "php":
        color = "blue"
    rel_net = "dpsite-%s-%s" % (ns, color)
    db_net = "dpsite-%s-db" % ns
    allow_api = bool(settings.get("allowInternalApi"))
    db_access = bool(settings.get("databaseAccess"))
    networks = {"rel": {"name": rel_net, "external": True}}
    if db_access:
        networks["db"] = {"name": db_net, "external": True}
    services = {}
    vol_root = os.path.join(STACK_ROOT, "data", "sites", slug, "volumes")
    for s in plan.get("services", []):
        name = s["name"]
        svc_nets = {"rel": {"aliases": [name]}}
        if "dpanel-api" in (s.get("networks") or []):
            if allow_api:
                networks["api"] = {"name": "dpanel-api", "external": True}
                svc_nets["api"] = {}
            else:
                sys.stderr.write(
                    "[dpanel] note: service %s asks for dpanel-api — Internal API is off for this site\n" % name
                )
        if db_access:
            svc_nets["db"] = {}
        env = {}
        for k, v in (s.get("environment") or {}).items():
            env[str(k)] = str(v).replace("$", "$$")
        svc = {
            "image": s["image"],
            "container_name": s["containers"][color],
            "restart": "unless-stopped",
            "init": True,
            "security_opt": ["no-new-privileges:true"],
            "networks": svc_nets,
            "labels": {
                "dpanel.site": domain,
                "dpanel.release": release,
                "dpanel.color": color,
                "dpanel.service": name,
            },
            "logging": {"driver": "json-file", "options": {"max-size": "10m", "max-file": "3"}},
        }
        if env:
            svc["environment"] = env
        if s.get("command"):
            svc["command"] = [str(c).replace("$", "$$") for c in s["command"]]
        res = s.get("resources") or {}
        if res.get("memoryMb"):
            svc["mem_limit"] = "%dm" % int(res["memoryMb"])
        if res.get("cpus"):
            svc["cpus"] = float(res["cpus"])
        vols = []
        for v in s.get("volumes") or []:
            vname = str(v.get("name", ""))
            if not NAME_RE.match(vname):
                die("invalid volume name in plan")
            host = os.path.join(vol_root, vname)
            os.makedirs(host, exist_ok=True)
            vols.append({"type": "bind", "source": host, "target": str(v["target"])})
        if s.get("bindAppDir"):
            app_dir = os.path.join(STACK_ROOT, "apps", domain)
            vols.append({"type": "bind", "source": app_dir, "target": s["bindAppDir"]})
            svc["working_dir"] = s["bindAppDir"]
        if vols:
            svc["volumes"] = vols
        services["%s-%s" % (name, color)] = svc
    compose = {"name": "dpsite-%s" % ns, "services": services, "networks": networks}
    write_json_atomic(out_path, compose)
    # Networks the script must create before `up`.
    print(rel_net)


def cmd_activate(domain, release, color, upstream, static_root, spa, doc_root=""):
    """Mark release active (others → previous), keep 3 previous, print images to remove.

    doc_root: PHP document root the vhost was written with (php runtime only).
    """
    st = read_state(domain)
    target = None
    for r in st["releases"]:
        if r.get("id") == release:
            target = r
    if target is None:
        die("release %s not in state" % release)
    for r in st["releases"]:
        if r is target:
            continue
        if r.get("status") == "active":
            r["status"] = "previous"
    target["status"] = "active"
    target["color"] = color
    target.pop("error", None)
    st["activeRelease"] = release
    st["activeColor"] = color
    st["activeUpstream"] = upstream or None
    st["activeStaticRoot"] = static_root or None
    st["activeStaticSpa"] = spa == "1"
    if st.get("runtime") == "php":
        st["activeDocRoot"] = php_doc_root(doc_root)
    else:
        st.pop("activeDocRoot", None)
    st["lastErrors"] = []

    ordered = sorted(st["releases"], key=lambda r: r.get("createdAt", ""), reverse=True)
    kept, dropped, prev = [], [], 0
    for r in ordered:
        status = r.get("status")
        if status in ("active", "building", "starting"):
            kept.append(r)
        elif status == "previous" and prev < KEEP_PREVIOUS:
            prev += 1
            kept.append(r)
        else:
            dropped.append(r)
    st["releases"] = sorted(kept, key=lambda r: r.get("createdAt", ""))
    write_state(domain, st)

    kept_images = set()
    for r in kept:
        kept_images.update((r.get("images") or {}).values())
    for r in dropped:
        try:
            os.unlink(plan_path(domain, r["id"]))
        except OSError:
            pass
        for img in (r.get("images") or {}).values():
            # Never the shared PHP preset image (dpanel/php-preset), only per-site / pulled images.
            removable = img.startswith("dpsite/") or st.get("runtime") == "image"
            if img and img not in kept_images and removable:
                print("image" + SEP + img)
        print("release" + SEP + r["id"])


def cmd_cron_write(domain, release, color):
    """data/panel/site-runtime/<slug>/cron.json for the scheduler (manifest.md §3 cron)."""
    plan = read_plan(domain, release)
    if plan.get("runtime") == "php":
        color = "blue"
    containers = {s["name"]: s["containers"][color] for s in plan.get("services", [])}
    jobs = []
    for c in plan.get("cron") or []:
        cont = containers.get(c.get("service"))
        if not cont:
            continue
        jobs.append(
            {
                "name": c["name"],
                "schedule": c["schedule"],
                "container": cont,
                "run": [str(x) for x in c["run"]],
                "timeout": int(c.get("timeout") or 300),
            }
        )
    path = os.path.join(site_subdir(domain), "cron.json")
    if jobs:
        write_json_atomic(path, {"domain": domain, "release": release, "jobs": jobs})
    else:
        try:
            os.unlink(path)
        except OSError:
            pass


def cmd_run_hooks(domain, release, kind, color):
    """Run preSwitch / postDeploy hooks with docker exec (no shell). Exit 1 on first failure."""
    plan = read_plan(domain, release)
    if plan.get("runtime") == "php":
        color = "blue"
    hooks = (plan.get("hooks") or {}).get(kind) or []
    containers = {s["name"]: s["containers"][color] for s in plan.get("services", [])}
    for i, h in enumerate(hooks):
        cont = containers.get(h.get("service"))
        run = [str(x) for x in (h.get("run") or [])]
        timeout = max(1, min(900, int(h.get("timeout") or 120)))
        if not cont or not run:
            sys.stderr.write("[dpanel] hook %s[%d]: unknown service — skipped\n" % (kind, i))
            continue
        print("[dpanel] hook %s[%d] in %s: %s (timeout %ds)" % (kind, i, h.get("service"), " ".join(run), timeout), flush=True)
        try:
            p = subprocess.run(["docker", "exec", cont] + run, timeout=timeout, stdin=subprocess.DEVNULL)
            rc = p.returncode
        except subprocess.TimeoutExpired:
            rc = 124
        if rc != 0:
            print("[dpanel] hook %s[%d] failed (exit %d)" % (kind, i, rc), flush=True)
            sys.exit(1)


def cmd_sites(include_offline):
    """domain runtime offline(0/1) has_state(0/1) for every site in sites.json."""
    sites = read_json(os.path.join(STACK_ROOT, "data", "panel", "sites.json"), [])
    if not isinstance(sites, list):
        return
    for s in sites:
        d = str(s.get("domain") or "").strip()
        if not d or not DOMAIN_RE.match(d):
            continue
        offline = bool(str(s.get("pendingDeleteAt") or "").strip() or str(s.get("suspendedAt") or "").strip())
        if offline and include_offline != "1":
            continue
        has_state = "1" if os.path.isfile(state_path(d)) else "0"
        print(SEP.join([d, str(s.get("runtime") or ""), "1" if offline else "0", has_state]))


def cmd_wait_http(container_nginx, url, timeout, need_ok):
    """Health check from the nginx container (deploy.md §2 step 5)."""
    deadline = time.time() + int(timeout)
    last = "no response"
    while time.time() < deadline:
        try:
            p = subprocess.run(
                ["docker", "exec", container_nginx, "wget", "-S", "-q", "-O", "/dev/null", "--timeout=3", url],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                timeout=10,
            )
            text = p.stdout.decode("utf-8", "replace")
        except subprocess.TimeoutExpired:
            text = ""
        m = re.search(r"HTTP/[0-9.]+\s+(\d{3})", text)
        if m:
            code = int(m.group(1))
            last = "HTTP %d" % code
            if need_ok != "1" or 200 <= code < 400:
                print(last)
                return
        time.sleep(2)
    print(last)
    sys.exit(1)


def name_slug(domain):
    """Same rule as nameSlugFor (panel/server/utils/runtime/names.ts)."""
    import hashlib
    slug = file_slug(domain.lower())
    if len(slug) <= 18:
        return slug
    h = hashlib.sha1(domain.lower().encode("utf-8")).hexdigest()[:6]
    return slug[: 18 - 7].rstrip("-") + "-" + h


def cmd_name_slug(domain):
    print(name_slug(domain))


def cmd_release_images(domain):
    st = read_json(state_path(domain), {})
    seen = set()
    for r in (st or {}).get("releases", []):
        for img in (r.get("images") or {}).values():
            if img and img not in seen and (img.startswith("dpsite/") or st.get("runtime") == "image"):
                seen.add(img)
                print(img)


def cmd_settings_get(domain, field):
    s = read_settings(domain)
    if field in ("allowInternalApi", "databaseAccess"):
        print("1" if s.get(field) else "0")
    elif field == "registry":
        r = s.get("registry") or {}
        if r.get("server") and r.get("username") and r.get("token"):
            print(SEP.join([str(r["server"]), str(r["username"])]))
    else:
        die("unknown settings field")


def cmd_active_containers(domain, which="all"):
    """Containers of the active release; which=api → only services that ask for dpanel-api."""
    st = read_json(state_path(domain), {})
    release, color = (st or {}).get("activeRelease"), (st or {}).get("activeColor")
    if not release or not color:
        return
    plan = read_json(plan_path(domain, release))
    if not isinstance(plan, dict):
        return
    if plan.get("runtime") == "php":
        color = "blue"
    for s in plan.get("services", []):
        if which == "api" and "dpanel-api" not in (s.get("networks") or []):
            continue
        print(s["containers"][color])


RUNTIMES = ("node", "php", "docker", "compose", "image", "static")


def cmd_init_state(domain, runtime):
    """Empty state for a new site (implementation-plan.md giai đoạn 6: every new site has one)."""
    if runtime not in RUNTIMES:
        die("unknown runtime")
    path = state_path(domain)
    if os.path.isfile(path):
        return
    st = {
        "version": 1,
        "runtime": runtime,
        "nameSlug": name_slug(domain),
        "activeRelease": None,
        "activeColor": None,
        "activeUpstream": None,
        "activeStaticRoot": None,
        "activeStaticSpa": False,
        "releases": [],
        "lastErrors": [],
    }
    write_state(domain, st)


def cmd_reset_state(domain, runtime):
    """Runtime switch (site-runtime-switch.sh): empty state for the new runtime, same nameSlug.

    nameSlug is kept so the Database access network (dpsite-<ns>-db) and container names stay.
    """
    if runtime not in RUNTIMES:
        die("unknown runtime")
    old = read_json(state_path(domain), {}) or {}
    ns = old.get("nameSlug") if isinstance(old, dict) else None
    st = {
        "version": 1,
        "runtime": runtime,
        "nameSlug": ns or name_slug(domain),
        "activeRelease": None,
        "activeColor": None,
        "activeUpstream": None,
        "activeStaticRoot": None,
        "activeStaticSpa": False,
        "releases": [],
        "lastErrors": [],
    }
    write_state(domain, st)


def cmd_active_limits(domain):
    """container memoryMb cpus for the active release (site-resources-apply.sh → docker update)."""
    st = read_json(state_path(domain), {})
    release, color = (st or {}).get("activeRelease"), (st or {}).get("activeColor")
    if not release or not color:
        return
    plan = read_json(plan_path(domain, release))
    if not isinstance(plan, dict):
        return
    if plan.get("runtime") == "php":
        color = "blue"
    for s in plan.get("services", []):
        r = s.get("resources") or {}
        print(SEP.join([s["containers"][color], str(r.get("memoryMb") or ""), str(r.get("cpus") or "")]))


ORPHAN_NAME_RE = re.compile(r"^[a-zA-Z0-9-]+(\.json)?$")


def cmd_prune_orphan_data():
    """Remove site-runtime/<slug>(.json|/) and site-env/<slug>/ of sites no longer in sites.json.

    These hold the encrypted deploy key, webhook secret, registry token and env groups, so a
    purge that stopped half-way (panel restart during the background step) must not leave them.
    Does nothing unless sites.json reads as a list (an unreadable registry never deletes data).
    """
    path = os.path.join(STACK_ROOT, "data", "panel", "sites.json")
    try:
        with open(path, encoding="utf-8") as f:
            sites = json.load(f)
    except (OSError, ValueError):
        return
    if not isinstance(sites, list):
        return
    keep = set()
    for s in sites:
        d = str((s or {}).get("domain") or "").strip() if isinstance(s, dict) else ""
        if d:
            keep.add(file_slug(d))
    roots = [runtime_dir(), os.path.join(STACK_ROOT, "data", "panel", "site-env")]
    for root in roots:
        try:
            names = os.listdir(root)
        except OSError:
            continue
        for name in names:
            # Skip temp files (.tmp-*, *.tmp) and anything that is not a site slug.
            if name.startswith(".") or not ORPHAN_NAME_RE.match(name):
                continue
            slug = name[:-5] if name.endswith(".json") else name
            if slug in keep:
                continue
            full = os.path.join(root, name)
            try:
                if os.path.isdir(full) and not os.path.islink(full):
                    shutil.rmtree(full)
                else:
                    os.remove(full)
                print(os.path.relpath(full, STACK_ROOT))
            except OSError:
                pass


def main(argv):
    if len(argv) < 2:
        die("usage: dpanel_runtime.py <command> ...")
    cmd, args = argv[1], argv[2:]
    if args and cmd not in ("sites", "wait-http", "prune-orphan-data") and not DOMAIN_RE.match(args[0]):
        die("invalid domain")
    table = {
        "state-get": (cmd_state_get, 2),
        "release-get": (cmd_release_get, 3),
        "release-set": (cmd_release_set, 3),
        "plan-services": (cmd_plan_services, 3),
        "plan-get": (cmd_plan_get, 3),
        "build-args": (cmd_build_args, 3),
        "compose": (cmd_compose, 4),
        "activate": (cmd_activate, 6),
        "cron-write": (cmd_cron_write, 3),
        "run-hooks": (cmd_run_hooks, 4),
        "sites": (cmd_sites, 1),
        "wait-http": (cmd_wait_http, 4),
        "name-slug": (cmd_name_slug, 1),
        "init-state": (cmd_init_state, 2),
        "reset-state": (cmd_reset_state, 2),
        "active-limits": (cmd_active_limits, 1),
        "release-images": (cmd_release_images, 1),
        "settings-get": (cmd_settings_get, 2),
        "active-containers": (cmd_active_containers, 1),
        "prune-orphan-data": (cmd_prune_orphan_data, 0),
    }
    if cmd not in table:
        die("unknown command %s" % cmd)
    fn, n = table[cmd]
    if len(args) < n:
        die("%s needs %d argument(s)" % (cmd, n))
    fn(*args)


if __name__ == "__main__":
    main(sys.argv)
