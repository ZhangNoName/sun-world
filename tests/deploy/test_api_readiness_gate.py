"""Run the release workflow's readiness gate against concrete HTTP responses."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import subprocess
import textwrap
import tempfile
from threading import Thread
import unittest

ROOT = Path(__file__).resolve().parents[2]


class Probe(BaseHTTPRequestHandler):
    def do_GET(self):
        status, body = self.server.result
        self.send_response(status)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


class ReleaseReadinessTests(unittest.TestCase):
    def test_only_dependent_frontends_gate_the_local_api_candidate(self):
        workflow = (ROOT / ".github/workflows/deploy.yml").read_text()
        start = workflow.index("          local_article_protocol() {")
        end = workflow.index("          verify_article_api()", start)
        helper = textwrap.dedent(workflow[start:end])
        start = workflow.index('            CURRENT_LOCAL_ARTICLE_PROTOCOL=')
        end = workflow.index('            if ! verify_article_api', start)
        decision = textwrap.dedent(workflow[start:end])
        with tempfile.TemporaryDirectory() as directory:
            aliases = Path(directory) / "aliases"
            aliases.write_text("# gateway mapped to the local API\nhttps://edge.example/gateway/local/\n")
            script = ('LOCAL_ARTICLE_API_BASES_FILE=$1; CURRENT_ARTICLE_PROTOCOL=$2; CURRENT_ARTICLE_BASE=$3; '
                      'TARGET_ARTICLE_PROTOCOL=$4; TARGET_ARTICLE_BASE=$5\n' + helper + decision +
                      'printf "%s/%s/%s" "$CURRENT_LOCAL_ARTICLE_PROTOCOL" "$TARGET_LOCAL_ARTICLE_PROTOCOL" "$REQUIRED_ARTICLE_PROTOCOL"')
            for active, target, expected in (
                (("live", "https://independent.example/gateway"), ("static", "https://api.sunworld.site"), "static/static/static"),
                (("visibility", "https://api.sunworld.site/v1"), ("live", "https://independent.example"), "visibility/static/visibility"),
                (("live", "https://independent.example"), ("live", "https://API.SUNWORLD.SITE.:443"), "static/live/live"),
                (("static", "https://api.sunworld.site"), ("live", "https://edge.example/gateway/local/v1"), "static/live/live"),
                (("live", "https://edge.example/gateway/locality"), ("static", "https://api.sunworld.site"), "static/static/static"),
            ):
                with self.subTest(active=active, target=target):
                    result = subprocess.run(["bash", "-ec", script, "probe", str(aliases), *active, *target],
                                            capture_output=True, text=True, check=True)
                    self.assertEqual(result.stdout, expected)

    def test_only_ready_json_with_http_200_passes(self):
        workflow = (ROOT / ".github/workflows/deploy.yml").read_text()
        definition = re.search(r"(?ms)^          verify_api_ready\(\) \{.*?^          \}$", workflow)
        self.assertIsNotNone(definition)
        script = textwrap.dedent(definition.group()) + '\nverify_api_ready "$1"'
        server = ThreadingHTTPServer(("127.0.0.1", 0), Probe)
        Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        for status, body, expected in (
            (200, b'{"status":"ready"}', True),
            (200, b'{"status":"not_ready"}', False),
            (200, b"<html>Login</html>", False),
            (302, b'{"status":"ready"}', False),
            (503, b'{"status":"ready"}', False),
        ):
            with self.subTest(status=status, body=body):
                server.result = status, body
                result = subprocess.run(
                    ["bash", "-o", "pipefail", "-c", script, "probe", f"http://127.0.0.1:{server.server_port}/readyz"],
                    capture_output=True, timeout=10,
                )
                self.assertEqual(result.returncode == 0, expected, result.stderr)
