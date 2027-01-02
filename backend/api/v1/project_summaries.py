"""
Summaries of a whole project: ask for those missing, follow them, and get
them all in one Word document (call data and summary, no transcript).
"""
import asyncio
import logging
from datetime import datetime
from typing import Optional
from uuid import UUID

from access import Principal, authorize_path, get_principal, require_request_header
from config import Settings, get_settings
from dependencies import (
    get_call_record_repository,
    get_llm_task_repository,
    get_project_repository,
    get_summary_service,
)
from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from repositories.call_record_repository import CallRecordRepository
from repositories.llm_task_repository import LlmTaskRepository
from repositories.project_repository import ProjectRepository
from services.call_record import parse_time
from services.job_files import SUMMARY_OUTDATED_NOTE, summary_outdated
from services.llm_tasks import wake_llm_queue
from services.summary_service import QUOTED_TRANSCRIPT, SummaryService
from utils.call_record_text import call_names, national_number
from utils.docx_generator import generate_project_summaries_docx
from utils.formatters import attachment_header, export_date

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_request_header), Depends(authorize_path)])


async def _summaries(
    repo: ProjectRepository, summary_service: SummaryService, project_uuid: UUID
) -> list[tuple[dict, Optional[str]]]:
    """Each audio of the project and its summary (None without one, or not transcribed)."""
    return [
        (job, await summary_service.get_cached_summary(str(job["uuid"]))
         if job["workflow_state"] == "completed" else None)
        for job in await repo.jobs(project_uuid)
    ]


def _missing(audios: list[tuple[dict, Optional[str]]]) -> list[str]:
    """The transcribed audios without a summary."""
    return [str(job["uuid"]) for job, summary in audios
            if job["workflow_state"] == "completed" and not summary]


@router.get("/projects/{project_uuid}/summaries")
async def get_project_summaries(
    project_uuid: UUID,
    repo: ProjectRepository = Depends(get_project_repository),
    summary_service: SummaryService = Depends(get_summary_service),
    tasks: LlmTaskRepository = Depends(get_llm_task_repository),
) -> dict:
    """How many transcribed audios have a summary, wait for one, or failed to get one."""
    audios = await _summaries(repo, summary_service, project_uuid)
    missing = _missing(audios)
    statuses = list((await tasks.latest_statuses(missing, "summary")).values())
    summarized = sum(1 for _, summary in audios if summary)
    return {
        "total": summarized + len(missing),
        "summarized": summarized,
        "pending": statuses.count("queued") + statuses.count("running"),
        "failed": statuses.count("error"),
    }


@router.post("/projects/{project_uuid}/summaries", status_code=202)
async def summarize_project(  # pylint: disable=too-many-arguments,too-many-positional-arguments
    project_uuid: UUID,
    request: Request,
    principal: Principal = Depends(get_principal),
    repo: ProjectRepository = Depends(get_project_repository),
    summary_service: SummaryService = Depends(get_summary_service),
    tasks: LlmTaskRepository = Depends(get_llm_task_repository),
) -> dict:
    """
    Queue a summary of every transcribed audio without one. Saved summaries
    (perhaps edited by hand) are kept.
    """
    missing = _missing(await _summaries(repo, summary_service, project_uuid))
    for job_uuid in missing:
        await tasks.enqueue(job_uuid, "summary", {}, principal.username)
    wake_llm_queue(request)
    logger.info("Queued %d summaries of project %s", len(missing), project_uuid)
    return {"queued": len(missing)}


def _party(call: dict, names: dict, side: str) -> Optional[str]:
    """The "De" or "Para" of a call: its number (or IMEI) and the project's name for it."""
    number = national_number(call.get(side))
    if not number and call.get(f"{side}_imei"):
        number = f"IMEI {call[f'{side}_imei']}"
    name = names[f"{side}_name"]
    return f"{number} ({name})" if number and name else number


@router.get("/projects/{project_uuid}/summaries/docx")
async def export_project_summaries(  # pylint: disable=too-many-arguments,too-many-positional-arguments
    project_uuid: UUID,
    repo: ProjectRepository = Depends(get_project_repository),
    summary_service: SummaryService = Depends(get_summary_service),
    records: CallRecordRepository = Depends(get_call_record_repository),
    settings: Settings = Depends(get_settings),
) -> StreamingResponse:
    """
    A Word document with every audio of the project, in the order of the
    calls: product number, from, to, date and time, and the summary. An audio
    without a summary is listed as such, never left out.
    """
    project = await repo.get(project_uuid)
    audios = await _summaries(repo, summary_service, project_uuid)
    records_by_job = await records.summaries([str(job["uuid"]) for job, _ in audios])
    targets = await repo.named_numbers(project_uuid, "targets")
    contacts = await repo.named_numbers(project_uuid, "contacts")

    calls = []
    for job, summary in audios:
        if summary and summary_outdated(settings, str(job["uuid"])):
            summary = f"{SUMMARY_OUTDATED_NOTE}\n\n{summary}"
        call = records_by_job.get(str(job["uuid"])) or {}
        names = call_names(call, targets, contacts)
        calls.append({
            "file_name": job["file_name"],
            "product": call.get("target_product_number"),
            "caller": _party(call, names, "caller"),
            "callee": _party(call, names, "callee"),
            "start": call.get("start"),
            # A very short recording's summary quotes all of its transcript.
            "summary": "\n".join(line for line in (summary or "").splitlines()
                                 if not line.startswith(QUOTED_TRANSCRIPT)),
        })
    # Without a (readable) time: last, in the order they were uploaded.
    calls.sort(key=lambda call: parse_time(call["start"]) or datetime.max)

    document = await asyncio.to_thread(
        generate_project_summaries_docx,
        project["name"], project["reference"], export_date(settings.timezone), calls,
    )
    return StreamingResponse(
        document,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": attachment_header(f"{project['name']}_Resumos.docx")},
    )
