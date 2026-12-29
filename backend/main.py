"""
FastAPI application entry point for MeetMemo.

Refactored version using modular architecture with:
- Service layer with dependency injection
- Repository pattern for data access
- Organized API routers by domain
- Modern lifespan context manager
"""
import asyncio
import logging
import os
import shutil
import time
from contextlib import asynccontextmanager
from logging.handlers import RotatingFileHandler

from access import refused_upload
from admin_auth import hash_password, password_problem
from api.v1 import api_router
from config import get_settings
from database import (
    close_database,
    ensure_admin_schema,
    ensure_cue_points_schema,
    ensure_llm_tasks_schema,
    ensure_projects_schema,
    ensure_tokens_schema,
    ensure_users_schema,
    init_database,
    job_file_names,
)
from dependencies import close_http_client, get_http_client, init_http_client
from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from repositories.admin_repository import AdminRepository
from repositories.job_repository import JobRepository
from repositories.llm_task_repository import LlmTaskRepository
from repositories.project_repository import ProjectRepository
from repositories.user_repository import UserRepository
from services.alignment_service import AlignmentService
from services.audio_service import AudioService
from services.audit import audit_request
from services.cleanup_service import CleanupService
from services.diarization_service import DiarizationService
from services.error_log import install_error_log_handler
from services.gpu_turn import gpu_turn
from services.job_files import rename_legacy_files
from services.llm_tasks import LlmTaskQueue, LlmTaskRunner, llm_turn
from services.pipeline import JobPipeline
from services.project_queue import ProjectQueue
from services.project_service import ProjectService
from services.runtime_settings_service import RuntimeSettingsService
from services.summary_service import SummaryService
from services.transcription_service import TranscriptionService, models_wanted
from services.user_service import purge_ownerless
from utils.dependency_checks import dependency_problems

# Load environment variables
load_dotenv('.env')

# Configure logging with rotation and console output
# This function will be called properly after Settings initialization
def configure_logging(config_settings=None):
    """Configure logging with rotation and console output."""
    # Use settings if provided, otherwise use defaults
    if config_settings:
        log_level = config_settings.log_level
        log_file = config_settings.log_file
        log_max_bytes = config_settings.log_max_bytes
        log_backup_count = config_settings.log_backup_count
        log_to_console = config_settings.log_to_console
    else:
        log_level = os.getenv('LOG_LEVEL', 'INFO')
        log_file = 'logs/app.log'
        log_max_bytes = 10 * 1024 * 1024
        log_backup_count = 5
        log_to_console = True

    # Create logs directory
    os.makedirs(os.path.dirname(log_file), exist_ok=True)

    # Clear any existing handlers
    root_logger = logging.getLogger()
    root_logger.handlers.clear()

    # Set root logger level
    root_logger.setLevel(getattr(logging, log_level.upper()))

    # Create formatter
    formatter = logging.Formatter(
        '%(asctime)s - %(name)s - %(levelname)s - %(message)s',
        datefmt='%Y-%m-%d %H:%M:%S'
    )

    # File handler with rotation
    file_handler = RotatingFileHandler(
        log_file,
        maxBytes=log_max_bytes,
        backupCount=log_backup_count,
        encoding='utf-8'
    )
    file_handler.setLevel(getattr(logging, log_level.upper()))
    file_handler.setFormatter(formatter)
    root_logger.addHandler(file_handler)

    # Console handler (for Docker logs visibility)
    if log_to_console:
        console_handler = logging.StreamHandler()
        console_handler.setLevel(getattr(logging, log_level.upper()))
        console_handler.setFormatter(formatter)
        root_logger.addHandler(console_handler)

    # httpx logs every request's full address: an IMEI lookup's holds the IMEI and the API key.
    logging.getLogger("httpx").setLevel(logging.WARNING)

    return logging.getLogger(__name__)

# Initial logging setup with defaults (will be reconfigured in lifespan)
logger = configure_logging()

# Validate required environment variables
REQUIRED_ENV_VARS = {
    'HF_TOKEN': 'Hugging Face token for PyAnnote models',
    # LLM_API_URL / LLM_MODEL_NAME are optional: the admin panel chooses the LLM.
}

missing_vars = []
for var, description in REQUIRED_ENV_VARS.items():
    if not os.getenv(var):
        missing_vars.append(f"  - {var}: {description}")

if missing_vars:
    ERROR_MESSAGE = (
        "\n╔════════════════════════════════════════════════════════════════╗\n"
        "║ ERROR: Missing Required Environment Variables                 ║\n"
        "╚════════════════════════════════════════════════════════════════╝\n"
        "\nThe following environment variables are required but not set:\n\n"
        + "\n".join(missing_vars) +
        "\n\nPlease ensure these variables are defined in your .env file.\n"
        "See CLAUDE.md for more information on configuration.\n"
    )
    logger.error(ERROR_MESSAGE)
    raise EnvironmentError(ERROR_MESSAGE)

# Log warning for optional env vars
if not os.getenv('LLM_API_KEY'):
    logger.warning("LLM_API_KEY is not set. LLM requests will be made without authentication.")


async def bootstrap_admin_account(app_settings) -> None:
    """Create the admin account from ADMIN_PASSWORD if none exists yet."""
    repo = AdminRepository()
    if await repo.get_credentials():
        return
    password = app_settings.admin_password
    if not password:
        logger.warning(
            "Admin panel disabled: no admin account exists and ADMIN_PASSWORD is not set."
        )
        return
    problem = password_problem(password)
    if problem:
        logger.error("ADMIN_PASSWORD rejected (%s) - admin panel stays disabled.", problem)
        return
    if await repo.create_credentials_if_missing(
        app_settings.admin_username, hash_password(password)
    ):
        logger.info(
            "Admin account '%s' created from ADMIN_PASSWORD. The password is now managed "
            "from the admin panel; ADMIN_PASSWORD can be removed from the environment.",
            app_settings.admin_username,
        )


async def warn_admin_username_conflict() -> None:
    """
    Everyone signs in on the same page, where the administrator's username wins:
    a user account with that name (from before it was reserved) cannot sign in.
    """
    credentials = await AdminRepository().get_credentials()
    if credentials and await UserRepository().get_credentials(credentials["username"]):
        logger.warning(
            "A user account is named '%s' like the administrator: it cannot sign in "
            "(that username opens the administrator's session). Delete it or recreate "
            "it under another name.",
            credentials["username"],
        )


async def preload_models(transcription_service, diarization_service, runtime) -> None:
    """Load the models (a download of several GB the first time) before the first audio."""
    def load_whisper() -> None:
        wanted = models_wanted(runtime.whisper_model_name, runtime)
        for name in sorted(wanted):
            transcription_service.get_model(name, wanted)

    async with gpu_turn("preload"):
        for what, load in (
            ("Whisper model", load_whisper),
            ("diarization model",
             lambda: diarization_service.get_pipeline(runtime.diarization_model)),
        ):
            try:
                await asyncio.to_thread(load)
                logger.info("The %s was preloaded successfully", what)
            except Exception as e:  # pylint: disable=broad-exception-caught
                logger.error("Failed to preload the %s: %s", what, e)


@asynccontextmanager
async def lifespan(fastapi_app: FastAPI):
    """
    Lifespan context manager for startup and shutdown events.

    Modern FastAPI pattern replacing @app.on_event decorators.
    """
    app_settings = get_settings()

    # Reconfigure logging with settings
    global logger  # pylint: disable=global-statement
    logger = configure_logging(app_settings)
    logger.info("Starting MeetMemo API with configured logging...")
    for problem in dependency_problems():
        logger.error(problem)

    # Log the resolved hardware profile and ML configuration so operators can
    # see what was auto-detected (or overridden) at a glance.
    info = app_settings.system_info()
    logger.info(
        "Hardware: profile=%s (requested=%s), gpu=%s, vram=%s GB, device=%s | "
        "whisper=%s, compute=%s, diarization=%s",
        info["resolved_profile"],
        info["hardware_profile_requested"],
        info["gpu_name"] or "none",
        info["vram_gb"] if info["vram_gb"] is not None else "n/a",
        info["device"],
        info["whisper_model_name"],
        info["compute_type"],
        info["pyannote_model_name"],
    )
    for warning in info["warnings"]:
        logger.warning("Hardware config: %s", warning)

    # Startup
    try:
        # Ensure required directories exist
        os.makedirs(app_settings.upload_dir, exist_ok=True)
        os.makedirs(app_settings.transcript_dir, exist_ok=True)
        os.makedirs(app_settings.transcript_edited_dir, exist_ok=True)
        os.makedirs(app_settings.summary_dir, exist_ok=True)
        # What the removed background exports left: transcripts nobody can download.
        shutil.rmtree(app_settings.export_dir, ignore_errors=True)

        # Initialize database
        await init_database()
        # Required: job queries filter on jobs.project_uuid and jobs.user_uuid.
        await ensure_projects_schema()
        await ensure_users_schema()
        await ensure_tokens_schema(app_settings.tokens_timezone)
        await ensure_llm_tasks_schema()
        await ensure_cue_points_schema()
        # Files stored under the user's file name are moved to UUID names
        # (once), before anything looks them up by UUID.
        rename_legacy_files(app_settings, await job_file_names())
        # Audios and projects from before user accounts have no owner: they are
        # deleted with their files, once.
        await purge_ownerless(app_settings)
        # The admin panel is optional: if its schema can't be set up, log it
        # and keep serving transcriptions with the default settings.
        try:
            await ensure_admin_schema()
            await bootstrap_admin_account(app_settings)
            await warn_admin_username_conflict()
        except Exception as e:  # pylint: disable=broad-exception-caught
            logger.error("Admin panel unavailable: %s", e, exc_info=True)
        logger.info("Database initialized")
        # From here on, every error logged is also kept for the admin panel.
        install_error_log_handler()

        # Initialize HTTP client
        await init_http_client()
        logger.info("HTTP client initialized")

        # Preload ML models
        transcription_service = TranscriptionService(
            app_settings,
            JobRepository()
        )
        diarization_service = DiarizationService(
            app_settings,
            JobRepository()
        )

        runtime = await RuntimeSettingsService(app_settings).get()
        # The site opens at once; audios wait for the models like for any turn.
        preload = asyncio.create_task(
            preload_models(transcription_service, diarization_service, runtime)
        )

        # Start cleanup scheduler
        cleanup_service = CleanupService(
            app_settings,
            JobRepository()
        )
        cleanup_service.start_scheduler()
        logger.info("Cleanup scheduler started")

        # Project audios are processed on the server, one at a time, by
        # long-lived services that keep the loaded models between audios.
        job_repo = JobRepository()
        pipeline = JobPipeline(
            app_settings,
            AudioService(app_settings, job_repo),
            transcription_service,
            diarization_service,
            AlignmentService(app_settings, job_repo),
        )
        project_service = ProjectService(app_settings, ProjectRepository(), pipeline=pipeline)
        project_queue = ProjectQueue(ProjectRepository(), project_service.process)
        fastapi_app.state.project_queue = project_queue
        project_queue.start()

        # Summaries and translations run in the background too, one at a
        # time, so no request waits on the language model.
        llm_tasks = LlmTaskRepository()
        llm_runner = LlmTaskRunner(
            app_settings,
            llm_tasks,
            job_repo,
            SummaryService(
                await get_http_client(), app_settings, RuntimeSettingsService(app_settings)
            ),
        )
        llm_queue = LlmTaskQueue(
            llm_tasks, llm_runner.run, turn=lambda: llm_turn(app_settings)
        )
        fastapi_app.state.llm_queue = llm_queue
        llm_queue.start()

        logger.info("MeetMemo API startup complete")

        yield

    finally:
        # Shutdown
        logger.info("Shutting down MeetMemo API...")

        if 'preload' in locals():
            preload.cancel()
        # Stop the project queue (an audio being processed resumes on restart)
        if 'project_queue' in locals():
            await project_queue.stop()
        # Stop the summary/translation queue (a task under way resumes on restart)
        if 'llm_queue' in locals():
            await llm_queue.stop()

        # Stop cleanup scheduler
        if 'cleanup_service' in locals():
            await cleanup_service.stop_scheduler()

        # Close HTTP client
        await close_http_client()

        # Close database
        await close_database()

        logger.info("MeetMemo API shutdown complete")


# Initialize FastAPI app
app = FastAPI(
    title="MeetMemo API",
    version="2.0.0",
    description="Audio transcription and speaker diarization API with modular architecture",
    lifespan=lifespan
)


@app.middleware("http")
async def audit_changes(request, call_next):
    """Record who changed what in the audit trail (see services/audit.py)."""
    response = await call_next(request)
    await audit_request(request, response.status_code)
    return response


# Before the logging middleware, so what is refused is logged too.
@app.middleware("http")
async def check_uploads(request, call_next):
    """Refuse an upload without a session (or room for it) before storing it."""
    return await refused_upload(request) or await call_next(request)


# Request/Response Logging Middleware
@app.middleware("http")
async def log_requests(request, call_next):
    """Log all HTTP requests and responses with timing."""
    request_logger = logging.getLogger("api.requests")
    start_time = time.time()

    # Log request
    request_logger.info(
        "Request: %s %s from %s",
        request.method,
        request.url.path,
        request.client.host if request.client else "unknown"
    )

    try:
        response = await call_next(request)
        process_time = time.time() - start_time

        # Log response
        request_logger.info(
            "Response: %s %s - Status: %d - Duration: %.3fs",
            request.method,
            request.url.path,
            response.status_code,
            process_time
        )

        return response

    except Exception as e:
        process_time = time.time() - start_time
        request_logger.error(
            "Request failed: %s %s - Error: %s - Duration: %.3fs",
            request.method,
            request.url.path,
            str(e),
            process_time,
            exc_info=True
        )
        raise


# CORS Configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["*"],
)

# Register v1 API routes
app.include_router(api_router, prefix="/api/v1")

# Health check root
@app.get("/")
async def root():
    """Root endpoint - redirect to health check."""
    return {"message": "MeetMemo API v2.0", "status": "active"}


# Run with uvicorn if executed directly
if __name__ == "__main__":
    import uvicorn

    settings = get_settings()
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=8000,
        reload=False,
        log_config=None  # Use our logging config
    )
