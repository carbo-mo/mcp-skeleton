"""Build the App Service zip from what is built on this machine (no Docker, no build on Azure).

Usage: python3 -I deploy/appservice/package.py <repo root> <output zip> [qdrant binary]
The Qdrant binary (document search) defaults to ~/.local/qdrant/<QDRANT_VERSION>/qdrant; its SHA-256 is checked.
Leaves out chat data, .env files, confidential upstream docs and dev caches.
Workspace links in node_modules are replaced by the built package (package.json + dist).
"""
import hashlib
import os
import sys
import zipfile

root, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
# Qdrant v1.20.3, x86_64-unknown-linux-musl (static). SHA-256 of the binary inside the release tarball.
QDRANT_VERSION = "1.20.3"
QDRANT_PINNED = "187d400460e8130fb2be4955dd4c12c88925052e18247f6e8cb29c300d5ea360"
qdrant_bin = os.path.abspath(sys.argv[3]) if len(sys.argv) > 3 else os.path.expanduser(f"~/.local/qdrant/{QDRANT_VERSION}/qdrant")
SKIP_DIRS = {".cache", "cache", ".bin", "data", "upstream", "tests", "smoke", "src"}
added = 0


def add(zf, path, arc):
    global added
    zf.write(path, arc)
    added += 1


def add_tree(zf, rel, skip=SKIP_DIRS):
    base = os.path.join(root, rel)
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = [d for d in dirnames if d not in skip and not os.path.islink(os.path.join(dirpath, d))]
        for f in filenames:
            p = os.path.join(dirpath, f)
            if f.startswith(".env") or not os.path.exists(p):
                continue
            add(zf, p, os.path.relpath(p, root))


def add_pkg(zf, rel, arc_base=None):
    arc_base = arc_base or rel
    add(zf, os.path.join(root, rel, "package.json"), os.path.join(arc_base, "package.json"))
    for dirpath, _, filenames in os.walk(os.path.join(root, rel, "dist")):
        for f in filenames:
            p = os.path.join(dirpath, f)
            add(zf, p, os.path.join(arc_base, os.path.relpath(p, os.path.join(root, rel))))


with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    add(zf, os.path.join(root, "package.json"), "package.json")
    add(zf, os.path.join(root, "deploy/appservice/startup.sh"), "startup.sh")
    # Third-party packages. Keep "src"/"tests"/"data" folders inside them: some packages need them.
    add_tree(zf, "node_modules", skip={".cache", ".bin", "@mcp-skeleton"})
    add_pkg(zf, "packages/core", "node_modules/@mcp-skeleton/core")
    add_pkg(zf, "packages/core")
    add_pkg(zf, "packages/rag", "node_modules/@mcp-skeleton/rag")
    add_pkg(zf, "servers/example")
    for f in ("endpoint-guide.md", "tool-catalogue.md", "api-mapping.md"):
        add(zf, os.path.join(root, "servers/example/docs", f), os.path.join("servers/example/docs", f))
    for f in ("package.json", "next.config.ts"):
        add(zf, os.path.join(root, "apps/chat", f), os.path.join("apps/chat", f))
    add_tree(zf, "apps/chat/.next-appservice", skip={"cache"})
    # Document search: the Qdrant binary (started by startup.sh when RAG_BACKEND=qdrant) and its config.
    with open(qdrant_bin, "rb") as f:
        digest = hashlib.sha256(f.read()).hexdigest()
    if digest != QDRANT_PINNED:
        sys.exit(f"Qdrant binary {qdrant_bin} has SHA-256 {digest}, expected {QDRANT_PINNED}")
    info = zipfile.ZipInfo("bin/qdrant")
    info.external_attr = 0o755 << 16
    info.compress_type = zipfile.ZIP_DEFLATED
    with open(qdrant_bin, "rb") as f:
        zf.writestr(info, f.read())
    added += 1
    add(zf, os.path.join(root, "deploy/qdrant/config.yaml"), "deploy/qdrant/config.yaml")
    # Turbopack links serverExternalPackages (mammoth, unpdf) from <dist>/node_modules; zip deploy drops
    # links, so record them for startup.sh to recreate.
    links_dir = os.path.join(root, "apps/chat/.next-appservice/node_modules")
    links = []
    if os.path.isdir(links_dir):
        for n in sorted(os.listdir(links_dir)):
            p = os.path.join(links_dir, n)
            if os.path.islink(p):
                links.append(f"{n} {os.readlink(p)}")
            elif n.startswith("@") and os.path.isdir(p):  # scoped packages: @qdrant/js-client-rest-<hash>
                for m in sorted(os.listdir(p)):
                    if os.path.islink(os.path.join(p, m)):
                        links.append(f"{n}/{m} {os.readlink(os.path.join(p, m))}")
    zf.writestr("apps/chat/.next-appservice/external-links.txt", "\n".join(links) + "\n")
    added += 1
    print("external links:", ", ".join(l.split()[0] for l in links) or "none")

print(f"{added} files -> {out} ({os.path.getsize(out) / 1e6:.0f} MB)")
