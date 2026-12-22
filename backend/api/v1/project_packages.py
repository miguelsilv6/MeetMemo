"""
Export a whole project, or one transcribed audio, as one file and import it
back, here or in another installation, with every file checked against its SHA-256.
"""
import logging
import os
from typing import IO
from uuid import UUID

from access import (
    Principal,
    authorize_path,
    get_owned_job,
    get_principal,
    require_request_header,
    require_user,
)
from config import Settings, get_settings
from dependencies import get_project_repository
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from repositories.project_repository import ProjectRepository
from services.project_package import (
    PackageError,
    export_project,
    export_transcription,
    import_project,
    import_transcription,
)
from services.runtime_settings_service import RuntimeSettingsService
from utils.formatters import attachment_header

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_request_header), Depends(authorize_path)])

_CHUNK = 1024 * 1024


def _download(package: IO[bytes], name: str, digest: str) -> StreamingResponse:
    def chunks():
        with package:
            while chunk := package.read(_CHUNK):
                yield chunk

    # The name is cut so that the hash always fits in a file name.
    name = name[:50].replace("/", "-").replace("\\", "-")
    return StreamingResponse(
        chunks(),
        media_type="application/zip",
        headers={
            "Content-Disposition": attachment_header(f"{name}_{digest}.zip"),
            "Content-Length": str(os.fstat(package.fileno()).st_size),
        },
    )


def _require_unlimited(principal: Principal) -> None:
    if not principal.privileged:
        raise HTTPException(
            status_code=403,
            detail="Only users with unlimited tokens may export and import transcriptions.",
        )


@router.get("/projects/{project_uuid}/export")
async def export_project_package(
    project_uuid: UUID,
    principal: Principal = Depends(get_principal),
    repo: ProjectRepository = Depends(get_project_repository),
    settings: Settings = Depends(get_settings),
) -> StreamingResponse:
    """
    The project and everything in it as a ZIP file, whose name ends with its
    SHA-256. Refused (409) while an audio is being processed.
    """
    project = await repo.get(project_uuid)
    try:
        package, digest = await export_project(settings, str(project_uuid))
    except PackageError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    logger.info("Project %s exported by %s (sha256 %s)", project_uuid, principal.username, digest)
    return _download(package, project["name"], digest)


@router.post("/projects/import", status_code=201)
async def import_project_package(
    file: UploadFile = File(...),
    principal: Principal = Depends(require_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    """
    Store an exported project as a new one of the caller. Refused (422),
    keeping nothing, if any file does not match the package's manifest.
    """
    runtime = await RuntimeSettingsService(settings).get()
    try:
        imported = await import_project(
            settings, file.file, principal.user_uuid, runtime.project_retention_days
        )
    except PackageError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    logger.info(
        "Project %s (%d audios) imported by %s from a package with sha256 %s",
        imported["uuid"], imported["audio_count"], principal.username, imported["sha256"],
    )
    return imported


@router.get("/jobs/{uuid}/export")
async def export_transcription_package(
    uuid: UUID,
    principal: Principal = Depends(get_principal),
    job: dict = Depends(get_owned_job),
    settings: Settings = Depends(get_settings),
) -> StreamingResponse:
    """
    One transcribed audio and everything of its own, as a ZIP file like a
    project's (administrator, or a user with unlimited tokens).
    """
    _require_unlimited(principal)
    try:
        package, digest = await export_transcription(settings, str(uuid), job["file_name"])
    except PackageError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    logger.info("Audio %s exported by %s (sha256 %s)", uuid, principal.username, digest)
    return _download(package, os.path.splitext(job["file_name"])[0], digest)


@router.post("/jobs/import", status_code=201)
async def import_transcription_package(
    file: UploadFile = File(...),
    principal: Principal = Depends(require_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    """
    Store an exported audio as a new one of the caller (a user with unlimited
    tokens), outside any project. Refused (422) like a project's package.
    """
    _require_unlimited(principal)
    runtime = await RuntimeSettingsService(settings).get()
    try:
        imported = await import_transcription(
            settings, file.file, principal.user_uuid, runtime.job_retention_hours
        )
    except PackageError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    logger.info("Audio %s imported by %s from a package with sha256 %s",
                imported["uuid"], principal.username, imported["sha256"])
    return imported
