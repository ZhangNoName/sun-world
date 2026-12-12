"""Run only from the existing owned, socket-only MySQL fixture."""
import asyncio
from dataclasses import replace
from datetime import datetime, timedelta, timezone
import multiprocessing
from unittest.mock import patch

import pymysql

from src.database.mysql.schema_migration import MYSQL_SCHEMA, apply_plan, build_plan
from src.modules.ai.errors import AiDomainError
from src.modules.ai.run_outcomes import MySqlRunOutcomes, RunOutcome


def _write_batch(pool_class, socket, database, batch):
    pool = pool_class(socket, database)
    try:
        writer = MySqlRunOutcomes(pool)
        for row in batch:
            writer.record(row)
        asyncio.run(writer.close())
    finally:
        pool.close()


def upgrade_and_concurrent_writers(case):
    case.pool.execute("DROP TABLE ai_run_outcomes")
    schema = {"ai_run_outcomes": MYSQL_SCHEMA["ai_run_outcomes"]}
    with pymysql.connect(unix_socket=case.socket, user="root", database=case.database,
                         cursorclass=pymysql.cursors.DictCursor, autocommit=True) as connection:
        actions, errors = build_plan(connection, case.database, schema)
        case.assertEqual(errors, [])
        case.assertEqual(len(actions), 1)
        apply_plan(connection, actions)
        case.assertEqual(build_plan(connection, case.database, schema), ([], []))

    shared = RunOutcome.capture("same-request", "completed", 77, {
        "usage": {"input_tokens": 3, "output_tokens": 9, "total_tokens": 12},
    })
    failed = [RunOutcome.capture("same-request", "failed", 8, {"code": "AI_PROVIDER_TIMEOUT"}) for _ in range(6)]
    cancelled = RunOutcome.capture("", "cancelled", 20, {})
    ctx = multiprocessing.get_context("spawn")
    processes = [ctx.Process(target=_write_batch, args=(type(case.pool), case.socket, case.database, batch))
                 for batch in ([shared, *failed[:3]], [shared, *failed[3:], cancelled])]
    try:
        for process in processes:
            process.start()
        for process in processes:
            process.join(15)
            case.assertEqual(process.exitcode, 0)
    finally:
        for process in processes:
            if process.is_alive():
                process.terminate()
                process.join(5)

    # Both workers have exited. A fresh reader sees all attempts, but only
    # one copy of the repeated terminal record, even with identical request IDs.
    reader = MySqlRunOutcomes(case.pool)
    result = reader.snapshot()
    case.assertEqual((result.completed, result.failed, result.cancelled), (1, 6, 1))
    case.assertEqual((result.input_tokens, result.output_tokens, result.unknown_usage), (3, 9, 7))
    case.assertEqual({f.run_id for f in result.failures}, {f.run_id for f in failed})
    case.assertEqual({f.code for f in result.failures}, {"AI_PROVIDER_FAILED"})
    case.assertIsNone(result.next_cursor)
    case.assertFalse(result.incomplete)


def rolling_window(case):
    from src.modules.ai import run_outcomes as module

    store = MySqlRunOutcomes(case.pool)
    now = datetime.now(timezone.utc).replace(tzinfo=None, microsecond=100001)
    day = timedelta(hours=24)
    microsecond = timedelta(microseconds=1)
    items = [replace(RunOutcome.capture(f"failure-{i}", "failed", 1.1, {}), finished_at=stamp)
             for i, stamp in enumerate([now - day - microsecond, now - day, *([now - microsecond] * 4), now])]
    old = replace(items[0], finished_at=now - 8 * day)
    store.record(old)
    asyncio.run(store.close())
    case.assertEqual(case.count("ai_run_outcomes"), 0)
    store = MySqlRunOutcomes(case.pool)
    for row in items:
        store.record(row)
    asyncio.run(store.close())

    with patch.object(module, "_utcnow", return_value=now):
        summary = store.snapshot(limit=0)
        case.assertEqual(summary.failed, 5)
        case.assertIsNone(summary.input_tokens)
        case.assertIsNone(summary.output_tokens)
        case.assertEqual(summary.failures, [])
        case.assertIsNone(summary.next_cursor)
        first = store.snapshot(limit=2)
        case.assertEqual([f.request_id for f in first.failures], ["failure-5", "failure-4"])
        case.assertIsNotNone(first.next_cursor)

    # A late write with an earlier timestamp would otherwise move the second page.
    other = MySqlRunOutcomes(case.pool)
    other.record(replace(RunOutcome.capture("late", "failed", 9, {}), finished_at=now - timedelta(minutes=1)))
    asyncio.run(other.close())
    with patch.object(module, "_utcnow", return_value=now + timedelta(seconds=30)):
        second = store.snapshot(first.next_cursor, 2)
        third = store.snapshot(second.next_cursor, 2)
        case.assertEqual([f.request_id for f in second.failures + third.failures],
                         ["failure-3", "failure-2", "failure-1"])
        case.assertIsNone(third.next_cursor)
        case.assertEqual({page.ended_at for page in [first, second, third]}, {summary.ended_at})
        case.assertEqual({page.failed for page in [first, second, third]}, {5})
        case.assertEqual(store.snapshot().failed, 6)
    with patch.object(module, "_utcnow", return_value=now + timedelta(minutes=61)):
        with case.assertRaises(AiDomainError):
            store.snapshot(first.next_cursor, 2)

def delayed_commit(case):
    # InnoDB does not serialize transactions by auto-increment value.
    statement = ("INSERT INTO ai_run_outcomes(run_id,outcome,code,duration_ms,finished_at) "
                 "VALUES (%s,'failed','AI_INTERNAL_ERROR',30,%s)")
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    reader = MySqlRunOutcomes(case.pool)
    case.pool.execute(statement, ("a"*32, now - timedelta(minutes=3)))
    with case.pool.unit_of_work() as delayed:
        delayed.execute(statement, ("b"*32, now - timedelta(minutes=2)))
        case.pool.execute(statement, ("c"*32, now - timedelta(minutes=1)))
        first = reader.snapshot(limit=1)
        case.assertEqual(first.failed, 2)
        delayed.commit()
    with case.assertRaises(AiDomainError) as caught:
        reader.snapshot(first.next_cursor, 1)
    case.assertEqual(caught.exception.status_code, 409)
    case.assertEqual(reader.snapshot().failed, 3)


def lost_commit_and_failed_write(case):
    store = MySqlRunOutcomes(case.pool)
    original = case.pool.execute
    inserts = []

    def disconnect_after_commit(sql, args):
        if sql.startswith("INSERT INTO ai_run_outcomes"):
            inserts.append(args[0])
            if len(inserts) == 1:
                original(sql, args)
                raise pymysql.OperationalError(2013, "connection lost after commit")
        return original(sql, args)

    row = RunOutcome.capture("test-retry", "completed", 10, {})
    with patch.object(case.pool, "execute", side_effect=disconnect_after_commit):
        store.record(row)
        asyncio.run(store.close())
    case.assertEqual(inserts, [row.run_id, row.run_id])
    case.assertEqual(store.snapshot().completed, 1)
    case.assertFalse(store.snapshot().incomplete)

    unavailable = MySqlRunOutcomes(case.pool)
    with patch.object(case.pool, "execute", side_effect=pymysql.OperationalError(2013, "unavailable")) as write:
        unavailable.record(RunOutcome.capture("", "cancelled", 0, {}))
        asyncio.run(unavailable.close())
    case.assertEqual(write.call_count, 2)
    summary = unavailable.snapshot()
    case.assertTrue(summary.incomplete)
    case.assertEqual((summary.completed, summary.cancelled), (1, 0))
