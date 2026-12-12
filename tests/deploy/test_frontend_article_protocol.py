"""Exercise the deploy workflow's image probe using historical Nginx layouts."""
from pathlib import Path
import subprocess
import tempfile
import textwrap
import unittest

ROOT = Path(__file__).resolve().parents[2]


class FrontendArticleProtocol(unittest.TestCase):
    def test_offline_image_smoke_uses_the_embedded_base(self):
        workflow = (ROOT / ".github/workflows/deploy.yml").read_text()
        start = workflow.index('          article_api_host=')
        end = workflow.index('          sudo docker image inspect', start)
        smoke = textwrap.dedent(workflow[start:end])
        before = 'article_api_base=$1; FRONTEND_IMAGE=packaged; sudo() { printf "%s\\n" "$@"; };\n'
        for base, host in (("https://api.example/@tenant/team+beta/", "api.example"),
                           ("https://[::1]:8443/中文/", None)):
            with self.subTest(base=base):
                result = subprocess.run(["bash", "-ec", before + smoke, "smoke", base],
                                        text=True, capture_output=True, check=True)
                args = ["docker", "run", "--rm", "--network=none"]
                if host:
                    args.extend(["--add-host", f"{host}:127.0.0.1"])
                self.assertEqual(result.stdout.splitlines(), [*args, "packaged", "nginx", "-t"])

    def test_probe_distinguishes_legacy_images_from_incomplete_live_images(self):
        workflow = (ROOT / ".github/workflows/deploy.yml").read_text()
        start = workflow.index("          frontend_article_protocol() {")
        end = workflow.index("          verify_article_api()", start)
        probe = textwrap.dedent(workflow[start:end])
        # The image probe runs the same shell on files under the fixture root.
        mock_docker = '''sudo() {
            test "$1 $2" = "docker run"
            while [ "$1" != "--entrypoint" ]; do shift; done
            shift
            entrypoint="$1"
            shift 2
            "$entrypoint" "$@"
        }'''
        cases = [
            ("conf.d/default.conf", "location / { try_files $uri /spa.html; }", None, "static"),
            ("templates/default.conf.template", "proxy_pass http://api/blogs/0/visibility;", None, "visibility"),
            ("templates/default.conf.template", "location = /_article-app-head.html {}", '<script type="module">', "live"),
            ("templates/default.conf.template", "location = /_article-app-head.html {}", None, None),
            ("templates/default.conf.template", "location = /_article-app-head.html {}", "<link>", None),
        ]
        for location, config, fragment, expected in cases:
            with self.subTest(location=location, expected=expected), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                path = root / location
                path.parent.mkdir()
                path.write_text(config)
                if fragment is not None:
                    (root / "_article-app-head.html").write_text(fragment)
                script = probe.replace("/etc/nginx/", f"{root}/").replace("/usr/share/nginx/html", str(root))
                def inspect_image(mode):
                    return subprocess.run(
                        ["bash", "-ec", mock_docker + "\n" + script + "\nfrontend_article_protocol image " + mode],
                        capture_output=True, text=True, check=False,
                    )
                result = inspect_image("candidate")
                self.assertEqual(result.returncode == 0, expected is not None, result.stderr)
                if expected:
                    self.assertEqual(result.stdout.strip(), expected)
                if expected == "static":
                    (root / "blog").mkdir()
                    snapshot = root / "blog/42.html"
                    snapshot.write_text("archived article")
                    self.assertNotEqual(inspect_image("candidate").returncode, 0)
                    self.assertEqual(inspect_image("current").stdout.strip(), "static")
                    snapshot.unlink()
                    sitemap = root / "sitemap.xml"
                    sitemap.write_text("<loc>https://blog.sunworld.site/blog/42</loc>")
                    self.assertNotEqual(inspect_image("candidate").returncode, 0)
                    sitemap.write_text("<loc>https://blog.sunworld.site/</loc>")
                    self.assertEqual(inspect_image("candidate").stdout.strip(), "static")

    def test_static_cutover_requires_linked_filing_without_a_spa_file(self):
        workflow = (ROOT / ".github/workflows/deploy.yml").read_text()
        start = workflow.index("          verify_blog_origin() {")
        end = workflow.index("          CURRENT_ARTICLE_PROTOCOL=", start)
        verify = textwrap.dedent(workflow[start:end])
        fixture = """
            TARGET_ARTICLE_PROTOCOL=static
            http_sha256() { if [[ $1 == */build-manifest.json ]]; then echo manifest; else echo homepage; fi; }
            sudo() {
                [[ $* == 'docker exec my-frontend sha256sum /usr/share/nginx/html/index.html' ]] || return 1
                echo 'homepage  /usr/share/nginx/html/index.html'
            }
            curl() { cat; }
        """
        for homepage, allowed in [
            ('<a href="https://beian.miit.gov.cn/">豫ICP备2024081960号</a>', True),
            ('<p>豫ICP备2024081960号</p>', False),
            ('<main>博客首页</main>', False),
        ]:
            with self.subTest(homepage=homepage):
                result = subprocess.run(
                    ["bash", "-ec", fixture + verify + "\nverify_blog_origin http://frontend manifest true"],
                    input=homepage, capture_output=True, text=True, check=False,
                )
                self.assertEqual(result.returncode == 0, allowed, result.stderr)
