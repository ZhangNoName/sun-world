"""Exercise the release template with a real Nginx and a mutable public API."""
import http.client
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
from threading import Thread
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = Path(__file__).resolve().parents[2]
NGINX = os.environ.get("NGINX_BIN") or shutil.which("nginx")


UPSTREAM_SCRIPT = ROOT / "deploy/frontend/15-blog-api.envsh"


def resolve_upstream(public_base, browser_base=""):
    env = {**os.environ, "BLOG_PUBLIC_API_ORIGIN": public_base, "BLOG_BROWSER_API_BASE": browser_base}
    return subprocess.run(
        ["sh", "-ec", '. "$1"; printf "%s\\n%s\\n" "$BLOG_UPSTREAM_ORIGIN" "$BLOG_UPSTREAM_PATH"',
         "probe", str(UPSTREAM_SCRIPT)], env=env, text=True, capture_output=True,
    )


class FrontendUpstreamConfiguration(unittest.TestCase):
    def test_public_and_browser_bases(self):
        for public, browser, expected in [
            ("https://self.example///", "", ["https://self.example", ""]),
            ("http://api:8000/gateway/api/", "/api", ["http://api:8000", "/gateway/api"]),
            ("", "https://prior.example/v1/", ["https://prior.example", "/v1"]),
            ("", "/api", ["https://api.sunworld.site", ""]),
            ("https://example.test/@tenant/team+beta/中文/", "", ["https://example.test", "/@tenant/team+beta/%E4%B8%AD%E6%96%87"]),
        ]:
            with self.subTest(public=public, browser=browser):
                result = resolve_upstream(public, browser)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout.splitlines(), expected)
        self.assertNotEqual(resolve_upstream("/relative").returncode, 0)


class PublicAPI(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == self.server.prefix + "/blogs/42/document":
            self.server.forwarded_cookie = self.headers.get("Cookie")
            self.send_response(self.server.status)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            if self.server.status == 200:
                body = self.server.document + '<!--# include virtual="/_article-app-head.html" -->'
                self.wfile.write(body.encode())
        elif self.path == self.server.prefix + "/blogs/public/sitemap.xml":
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"<urlset>/blog/42</urlset>" if self.server.status == 200 else b"<urlset/>")
        else:
            self.send_error(404)

    def log_message(self, *args):
        pass


@unittest.skipUnless(NGINX, "set NGINX_BIN or install nginx with http_auth_request_module")
class FrontendRoutes(unittest.TestCase):
    upstream_suffix = ""
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.api = ThreadingHTTPServer(("127.0.0.1", 0), PublicAPI)
        self.api.prefix = self.upstream_suffix.rstrip("/")
        self.api.status = 200
        self.api.document = "公开正文"
        Thread(target=self.api.serve_forever, daemon=True).start()
        self.addCleanup(self.api.server_close)
        self.addCleanup(self.api.shutdown)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            self.port = sock.getsockname()[1]
        assets = root / "html"
        (assets / "blog").mkdir(parents=True)
        (assets / "index.html").write_text("首页")
        (assets / "spa.html").write_text("SPA")
        (assets / "blog/42.html").write_text("过期快照")
        (assets / "_article-app-head.html").write_text("<script type=module></script>")
        config = (ROOT / "deploy/frontend/nginx.conf").read_text()
        config = config.replace("listen 80;", f"listen 127.0.0.1:{self.port};")
        config = config.replace("/usr/share/nginx/html", str(assets))
        upstream = resolve_upstream(f"http://127.0.0.1:{self.api.server_port}{self.upstream_suffix}")
        upstream.check_returncode()
        values = upstream.stdout.splitlines()
        config = config.replace("${BLOG_UPSTREAM_ORIGIN}", values[0])
        config = config.replace("${BLOG_UPSTREAM_PATH}", values[1])
        # HTTP fixture uses no TLS; hosts may keep their CA bundle elsewhere.
        config = config.replace("proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;", "").replace("proxy_ssl_verify on;", "")
        (root / "logs").mkdir()
        (root / "nginx.conf").write_text("daemon off; master_process off; events {} http {" + config + "}")
        proc = subprocess.Popen([NGINX, "-p", str(root), "-c", str(root / "nginx.conf")])
        self.addCleanup(proc.wait, 5)
        self.addCleanup(proc.terminate)
        for _ in range(100):
            try:
                self.get("/")
                break
            except ConnectionRefusedError:
                if proc.poll() is not None:
                    self.fail((root / "logs/error.log").read_text())
                time.sleep(.02)

    def get(self, path, method="GET"):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=3)
        try:
            conn.request(method, path, headers={"Cookie": "fixture=private"})
            response = conn.getresponse()
            return response.status, response.read().decode()
        finally:
            conn.close()

    def test_home_and_withdrawn_articles(self):
        self.assertEqual(self.get("/"), (200, "首页"))
        self.assertEqual(self.get("/tools"), (200, "SPA"))
        for path in ("/blog/42", "/blog/42.html"):
            self.assertEqual(self.get(path), (200, "公开正文<script type=module></script>"))
        self.api.document = "修订正文"
        self.assertEqual(self.get("/blog/42"), (200, "修订正文<script type=module></script>"))
        self.assertIsNone(self.api.forwarded_cookie)
        self.assertEqual(self.get("/_article-app-head.html")[0], 404)
        self.assertEqual(self.get("/_public-blog-document/42/document")[0], 404)
        self.assertEqual(self.get("/blog/42", method="POST")[0], 403)
        self.assertIn("/blog/42", self.get("/sitemap-articles.xml")[1])
        self.api.status = 404
        for path in ("/blog/42", "/blog/42.html"):
            status, body = self.get(path)
            self.assertEqual(status, 404)
            self.assertNotIn("公开正文", body)
        self.assertNotIn("/blog/42", self.get("/sitemap-articles.xml")[1])
        self.api.status = 503
        self.assertGreaterEqual(self.get("/blog/42")[0], 500)


class PrefixedFrontendRoutes(FrontendRoutes):
    upstream_suffix = "/api/v1/"


class EncodedPrefixFrontendRoutes(FrontendRoutes):
    upstream_suffix = "/gateway%20team/%E7%AB%99%3A1/"


class TenantFrontendRoutes(FrontendRoutes):
    upstream_suffix = "/@tenant/team+beta/"
