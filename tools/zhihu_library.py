"""Local snapshots and bookmarks, independent of the upstream session."""

import json
import os
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path
from time import time_ns

from zhihu_question import SITE


def library_path():
    base = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".local/share"))
    directory = (base / "sun-world" / "zhihu-reader").resolve()
    path = directory / "library.sqlite3"
    if path.is_relative_to(Path(__file__).resolve().parents[1]) or path.is_symlink():
        raise ValueError("阅读库必须保存在仓库外，不能使用符号链接")
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    return path


@contextmanager
def database():
    try:
        with closing(sqlite3.connect(library_path())) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("""
                CREATE TABLE IF NOT EXISTS answers (
                    id TEXT PRIMARY KEY, question TEXT NOT NULL, title TEXT NOT NULL,
                    author TEXT, votes INTEGER, comments INTEGER, time TEXT,
                    content TEXT NOT NULL, fetched INTEGER NOT NULL, position INTEGER NOT NULL,
                    favorite INTEGER
                )
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS comment_snapshots (
                    answer_id TEXT PRIMARY KEY, fetched INTEGER NOT NULL, items TEXT NOT NULL
                )
            """)
            yield db
    except sqlite3.Error as exc:
        raise ValueError("无法读写本机阅读库，请检查文件权限和磁盘空间") from exc


def save_question(result):
    fetched = time_ns()
    with database() as db:
        for position, item in enumerate(result["answers"]):
            # A shorter result set must never remove older answers or bookmarks.
            db.execute(
                """
                INSERT INTO answers (id, question, title, author, votes, comments,
                                     time, content, fetched, position)
                VALUES (:id, :question, :title, :author, :votes, :comments,
                        :time, :content, :fetched, :position)
                ON CONFLICT(id) DO UPDATE SET
                    title=excluded.title, author=excluded.author, votes=excluded.votes,
                    comments=excluded.comments, time=excluded.time,
                    content=CASE WHEN trim(excluded.content) = '' THEN answers.content
                                 ELSE excluded.content END,
                    fetched=excluded.fetched, position=excluded.position
                WHERE answers.question=excluded.question
            """,
                dict(
                    item,
                    question=result["id"],
                    title=result["title"],
                    fetched=fetched,
                    position=position,
                ),
            )


def list_answers():
    with database() as db:
        rows = db.execute("""
            SELECT id, question, title, author, votes, comments, time, content,
                   fetched / 1000000 AS fetched, favorite / 1000000 AS favorite
            FROM answers ORDER BY fetched DESC, position
        """)
        return [
            dict(row, url=f"{SITE}/question/{row['question']}/answer/{row['id']}")
            for row in rows
        ]


def set_favorite(answer_id, value):
    if not isinstance(answer_id, str) or not isinstance(value, bool):
        raise TypeError("收藏参数无效")
    now = time_ns() if value else None
    with database() as db:
        if not db.execute(
            "UPDATE answers SET favorite=? WHERE id=?", (now, answer_id)
        ).rowcount:
            raise ValueError("未找到这条回答，请刷新列表")
    return {"favorite": now // 1000000 if now else None}


def comment_snapshot(answer_id):
    if not isinstance(answer_id, str):
        raise TypeError("请选择已保存的回答")
    with database() as db:
        row = db.execute(
            """
            SELECT a.question, c.fetched, c.items FROM answers a
            LEFT JOIN comment_snapshots c ON a.id=c.answer_id WHERE a.id=?
        """,
            (answer_id,),
        ).fetchone()
        if row is None:
            raise ValueError("未找到这条回答，请刷新列表")
        snapshot = None
        if row["items"] is not None:
            snapshot = {"fetched": row["fetched"], "items": json.loads(row["items"])}
        return row["question"], snapshot


def save_comments(answer_id, items):
    fetched = time_ns() // 1000000
    with database() as db:
        db.execute(
            """
            INSERT INTO comment_snapshots (answer_id, fetched, items) VALUES (?, ?, ?)
            ON CONFLICT(answer_id) DO UPDATE SET fetched=excluded.fetched, items=excluded.items
        """,
            (answer_id, fetched, json.dumps(items, ensure_ascii=False)),
        )
    return {"fetched": fetched, "items": items}
