"""
API v1 router registration.

This module registers all v1 API routers with their respective prefixes and tags.
"""
from fastapi import APIRouter

from api.v1 import (
    admin,
    audio,
    auth,
    call_records,
    cue_points,
    errors,
    export_jobs,
    exports,
    health,
    jobs,
    notes,
    project_packages,
    project_summaries,
    projects,
    search,
    speakers,
    summaries,
    system,
    transcripts,
)

# Create v1 API router
api_router = APIRouter()

# Register all routers with their prefixes and tags
api_router.include_router(
    health.router,
    tags=["health"]
)

api_router.include_router(
    errors.router,
    tags=["errors"]
)

api_router.include_router(
    system.router,
    tags=["system"]
)

api_router.include_router(
    jobs.router,
    tags=["jobs"]
)

api_router.include_router(
    auth.router,
    tags=["auth"]
)

api_router.include_router(
    projects.router,
    tags=["projects"]
)

api_router.include_router(
    project_packages.router,
    tags=["projects"]
)

api_router.include_router(
    project_summaries.router,
    tags=["projects"]
)

api_router.include_router(
    search.router,
    tags=["search"]
)

api_router.include_router(
    transcripts.router,
    tags=["transcripts"]
)

api_router.include_router(
    summaries.router,
    tags=["summaries"]
)

api_router.include_router(
    speakers.router,
    tags=["speakers"]
)

api_router.include_router(
    exports.router,
    tags=["exports"]
)

api_router.include_router(
    export_jobs.router,
    tags=["export-jobs"]
)

api_router.include_router(
    audio.router,
    tags=["audio"]
)

api_router.include_router(
    cue_points.router,
    tags=["cue-points"]
)

api_router.include_router(
    call_records.router,
    tags=["call-records"]
)

api_router.include_router(
    notes.router,
    tags=["notes"]
)

api_router.include_router(
    admin.router,
    tags=["admin"]
)
