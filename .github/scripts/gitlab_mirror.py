"""One-way replication for this public repository only. No checkout or API writes."""
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import tempfile
import urllib.request

SOURCE = "https://github.com/Preyton/Decarils-Sync.git"
TARGET = "git@gitlab.com:decarils/Decarils-Sync.git"
GH = "https://api.github.com/repos/Preyton/Decarils-Sync"
GL = "https://gitlab.com/api/v4/projects/90754591"
MAIN = "refs/heads/main"
# https://docs.gitlab.com/user/gitlab_com/#ssh-host-keys-fingerprints
HOST = "gitlab.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAfuCHKVTjquxvt6CM6tdG4SLp1Btn/nOeHHE5UOzRdf"


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def api(url):
    with urllib.request.urlopen(url, timeout=30) as resp:
        require(resp.geturl() == url, "Unexpected API redirect")
        return json.load(resp)


def identities():
    src, dst = api(GH), api(GL)
    require(src["id"] == 1510189280 and src["full_name"] == "Preyton/Decarils-Sync"
            and src["private"] is False and src["visibility"] == "public"
            and dst["id"] == 90754591 and dst["path_with_namespace"] == "decarils/Decarils-Sync"
            and dst["visibility"] == "public" and dst["ssh_url_to_repo"] == TARGET and not dst.get("archived")
            and src["default_branch"] == dst["default_branch"] == "main",
            "Project identity or visibility changed")


def pages(base, path):
    for page in range(1, 101):
        batch = api(f"{base}/{path}?per_page=100&page={page}")
        require(isinstance(batch, list), "Incomplete response")
        yield from batch
        if len(batch) < 100:
            return
    raise RuntimeError("Too many results")


def plan(src, dst):
    require(MAIN in src and MAIN in dst, "Missing main")
    changed = sorted(ref for ref in src if src[ref] != dst.get(ref))
    removed = sorted(dst.keys() - src.keys())
    for path, prefix in (("branches", "refs/heads/"), ("tags", "refs/tags/")):
        if any(ref.startswith(prefix) for ref in removed):
            expected = {ref for ref in src if ref.startswith(prefix)}
            require(expected == {prefix + item["name"] for item in pages(GH, path)},
                    "GitHub API and Git disagree")
    tags = {ref[10:] for ref in changed + removed if ref in dst and ref.startswith("refs/tags/")}
    if tags:
        protected = {r["tag_name"] for url in (GH, GL) for r in pages(url, "releases")}
        require(tags.isdisjoint(protected), "Release tag changed, review before proceeding")
    leases = ["--force-with-lease=" + ref + ":" + dst.get(ref, "") for ref in changed + removed]
    items = [src[ref] + ":" + ref for ref in changed] + [":" + ref for ref in removed]
    return leases, items


def mirror(root, ssh):
    def git(*args):
        env = dict(PATH=os.environ["PATH"], HOME=str(root), GIT_CONFIG_NOSYSTEM="1",
                   GIT_TERMINAL_PROMPT="0", GIT_ALLOW_PROTOCOL="https")
        if TARGET in args:
            env.update(GIT_ALLOW_PROTOCOL="ssh", GIT_SSH_COMMAND=ssh)
        result = subprocess.run(["git", "-c", "core.hooksPath=/dev/null", "-c",
                                 "http.followRedirects=false", *args], env=env, cwd=root,
                                capture_output=True, timeout=100)
        require(not result.returncode, "Git " + args[0] + " failed. Check deploy key, refs and branch protection.")
        return result.stdout.decode().strip()

    def refs(url):
        rows = git("ls-remote", "--refs", url, "refs/heads/*", "refs/tags/*")
        result = {ref: oid for oid, ref in (line.split() for line in rows.splitlines())}
        require(MAIN in result and all(re.fullmatch("[0-9a-f]{40}", oid)
                and ref.startswith(("refs/heads/", "refs/tags/")) for ref, oid in result.items()),
                "Invalid Git advertisement")
        return result

    identities()
    git("init", "--bare", "--quiet")
    src, dst = refs(SOURCE), refs(TARGET)
    leases, items = plan(src, dst)
    if items:
        git("fetch", "--no-tags", "--no-recurse-submodules", SOURCE,
            "refs/heads/*:refs/heads/*", "refs/tags/*:refs/tags/*")
        local = git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads", "refs/tags")
        require(dict(line.split() for line in local.splitlines()) == src, "GitHub changed")
        git("fsck", "--full", "--no-dangling")
        identities()
        require(src == refs(SOURCE) and dst == refs(TARGET), "Refs changed, retry later")
        git("push", "--atomic", "--no-follow-tags", "-o", "ci.no_pipeline", *leases, TARGET, *items)
        require(refs(TARGET) == src == refs(SOURCE), "Verify refs again")
    print(f"Verified {len(src)} refs, updated {len(items)}. Main {src[MAIN]}")


def main():
    key = os.environ.pop("GITLAB_DEPLOY_KEY", "").strip()
    if not key:
        print("::warning::GITLAB_DEPLOY_KEY is missing. Replication is inactive.")
        return
    require(key.startswith("-----BEGIN OPENSSH PRIVATE KEY-----"), "Expected an OpenSSH key")
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as folder:
        tmp = Path(folder)
        identity, hosts, repo = tmp / "key", tmp / "known_hosts", tmp / "repo"
        identity.write_text(key.replace("\r", "") + "\n", encoding="ascii")
        hosts.write_text(HOST + "\n", encoding="ascii")
        repo.mkdir()
        ssh = shlex.join(["ssh", "-F", "/dev/null", "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes",
                          "-o", "StrictHostKeyChecking=yes", "-o", "GlobalKnownHostsFile=/dev/null",
                          "-o", "UserKnownHostsFile=" + str(hosts), "-o", "ConnectTimeout=15", "-i", str(identity)])
        mirror(repo, ssh)


if __name__ == "__main__":
    main()
