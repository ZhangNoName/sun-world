"""Real MySQL contract/concurrency tests; only the owned launcher may enable them."""

import asyncio
import json
import os
import sys
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

import pymysql
from loguru import logger

logger.remove()
logger.add(sys.stderr, level="WARNING")

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / 'apps/api'))
sys.path.insert(0, str(ROOT / 'apps/api/tests'))
from integration.fixture_blog import Bodies, article
from src.core.auth import Principal
from src.database.mysql.mysql_manage import MySQLManager
from src.database.mysql.schema_migration import MYSQL_SCHEMA, build_create_table_sql
from src.module_composition import create_module_registry
from src.modules.agent_runtime.gateway import RunCall, RunGateway
from src.modules.agent_runtime.ledger import LedgerError, MySqlRunLedger, digest


class SocketManager(MySQLManager):
    def __init__(self, socket, database, pool_size=2):
        self.socket = socket
        super().__init__(host='localhost', port=0, db=database, user='root', password='',
                         pool_size=pool_size, connect_timeout=2, read_timeout=5, write_timeout=5)

    def _create_connection(self):
        connection = pymysql.connect(unix_socket=self.socket, user='root', password='', database=self.db,
            autocommit=False, cursorclass=pymysql.cursors.DictCursor, connect_timeout=2, read_timeout=5,
            write_timeout=5, init_command='SET SESSION innodb_lock_wait_timeout=3')
        return connection


@unittest.skipUnless(os.getenv('SUN_WORLD_AGENT_MYSQL_ROOT'), 'Use scripts/test-agent-mysql.py with a disposable server')
class AgentMySQLTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = Path(os.environ['SUN_WORLD_AGENT_MYSQL_ROOT']).resolve()
        marker = json.loads((directory / 'owner.json').read_text())
        if marker['nonce'] != os.getenv('SUN_WORLD_AGENT_MYSQL_NONCE') or not directory.name.startswith('sunworld-agent-mysql-'):
            raise RuntimeError('Missing owned MySQL launcher proof')
        cls.socket = str(directory / 'mysql.sock')
        with pymysql.connect(unix_socket=cls.socket, user='root', password='', connect_timeout=2) as connection:
            with connection.cursor() as cursor:
                cursor.execute('SELECT @@datadir,@@socket,@@skip_networking')
                data, socket, networking_disabled = cursor.fetchone()
                if Path(data).resolve() != directory / 'data' or Path(socket).resolve() != Path(cls.socket) or networking_disabled != 1:
                    raise RuntimeError('Integration tests refuse shared or TCP-enabled databases')

    def setUp(self):
        self.database = 'sunworld_agent_' + uuid4().hex[:16]
        self.admin = pymysql.connect(unix_socket=self.socket, user='root', password='', autocommit=True)
        self.addCleanup(self.admin.close)
        with self.admin.cursor() as cursor:
            cursor.execute(f'CREATE DATABASE `{self.database}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci')
            cursor.execute(f'USE `{self.database}`')
            for name, definition in MYSQL_SCHEMA.items():
                cursor.execute(build_create_table_sql(name, definition))
        self.addCleanup(self.drop_database)
        self.pool = SocketManager(self.socket, self.database)
        self.addCleanup(self.pool.close)
        self.pool.execute("INSERT INTO users(id,name,email,password,status) VALUES(1,'synthetic','test@example.invalid','not-a-real-password',1)")
        self.pool.execute("INSERT INTO roles(id,name,code) VALUES(1,'synthetic-admin','admin')")
        self.pool.execute('INSERT INTO user_roles(user_id,role_id) VALUES(1,1)')
        self.time = datetime(2026, 11, 15, 1, tzinfo=timezone.utc)
        self.owner = Principal(kind='user', user_id=1, session_family='synthetic-family', roles=('admin',))
        self.ledger = MySqlRunLedger(self.pool, clock=lambda: self.time)

    def drop_database(self):
        if not self.database.startswith('sunworld_agent_') or len(self.database) != 31:
            raise RuntimeError('Invalid disposable database name')
        with self.admin.cursor() as cursor:
            cursor.execute(f'DROP DATABASE `{self.database}`')

    def test_admin_content_upgrade(self):
        from mysql_admin_content import upgrade
        upgrade(self)

    def test_duplicate_profile_emails_do_not_grant_contact_ownership(self):
        from src.modules.identity.errors import IdentityDomainError
        from src.modules.identity.repository import MySqlIdentityRepository

        repo = MySqlIdentityRepository(self.pool)
        self.pool.execute("UPDATE users SET username='first_test' WHERE id=1")
        self.pool.execute("INSERT INTO users(id,username,name,email,password,status) "
                          "VALUES(2,'second_test','second','Test@example.invalid','synthetic',1)")
        email = "test@example.invalid"
        self.assertIsNone(repo.password_reset_version(email))
        for owner in (1, 2):
            with self.assertRaises(IdentityDomainError):
                repo.attach_verified_contact(owner, "email", email, "site_otp")
        with self.assertRaises(IdentityDomainError):
            repo.resolve_verified_contact("email", email, "synthetic")
        self.assertEqual([], self.pool.fetch_all("SELECT id FROM auth_verified_contacts"))
        self.assertEqual(2, len(self.pool.fetch_all("SELECT id FROM users WHERE LOWER(email)=%s", (email,))))
        with self.admin.cursor() as cursor:
            sql = ("INSERT INTO auth_verified_contacts "
                   "(id,user_id,kind,normalized_value,display_value,verification_source,verified_at) "
                   "VALUES (%s,%s,'email',%s,%s,'site_otp',NOW())")
            cursor.execute(sql, ("c1", 1, email, email))
            with self.assertRaises(pymysql.err.IntegrityError):
                cursor.execute(sql, ("c2", 2, email, email))

    def test_admin_moderation_race_and_archive(self):
        from mysql_admin_content import review_race
        review_race(self)

    def test_admin_publication_window(self):
        from mysql_admin_content import publication_window
        publication_window(self)

    def test_chat_outcome_upgrade_and_concurrent_processes(self):
        from mysql_chat_outcomes import upgrade_and_concurrent_writers
        upgrade_and_concurrent_writers(self)

    def test_chat_outcome_lost_commit_and_bounded_write_failure(self):
        from mysql_chat_outcomes import lost_commit_and_failed_write
        lost_commit_and_failed_write(self)

    def test_chat_outcome_pagination_rejects_a_delayed_older_commit(self):
        from mysql_chat_outcomes import delayed_commit
        delayed_commit(self)

    def test_chat_outcome_window_pagination_retention_and_late_writes(self):
        from mysql_chat_outcomes import rolling_window
        rolling_window(self)

    def test_chat_history_upgrade_search_windows_and_concurrent_changes(self):
        from src.database.mysql.schema_migration import apply_plan, build_plan
        from src.modules.ai.errors import AiDomainError
        from src.modules.ai.repositories import MySqlAiRepository
        from src.modules.ai.schemas import AiConversationChange, AiHistoryQuery, AiTextBlock

        self.pool.execute("ALTER TABLE ai_conversations DROP INDEX idx_ai_conversations_history, DROP COLUMN is_archived")
        for suffix in 'bca':
            self.pool.execute(
                "INSERT INTO ai_conversations (id, user_id, title, updated_at) VALUES (%s,1,%s,%s)",
                ("conv_" + suffix, "笔记 %_! " + suffix, "2026-10-01 10:10:10.123456"),
            )
        schema = {"ai_conversations": MYSQL_SCHEMA["ai_conversations"]}
        with pymysql.connect(unix_socket=self.socket, user='root', password='', database=self.database,
                             cursorclass=pymysql.cursors.DictCursor) as conn:
            actions, errors = build_plan(conn, self.database, schema)
            self.assertEqual(errors, [])
            self.assertEqual(len(actions), 2)
            apply_plan(conn, actions)
            self.assertEqual(build_plan(conn, self.database, schema), ([], []))

        async def scenario():
            repo = MySqlAiRepository(self.pool)
            await repo.create_conversation(1, "笔记 aa!")
            page = await repo.list_conversations(1, AiHistoryQuery(q="%_!", limit=2))
            self.assertEqual([item.id for item in page], ["conv_c", "conv_b"])
            rest = await repo.list_conversations(1, AiHistoryQuery(
                q="%_!", limit=2, cursor_time=page[-1].updated_at, cursor_id=page[-1].id))
            self.assertEqual([item.id for item in rest], ["conv_a"])
            for i in range(5):
                await repo.append_message(1, "conv_a", "user", [AiTextBlock(text=str(i))])
            latest = await repo.read_window(1, "conv_a", 2)
            self.assertEqual([m.sequence for m in latest.messages], [4, 5])
            earlier = await repo.read_window(1, "conv_a", 3, latest.next_before, latest.history_revision)
            self.assertEqual([m.sequence for m in earlier.messages], [1, 2, 3])
            self.assertIsNone(earlier.next_before)
            message_id = latest.messages[-1].id
            for value in ("like", "dislike", None, "like"):
                await repo.set_feedback(1, message_id, value)
                self.assertEqual((await repo.read_window(1, "conv_a", 1)).messages[-1].feedback, value)
                self.assertEqual((await repo.get_conversation(1, "conv_a")).messages[-1].feedback, value)
            edits = await asyncio.gather(*(
                repo.manage_conversation(1, "conv_a", 5, AiConversationChange(title=f"标题{i}", expected_revision=5))
                for i in range(6)
            ), return_exceptions=True)
            self.assertEqual(sum(isinstance(e, AiDomainError) and e.status_code == 409 for e in edits), 5)
            self.assertEqual(sum(getattr(e, "history_revision", None) == 6 for e in edits), 1)
            with self.assertRaises(AiDomainError):
                await repo.read_window(1, "conv_a", 3, latest.next_before, latest.history_revision)
            await repo.manage_conversation(1, "conv_a", 6, AiConversationChange(archived=True, expected_revision=6))
            archived = await repo.list_conversations(1, AiHistoryQuery(archived=True))
            self.assertEqual([item.id for item in archived], ["conv_a"])
            await repo.manage_conversation(1, "conv_a", 7, None)
            self.assertIsNone(await repo.get_feedback(1, message_id))
            self.assertEqual(await repo.list_conversations(1, AiHistoryQuery(archived=True)), [])
            with self.assertRaises(AiDomainError):
                await repo.get_conversation(1, "conv_a")

        asyncio.run(scenario())

    def test_chat_attachment_lifecycle(self):
        from src.modules.ai.repositories import MySqlAiRepository
        from test_ai_attachments import exercise_files

        asyncio.run(exercise_files(self, MySqlAiRepository(self.pool)))
        self.assertEqual(self.count('ai_message_attachments'), 0)

    def test_attachment_rollback_includes_first_conversation_and_turn_receipts(self):
        from src.database.mysql.unit_of_work import MySQLUnitOfWork
        from src.modules.ai.repositories import MySqlAiRepository
        from test_ai_service import configured_service, FakeRegistry
        from test_ai_attachments import catalog, upload, run
        execute = MySQLUnitOfWork.execute

        def fail_second(tx, sql, params=None):
            if "INSERT INTO ai_message_attachments" in sql and params[1] == 1:
                raise RuntimeError("second attachment unavailable")
            return execute(tx, sql, params)

        async def scenario():
            repo = MySqlAiRepository(self.pool)
            service = await configured_service(repo, FakeRegistry())
            await repo.create_provider_catalog_entry(catalog())
            payload = dict(client_turn_id="msg_" + "a" * 32, attachments=[upload(), upload("b.md")])
            with patch.object(MySQLUnitOfWork, "execute", fail_second):
                failed = await run(service, user=1, **payload)
            self.assertEqual(failed[-1].data["code"], "AI_STORAGE_UNAVAILABLE")
            for name in ("ai_conversations", "ai_messages", "ai_edit_receipts", "ai_message_attachments"):
                self.assertEqual(self.count(name), 0, name)
            retry = await run(service, user=1, **payload)
            self.assertEqual(retry[-1].type, "message.completed")
            self.assertEqual(self.count("ai_conversations"), 1)
            self.assertEqual(self.count("ai_message_attachments"), 2)
        asyncio.run(scenario())

    def test_attachment_legacy_upgrade_and_omitted_capabilities(self):
        from src.database.mysql.schema_migration import apply_plan, build_plan
        from src.modules.ai.repositories import MySqlAiRepository
        from src.modules.ai.schemas import AiProviderCatalogInput, AiProviderProfileInput
        from test_ai_attachments import catalog
        self.pool.execute("DROP TABLE ai_message_attachments")
        for name in ("ai_provider_profiles", "ai_provider_catalog"):
            self.pool.execute(f"ALTER TABLE {name} DROP COLUMN supports_images")
        with pymysql.connect(unix_socket=self.socket, user='root', password='', database=self.database,
                             cursorclass=pymysql.cursors.DictCursor, autocommit=True) as connection:
            schema = {key: MYSQL_SCHEMA[key] for key in ("ai_provider_profiles", "ai_provider_catalog", "ai_message_attachments")}
            plan, errors = build_plan(connection, self.database, schema)
            self.assertFalse(errors)
            self.assertEqual(len(plan), 3)
            apply_plan(connection, plan)
            self.assertEqual(build_plan(connection, self.database, schema), ([], []))

        async def scenario():
            repo = MySqlAiRepository(self.pool)
            item = catalog()
            await repo.create_provider_catalog_entry(item)
            older = AiProviderCatalogInput(**item.model_dump(exclude={"supports_images"}))
            self.assertTrue((await repo.update_provider_catalog_entry(item.id, older)).supports_images)
            self.assertFalse((await repo.update_provider_catalog_entry(item.id, catalog(vision=False))).supports_images)
            fields = dict(provider="custom", name="Private", model="vision", base_url="https://example.test/v1")
            profile = await repo.save_provider_profile(1, AiProviderProfileInput(**fields, supports_images=True), None, None)
            legacy = AiProviderProfileInput(id=profile.id, **fields)
            saved = await repo.save_provider_profile(1, legacy, None, None)
            self.assertTrue(saved.supports_images)
        asyncio.run(scenario())

    def test_long_chat_prompt_fetches_bounded_rows_for_send_and_early_edit(self):
        from src.database.mysql.unit_of_work import MySQLUnitOfWork
        from src.modules.ai.repositories import MySqlAiRepository
        from src.modules.ai.schemas import AiRunRequest
        from test_ai_service import configured_service, FakeRegistry

        self.pool.execute("INSERT INTO ai_conversations(id,user_id,title,history_revision) VALUES('conv_long',1,'long',1000)")
        with self.admin.cursor() as cursor:
            cursor.executemany(
                "INSERT INTO ai_messages(id,conversation_id,role,blocks,sequence) VALUES (%s,'conv_long',%s,%s,%s)",
                [(f"msg_{i}", "user" if i % 2 else "assistant", json.dumps([{"type":"text","text":str(i)}]), i)
                 for i in range(1, 1001)],
            )
        counts = []
        fetch = MySQLUnitOfWork.fetch_all

        def track(uow, sql, params=None):
            rows = fetch(uow, sql, params)
            if "FROM ai_messages m" in sql:
                counts.append(len(rows))
            return rows

        async def scenario():
            registry = FakeRegistry()
            service = await configured_service(MySqlAiRepository(self.pool), registry)
            for parent, end in ((None, 1001), ("msg_101", 101)):
                request = AiRunRequest(conversation_id="conv_long", parent_message_id=parent, message="next")
                with patch.object(MySQLUnitOfWork, "fetch_all", track):
                    events = [e async for e in service.stream_run(1, request)]
                self.assertEqual(events[-1].type, "message.completed")
                # One extra record for pairing, one for detecting an earlier page.
                self.assertEqual(counts, [42])
                counts.clear()
                self.assertEqual([m["content"] for m in registry.provider.messages[-40:]],
                                 [str(i) for i in range(end-39, end)] + ["next"])

        asyncio.run(scenario())

    def test_ai_uses_canonical_conversation_lock_and_rolls_back_failed_replacement(self):
        from src.modules.ai.repositories import MySqlAiRepository
        from src.modules.ai.router import ai_conversation_lease_name
        from src.modules.ai.schemas import AiRunRequest, AiTextBlock
        from test_ai_service import configured_service, FakeRegistry

        async def scenario():
            repo = MySqlAiRepository(self.pool)
            service = await configured_service(repo, FakeRegistry())
            chat = await repo.create_conversation(1, "test", conversation_id="conv_example")
            parent = await repo.append_message(1, chat.id, "user", [AiTextBlock(text="original")])
            await repo.append_message(1, chat.id, "assistant", [AiTextBlock(text="original answer")])
            await repo.append_message(1, chat.id, "user", [AiTextBlock(text="later")])
            await repo.set_feedback(1, parent.id, "like")
            baseline = (await repo.get_conversation(1, chat.id)).model_dump()
            for spelling in (chat.id, chat.id.upper(), "CONV_ÉXAMPLE"):
                request = AiRunRequest(conversation_id=spelling, message="followup")
                canonical = await service.resolve_run_conversation_id(1, request)
                self.assertEqual(ai_conversation_lease_name(canonical, 1, None), ai_conversation_lease_name(chat.id, 1, None))
            # Duplicate key on the replacement response occurs AFTER the question
            # and suffix writes; the old question, reply and suffix must survive.
            with self.assertRaises(pymysql.IntegrityError):
                await repo.complete_edit(1, parent.id, "changed", parent.id, [AiTextBlock(text="answer")])
            self.assertEqual((await repo.get_conversation(1, chat.id)).model_dump(), baseline)
            events = [e async for e in service.stream_run(1, AiRunRequest(
                conversation_id=chat.id.upper(), parent_message_id=parent.id.upper(), message="changed",
            ))]
            self.assertEqual(events[-1].type, "message.completed")
            stored = await repo.get_conversation(1, chat.id)
            self.assertEqual([m.blocks[0].text for m in stored.messages], ["changed", "hello world"])
            self.assertEqual(events[0].message_id, stored.messages[-1].id)

        asyncio.run(scenario())

    def test_ai_revision_and_replay_survive_upgrade_of_existing_history(self):
        from src.database.mysql.schema_migration import apply_plan, build_plan
        from src.modules.ai.repositories import MySqlAiRepository
        from test_ai_service import assert_concurrent_history_changes, assert_edit_receipts, assert_turn_retry_safety
        # Restore the old schema in the disposable DB and upgrade via the
        # actual additive migration. Existing rows must obtain revision zero.
        self.pool.execute("DROP TABLE ai_edit_receipts")
        self.pool.execute("ALTER TABLE ai_conversations DROP COLUMN history_revision")
        self.pool.execute("INSERT INTO ai_conversations(id,user_id,title) VALUES('legacy_chat',7,'old row')")
        tables = {key: MYSQL_SCHEMA[key] for key in ("ai_conversations", "ai_edit_receipts")}
        with self.pool._borrow() as (connection, _):
            plan, errors = build_plan(connection, self.database, tables)
            self.assertFalse(errors)
            self.assertEqual(len(plan), 2)
            apply_plan(connection, plan)
            self.assertEqual(build_plan(connection, self.database, tables), ([], []))
        repo = MySqlAiRepository(self.pool)
        self.assertEqual(asyncio.run(repo.history_revision(7, "legacy_chat")), 0)
        asyncio.run(assert_concurrent_history_changes(self, repo))
        asyncio.run(assert_edit_receipts(self, repo))
        asyncio.run(assert_turn_retry_safety(self, repo))

    def test_scoped_workflow_reads_candidate_chat_contract_before_stopping_the_live_api(self):
        import contextlib
        from copy import deepcopy
        import io
        import textwrap
        from src.database.mysql import schema_migration

        workflow = (ROOT / ".github/workflows/deploy.yml").read_text()
        start = workflow.index("<<'PYCHAT'")
        end = workflow.index("          PYCHAT", start)
        self.assertLess(end, workflow.index("sudo docker stop sun-world-api-identity-backup"))
        preflight = textwrap.dedent(workflow[workflow.index("\n", start) + 1:end])
        def check(contract):
            def connect(_config):
                connection = pymysql.connect(unix_socket=self.socket, user="root", database=self.database,
                                             cursorclass=pymysql.cursors.DictCursor)
                with connection.cursor() as cursor:
                    cursor.execute("SET SESSION TRANSACTION READ ONLY")
                return connection
            with patch.object(schema_migration, "load_api_config", return_value={"mysql": {"db": self.database}}), \
                 patch.object(schema_migration, "MYSQL_SCHEMA", contract), patch.object(schema_migration, "connect_mysql", connect), \
                 contextlib.redirect_stdout(io.StringIO()):
                exec(preflight, {})

        check(MYSQL_SCHEMA)
        self.pool.execute("ALTER TABLE ai_conversations DROP INDEX idx_ai_conversations_history")
        with self.assertRaisesRegex(SystemExit, "full migration"):
            check(MYSQL_SCHEMA)
        self.pool.execute("ALTER TABLE ai_conversations ADD INDEX idx_ai_conversations_history (user_id, is_deleted, is_archived, updated_at, id)")
        check(MYSQL_SCHEMA)
        self.pool.execute("ALTER TABLE ai_conversations DROP COLUMN history_revision")
        with self.assertRaisesRegex(SystemExit, "full migration"):
            check(MYSQL_SCHEMA)
        self.pool.execute("DROP TABLE ai_edit_receipts")
        old = deepcopy(MYSQL_SCHEMA)
        old.pop("ai_edit_receipts")
        old["ai_conversations"]["columns"] = [c for c in old["ai_conversations"]["columns"] if c["name"] != "history_revision"]
        check(old)
        revision = next(c for c in MYSQL_SCHEMA["ai_conversations"]["columns"] if c["name"] == "history_revision")
        self.pool.execute(schema_migration.build_add_column_sql("ai_conversations", revision))
        with self.assertRaisesRegex(SystemExit, "full migration"):
            check(MYSQL_SCHEMA)
        self.pool.execute(build_create_table_sql("ai_edit_receipts", MYSQL_SCHEMA["ai_edit_receipts"]))
        check(MYSQL_SCHEMA)

    def accept(self, key=None):
        return self.ledger.accept(self.owner, question='原始问题', idempotency_key=key or str(uuid4()),
                                  bundle_hash='a'*64, model_id='synthetic')

    def count(self, table):
        return self.pool.fetch_one(f'SELECT COUNT(*) AS n FROM {table}')['n']

    def test_actual_schema_and_socket_only_instance(self):
        self.assertEqual(self.pool.fetch_one('SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=DATABASE()')['n'], len(MYSQL_SCHEMA))
        self.assertEqual(self.pool.fetch_one('SELECT @@skip_networking AS n')['n'], 1)
        row = self.accept().run
        self.assertEqual(self.ledger.get_owned(self.owner, row['id'])['deadline'], row['deadline'])

    def test_concurrent_admission_and_claim_have_one_winner(self):
        key = str(uuid4())
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: self.accept(key), range(2)))
        self.assertEqual(sum(result.created for result in results), 1)
        self.assertEqual(self.count('ai_messages'), 1)
        run = results[0].run
        with ThreadPoolExecutor(max_workers=2) as pool:
            claims = list(pool.map(lambda _: self.ledger.claim(run['id'], execution_id=str(uuid4())), range(2)))
        self.assertEqual(sum(row is not None for row in claims), 1)

    def test_default_repeatable_read_and_opt_in_current_read_do_not_leak(self):
        # Use an independent non-pooled writer while the UOW retains one reader.
        def write_status(value):
            with self.admin.cursor() as cursor:
                cursor.execute('UPDATE users SET status=%s WHERE id=1', (value,))
        with self.pool.unit_of_work() as uow:
            self.assertEqual(uow.fetch_one('SELECT status FROM users WHERE id=1')['status'], 1)
            write_status(0)
            self.assertEqual(uow.fetch_one('SELECT status FROM users WHERE id=1')['status'], 1)
        write_status(1)
        with self.ledger.unit_of_work() as uow:
            self.assertEqual(uow.fetch_one('SELECT status FROM users WHERE id=1')['status'], 1)
            write_status(0)
            self.assertEqual(uow.fetch_one('SELECT status FROM users WHERE id=1')['status'], 0)
        write_status(1)
        # A subsequent ordinary transaction still has the original default.
        with self.pool.unit_of_work() as uow:
            self.assertEqual(uow.fetch_one('SELECT status FROM users WHERE id=1')['status'], 1)
            write_status(0)
            self.assertEqual(uow.fetch_one('SELECT status FROM users WHERE id=1')['status'], 1)

    def gateway(self, authorize=None, source_reader=None, allow=None, bind=None):
        def read(principal, arguments):
            content = '原始公开正文'
            return dict(article_id=1, title='原始标题', content=content, content_hash=digest({'article_id':1,'title':'原始标题','content':content}),
                        returned_bytes=len(content.encode()),content_bytes=len(content.encode()),truncated=False)
        async def model(_):
            return {'model':'synthetic','content':[],'stop_reason':'end_turn',
                    'usage': {'input_tokens': 10, 'output_tokens': 5}}
        gateway = RunGateway(self.ledger, registry=create_module_registry(),
            handlers={'blog.search_public':lambda *_: {'items':[]},'blog.read_public':read},
            enabled=lambda:True, authorize=authorize or (lambda *_:self.owner), allow=allow or (lambda *_:True),
            worker_credential='S'*43,bundle_hash='a'*64,model_id='synthetic',model_proxy=model,
            site_origin='https://example.test',source_reader=source_reader or (lambda uow,p,a:read(p,{'article_id':a})))
        accepted = self.accept().run
        if bind is not None: bind(accepted)
        row, tokens = gateway.claim(accepted['id'],execution_id=str(uuid4()))
        tool = RunCall(row['id'],row['execution_id'],1,'S'*43,tokens.tool)
        result = RunCall(row['id'],row['execution_id'],1,'S'*43,tokens.result)
        gateway.bind_root_turn(result,'root')
        return gateway,row,tool,result

    def finish(self,gateway,row,result,sources):
        return gateway.finish(result,root_session_id=row['root_session_id'],root_turn_id='root',answer='完成回答',source_ids=sources)

    def test_native_model_precharge_concurrency_and_observations(self):
        from src.modules.agent_runtime.gateway import RunCredentials
        with patch('src.modules.agent_runtime.gateway.RunCredentials', return_value=RunCredentials('T'*43, 'M'*43, 'R'*43)):
            gateway, row, _, _ = self.gateway()
        call = RunCall(row['id'], row['execution_id'], 1, 'S'*43, 'M'*43)
        async def scenario():
            return await asyncio.gather(*(gateway.model(call, {'messages': []}) for _ in range(8)), return_exceptions=True)
        results = asyncio.run(scenario())
        self.assertEqual(sum(isinstance(item, dict) for item in results), 4)
        self.assertEqual(sum(isinstance(item, LedgerError) for item in results), 4)
        observed = self.ledger.get_owned(self.owner, row['id'])
        self.assertEqual((observed['model_count'], observed['model_output_tokens_reserved'],
            observed['model_response_bytes_reserved'], observed['model_output_tokens_observed']), (4, 4096, 262144, 20))
        calls = self.pool.fetch_all('SELECT state,input_tokens,output_tokens FROM agent_model_calls WHERE run_id=%s', (row['id'],))
        self.assertEqual(len(calls), 4)
        self.assertTrue(all(item == {'state': 'observed', 'input_tokens': 10, 'output_tokens': 5} for item in calls))

    def counted_gateway(self, *, counting=None):
        from test_counted_model_budget import make_proxy
        from src.modules.ai.openai_responses import MODEL
        proxy, factory = make_proxy(tokens=16384, counting=counting)
        gateway = RunGateway(self.ledger, registry=create_module_registry(),
            handlers={'blog.search_public': lambda *_: {'items': []}, 'blog.read_public': lambda *_: None},
            enabled=lambda: True, authorize=lambda *_: self.owner, allow=lambda *_: True,
            worker_credential='S'*43, bundle_hash='a'*64, model_id=MODEL, model_proxy=proxy,
            site_origin='https://example.test', source_reader=lambda *_: None)
        accepted = self.ledger.accept(self.owner, question='计数预算合成问题', idempotency_key=str(uuid4()),
                                      bundle_hash='a'*64, model_id=MODEL).run
        row, credentials = gateway.claim(accepted['id'], execution_id=str(uuid4()))
        call = RunCall(row['id'], row['execution_id'], 1, 'S'*43, credentials.model)
        return gateway, row, call, factory

    def test_native_counted_preflights_only_charge_two_generation_permits(self):
        from test_counted_model_budget import count_reply, messages
        async def scenario():
            arrived, gate = [], asyncio.Event()
            async def counting(_):
                arrived.append(1)
                if len(arrived) == 4:
                    gate.set()
                await gate.wait()
                return count_reply(16384)
            gateway, row, call, factory = self.counted_gateway(counting=counting)
            async with asyncio.timeout(10):
                values = await asyncio.gather(*(gateway.model(call, messages()) for _ in range(4)), return_exceptions=True)
            self.assertEqual(sum(isinstance(value, dict) for value in values), 2)
            self.assertEqual(sum(isinstance(value, LedgerError) and value.code == 'AGENT_BUDGET_EXCEEDED' for value in values), 2)
            observed = self.ledger.get_owned(self.owner, row['id'])
            self.assertEqual((observed['model_count'], observed['model_input_tokens_reserved'], observed['model_input_tokens_observed']), (4, 32768, 32768))
            self.assertEqual((len(factory.count_requests), len(factory.generation_requests)), (4, 2))
        asyncio.run(scenario())

    def test_native_input_commit_ack_loss_never_dispatches_generation(self):
        from test_counted_model_budget import messages
        from src.modules.agent_runtime.model_budget import ModelJournal
        from src.database.mysql.unit_of_work import MySQLUnitOfWork
        gateway, row, call, factory = self.counted_gateway()
        original_reserve, original_commit = ModelJournal.reserve_input, MySQLUnitOfWork.commit
        stage, injected = threading.local(), []
        def reserve(journal, *args, **kwargs):
            value = original_reserve(journal, *args, **kwargs)
            stage.input = True
            return value
        def commit(uow):
            original_commit(uow)
            if getattr(stage, 'input', False) and not injected:
                stage.input = False
                injected.append(1)
                raise RuntimeError('synthetic input ACK loss')
        with patch.object(ModelJournal, 'reserve_input', reserve), patch.object(MySQLUnitOfWork, 'commit', commit):
            with self.assertRaises(LedgerError):
                asyncio.run(gateway.model(call, messages()))
        observed = self.ledger.get_owned(self.owner, row['id'])
        self.assertEqual((observed['model_count'], observed['model_input_tokens_reserved']), (1, 16384))
        self.assertEqual((len(factory.count_requests), len(factory.generation_requests)), (1, 0))
        attempt = self.pool.fetch_one('SELECT state,reserved_input_tokens FROM agent_model_calls WHERE run_id=%s', (row['id'],))
        self.assertEqual(attempt, {'state': 'unknown', 'reserved_input_tokens': 16384})

    def test_native_observation_commit_ack_loss_never_refunds_or_retries_provider(self):
        from src.modules.agent_runtime.gateway import RunCredentials
        from src.modules.agent_runtime.model_budget import ModelJournal
        from src.database.mysql.unit_of_work import MySQLUnitOfWork
        with patch('src.modules.agent_runtime.gateway.RunCredentials', return_value=RunCredentials('T'*43, 'M'*43, 'R'*43)):
            gateway, row, _, _ = self.gateway()
        call = RunCall(row['id'], row['execution_id'], 1, 'S'*43, 'M'*43)
        original_observe, original_commit = ModelJournal.observe, MySQLUnitOfWork.commit
        stage, injected, calls = threading.local(), [], []
        original_proxy = gateway.model_proxy
        async def proxy(body):
            calls.append(1)
            return await original_proxy(body)
        gateway.model_proxy = proxy
        def observe(journal, *args, **kwargs):
            result = original_observe(journal, *args, **kwargs)
            stage.observed = True
            return result
        def commit(uow):
            original_commit(uow)
            if getattr(stage, 'observed', False) and not injected:
                injected.append(1)
                raise RuntimeError('Synthetic post-commit observation ACK loss')
        with patch.object(ModelJournal, 'observe', observe), patch.object(MySQLUnitOfWork, 'commit', commit):
            with self.assertRaises(LedgerError):
                asyncio.run(gateway.model(call, {'messages': []}))
        observed = self.ledger.get_owned(self.owner, row['id'])
        self.assertEqual(len(calls), 1)
        self.assertEqual(len(injected), 1)
        self.assertEqual((observed['model_count'], observed['model_output_tokens_reserved'],
                          observed['model_output_tokens_observed'], observed['model_usage_unknown_count']), (1, 1024, 5, 0))
        self.assertEqual(self.pool.fetch_one('SELECT state FROM agent_model_calls WHERE run_id=%s', (row['id'],))['state'], 'observed')

    def test_mysql_receipt_completion_and_real_collation_isolation(self):
        from src.modules.ai.repositories import MySqlAiRepository
        from src.modules.ai.schemas import AiTextBlock
        from src.modules.ai.errors import AiDomainError
        gateway,row,tool,result=self.gateway()
        response=gateway.tool(tool,call_id='read',tool_id='blog.read_public',tool_version='1',arguments={'article_id':1})
        with self.assertRaises(LedgerError):self.finish(gateway,row,result,[response['source_id']])
        gateway.receipt(tool,call_id='read',result_hash=response['result_hash'])
        self.assertTrue(self.finish(gateway,row,result,[response['source_id']]))
        self.assertFalse(self.finish(gateway,row,result,[response['source_id']]))
        self.assertEqual(self.count('ai_messages'),2)
        alias=row['conversation_id'].replace('agent_','ágent_',1)
        self.assertEqual(self.pool.fetch_one('SELECT id FROM ai_conversations WHERE id=%s',(alias,))['id'],row['conversation_id'])
        repository=MySqlAiRepository(self.pool)
        with self.assertRaises(AiDomainError):repository._get_conversation(1,alias)
        with self.assertRaises(AiDomainError):repository._append_message(1,alias,'user',[AiTextBlock(text='invalid')])
        self.assertEqual(self.count('ai_messages'),2)

    def test_mysql_cancel_completion_race_leaves_one_terminal(self):
        gateway,row,tool,result=self.gateway()
        def finish():
            try:return self.finish(gateway,row,result,[])
            except LedgerError:return False
        with ThreadPoolExecutor(max_workers=2) as pool:
            completed=pool.submit(finish)
            cancelled=pool.submit(self.ledger.cancel,self.owner,row['id'])
            completed.result();cancelled.result()
        state=self.ledger.get_owned(self.owner,row['id'])['status']
        self.assertIn(state,{'completed','cancelled'})
        self.assertEqual(self.count('ai_messages'),2 if state=='completed' else 1)

    def test_mysql_root_request_binding_and_internal_terminal_revoke(self):
        gateway, row, tool, result = self.gateway()
        gateway.bind_root_turn(result, 'root', root_request_id='request-native')
        with self.assertRaises(LedgerError):
            gateway.bind_root_turn(result, 'root', root_request_id='replaced')
        with self.assertRaises(LedgerError):
            gateway.finish(result, root_session_id=row['root_session_id'], root_turn_id='root',
                root_request_id='wrong', answer='回答', source_ids=[])
        self.assertEqual(self.count('ai_messages'), 1)
        self.assertEqual(self.ledger.end_execution(row['id'], execution_id=row['execution_id'],
            generation=1, status='interrupted'), 'interrupted')
        self.assertEqual(self.ledger.end_execution(row['id'], execution_id=row['execution_id'],
            generation=1, status='failed'), 'interrupted')
        with self.assertRaises(LedgerError):
            gateway.heartbeat(result)

    def test_mysql_dispatch_unknown_start_is_not_replayed_and_revokes_before_cancel(self):
        from src.modules.agent_runtime.dispatcher import RunDispatcher
        gateway, _row, _tool, _result = self.gateway()
        target = self.accept().run
        events = []
        ledger, owner = self.ledger, self.owner
        class Worker:
            async def start(inner, payload):
                row = ledger.get_owned(owner, target['id'])
                events.append(('start', row['status']))
                self.assertEqual(row['execution_id'], payload['execution_id'])
                self.assertIsNotNone(row['result_credential_hash'])
                raise OSError('synthetic lost dispatch acknowledgement')
            async def inspect(inner, binding):
                events.append(('inspect', binding['execution_id']))
                raise OSError('synthetic unknown execution')
            async def cancel(inner, binding):
                events.append(('cancel', ledger.get_owned(owner, target['id'])['status']))
                return {**binding, 'status': 'cancelled'}
        async def exercise():
            dispatcher = RunDispatcher(gateway, Worker(), worker_credential='S'*43)
            try:
                state = await dispatcher.dispatch(target['id'], question='原始问题')
                self.assertEqual(state['status'], 'interrupted')
                self.assertIsNone(await dispatcher.dispatch(target['id'], question='原始问题'))
            finally:
                await dispatcher.aclose()
        asyncio.run(exercise())
        self.assertEqual([event[0] for event in events], ['start', 'inspect', 'cancel'])
        self.assertEqual(events[0][1], 'running')
        self.assertEqual(events[2][1], 'interrupted')

    def test_mysql_failed_run_update_rolls_back_message_insert(self):
        from src.database.mysql.unit_of_work import MySQLUnitOfWork
        gateway,row,tool,result=self.gateway()
        original=MySQLUnitOfWork.execute
        def failed(uow,sql,params=None):
            if sql.startswith("UPDATE agent_runs SET status='completed'"):raise RuntimeError('synthetic failure')
            return original(uow,sql,params)
        with patch.object(MySQLUnitOfWork,'execute',failed),self.assertRaises(RuntimeError):
            self.finish(gateway,row,result,[])
        self.assertEqual(self.count('ai_messages'),1)
        self.assertEqual(self.ledger.get_owned(self.owner,row['id'])['status'],'running')

    def test_mysql_live_authorization_reuses_uow_after_committed_role_change(self):
        from src.controller.user_manage import UserManager
        user=UserManager(self.pool)
        with self.ledger.unit_of_work() as uow:
            self.assertEqual(user.get_auth_context(1,uow=uow)['roles'],[{'code':'admin'}])
            with self.admin.cursor() as cursor:cursor.execute('DELETE FROM user_roles WHERE user_id=1')
            self.assertEqual(user.get_auth_context(1,uow=uow)['roles'],[])

    def test_mysql_small_pool_waiter_does_not_block_auth_or_source_revalidation(self):
        entered,waiter_started,release=threading.Event(),threading.Event(),threading.Event()
        active=[False]
        def authorize(uow,row):
            account=uow.fetch_one('SELECT id,status FROM users WHERE id=%s',(row['user_id'],))
            return self.owner if account['status']==1 else None
        def source(uow,principal,article_id):
            # Pause inside the final transaction, not the finish preflight.
            if active[0] and not entered.is_set():
                entered.set()
                if not release.wait(5):raise AssertionError('waiter not scheduled')
            uow.fetch_one('SELECT id FROM users WHERE id=1')
            content='原始公开正文'
            return dict(article_id=1,title='原始标题',content=content,content_hash=digest({'article_id':1,'title':'原始标题','content':content}),
                        content_bytes=len(content.encode()),returned_bytes=len(content.encode()),truncated=False)
        gateway,row,tool,result=self.gateway(authorize,source)
        response=gateway.tool(tool,call_id='read',tool_id='blog.read_public',tool_version='1',arguments={'article_id':1})
        gateway.receipt(tool,call_id='read',result_hash=response['result_hash'])
        active[0]=True
        waiting_thread = []
        def waiter():
            with self.ledger.unit_of_work() as uow:
                waiting_thread.append(uow.connection.thread_id())
                waiter_started.set()
                return uow.fetch_one('SELECT id FROM agent_runs WHERE id=%s FOR UPDATE',(row['id'],))
        with ThreadPoolExecutor(max_workers=2) as pool:
            first=pool.submit(self.finish,gateway,row,result,[response['source_id']])
            self.assertTrue(entered.wait(5))
            second=pool.submit(waiter)
            self.assertTrue(waiter_started.wait(5))
            try:
                deadline = time.monotonic()+2
                while True:
                    with self.admin.cursor() as cursor:
                        cursor.execute("SELECT COUNT(*) FROM information_schema.INNODB_TRX WHERE trx_mysql_thread_id=%s AND trx_state='LOCK WAIT'",(waiting_thread[0],))
                        blocked = cursor.fetchone()[0]
                    if blocked:break
                    if time.monotonic()>=deadline:self.fail('waiter never entered actual InnoDB lock wait')
                    time.sleep(.02)
            finally:
                release.set()
            self.assertTrue(first.result(timeout=8))
            self.assertEqual(second.result(timeout=8)['id'],row['id'])

    def real_session(self):
        from src.controller.auth_manager import AuthManager
        from src.controller.user_manage import UserManager
        from src.core.auth.session import SessionAuthenticator
        from src.modules.agent_runtime.session_authorizer import RunSessionAuthorizer, RunAllowlistPolicy
        from test_auth_manager import StatefulRedis
        auth=AuthManager(UserManager(self.pool),StatefulRedis(),secret_key='synthetic-mysql-session-key-only')
        tokens=auth.create_tokens_for_user('1',str(uuid4()))
        self.owner=SessionAuthenticator(auth).authenticate(tokens.access_token)
        authorizer=RunSessionAuthorizer(auth)
        self.addCleanup(authorizer.close)
        return auth,tokens,authorizer,RunAllowlistPolicy([1])

    def test_mysql_real_session_refresh_then_role_revocation_is_seen(self):
        auth,tokens,authorizer,policy=self.real_session()
        gateway,row,tool,result=self.gateway(authorizer,allow=policy,
            bind=lambda accepted:authorizer.bind(accepted,tokens.access_token))
        fresh=auth.refresh_access_token(tokens.refresh_token)
        self.assertIsNotNone(fresh)
        response=gateway.tool(tool,call_id='read',tool_id='blog.read_public',tool_version='1',arguments={'article_id':1})
        self.assertIsNotNone(response['source_id'])
        with self.admin.cursor() as cursor:cursor.execute('DELETE FROM user_roles WHERE user_id=1')
        with self.assertRaises(LedgerError):
            gateway.tool(tool,call_id='blocked',tool_id='blog.read_public',tool_version='1',arguments={'article_id':1})
        self.assertEqual(self.ledger.get_owned(self.owner,row['id'])['tool_count'],1)

    def test_mysql_account_disable_during_final_source_read_rolls_back_answer(self):
        auth,tokens,authorizer,policy=self.real_session()
        gateway,row,tool,result=self.gateway(authorizer,allow=policy,
            bind=lambda accepted:authorizer.bind(accepted,tokens.access_token))
        response=gateway.tool(tool,call_id='read',tool_id='blog.read_public',tool_version='1',arguments={'article_id':1})
        gateway.receipt(tool,call_id='read',result_hash=response['result_hash'])
        original=gateway.source_reader
        def disabling(uow,principal,article_id):
            current=original(uow,principal,article_id)
            with self.admin.cursor() as cursor:cursor.execute('UPDATE users SET status=0 WHERE id=1')
            return current
        gateway.source_reader=disabling
        with self.assertRaises(LedgerError):self.finish(gateway,row,result,[response['source_id']])
        self.assertEqual(self.count('ai_messages'),1)
        self.assertEqual(self.ledger.get_owned(self.owner,row['id'])['status'],'running')

    def test_mysql_restart_loses_binding_and_reconciles_expired_run_without_replay(self):
        from src.core.auth import AuthorizationDenied
        from src.modules.agent_runtime.session_authorizer import RunSessionAuthorizer
        auth,tokens,authorizer,policy=self.real_session()
        gateway,row,tool,result=self.gateway(authorizer,allow=policy,
            bind=lambda accepted:authorizer.bind(accepted,tokens.access_token))
        restarted=RunSessionAuthorizer(auth)
        self.addCleanup(restarted.close)
        with self.ledger.unit_of_work() as uow,self.assertRaises(AuthorizationDenied):restarted(uow,row)
        self.time+=timedelta(seconds=46)
        self.assertEqual(self.ledger.reconcile(),[row['id']])
        self.assertEqual(self.ledger.get_owned(self.owner,row['id'])['status'],'interrupted')
        self.assertIsNone(self.ledger.claim(row['id'],execution_id=str(uuid4())))

    def test_empty_or_prequery_failed_rc_uow_does_not_leak_next_isolation(self):
        single=SocketManager(self.socket,self.database,pool_size=1)
        self.addCleanup(single.close)
        ledger=MySqlRunLedger(single,clock=lambda:self.time)
        for failed in (False,True):
            with self.subTest(prequery_error=failed):
                with self.admin.cursor() as cursor:cursor.execute('UPDATE users SET status=1 WHERE id=1')
                if failed:
                    with self.assertRaises(LedgerError):ledger.get_owned(self.owner,'not-a-uuid')
                else:
                    with ledger.unit_of_work():pass
                # One connection forces the very same physical session to be
                # reused, so another idle pooled connection cannot hide a leak.
                with single.unit_of_work() as uow:
                    self.assertEqual(uow.fetch_one('SELECT status FROM users WHERE id=1')['status'],1)
                    with self.admin.cursor() as cursor:cursor.execute('UPDATE users SET status=0 WHERE id=1')
                    self.assertEqual(uow.fetch_one('SELECT status FROM users WHERE id=1')['status'],1)

    def test_real_public_source_facade_reuses_current_connection(self):
        from src.modules.blog.public import create_public_tools
        self.pool.execute("INSERT INTO blog(id,title,author) VALUES(%s,%s,%s)",(1,'原始标题','synthetic'))
        class Content:
            def find_one(self,collection,query):
                return {'blogId':1,'content':'原始公开正文'} if query.get('blogId')==1 else None
        def source(uow,principal,article_id):
            # An actual module facade, real MySQL metadata/tags and synthetic
            # Mongo content. Any accidental second pool borrow fails the test.
            with patch.object(self.pool,'_borrow',side_effect=AssertionError('nested pool borrow')):
                return create_public_tools(uow,Content()).read_public(principal,{'article_id':article_id})
        gateway,row,tool,result=self.gateway(source_reader=source)
        response=gateway.tool(tool,call_id='read',tool_id='blog.read_public',tool_version='1',arguments={'article_id':1})
        gateway.receipt(tool,call_id='read',result_hash=response['result_hash'])
        self.assertTrue(self.finish(gateway,row,result,[response['source_id']]))
        self.assertEqual(self.count('ai_messages'),2)

    def test_blog_archive_and_schedule_upgrade_preserves_rows_and_builds_indexes(self):
        from src.database.mysql.schema_migration import apply_plan, build_plan, fetch_existing_indexes

        # Exercise the additive migration on populated legacy copies. No columns
        # or indexes need to be removed from the current fixture.
        schema = {"legacy_blog": MYSQL_SCHEMA["blog"], "legacy_drafts": MYSQL_SCHEMA["blog_drafts"]}
        added = {
            "archived_at", "scheduled_at", "scheduled_revision", "next_attempt_at",
            "schedule_attempts", "schedule_error",
        }
        indexes = {
            "legacy_blog": ("idx_blog_archived", ["is_deleted", "archived_at", "id"]),
            "legacy_drafts": ("idx_blog_drafts_due", ["next_attempt_at", "owner_id", "draft_id"]),
        }
        for table, definition in schema.items():
            legacy = {
                **definition,
                "columns": [col for col in definition["columns"] if col["name"] not in added],
                "indexes": [key for key in definition["indexes"] if indexes[table][0] not in key],
            }
            self.pool.execute(build_create_table_sql(table, legacy))
        self.pool.execute(
            "INSERT INTO legacy_blog(id,title,revision,is_deleted) VALUES (1,'公开',3,0),(2,'旧删除',4,1)"
        )
        document = json.dumps({"title": "旧草稿", "content": "保留正文"})
        self.pool.execute(
            "INSERT INTO legacy_drafts(owner_id,draft_id,revision,published_revision,document) "
            "VALUES (1,%s,5,2,%s)", (str(uuid4()), document),
        )
        with self.pool._create_connection() as conn:
            actions, errors = build_plan(conn, self.database, schema)
            self.assertEqual(errors, [])
            self.assertEqual(len(actions), len(added) + len(indexes))
            apply_plan(conn, actions)
            self.assertEqual(build_plan(conn, self.database, schema), ([], []))
            for table, (name, columns) in indexes.items():
                actual = fetch_existing_indexes(conn, self.database, table)
                self.assertEqual(actual[name], {"unique": False, "columns": [(col, None) for col in columns]})

        rows = self.pool.fetch_all("SELECT revision,is_deleted,archived_at FROM legacy_blog ORDER BY id")
        self.assertEqual([(row["revision"], row["is_deleted"], row["archived_at"]) for row in rows],
                         [(3, 0, None), (4, 1, None)])
        draft = self.pool.fetch_one("SELECT * FROM legacy_drafts")
        self.assertEqual((draft["revision"], draft["published_revision"], draft["document"]), (5, 2, document))
        self.assertEqual(draft["schedule_attempts"], 0)
        for column in ("scheduled_at", "scheduled_revision", "next_attempt_at", "schedule_error"):
            self.assertIsNone(draft[column])

    def blog_fixture(self):
        from src.controller.blog_manage import BlogManager
        from src.controller.user_manage import UserManager
        from src.modules.blog.drafts import BlogDrafts
        from src.modules.blog.scheduling import ScheduledPublisher

        self.pool.execute("INSERT INTO category(id,name) VALUES(1,'随笔')")
        self.pool.execute("INSERT INTO tag(id,name) VALUES(1,'示例')")
        # Only the document collection is synthetic. SQL, grants, transactions
        # and locks use the socket-only server provisioned for this test.
        self.blog = BlogManager(self.pool, Bodies())
        self.drafts = BlogDrafts(self.blog, 1)
        self.due = (datetime.now(timezone.utc) + timedelta(hours=2)).replace(microsecond=123456)
        self.clock = self.due
        self.publisher = ScheduledPublisher(self.blog, UserManager(self.pool), clock=lambda: self.clock)

    def schedule_article(self, title, *, when=None, blog_id=None):
        from src.type.blog_type import DraftDocument, DraftSave, DraftSchedule

        key = str(uuid4())
        document = DraftDocument(title=title, author="作者", abstract="", content=title, category=1, tag=[1])
        self.drafts.save(key, DraftSave(expected_revision=0, blog_id=blog_id,
                                        base_revision=0 if blog_id else None, document=document))
        pending = self.drafts.schedule(key, DraftSchedule(expected_revision=1, scheduled_at=when or self.due))
        self.assertEqual(pending.revision, 2)
        self.assertEqual(pending.scheduled_at, when or self.due)
        self.assertEqual(pending.next_attempt_at, pending.scheduled_at)
        return key

    def blog_media_fixture(self):
        from PIL import Image

        self.blog_fixture()
        directory = TemporaryDirectory(dir=Path(self.socket).parent)
        self.addCleanup(directory.cleanup)
        self.blog.images.root = Path(directory.name)
        with BytesIO() as output:
            Image.new("RGB", (2, 3), "green").save(output, "PNG")
            self.png = output.getvalue()
        return self.blog.images

    def upload_picture(self, owner=1, name="树林.png"):
        from fastapi import UploadFile

        upload = UploadFile(file=BytesIO(self.png), filename=name)
        return asyncio.run(self.blog.images.upload(owner, upload))

    def test_blog_media_concurrent_uploads_deduplicate_per_owner_only(self):
        from src.modules.blog.media import ArticleImageError

        images = self.blog_media_fixture()
        self.pool.execute("INSERT INTO users(id,name,email,password,status) "
                          "VALUES(2,'another','another@example.invalid','not-a-real-password',1)")
        start = threading.Barrier(2)
        register = images._register

        def concurrent_registration(*args):
            start.wait(5)
            return register(*args)

        with patch.object(images, "_register", concurrent_registration), ThreadPoolExecutor(max_workers=2) as workers:
            uploads = [workers.submit(self.upload_picture, 1, name) for name in ("甲.png", "乙.png")]
            first, second = [future.result(timeout=8) for future in uploads]

        self.assertEqual(first, second)
        self.assertIn(first.filename, ("甲.png", "乙.png"))
        self.assertEqual(images.library(1, 0, 12), [first])
        self.assertFalse(first.published or first.in_use)
        self.assertEqual(first.created_at.utcoffset(), timedelta(0))
        path, mime = images.preview(1, first.media_id)
        self.assertEqual((path.read_bytes(), mime), (self.png, "image/png"))
        self.assertEqual(list(images.root.iterdir()), [path])
        self.assertIsNone(images.preview(2, first.media_id))
        self.assertEqual(images.library(2, 0, 12), [])
        self.assertFalse(images.delete_unused(2, first.media_id))
        with self.assertRaises(ArticleImageError):
            self.blog.add_blog(article(f"![树林](/blog-media/{first.media_id})", 1), owner_id=2)
        self.assertEqual(self.count("blog"), 0)
        other = self.upload_picture(2)
        self.assertNotEqual(first.media_id, other.media_id)
        self.assertIsNone(images.preview(1, other.media_id))
        self.assertEqual(images.library(2, 0, 12), [other])
        self.assertEqual(self.count("blog_media"), 2)
        self.assertTrue(images.delete_unused(2, other.media_id))
        self.assertEqual(list(images.root.iterdir()), [path])

    def assert_media_writer_serialized(self, first, contender):
        from src.database.mysql.unit_of_work import MySQLUnitOfWork
        from src.modules.blog.media import ArticleImageError

        # Pause only the first commit. Observe an actual InnoDB lock wait on
        # this disposable server before releasing it, in either writer order.
        ready, release = threading.Event(), threading.Event()
        commit = MySQLUnitOfWork.commit

        def pause_commit(tx):
            if not ready.is_set():
                ready.set()
                if not release.wait(6):
                    raise TimeoutError("Waiting for competing image writer")
            commit(tx)

        with patch.object(MySQLUnitOfWork, "commit", pause_commit), ThreadPoolExecutor(max_workers=2) as workers:
            winner = workers.submit(first)
            try:
                self.assertTrue(ready.wait(5))
                blocked = workers.submit(contender)
                deadline = time.monotonic() + 2
                while True:
                    # Space samples so InnoDB can refresh the transaction
                    # snapshot, including between the two writer orders.
                    time.sleep(0.15)
                    if blocked.done():
                        blocked.result()
                        self.fail("Competing image writer bypassed the row lock")
                    with self.admin.cursor() as cursor:
                        cursor.execute("SELECT 1 FROM information_schema.innodb_trx WHERE trx_state='LOCK WAIT'")
                        if cursor.fetchone():
                            break
                    self.assertLess(time.monotonic(), deadline, "Expected a competing image row lock")
            finally:
                release.set()
            self.assertTrue(winner.result(timeout=5))
            with self.assertRaises(ArticleImageError):
                blocked.result(timeout=5)

    def test_blog_media_draft_and_delete_recheck_after_waiting_for_each_other(self):
        from src.type.blog_type import DraftDocument, DraftSave

        images = self.blog_media_fixture()
        media_id = self.upload_picture().media_id
        key = str(uuid4())
        content = f"![树](/blog-media/{media_id})\n![同一张](/blog-media/{media_id})"

        def save(revision, body):
            document = DraftDocument(title="树林", author="作者", abstract="", content=body, category=1, tag=[1])
            return self.drafts.save(key, DraftSave(expected_revision=revision, blog_id=None,
                                                   base_revision=None, document=document))

        def delete():
            return images.delete_unused(1, media_id)

        self.assert_media_writer_serialized(lambda: save(0, content), delete)
        self.assertEqual(self.count("blog_draft_media"), 1)
        photo, = images.library(1, 0, 12)
        self.assertEqual((photo.in_use, photo.published), (True, False))
        self.assertEqual(self.drafts.get(key).document.content, content)
        save(1, "移除插图")
        self.assertFalse(images.library(1, 0, 12)[0].in_use)
        self.assert_media_writer_serialized(delete, lambda: save(2, content))
        saved = self.drafts.get(key)
        self.assertEqual((saved.revision, saved.document.content), (2, "移除插图"))
        self.assertEqual(self.count("blog_draft_media"), 0)
        self.assertEqual(images.library(1, 0, 12), [])
        self.assertEqual(list(images.root.iterdir()), [])

    def test_blog_media_publication_archive_and_historical_references(self):
        from src.modules.blog.media import ArticleImageError

        images = self.blog_media_fixture()
        media_id = self.upload_picture().media_id
        content = f"![树林](/blog-media/{media_id})"
        blog_id = self.blog.add_blog(article(content, 1), owner_id=1)
        preview = images.preview(1, media_id)
        self.assertIsNotNone(preview)

        def check_visibility(published):
            photo, = images.library(1, 0, 12)
            self.assertEqual((photo.in_use, photo.published), (True, published))
            self.assertEqual(images.public_image(blog_id, media_id, self.blog.contentDB),
                             preview if published else None)
            with self.assertRaises(ArticleImageError):
                images.delete_unused(1, media_id)

        check_visibility(True)
        self.assertIsNone(images.public_image(blog_id + 1, media_id, self.blog.contentDB))
        self.assertTrue(self.blog.change_visibility(blog_id, True, 0))
        check_visibility(False)
        self.assertTrue(self.blog.change_visibility(blog_id, False, 1))
        check_visibility(True)
        self.assertTrue(self.blog.update_blog(blog_id, article("不再展示图片", 1), owner_id=1))
        check_visibility(False)
        self.assertEqual(self.count("blog_draft_media"), 0)
        history = self.drafts.read_revision(blog_id, 2)
        self.assertEqual(history.document.content, content)
        self.assertTrue(self.blog.update_blog(blog_id, article(history.document.content, 1), owner_id=1))
        check_visibility(True)
        self.assertEqual(self.count("blog_body_media"), 1)

    def test_blog_media_schedule_rechecks_checksum_and_reuses_repaired_image(self):
        from src.type.blog_type import DraftSchedule

        images = self.blog_media_fixture()
        media_id = self.upload_picture().media_id
        content = f"![树林](/blog-media/{media_id})"
        key = self.schedule_article(content)
        path, _ = images.preview(1, media_id)
        path.write_bytes(bytes(len(self.png)))
        self.assertTrue(self.publisher.run_once())
        failed = self.drafts.get(key)
        self.assertEqual((failed.schedule_error, failed.published_revision, failed.blog_id), ("invalid", 0, None))
        self.assertEqual(self.count("blog"), 0)
        self.assertEqual(self.count("blog_body_media"), 0)
        self.assertEqual(self.count("blog_draft_media"), 1)
        repaired = self.upload_picture()
        self.assertEqual((repaired.media_id, repaired.in_use, repaired.published), (media_id, True, False))
        self.assertEqual(path.read_bytes(), self.png)
        self.drafts.schedule(key, DraftSchedule(expected_revision=failed.revision, scheduled_at=self.due))
        self.assertTrue(self.publisher.run_once())
        self.assertFalse(self.publisher.run_once())
        receipt = self.drafts.get(key)
        self.assertEqual((receipt.published_revision, receipt.schedule_error), (3, None))
        self.assertEqual(self.blog.get_blog(receipt.blog_id).content, content)
        self.assertEqual(images.public_image(receipt.blog_id, media_id, self.blog.contentDB), (path, "image/png"))
        self.assertEqual(self.count("blog_body_media"), 1)
        self.assertTrue(images.library(1, 0, 12)[0].published)

    def test_blog_concurrent_archive_restore_and_permanent_removal(self):
        from src.controller.blog_manage import BlogConflict
        from src.modules.blog.repository import list_archived

        self.blog_fixture()
        blog_id = self.blog.add_blog(article("归档示例", 1))
        self.pool.execute("INSERT INTO blog(title,is_deleted) VALUES('旧删除',1)")
        start = threading.Barrier(2)

        def archive():
            start.wait(5)
            try:
                return self.blog.change_visibility(blog_id, True, 0)
            except BlogConflict:
                return "conflict"

        with ThreadPoolExecutor(max_workers=2) as workers:
            outcomes = [workers.submit(archive) for _ in range(2)]
            self.assertCountEqual([future.result(timeout=8) for future in outcomes], [True, "conflict"])

        self.assertIsNone(self.blog.get_blog(blog_id))
        self.assertEqual(self.blog.get_blog_by_page(1, 10)["total"], 0)
        archived = list_archived(self.pool, 1, 10, None, "archived_at", "desc")
        self.assertEqual(archived["total"], 1)
        row, = archived["list"]
        self.assertEqual((row.id, row.revision, row.tag), (blog_id, 1, [1]))
        self.assertEqual(row.archived_at.utcoffset(), timedelta(0))
        with self.assertRaises(BlogConflict):
            self.blog.change_visibility(blog_id, False, 0)
        self.assertTrue(self.blog.change_visibility(blog_id, False, 1))
        restored = self.blog.get_blog(blog_id)
        self.assertEqual((restored.revision, restored.content, restored.tag), (2, "归档示例", [1]))
        self.assertTrue(self.blog.change_visibility(blog_id, True, 2))
        self.assertTrue(self.blog.delete_blog(blog_id, 3))
        self.assertFalse(self.blog.change_visibility(blog_id, False, 4))
        self.assertEqual(list_archived(self.pool, 1, 10, None, "archived_at", "desc")["total"], 0)

    def test_blog_schedule_workers_skip_locked_draft_and_publish_each_once(self):
        self.blog_fixture()
        first = self.schedule_article("首篇", when=self.due.astimezone(timezone(timedelta(hours=8))))
        second = self.schedule_article("次篇", when=self.due + timedelta(microseconds=1))
        self.clock = self.due - timedelta(microseconds=1)
        self.assertFalse(self.publisher.run_once())
        self.clock = self.due + timedelta(microseconds=1)
        entered, release = threading.Event(), threading.Event()
        store = self.blog._stage_body

        def slow_first(content):
            if content == "首篇":
                entered.set()
                if not release.wait(8):
                    raise TimeoutError("Timed out waiting for second publisher")
            return store(content)

        with patch.object(self.blog, "_stage_body", slow_first), ThreadPoolExecutor(max_workers=2) as workers:
            publishing = workers.submit(self.publisher.run_once)
            try:
                self.assertTrue(entered.wait(5))
                self.assertTrue(workers.submit(self.publisher.run_once).result(timeout=5))
                self.assertEqual(self.drafts.get(second).published_revision, 2)
                self.assertFalse(self.publisher.run_once())
                self.assertEqual(self.count("blog"), 1)
            finally:
                release.set()
            self.assertTrue(publishing.result(timeout=5))

        self.assertFalse(self.publisher.run_once())
        for key, content in ((first, "首篇"), (second, "次篇")):
            receipt = self.drafts.get(key)
            self.assertEqual((receipt.publication_state, receipt.published_revision), ("current", 2))
            self.assertIsNone(receipt.scheduled_at)
            self.assertIsNone(receipt.next_attempt_at)
            self.assertEqual(self.blog.get_blog(receipt.blog_id).content, content)
            self.assertEqual(self.drafts.publish(key, 2).blog_id, receipt.blog_id)
        self.assertEqual(self.count("blog"), 2)
        self.assertEqual(self.count("blog_tag"), 2)

    def test_blog_schedule_cannot_republish_an_archived_article(self):
        from src.controller.blog_manage import BlogConflict
        from src.type.blog_type import DraftSchedule

        self.blog_fixture()
        blog_id = self.blog.add_blog(article("原正文", 1))
        key = self.schedule_article("定时修改", blog_id=blog_id)
        self.assertTrue(self.blog.change_visibility(blog_id, True, 0))
        self.assertTrue(self.publisher.run_once())
        self.assertFalse(self.publisher.run_once())
        saved = self.drafts.get(key)
        self.assertEqual((saved.schedule_error, saved.publication_state, saved.published_revision),
                         ("unavailable", "archived", 0))
        self.assertEqual(saved.document.content, "定时修改")
        self.assertIsNone(self.blog.get_blog(blog_id))
        self.assertTrue(self.blog.change_visibility(blog_id, False, 1))
        self.assertEqual(self.blog.get_blog(blog_id).content, "原正文")
        self.assertEqual(self.drafts.get(key).publication_state, "changed")
        with self.assertRaises(BlogConflict):
            self.drafts.schedule(key, DraftSchedule(expected_revision=2, scheduled_at=self.due))

    def test_blog_schedule_rechecks_role_after_storage_before_committing(self):
        self.blog_fixture()
        key = self.schedule_article("授权变化")
        stored, resume = threading.Event(), threading.Event()
        store = self.blog._stage_body

        def delayed_storage(content):
            result = store(content)
            stored.set()
            if not resume.wait(8):
                raise TimeoutError("Waiting for role change")
            return result

        with patch.object(self.blog, "_stage_body", delayed_storage), ThreadPoolExecutor(max_workers=1) as workers:
            pending = workers.submit(self.publisher.run_once)
            try:
                self.assertTrue(stored.wait(5))
                self.pool.execute("UPDATE roles SET code='reader' WHERE id=1")
            finally:
                resume.set()
            self.assertTrue(pending.result(timeout=5))

        draft = self.drafts.get(key)
        self.assertEqual((draft.schedule_error, draft.schedule_attempts, draft.published_revision),
                         ("permission", 1, 0))
        self.assertIsNone(draft.blog_id)
        self.assertIsNone(draft.scheduled_at)
        self.assertFalse(self.publisher.run_once())
        self.assertEqual(self.count("blog"), 0)
        self.assertEqual(self.count("blog_tag"), 0)

    def test_blog_schedule_update_retries_storage_without_duplicate_history(self):

        self.blog_fixture()
        blog_id = self.blog.add_blog(article("原文", 1))
        key = self.schedule_article("新文", blog_id=blog_id)
        with patch.object(self.blog, "_stage_body", side_effect=OSError("offline")):
            self.assertTrue(self.publisher.run_once())
        failed = self.drafts.get(key)
        self.assertEqual((failed.schedule_error, failed.schedule_attempts), ("storage", 1))
        self.assertEqual(failed.next_attempt_at, self.due + timedelta(seconds=30))
        self.assertEqual(self.count("blog_history"), 0)
        self.assertEqual(self.blog.get_blog(blog_id).content, "原文")
        self.clock = failed.next_attempt_at - timedelta(microseconds=1)
        self.assertFalse(self.publisher.run_once())
        self.clock = failed.next_attempt_at
        self.assertTrue(self.publisher.run_once())
        self.assertFalse(self.publisher.run_once())
        current = self.drafts.get(key)
        self.assertEqual((current.blog_id, current.base_revision, current.published_revision), (blog_id, 1, 2))
        self.assertEqual((current.schedule_error, current.schedule_attempts, current.next_attempt_at), (None, 0, None))
        self.assertEqual(self.count("blog"), 1)
        self.assertEqual(self.count("blog_history"), 1)
        self.assertEqual(self.drafts.read_revision(blog_id, 0).document.content, "原文")
        self.assertEqual(self.blog.get_blog(blog_id).content, "新文")

    def test_blog_schedule_cancel_wins_over_delayed_failure_bookkeeping(self):
        from src.type.blog_type import DraftSchedule

        self.blog_fixture()
        key = self.schedule_article("取消后不应重试")
        rolled_back, resume = threading.Event(), threading.Event()
        record_failure = self.publisher._record_failure

        def hold_failure(item, code):
            rolled_back.set()
            if not resume.wait(8):
                raise TimeoutError("Waiting for cancellation")
            record_failure(item, code)

        with (patch.object(self.blog, "_stage_body", side_effect=OSError("offline")),
              patch.object(self.publisher, "_record_failure", hold_failure),
              ThreadPoolExecutor(max_workers=1) as workers):
            pending = workers.submit(self.publisher.run_once)
            try:
                self.assertTrue(rolled_back.wait(5))
                self.drafts.schedule(key, DraftSchedule(expected_revision=2, scheduled_at=None))
            finally:
                resume.set()
            self.assertTrue(pending.result(timeout=5))
        draft = self.drafts.get(key)
        self.assertEqual((draft.revision, draft.schedule_attempts, draft.schedule_error), (3, 0, None))
        self.assertIsNone(draft.scheduled_at)
        self.assertIsNone(draft.next_attempt_at)
        self.clock += timedelta(days=1)
        self.assertFalse(self.publisher.run_once())
        self.assertEqual(self.count("blog"), 0)

    def test_blog_schedule_does_not_publish_a_revision_changed_by_a_legacy_writer(self):
        self.blog_fixture()
        key = self.schedule_article("排期时确认的版本")
        # An earlier writer can advance the draft without clearing the newer
        # schedule columns. Only the originally confirmed revision may run.
        self.pool.execute(
            "UPDATE blog_drafts SET revision=revision+1 WHERE owner_id=1 AND draft_id=%s", (key,),
        )
        self.assertTrue(self.publisher.run_once())
        self.assertFalse(self.publisher.run_once())
        draft = self.drafts.get(key)
        self.assertEqual((draft.revision, draft.published_revision, draft.schedule_error), (3, 0, "conflict"))
        self.assertIsNone(draft.scheduled_at)
        self.assertEqual(self.count("blog"), 0)
