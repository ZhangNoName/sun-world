"""Keep in-flight history mutations and lease cleanup owned until they finish."""
import asyncio
from anyio import CancelScope


async def finish_before_cancel(awaitable):
    task = asyncio.ensure_future(awaitable)
    try:
        return await asyncio.shield(task)
    except asyncio.CancelledError:
        # AnyIO disconnects cancel at each checkpoint. A second Task.cancel()
        # must not cancel a DB worker that already owns an in-flight write.
        with CancelScope(shield=True):
            while not task.done():
                try:
                    await asyncio.shield(task)
                except asyncio.CancelledError:
                    continue
                except Exception:
                    break
        if not task.cancelled():
            task.exception()
        raise
