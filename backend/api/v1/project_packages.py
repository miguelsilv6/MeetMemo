"""
Export a whole project as one file and import it back, here or in another
installation, with every file checked against its SHA-256.
"""
import logging
import os
from uuid import UUID

from access import Principal, authorize_path, get_principal, require_request_header, require_user
from config import Settings, get_settings
from dependencies import get_project_repository
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from repositories.project_repository import ProjectRepository
from services.project_package import PackageError, export_project, import_project
from services.runtime_settings_service import RuntimeSettingsService
from utils.formatters import attachment_header

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(require_request_header), Depends(authorize_path)])

_CHUNK = 1024 * 1024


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

    def chunks():
        with package:
            while chunk := package.read(_CHUNK):
                yield chunk

    # The name is cut so that the hash always fits in a file name.
    name = project["name"][:50].replace("/", "-").replace("\\", "-")
    return StreamingResponse(
        chunks(),
        media_type="application/zip",
        headers={
            "Content-Disposition": attachment_header(f"{name}_{digest}.zip"),
            "Content-Length": str(os.fstat(package.fileno()).st_size),
        },
    )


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
