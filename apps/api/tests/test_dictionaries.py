import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

from fastapi import FastAPI
from fastapi.testclient import TestClient


API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))


class DictionaryDomainTests(unittest.IsolatedAsyncioTestCase):
    async def test_enabled_items_are_filtered_and_stably_ordered(self):
        from src.modules.dictionaries.repository import InMemoryDictionaryRepository
        from src.modules.dictionaries.schemas import DictionaryItemInput, DictionaryTypeInput
        from src.modules.dictionaries.service import DictionaryService

        repository = InMemoryDictionaryRepository()
        service = DictionaryService(repository)
        dictionary = await service.create_type(
            DictionaryTypeInput(code="article-status", name="Article status")
        )
        await service.create_item(
            dictionary.id,
            DictionaryItemInput(value="published", label="Published", sort_order=20),
        )
        await service.create_item(
            dictionary.id,
            DictionaryItemInput(value="draft", label="Draft", sort_order=10),
        )
        disabled = await service.create_item(
            dictionary.id,
            DictionaryItemInput(value="deleted", label="Deleted", sort_order=1, is_enabled=False),
        )

        result = await service.get_enabled_items("article-status")

        self.assertEqual([item.value for item in result], ["draft", "published"])
        await service.update_item(
            dictionary.id,
            disabled.id,
            DictionaryItemInput(value="deleted", label="Deleted", sort_order=0, is_enabled=True),
        )
        result = await service.get_enabled_items("article-status")
        self.assertEqual([item.value for item in result], ["deleted", "draft", "published"])

    async def test_type_delete_is_rejected_until_items_are_removed(self):
        from src.modules.dictionaries.errors import DictionaryDomainError
        from src.modules.dictionaries.repository import InMemoryDictionaryRepository
        from src.modules.dictionaries.schemas import DictionaryItemInput, DictionaryTypeInput
        from src.modules.dictionaries.service import DictionaryService

        service = DictionaryService(InMemoryDictionaryRepository())
        dictionary = await service.create_type(DictionaryTypeInput(code="status", name="Status"))
        await service.create_item(dictionary.id, DictionaryItemInput(value="active", label="Active"))

        with self.assertRaises(DictionaryDomainError) as context:
            await service.delete_type(dictionary.id)

        self.assertEqual(context.exception.code, "DICTIONARY_TYPE_NOT_EMPTY")

    async def test_mysql_updates_distinguish_existing_rows_from_missing_records(self):
        from src.modules.dictionaries.errors import DictionaryDomainError
        from src.modules.dictionaries.repository import MySqlDictionaryRepository
        from src.modules.dictionaries.schemas import DictionaryItemInput, DictionaryTypeInput

        db = Mock()
        repo = MySqlDictionaryRepository(db)
        kind = DictionaryTypeInput(code="status", name="Status")
        item = DictionaryItemInput(value="active", label="Active")
        for affected in (0, 1):
            db.execute.return_value = affected
            db.fetch_one.side_effect = [
                {"id": 1, **kind.model_dump()}, {"id": 1},
                {"id": 2, "dictionary_type_id": 1, **item.model_dump()},
            ]
            self.assertEqual((await repo.update_type(1, kind)).id, 1)
            self.assertEqual((await repo.update_item(1, 2, item)).id, 2)
            self.assertEqual(db.fetch_one.call_args.args[1], (2, 1))

        db.execute.return_value = 0
        db.fetch_one.side_effect = [None, {"id": 1}, None]
        with self.assertRaises(DictionaryDomainError) as missing_type:
            await repo.update_type(1, kind)
        self.assertEqual(missing_type.exception.status_code, 404)
        with self.assertRaises(DictionaryDomainError) as missing_item:
            await repo.update_item(1, 2, item)
        self.assertEqual(missing_item.exception.status_code, 404)

    async def test_concurrent_parent_deletion_and_item_creation_use_foreign_key_outcomes(self):
        from pymysql import IntegrityError
        from src.modules.dictionaries.errors import DictionaryDomainError
        from src.modules.dictionaries.repository import MySqlDictionaryRepository
        from src.modules.dictionaries.schemas import DictionaryItemInput

        db = Mock()
        repo = MySqlDictionaryRepository(db)
        item = DictionaryItemInput(value="open", label="Open")
        for code, operation, expected, status in (
            (1451, lambda: repo.delete_type(1), "DICTIONARY_TYPE_NOT_EMPTY", 409),
            (1452, lambda: repo.create_item(1, item), "DICTIONARY_TYPE_NOT_FOUND", 404),
            (1062, lambda: repo.create_item(1, item), "DICTIONARY_ITEM_ALREADY_EXISTS", 409),
        ):
            db.execute.side_effect = IntegrityError(code, "constraint")
            with self.assertRaises(DictionaryDomainError) as caught:
                await operation()
            self.assertEqual((caught.exception.code, caught.exception.status_code), (expected, status))
        db.execute.side_effect = None
        db.execute.return_value = 0
        with self.assertRaises(DictionaryDomainError) as missing:
            await repo.delete_type(1)
        self.assertEqual(missing.exception.status_code, 404)

    def test_schema_defines_dictionary_foreign_key_and_unique_index(self):
        from src.database.mysql.schema_migration import MYSQL_SCHEMA, build_create_table_sql

        self.assertIn("dictionary_types", MYSQL_SCHEMA)
        self.assertIn("dictionary_items", MYSQL_SCHEMA)
        sql = build_create_table_sql("dictionary_items", MYSQL_SCHEMA["dictionary_items"])
        self.assertIn("UNIQUE KEY `idx_dictionary_items_type_value`", sql)
        self.assertIn("FOREIGN KEY (`dictionary_type_id`) REFERENCES `dictionary_types` (`id`)", sql)


class DictionaryRouterTests(unittest.TestCase):
    def setUp(self):
        from src.modules.dictionaries.repository import InMemoryDictionaryRepository
        from src.modules.dictionaries.router import get_dictionary_service, router
        from src.modules.dictionaries.service import DictionaryService
        from src.routers.auth.auth import get_current_user

        app = FastAPI()
        app.include_router(router)
        self.service = DictionaryService(InMemoryDictionaryRepository())
        app.dependency_overrides[get_dictionary_service] = lambda: self.service
        app.dependency_overrides[get_current_user] = lambda: {
            "id": 1,
            "roles": [{"id": 1, "code": "admin"}],
        }
        self.client = TestClient(app)

    def test_admin_crud_and_public_enabled_read(self):
        created = self.client.post(
            "/admin/dictionaries/types",
            json={"code": "priority", "name": "Priority", "is_enabled": True},
        )
        self.assertEqual(created.status_code, 200)
        type_id = created.json()["data"]["id"]
        item = self.client.post(
            f"/admin/dictionaries/types/{type_id}/items",
            json={"value": "high", "label": "High", "sort_order": 2, "is_enabled": True},
        )
        self.assertEqual(item.status_code, 200, item.text)
        public = self.client.get("/dictionaries/priority")
        self.assertEqual(public.status_code, 200)
        self.assertEqual(public.json()["data"][0]["label"], "High")
        self.assertNotIn("extension_json", public.json()["data"][0])

    def test_non_admin_is_rejected_by_admin_dictionary_routes(self):
        from src.modules.dictionaries.router import get_dictionary_service
        from src.modules.dictionaries.repository import InMemoryDictionaryRepository
        from src.modules.dictionaries.service import DictionaryService
        from src.routers.auth.auth import get_current_user

        app = self.client.app
        app.dependency_overrides[get_dictionary_service] = lambda: DictionaryService(
            InMemoryDictionaryRepository()
        )
        app.dependency_overrides[get_current_user] = lambda: {
            "id": 2,
            "roles": [{"id": 2, "code": "normal"}],
        }
        response = self.client.get("/admin/dictionaries/types")
        self.assertEqual(response.status_code, 403)


if __name__ == "__main__":
    unittest.main()
