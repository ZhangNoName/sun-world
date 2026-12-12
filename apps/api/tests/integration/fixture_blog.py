"""Shared synthetic blog bodies for stand-alone SQLite and isolated MySQL tests."""

from src.type.blog_type import BlogCreate


class Bodies:
    def __init__(self):
        self.db = {"blog_body_versions": self, "blogs": self}
        self.versions = {}

    def _maybe_reconnect(self):
        pass

    def with_options(self, **_kwargs):
        return self

    def update_one(self, lookup, mutation, *, upsert):
        self.versions.setdefault(lookup["_id"], mutation["$setOnInsert"])

    def find(self, lookup, projection):
        if "blogId" in lookup:
            return [{"blogId": 1}] if 1 in lookup["blogId"]["$in"] else []
        return [{"_id": revision} for revision in lookup["_id"]["$in"] if revision in self.versions]

    def find_one(self, name, lookup):
        if name == "blogs":
            return {"content": "legacy"} if lookup == {"blogId": 1} else None
        return self.versions.get(lookup["_id"])


def article(text, tag):
    return BlogCreate(title=text, abstract=text, content=text, category=1, tag=[tag])
