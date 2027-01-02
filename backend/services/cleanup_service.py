"""
Cleanup service for background file maintenance.

This service handles scheduled cleanup of old jobs and of files left by deleted ones.
"""
import asyncio
import logging
import os
import time
import uuid as uuid_lib

import database
from config import Settings
from repositories.admin_repository import AdminRepository
from repositories.job_repository import JobRepository
from repositories.user_repository import UserRepository

from services.job_files import job_file_paths, remove_files, remove_job_files
from services.project_service import ProjectService
from services.runtime_settings_service import RuntimeSettingsService

logger = logging.getLogger(__name__)

# How old an upload without an audio must be: well past any upload under way.
ORPHAN_SECONDS = 24 * 3600


class CleanupService:
    """Service for background file cleanup and maintenance."""

    def __init__(
        self,
        settings: Settings,
        job_repo: JobRepository
    ):
        """
        Initialize CleanupService.

        Args:
            settings: Application settings
            job_repo: Job repository
        """
        self.settings = settings
        self.job_repo = job_repo
        self._cleanup_task: asyncio.Task | None = None
        self._running = False

    async def cleanup_expired_files(self) -> None:
        """
        Clean up old jobs and files left by deleted ones.

        Removes jobs older than retention period and their associated files.
        """
        try:
            logger.info("Starting scheduled cleanup")

            # Cleanup old jobs (retention is set in the admin panel)
            try:
                runtime = await RuntimeSettingsService(self.settings).get()
                old_jobs = await self.job_repo.cleanup_old(runtime.job_retention_hours)
            except Exception as e:  # pylint: disable=broad-exception-caught
                logger.error("Failed to query old jobs: %s", e, exc_info=True)
                old_jobs = []

            # Projects are deleted in full once they expire
            try:
                await ProjectService(self.settings).delete_expired()
            except Exception as e:  # pylint: disable=broad-exception-caught
                logger.error("Failed to delete expired projects: %s", e, exc_info=True)

            try:
                await AdminRepository().purge_expired_sessions()
                await UserRepository().purge_expired_sessions()
            except Exception as e:  # pylint: disable=broad-exception-caught
                logger.error("Failed to purge expired sessions: %s", e)

            for job in old_jobs:
                await remove_job_files(self.settings, str(job["uuid"]))

            try:
                await self._remove_leftovers()
            except Exception as e:  # pylint: disable=broad-exception-caught
                logger.error("Failed to remove files of deleted audios: %s", e, exc_info=True)

            try:
                await self._remove_orphans()
            except Exception as e:  # pylint: disable=broad-exception-caught
                logger.error("Failed to remove uploads without an audio: %s", e, exc_info=True)

            logger.info("Cleanup completed: %d jobs removed", len(old_jobs))

        except Exception as e:  # pylint: disable=broad-exception-caught
            logger.error("Error during file cleanup: %s", e, exc_info=True)

    async def _remove_leftovers(self) -> None:
        """
        Delete the files deleted audios still have: the server stopped halfway,
        the disk refused, or a step wrote one after the deletion.
        """
        gone = []
        for job in await database.deleted_jobs():
            uuid = str(job["uuid"])
            await remove_job_files(self.settings, uuid)
            if job["settled"] and not any(map(os.path.exists, job_file_paths(self.settings, uuid))):
                gone.append(uuid)
        await database.forget_deleted_jobs(gone)

    async def _remove_orphans(self) -> None:
        """
        Delete uploads over a day old that never became an audio: the server
        stopped before their row was written. Only files named by a UUID.
        """
        old: dict[str, list[str]] = {}
        with os.scandir(self.settings.upload_dir) as entries:
            for entry in entries:
                name = entry.name.split(".")[0]
                try:
                    if str(uuid_lib.UUID(name)) != name or not entry.is_file():
                        continue
                except ValueError:
                    continue
                if entry.stat().st_mtime < time.time() - ORPHAN_SECONDS:
                    old.setdefault(name, []).append(entry.path)
        known = {str(job["uuid"]) for job in await database.job_file_names()} if old else set()
        # No audio at all may be a database still to be restored: its files are kept.
        if not known:
            return
        for name in old.keys() - known:
            logger.warning("Removing upload %s, which has no audio", name)
            await remove_files(old[name], name)

    async def _cleanup_worker(self) -> None:
        """Background worker that runs cleanup periodically."""
        logger.info("Cleanup worker started")

        while self._running:
            try:
                await self.cleanup_expired_files()

                # Sleep until next cleanup interval
                interval_seconds = self.settings.cleanup_interval_hours * 3600
                logger.debug("Next cleanup in %d hours", self.settings.cleanup_interval_hours)
                await asyncio.sleep(interval_seconds)

            except asyncio.CancelledError:
                logger.info("Cleanup worker cancelled")
                break
            except Exception as e:  # pylint: disable=broad-exception-caught
                logger.error("Error in cleanup worker: %s", e, exc_info=True)
                # Sleep for 10 minutes on error before retrying
                await asyncio.sleep(600)

        logger.info("Cleanup worker stopped")

    def start_scheduler(self) -> None:
        """
        Start background cleanup scheduler as an asyncio task.

        Must be called from within the running event loop.
        """
        if self._cleanup_task is not None:
            logger.warning("Cleanup scheduler already running")
            return

        self._running = True
        self._cleanup_task = asyncio.create_task(self._cleanup_worker())
        logger.info("Started file cleanup scheduler")

    async def stop_scheduler(self) -> None:
        """Stop background cleanup scheduler and wait for it to finish."""
        if self._cleanup_task is None:
            logger.warning("Cleanup scheduler not running")
            return

        logger.info("Stopping cleanup scheduler...")
        self._running = False

        # Cancel the task and wait for it to finish
        if not self._cleanup_task.done():
            self._cleanup_task.cancel()
            try:
                await self._cleanup_task
            except asyncio.CancelledError:
                pass

        self._cleanup_task = None
        logger.info("Cleanup scheduler stopped")
