"""JARVIS Second Brain server: a read-only view of an Obsidian vault.

    python3 serve.py --vault <folder>

Standard library only. Binds 127.0.0.1 on a random port and prints
`URL http://127.0.0.1:<port>/` once ready. Serves exactly three things:

    /            brain/index.html, re-read on every request
    /graph.json  notes, folder hubs and the links between them
    /note?id=N   one indexed note (N must be a note in the index)

Nothing else on disk is reachable: a note is read only through its index
entry, which only ever holds .md files under the vault outside hidden folders
and node_modules. Requests whose Host is not 127.0.0.1 or localhost get 403.
"""

import argparse
import json
import os
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
WIKILINK = re.compile(r"!?\[\[([^\]\|#\^]+)(?:#[^\]\|]*)?(?:\|[^\]]*)?\]\]")
MAX_NOTE_BYTES = 2_000_000


def parse_frontmatter(text: str):
    """A small YAML subset: `key: value`, `key: [a, b]` and `- item` lists."""
    if not text.startswith("---"):
        return {}, text
    end = re.search(r"^---\s*$", text[3:], re.M)
    if not end:
        return {}, text
    block = text[3 : 3 + end.start()]
    body = text[3 + end.end() :].lstrip("\n")
    fields, key = {}, None
    for line in block.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        item = re.match(r"^\s*-\s+(.*)$", line)
        if item and key:
            if not isinstance(fields.get(key), list):
                fields[key] = []
            fields[key].append(item.group(1).strip().strip("'\""))
            continue
        kv = re.match(r"^([^:]+):\s*(.*)$", line)
        if kv:
            key = kv.group(1).strip()
            value = kv.group(2).strip()
            if value.startswith("[") and value.endswith("]"):
                fields[key] = [v.strip().strip("'\"") for v in value[1:-1].split(",") if v.strip()]
            else:
                fields[key] = value.strip("'\"")
    return fields, body


def region_of(folder: str) -> str:
    """Top folder, or top/sub when the note sits deeper."""
    parts = [p for p in folder.split("/") if p]
    if not parts:
        return "(root)"
    return parts[0] if len(parts) == 1 else f"{parts[0]}/{parts[1]}"


class Index:
    def __init__(self, vault: str):
        self.vault = os.path.realpath(vault)
        self.lock = threading.Lock()
        self.signature = None
        self.graph = {"nodes": [], "links": []}
        self.notes = {}  # id -> absolute path (only .md files under the vault)
        self.resolve = {}  # wikilink key -> id

    def _scan(self):
        files = []
        for root, dirs, names in os.walk(self.vault, followlinks=False):
            dirs[:] = sorted(d for d in dirs if not d.startswith(".") and d != "node_modules")
            for n in sorted(names):
                if n.endswith(".md") and not n.startswith("."):
                    full = os.path.join(root, n)
                    real = os.path.realpath(full)
                    if real.startswith(self.vault + os.sep) and os.path.isfile(real):
                        files.append(real)
        return files

    def refresh(self):
        files = self._scan()
        sig = tuple((f, os.path.getmtime(f)) for f in files)
        with self.lock:
            if sig == self.signature:
                return
            self._build(files)
            self.signature = sig

    def _build(self, files):
        nodes, links, notes = [], [], {}
        by_path, by_name = {}, {}
        folders = {}

        def folder_id(rel: str) -> int:
            if rel in folders:
                return folders[rel]
            fid = len(nodes)
            folders[rel] = fid
            name = rel.split("/")[-1] if rel else os.path.basename(self.vault) or "vault"
            nodes.append({"id": fid, "name": name, "kind": "folder", "path": rel, "region": region_of(rel)})
            if rel:
                parent = rel.rsplit("/", 1)[0] if "/" in rel else ""
                links.append({"source": fid, "target": folder_id(parent), "kind": "folder"})
            return fid

        for full in files:
            rel = os.path.relpath(full, self.vault).replace(os.sep, "/")
            folder = rel.rsplit("/", 1)[0] if "/" in rel else ""
            nid = len(nodes)
            stem = os.path.basename(rel)[:-3]
            nodes.append({"id": nid, "name": stem, "kind": "note", "path": rel, "region": region_of(folder)})
            notes[nid] = full
            by_path[rel[:-3].lower()] = nid
            by_name.setdefault(stem.lower(), nid)
            links.append({"source": nid, "target": folder_id(folder), "kind": "folder"})

        resolve = {}
        for key, nid in by_name.items():
            resolve[key] = nid
        for key, nid in by_path.items():
            resolve[key] = nid

        seen = set()
        for nid, full in notes.items():
            try:
                with open(full, encoding="utf-8", errors="replace") as f:
                    text = f.read(MAX_NOTE_BYTES)
            except OSError:
                continue
            for m in WIKILINK.finditer(text):
                target = resolve_key(m.group(1), resolve)
                if target is not None and target != nid and (nid, target) not in seen and (target, nid) not in seen:
                    seen.add((nid, target))
                    links.append({"source": nid, "target": target, "kind": "wiki"})

        degree = [0] * len(nodes)
        for l in links:
            degree[l["source"]] += 1
            degree[l["target"]] += 1
        for n in nodes:
            n["links"] = degree[n["id"]]

        self.graph = {"vault": os.path.basename(self.vault), "nodes": nodes, "links": links}
        self.notes = notes
        self.resolve = resolve

    def note(self, nid: int):
        self.refresh()
        with self.lock:
            full = self.notes.get(nid)
            resolve = dict(self.resolve)
            node = self.graph["nodes"][nid] if full else None
        if not full:
            return None
        with open(full, encoding="utf-8", errors="replace") as f:
            text = f.read(MAX_NOTE_BYTES)
        fields, body = parse_frontmatter(text)
        targets = {}
        for m in WIKILINK.finditer(body):
            t = resolve_key(m.group(1), resolve)
            if t is not None:
                targets[m.group(1).strip()] = t
        return {"id": nid, "title": node["name"], "path": node["path"], "region": node["region"],
                "frontmatter": fields, "body": body, "links": targets}


def resolve_key(raw: str, resolve: dict):
    """A wikilink target by vault path (with or without .md), else by file name."""
    key = raw.strip().replace("\\", "/").lstrip("/")
    if key.lower().endswith(".md"):
        key = key[:-3]
    key = key.lower()
    if key in resolve:
        return resolve[key]
    return resolve.get(key.rsplit("/", 1)[-1])


def allowed_host(host: str, port: int) -> bool:
    host = (host or "").strip().lower()
    return host in (f"127.0.0.1:{port}", f"localhost:{port}", "127.0.0.1", "localhost")


def make_handler(index: Index):
    class Handler(BaseHTTPRequestHandler):
        server_version = "JarvisBrain/1"

        def log_message(self, *_):
            pass

        def send(self, code: int, body: bytes, ctype: str):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if not allowed_host(self.headers.get("Host", ""), self.server.server_address[1]):
                return self.send(403, b"forbidden\n", "text/plain")
            url = urlparse(self.path)
            try:
                if url.path == "/":
                    with open(os.path.join(HERE, "index.html"), "rb") as f:
                        return self.send(200, f.read(), "text/html; charset=utf-8")
                if url.path == "/graph.json":
                    index.refresh()
                    with index.lock:
                        body = json.dumps(index.graph).encode()
                    return self.send(200, body, "application/json")
                if url.path == "/note":
                    raw = parse_qs(url.query).get("id", [""])[0]
                    if not raw.isdigit():
                        return self.send(400, b"bad id\n", "text/plain")
                    note = index.note(int(raw))
                    if note is None:
                        return self.send(404, b"no such note\n", "text/plain")
                    return self.send(200, json.dumps(note).encode(), "application/json")
                return self.send(404, b"not found\n", "text/plain")
            except Exception as e:  # noqa: BLE001
                return self.send(500, f"error: {type(e).__name__}\n".encode(), "text/plain")

        def do_POST(self):
            self.send(405, b"read-only\n", "text/plain")

        do_PUT = do_DELETE = do_PATCH = do_POST

    return Handler


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--vault", required=True)
    ap.add_argument("--port", type=int, default=0)
    args = ap.parse_args()
    if not os.path.isdir(args.vault):
        print(f"ERR vault not found: {args.vault}", flush=True)
        return 1
    index = Index(args.vault)
    index.refresh()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(index))
    server.daemon_threads = True
    print(f"URL http://127.0.0.1:{server.server_address[1]}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
