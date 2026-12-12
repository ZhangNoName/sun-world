"""Legacy MySQL/Mongo read adapter; no writes and no view increments."""
import re
from datetime import datetime
from typing import Any, Dict, Optional

from src.type.blog_type import BlogBase, BlogDetail, RecentPublication, RecentPublications


BLOG_LIST_SORT_COLUMNS = {
    "created_at": "created_at",
    "updated_at": "updated_at",
    "view_num": "view_num",
}


def _normalize_sort_by(sort_by: Optional[str]) -> str:
    return BLOG_LIST_SORT_COLUMNS.get(sort_by or "", "updated_at")


def _normalize_sort_order(sort_order: Optional[str]) -> str:
    return "ASC" if (sort_order or "").lower() == "asc" else "DESC"


def _normalize_keyword(keyword: Optional[str]) -> str:
    return (keyword or "").strip()


def _list_filters(keyword: str | None, category_id: int | None, tag_id: int | None, *, archived=False) -> tuple[str, list[Any]]:
    params: list[Any] = []
    where_clauses = (["is_deleted = 1", "archived_at IS NOT NULL"] if archived
                     else ["COALESCE(is_deleted, 0) = 0"])

    normalized_keyword = _normalize_keyword(keyword)
    if normalized_keyword:
        where_clauses.append("(title LIKE %s OR abstract LIKE %s)")
        like_keyword = f"%{normalized_keyword}%"
        params.extend([like_keyword, like_keyword])

    if category_id is not None:
        where_clauses.append("category = %s")
        params.append(category_id)
    if tag_id is not None:
        # Filter articles before pagination, retaining all tags on each matched card.
        where_clauses.append("EXISTS (SELECT 1 FROM blog_tag f WHERE f.blog_id = blog.id AND f.tag_id = %s)")
        params.append(tag_id)
    return " AND ".join(where_clauses), params


def build_blog_list_query(
    page: int,
    page_size: int,
    keyword: Optional[str] = None,
    sort_by: Optional[str] = None,
    sort_order: Optional[str] = None,
    category_id: int | None = None,
    tag_id: int | None = None,
) -> tuple[str, list[Any]]:
    safe_page = max(page, 1)
    safe_page_size = max(min(page_size, 100), 1)
    skip = (safe_page - 1) * safe_page_size
    where_sql, params = _list_filters(keyword, category_id, tag_id)
    order_column = _normalize_sort_by(sort_by)
    order_direction = _normalize_sort_order(sort_order)
    sql = f"""
        SELECT *
        FROM blog
        WHERE {where_sql}
        ORDER BY {order_column} {order_direction}, id {order_direction}
        LIMIT %s OFFSET %s
    """
    params.extend([safe_page_size, skip])
    return sql, params


def build_blog_list_count_query(
    keyword: Optional[str] = None, category_id: int | None = None, tag_id: int | None = None,
) -> tuple[str, list[Any]]:
    where_sql, params = _list_filters(keyword, category_id, tag_id)
    return f"SELECT COUNT(*) AS count FROM blog WHERE {where_sql}", params


class BlogPublicRepository:
    def __init__(self, metadata_db, content_db):
        self.db = metadata_db
        self.contentDB = content_db

    def _existing_bodies(self, collection, key, values):
        if not values:
            return set()
        self.contentDB._maybe_reconnect()
        projection = {key: 1} if key == "_id" else {"_id": 0, key: 1}
        rows = self.contentDB.db[collection].find(
            {key: {"$in": values}, "content": {"$type": "string"}}, projection,
        )
        return {row[key] for row in rows}

    @staticmethod
    def _with_tags(rows):
        articles = {}
        for row in rows:
            if row["id"] not in articles:
                articles[row["id"]] = {**row, "tag": []}
            if row.get("tag_id") is not None:
                articles[row["id"]]["tag"].append(row["tag_id"])
        return list(articles.values())

    def get_blog(self, blog_id: int) -> BlogDetail | None:
        rows = self.db.fetch_all(
            "SELECT b.*, t.tag_id FROM blog b LEFT JOIN blog_tag t ON t.blog_id = b.id "
            "WHERE b.id = %s AND COALESCE(is_deleted, 0) = 0 ORDER BY t.tag_id",
            (blog_id,),
        )
        if not rows:
            return None
        metadata = self._with_tags(rows)[0]
        revision = metadata.get("body_revision")
        body = (self.contentDB.find_one("blog_body_versions", {"_id": revision})
                if revision else self.contentDB.find_one("blogs", {"blogId": blog_id}))
        if body and isinstance(body.get("content"), str):
            return BlogDetail(**metadata, content=body["content"])
        return None

    def get_blog_by_page(
        self, page: int, page_size: int, keyword: Optional[str] = None,
        sort_by: Optional[str] = None, sort_order: Optional[str] = None,
        category_id: int | None = None, tag_id: int | None = None,
    ) -> Dict[str, Any]:
        query, params = build_blog_list_query(page, page_size, keyword, sort_by, sort_order, category_id, tag_id)
        column = _normalize_sort_by(sort_by)
        direction = _normalize_sort_order(sort_order)
        # LIMIT applies to articles. Tags and the body pointer come from the same SQL snapshot.
        rows = self.db.fetch_all(
            f"SELECT b.*, t.tag_id FROM ({query}) b LEFT JOIN blog_tag t ON t.blog_id = b.id "
            f"ORDER BY b.{column} {direction}, b.id {direction}, t.tag_id",
            tuple(params),
        )
        articles = self._with_tags(rows)
        count_query, count_params = build_blog_list_count_query(keyword, category_id, tag_id)
        count = self.db.fetch_one(count_query, tuple(count_params))
        return {
            "page": page, "page_size": page_size, "total": int(count["count"]) if count else 0,
            "list": [BlogBase(**row) for row in self.visible_rows(articles)],
        }

    def visible_rows(self, articles):
        legacy = self._existing_bodies("blogs", "blogId", [
            row["id"] for row in articles if not row.get("body_revision")
        ])
        revisions = self._existing_bodies("blog_body_versions", "_id", [
            row["body_revision"] for row in articles if row.get("body_revision")
        ])
        return [row for row in articles if row["id"] in legacy or row.get("body_revision") in revisions]

    def visible_totals(self) -> tuple[int, int]:
        count, views, cursor = 0, 0, 0
        while True:
            rows = self.db.fetch_all(
                "SELECT id, body_revision, view_num FROM blog "
                "WHERE COALESCE(is_deleted, 0) = 0 AND id > %s ORDER BY id LIMIT 500", (cursor,),
            )
            visible = self.visible_rows(rows)
            count += len(visible)
            views += sum(row.get("view_num") or 0 for row in visible)
            if len(rows) < 500:
                return count, views
            cursor = rows[-1]["id"]

def list_archived(db, page: int, page_size: int, keyword: str | None, sort_by: str, sort_order: str,
                  category_id: int | None = None, tag_id: int | None = None):
    """Admin-only metadata. A missing body must not prevent an operator from seeing the archive."""
    where, params = _list_filters(keyword, category_id, tag_id, archived=True)
    column = "archived_at" if sort_by == "archived_at" else _normalize_sort_by(sort_by)
    direction = _normalize_sort_order(sort_order)
    rows = db.fetch_all(
        f"SELECT b.*, t.tag_id FROM (SELECT * FROM blog WHERE {where} "
        f"ORDER BY {column} {direction}, id {direction} LIMIT %s OFFSET %s) b "
        "LEFT JOIN blog_tag t ON t.blog_id = b.id "
        f"ORDER BY b.{column} {direction}, b.id {direction}, t.tag_id",
        (*params, page_size, (page - 1) * page_size),
    )
    count = db.fetch_one(f"SELECT COUNT(*) AS count FROM blog WHERE {where}", tuple(params))
    return {
        "list": [BlogBase(**row) for row in BlogPublicRepository._with_tags(rows)],
        "total": int(count["count"]), "page": page, "page_size": page_size,
    }


class InvalidPublicationCursor(ValueError):
    pass


def _publication_position(cursor):
    if cursor is None:
        return None
    match = re.fullmatch(r"([0-9]{14}(?:[0-9]{6})?)\.([1-9][0-9]{0,9})", cursor)
    if match:
        try:
            stamp = datetime.strptime(match[1], "%Y%m%d%H%M%S%f" if len(match[1]) == 20 else "%Y%m%d%H%M%S")
            if stamp.year >= 1000 and int(match[2]) <= 2147483647:
                return stamp, int(match[2])
        except ValueError:
            pass
    raise InvalidPublicationCursor()


def recent_publications(db, content_db, cursor=None):
    """First publish order, not last edit. Probe only body keys, never load full articles."""
    repo = BlogPublicRepository(db, content_db)
    position = _publication_position(cursor)
    items = []
    # Bound work even when a legacy import has many missing bodies. Continue
    # at the last examined candidate if we hit the scan limit before filling.
    for _ in range(5):
        seek = "AND (created_at < %s OR (created_at = %s AND id < %s)) " if position else ""
        params = (position[0], position[0], position[1]) if position else ()
        batch = db.fetch_all(
            "SELECT id, title, author, created_at, body_revision FROM blog "
            "WHERE COALESCE(is_deleted, 0) = 0 AND archived_at IS NULL "
            + seek + "ORDER BY created_at DESC, id DESC LIMIT 21",
            params,
        )
        visible = repo.visible_rows(batch[:20])
        if len(items) + len(visible) > 5:
            items.extend(visible[:5 - len(items)])
            last = items[-1]
            break
        items.extend(visible)
        if len(batch) <= 20:
            return RecentPublications(items=items, next_cursor=None)
        last = batch[19]
        position = last["created_at"], last["id"]
    row = RecentPublication(**last)
    return RecentPublications(items=items, next_cursor=f"{row.created_at:%Y%m%d%H%M%S%f}.{row.id}")
