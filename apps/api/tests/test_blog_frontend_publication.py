import json
import re
import sys
import unittest
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock
from xml.etree import ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi import FastAPI
from fastapi.testclient import TestClient
from src.routers.blog.blog import get_blog_manager, router


class FrontendPublicationTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        self.manager = Mock()
        app.include_router(router)
        app.dependency_overrides[get_blog_manager] = lambda: self.manager
        self.client = TestClient(app)

    def test_visibility_tracks_the_current_public_read(self):
        self.manager.get_blog.side_effect = [object(), None]
        visible = self.client.get("/blogs/42/visibility")
        withdrawn = self.client.get("/blogs/42/visibility")
        self.assertEqual((visible.status_code, withdrawn.status_code), (204, 403))
        self.assertEqual(withdrawn.headers["cache-control"], "no-store")
        self.assertEqual(withdrawn.content, b"")

    def test_html_and_structured_metadata_follow_one_current_revision(self):
        def article(text):
            return SimpleNamespace(id=42, title=text, abstract=text, content=text,
                                   created_at=datetime(2026, 11, 1), updated_at=datetime(2026, 11, 27),
                                   author="作者")

        self.manager.get_blog.side_effect = [article("初稿"), article("修订 <标题>"), None]
        self.assertIn("初稿", self.client.get("/blogs/42/document").text)
        response = self.client.get("/blogs/42/document")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertIn("<title>修订 &lt;标题&gt; - Sun World</title>", response.text)
        self.assertIn("<pre>修订 &lt;标题&gt;</pre>", response.text)
        self.assertNotIn("初稿", response.text)
        metadata = json.loads(re.search(r'<script type="application/ld\+json"[^>]*>(.*?)</script>',
                                        response.text).group(1))
        self.assertEqual(metadata["headline"], "修订 <标题>")
        self.assertEqual(metadata["mainEntityOfPage"]["@id"], "https://blog.sunworld.site/blog/42")
        withdrawn = self.client.get("/blogs/42/document")
        self.assertEqual(withdrawn.status_code, 404)
        self.assertEqual(withdrawn.headers["x-blog-document-version"], "1")
        self.assertNotIn("修订", withdrawn.text)
        self.assertEqual(self.manager.get_blog.call_count, 3)

    def test_sitemap_scans_after_an_empty_candidate_page(self):
        self.manager.get_blog_by_page.side_effect = [
            {"total": 101, "list": []},
            {"total": 101, "list": [SimpleNamespace(id=42, updated_at=datetime(2026, 11, 26))]},
            {"total": 0, "list": []},
        ]
        response = self.client.get("/blogs/public/sitemap.xml")
        urls = ET.fromstring(response.content).findall(".//{*}loc")
        self.assertEqual([url.text for url in urls], ["https://blog.sunworld.site/blog/42"])
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertNotIn("/blog/42", self.client.get("/blogs/public/sitemap.xml").text)
