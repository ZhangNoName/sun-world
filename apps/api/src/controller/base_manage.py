from src.database.mongo.mongodb_manage import MongoDBManager
from src.database.mysql.mysql_manage import MySQLManager
from src.modules.blog.public import visible_totals
from src.type.type import BlogStats


class BaseManager:
    def __init__(self, db: MySQLManager, content_db: MongoDBManager):
        self.db = db
        self.content_db = content_db

    def get_base_info(self) -> BlogStats:
        # Match the public list's body checks without fetching content, tags or whole articles.
        count, views = visible_totals(self.db, self.content_db)
        taxonomy = self.db.fetch_one(
            "SELECT (SELECT COUNT(*) FROM category) AS category_count, "
            "(SELECT COUNT(*) FROM tag) AS tag_count"
        )
        return BlogStats(blog_count=count, total_view_num=views, **taxonomy)
