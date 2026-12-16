"""
The error log the administrator reads in the admin panel: every ERROR the
server logs, and the errors browsers report. Only the most recent
``MAX_ENTRIES`` are kept.

Saving never raises and never logs at ERROR, so a database problem cannot
loop back into the log.
"""
import asyncio
import logging
import time
from collections import defaultdict, deque
from typing import Optional

from database import get_db

MAX_ENTRIES = 2000
MAX_MESSAGE = 2000
MAX_DETAILS = 20000
# A browser may report this many errors a minute (a page stuck in a loop).
BROWSER_PER_MINUTE = 20

logger = logging.getLogger(__name__)
_recent: dict[str, deque] = defaultdict(deque)


async def save_error(  # pylint: disable=too-many-arguments,too-many-positional-arguments
    source: str, message: str, details: Optional[str] = None, logger_name: Optional[str] = None,
    username: Optional[str] = None, url: Optional[str] = None,
) -> None:
    """Keep one error, dropping the oldest beyond MAX_ENTRIES."""
    try:
        async with get_db() as conn:
            await conn.execute(
                """INSERT INTO error_log (source, logger, message, details, username, url)
                   VALUES ($1, $2, $3, $4, $5, $6)""",
                source, (logger_name or "")[:200] or None, message[:MAX_MESSAGE],
                details[:MAX_DETAILS] if details else None, username, url[:500] if url else None,
            )
            await conn.execute(
                "DELETE FROM error_log WHERE id <= (SELECT MAX(id) FROM error_log) - $1",
                MAX_ENTRIES,
            )
    except Exception as e:  # pylint: disable=broad-exception-caught
        logger.warning("Could not save an error to the error log: %s", e)


def browser_may_report(username: str, now: Optional[float] = None) -> bool:
    """Whether this user's browser may report one more error this minute."""
    now = time.monotonic() if now is None else now
    recent = _recent[username]
    while recent and now - recent[0] > 60:
        recent.popleft()
    if len(recent) >= BROWSER_PER_MINUTE:
        return False
    recent.append(now)
    return True


class ErrorLogHandler(logging.Handler):
    """Copies the server's ERROR (and worse) log records into the error log."""

    def __init__(self, loop: asyncio.AbstractEventLoop):
        super().__init__(level=logging.ERROR)
        self.loop = loop
        self.tasks: set[asyncio.Task] = set()

    def emit(self, record: logging.LogRecord) -> None:
        if record.name == __name__ or self.loop.is_closed():
            return
        try:
            message = record.getMessage()
            details = (
                logging.Formatter().formatException(record.exc_info) if record.exc_info else None
            )
            self.loop.call_soon_threadsafe(self._schedule, record.name, message, details)
        except Exception:  # pylint: disable=broad-exception-caught
            self.handleError(record)

    def _schedule(self, name: str, message: str, details: Optional[str]) -> None:
        task = self.loop.create_task(save_error("server", message, details, name))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)


def install_error_log_handler() -> ErrorLogHandler:
    """Start copying the server's errors into the error log (call from the running loop)."""
    handler = ErrorLogHandler(asyncio.get_running_loop())
    logging.getLogger().addHandler(handler)
    return handler


async def list_errors(limit: int = 200) -> list[dict]:
    """The most recent errors first."""
    async with get_db() as conn:
        rows = await conn.fetch(
            """SELECT id, logged_at, source, logger, message, details, username, url
               FROM error_log ORDER BY id DESC LIMIT $1""",
            limit,
        )
    return [{**dict(row), "logged_at": row["logged_at"].isoformat()} for row in rows]


async def clear_errors() -> int:
    """Delete every error; how many there were."""
    async with get_db() as conn:
        done = await conn.execute("DELETE FROM error_log")
    return int(done.split()[-1])
