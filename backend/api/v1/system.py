"""
System information endpoints.

Exposes read-only hardware detection and the resolved ML configuration so the
frontend (and operators) can see which hardware profile is active, and what the
server is doing now: the tasks under way or waiting, and how busy it is.
"""
import asyncio
import logging

from access import Principal, get_principal
from config import Settings, get_settings
from dependencies import get_project_repository
from fastapi import APIRouter, Depends, HTTPException, Request
from repositories.llm_task_repository import LlmTaskRepository
from repositories.project_repository import ProjectRepository
from services.gpu_turn import waiting_position
from services.project_service import audio_status
from services.runtime_settings_service import RuntimeSettingsService
from utils.machine_usage import machine_usage

from api.v1.projects import add_estimates

logger = logging.getLogger(__name__)

router = APIRouter()


@router.get("/system")
async def system_info(
    principal: Principal = Depends(get_principal), settings: Settings = Depends(get_settings)
):
    """
    Report detected hardware and the resolved ML configuration (administrator only).

    Returns:
        dict: Detected GPU/VRAM, the resolved hardware profile, the active
        model/precision/device settings, and any fit warnings.
    """
    if not principal.is_admin:
        raise HTTPException(status_code=403, detail="Only the administrator can do this")
    try:
        info = settings.system_info()
        runtime = await RuntimeSettingsService(settings).get()
        info["whisper_model_name"] = runtime.whisper_model_name
        info["pyannote_model_name"] = runtime.diarization_model
        return info
    except Exception as e:
        logger.error("System info lookup failed: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail="System info lookup failed") from e


@router.get("/config")
async def public_config(settings: Settings = Depends(get_settings)):
    """Non-sensitive runtime settings the upload screen needs."""
    runtime = await RuntimeSettingsService(settings).get()
    return {
        "default_language": runtime.default_language,
        "max_upload_mb": runtime.max_upload_mb,
    }


@router.get("/system/activity")
async def activity(
    request: Request,
    principal: Principal = Depends(get_principal),
    projects: ProjectRepository = Depends(get_project_repository),
    settings: Settings = Depends(get_settings),
) -> dict:
    """
    The caller's tasks under way or waiting (everyone's for the administrator),
    how many belong to others and, for the administrator, how busy the machine is.
    """
    tasks = await _audio_tasks(request, projects, settings) + [
        {
            "kind": task["kind"],
            "status": task["status"],
            "step": None,
            "progress": 100 * task["progress_done"] // task["progress_total"]
            if task["progress_total"] else None,
            "position": None if task["queue_position"] is None else task["queue_position"] + 1,
            **{key: task[key] for key in _TASK_FIELDS},
        }
        for task in await LlmTaskRepository().active()
    ]
    own = [task for task in tasks if principal.may_access(task["user_uuid"])]
    own.sort(key=lambda task: (task["status"] != "running", task["position"] or 0))
    return {
        "tasks": [{key: value for key, value in task.items() if key != "user_uuid"}
                  for task in own],
        "others": len(tasks) - len(own),
        "machine": await asyncio.to_thread(machine_usage, settings.upload_dir)
        if principal.is_admin else None,
    }


_TASK_FIELDS = ("job_uuid", "project_uuid", "user_uuid", "file_name", "eta_seconds", "eta_at")


async def _audio_tasks(
    request: Request, projects: ProjectRepository, settings: Settings
) -> list[dict]:
    """Everyone's audios being transcribed or waiting for it."""
    queue = getattr(request.app.state, "project_queue", None)
    current = queue.current_job if queue else None
    jobs = await projects.active_jobs()
    order = [job for job in await projects.queue_order() if job != current]
    audios = [audio_status(job, current, order) for job in jobs]
    await add_estimates(projects, settings, audios, current, order)
    tasks = []
    for job, audio in zip(jobs, audios):
        # Its step has started, but another audio has the graphics card.
        waiting = waiting_position(audio["uuid"])
        running = audio["status"] == "processing" and waiting is None
        tasks.append({
            "kind": "transcription",
            "status": "running" if running else "queued",
            "step": audio["workflow_state"] if running else None,
            "progress": audio["progress"] if running else None,
            "position": waiting or audio["queue_position"],
            **{key: {**job, **audio, "job_uuid": audio["uuid"]}[key] for key in _TASK_FIELDS},
            # The time it already waited would be taken for processing.
            **({"eta_seconds": None, "eta_at": None} if waiting else {}),
        })
    return tasks
