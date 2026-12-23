"""Serves the module's dashboard apps on the workspace's loopback address.

The launcher opens the Godot editor and sends the browser to the desktop app.
The playtest app serves the latest build that godot-playtest published. They
listen on separate ports because they are shared separately: someone who may
play the game must not be able to open the editor.
"""

import argparse
import http.server
import json
import os
import subprocess
import threading

MODULE_DIR = os.path.expanduser("~/.coder-modules/coder-labs/godot")

PAGE = """<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>{title}</title>
<style>
  body {{ margin: 0; min-height: 100vh; display: grid; place-content: center;
         text-align: center; font: 16px/1.5 system-ui, sans-serif;
         background: #1d2229; color: #e0e0e0; }}
  h1 {{ font-size: 1.25rem; margin: 0 0 .5rem; }}
  p {{ margin: 0; color: #a5b0bd; }}
  code {{ color: #8fc7ee; }}
</style>
<h1>{title}</h1>
<p>{body}</p>
{script}
</html>
"""

# The browser knows the app's public URL and the workspace does not, so the
# address of the desktop app is worked out there. It is next to this one:
# godot--ws--user.example.com or /@user/ws/apps/godot/.
REDIRECT = """<script>
  const desktop = {desktop};
  const url = new URL(location.href);
  if (url.hostname.startsWith("godot--")) {{
    url.hostname = url.hostname.replace(/^godot--/, desktop + "--");
    location.replace(url.origin + "/");
  }} else if (url.pathname.includes("/apps/godot")) {{
    location.replace(url.pathname.replace(/\\/apps\\/godot.*$/, "/apps/" + desktop + "/"));
  }}
</script>"""


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def send_page(self, title, body, script=""):
        content = PAGE.format(title=title, body=body, script=script).encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)

    def send_health(self):
        self.send_response(204)
        self.end_headers()


def launcher(desktop):
    def open_editor():
        with open(f"{MODULE_DIR}/logs/editor.log", "a") as log:
            subprocess.run(
                [f"{MODULE_DIR}/bin/godot-desktop"],
                stdin=subprocess.DEVNULL,
                stdout=log,
                stderr=log,
                start_new_session=True,
            )

    class Launcher(Handler):
        def do_HEAD(self):
            self.send_health()

        def do_GET(self):
            path = self.path.partition("?")[0]
            if path == "/healthz":
                return self.send_health()
            if path != "/":
                return self.send_error(404)
            threading.Thread(target=open_editor, daemon=True).start()
            self.send_page(
                "Opening Godot",
                "The editor opens on the workspace's desktop.",
                REDIRECT.format(desktop=json.dumps(desktop)),
            )

    return Launcher


class Playtest(Handler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".wasm": "application/wasm",
        ".js": "text/javascript",
        ".pck": "application/octet-stream",
    }

    def __init__(self, *args, **kwargs):
        self.build = os.path.realpath(f"{MODULE_DIR}/playtest/current")
        super().__init__(*args, directory=self.build, **kwargs)

    def end_headers(self):
        # Godot builds with thread support need cross-origin isolation.
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404)

    def send_head(self):
        if self.path == "/healthz":
            return self.send_health()
        if not os.path.isfile(f"{self.build}/index.html"):
            return self.send_page(
                "Nothing to play yet",
                "Publish a build with the <b>Publish Playtest</b> button, "
                "or run <code>godot-playtest</code> in the workspace.",
            )
        path = self.translate_path(self.path)
        if os.path.isdir(path):
            path = os.path.join(path, "index.html")
        if not os.path.isfile(path):
            return self.send_error(404)

        etag = f'"{os.path.basename(self.build)}"'
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.end_headers()
            return None
        content_type = self.guess_type(path)
        compressed = "gzip" in self.headers.get(
            "Accept-Encoding", ""
        ) and os.path.isfile(path + ".gz")
        file = open(path + ".gz" if compressed else path, "rb")
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(os.fstat(file.fileno()).st_size))
        if compressed:
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Vary", "Accept-Encoding")
        # Checked on every load, so that players get a new build on reload.
        self.send_header("Cache-Control", "no-cache")
        self.send_header("ETag", etag)
        self.end_headers()
        return file


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--launcher-port", type=int)
    parser.add_argument("--desktop-app")
    parser.add_argument("--playtest-port", type=int)
    args = parser.parse_args()

    servers = []
    if args.launcher_port:
        servers.append((args.launcher_port, launcher(args.desktop_app)))
    if args.playtest_port:
        servers.append((args.playtest_port, Playtest))
    threads = []
    for port, handler in servers:
        server = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
        threads.append(threading.Thread(target=server.serve_forever))
    for thread in threads:
        thread.start()


if __name__ == "__main__":
    main()
