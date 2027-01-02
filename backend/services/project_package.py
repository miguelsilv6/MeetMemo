"""
A project as one ZIP file, to move it to another installation or keep it.

manifest.json lists every other file of the package with its SHA-256. An
import checks all of them before anything is stored, and stores the whole
project or nothing. The manifest finds damage; it is not a signature, so
whoever changes a package on purpose can write a matching manifest. The
package's own SHA-256 (in the name of the exported file, and given back by the
import) is what to compare for that.

    manifest.json
    project.json               details, targets, contacts, controls
    audios/0001/job.json       the audio's data, cue points, edit history
    audios/0001/audio.wav      and transcript.json, transcript_edited.json,
                               summary.txt, call_record.xml, translations/*.json

One audio alone travels the same way: its manifest and a single audio folder,
without project.json.
"""
import asyncio
import hashlib
import json
import logging
import os
import re
import shutil
import tempfile
import uuid as uuid_lib
import zipfile
import zlib
from datetime import datetime, timedelta, timezone
from typing import IO, Optional

import asyncpg
from config import Settings
from database import get_db
from pydantic import BaseModel, Field, FiniteFloat, TypeAdapter, ValidationError
from repositories.call_record_repository import CallRecordRepository
from repositories.project_package_repository import ProjectPackageRepository
from repositories.project_repository import INTERRUPTED_STATES, RESUMABLE_STATES, ProjectRepository
from utils.audio_info import wav_seconds

from services.call_record import MAX_BYTES as MAX_CALL_RECORD_BYTES
from services.job_files import (
    audio_path,
    mark_summary_outdated,
    remove_job_files,
    summary_outdated,
    transcript_lock,
    translation_files,
)

logger = logging.getLogger(__name__)

FORMAT = "meetmemo-project"
TRANSCRIPTION_FORMAT = "meetmemo-transcription"
VERSION = 1
MANIFEST = "manifest.json"
PROJECT = "project.json"
TRANSCRIPTION_FOLDER = "audio"
# The most a file read into memory (JSON, summary) may take, unpacked.
MAX_DOCUMENT_BYTES = 100 * 1024 * 1024
_CHUNK = 1024 * 1024
_TRANSLATION_NAME = re.compile(r"[A-Za-z-]+(\.nllb)?\.json")


class PackageError(Exception):
    """Why the project cannot be exported, or the package not be imported."""


class _Segment(BaseModel):
    """What the application reads of a transcript's segment without checking."""

    text: Optional[str] = None
    speaker: Optional[str] = None
    start: Optional[FiniteFloat] = None
    end: Optional[FiniteFloat] = None


class _NamedNumbers(BaseModel):
    name: str
    numbers: list[str]


class _LanguageDetection(BaseModel):
    channels: Optional[list[dict]] = None


class _Transcription(BaseModel):
    """What the application reads of a completed audio's stored transcription."""

    language: Optional[str] = None
    # Strict: the database turns it into a number, and would fail on every listing.
    language_probability: Optional[float] = Field(None, strict=True, allow_inf_nan=False)
    language_detection: Optional[_LanguageDetection] = None
    duration: Optional[FiniteFloat] = None
    model_name: Optional[str] = None


class _Diarization(BaseModel):
    model: Optional[str] = None


class _CompletedJob(BaseModel):
    transcription_data: Optional[_Transcription] = None
    diarization_data: Optional[_Diarization] = None


_SEGMENTS = TypeAdapter(list[_Segment])
_NAMED_NUMBERS = TypeAdapter(list[_NamedNumbers])


def _text_files(settings: Settings, job_uuid: str) -> dict[str, str]:
    """An audio's text files: name in the package -> path on disk."""
    return {
        "transcript.json": os.path.join(settings.transcript_dir, f"{job_uuid}.json"),
        "transcript_edited.json": os.path.join(settings.transcript_edited_dir, f"{job_uuid}.json"),
        "summary.txt": os.path.join(settings.summary_dir, f"{job_uuid}.txt"),
    }


def _check_text(name: str, content: bytes) -> None:
    """Refuse a transcript, translation or summary the application could not read."""
    try:
        if name.endswith(".json"):
            _SEGMENTS.validate_python(json.loads(content))
        else:
            content.decode("utf-8")
    except (ValueError, RecursionError) as e:
        raise PackageError(f"{name} is not valid") from e


# ---------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------


class _Writer:
    """Writes a package, noting the SHA-256 of the very bytes that go into it."""

    def __init__(self, output: IO[bytes]):
        self.archive = zipfile.ZipFile(  # pylint: disable=consider-using-with
            output, "w", zipfile.ZIP_DEFLATED, compresslevel=1
        )
        self.files: dict[str, str] = {}

    def add(self, name: str, content: bytes) -> None:
        self.archive.writestr(name, content)
        self.files[name] = hashlib.sha256(content).hexdigest()

    def add_json(self, name: str, data) -> None:
        self.add(name, json.dumps(data, ensure_ascii=False, indent=1).encode("utf-8"))

    def add_file(self, name: str, path: str) -> None:
        digest = hashlib.sha256()
        with open(path, "rb") as source, self.archive.open(name, "w", force_zip64=True) as target:
            while chunk := source.read(_CHUNK):
                digest.update(chunk)
                target.write(chunk)
        self.files[name] = digest.hexdigest()

    def add_manifest(self, package_format: str) -> None:
        self.archive.writestr(MANIFEST, json.dumps({
            "format": package_format,
            "version": VERSION,
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "files": self.files,
        }, ensure_ascii=False, indent=1))


def _read_texts(settings: Settings, job_uuid: str) -> dict[str, bytes]:
    paths = _text_files(settings, job_uuid)
    for path in translation_files(settings.translation_dir, job_uuid):
        name = os.path.basename(path)[len(job_uuid) + 1:]
        if _TRANSLATION_NAME.fullmatch(name):  # not one still being made (".partial")
            paths[f"translations/{name}"] = path
    texts = {}
    for name, path in paths.items():
        try:
            with open(path, "rb") as f:
                texts[name] = f.read()
        except FileNotFoundError:
            continue
        _check_text(name, texts[name])
    return texts


async def _export_job(  # pylint: disable=too-many-arguments
    settings: Settings, writer: _Writer, folder: str, job_uuid: str, file_name: str,
    *, alone: bool = False,
) -> None:
    # No transcript is saved between reading its history and its files.
    async with transcript_lock:
        data = await ProjectPackageRepository().job(job_uuid)
        if data is None:
            raise PackageError(f"{file_name} was deleted during the export")
        if data["job"]["workflow_state"] in (*RESUMABLE_STATES, *INTERRUPTED_STATES):
            raise PackageError(f"{file_name} is still being processed")
        if alone:
            data["control"] = None  # it stays behind, with the project
            if data["job"]["workflow_state"] != "completed":
                raise PackageError(f"{file_name} is not transcribed")
        texts = await asyncio.to_thread(_read_texts, settings, job_uuid)
        data["summary_outdated"] = summary_outdated(settings, job_uuid)
    if data["job"]["workflow_state"] == "completed" and "transcript.json" not in texts:
        raise PackageError(f"The original transcript of {file_name} is missing")
    if data["call_record"]:
        stored = await CallRecordRepository().get_content(job_uuid)
        if not stored or hashlib.sha256(stored[1]).hexdigest() != data["call_record"]["sha256"]:
            raise PackageError(f"The call record of {file_name} does not match its SHA-256")
        texts["call_record.xml"] = stored[1]

    def write() -> None:
        writer.add_json(f"{folder}/job.json", data)
        for name, content in texts.items():
            writer.add(f"{folder}/{name}", content)
        writer.add_file(f"{folder}/audio.wav", audio_path(settings, job_uuid))

    try:
        await asyncio.to_thread(write)
    except FileNotFoundError as e:
        raise PackageError(f"The audio file of {file_name} is missing") from e


def _digest(output: IO[bytes]) -> str:
    output.seek(0)
    sha256 = hashlib.file_digest(output, "sha256").hexdigest()
    output.seek(0)
    return sha256


async def export_project(settings: Settings, project_uuid: str) -> tuple[IO[bytes], str]:
    """
    The project's package, as an open temporary file (gone once closed), and
    its SHA-256.

    Raises:
        PackageError: If an audio is still being processed, or a file is
            missing or damaged: a package is never made without it.
    """
    rows = ProjectPackageRepository()
    output = tempfile.TemporaryFile()  # pylint: disable=consider-using-with
    try:
        project = await rows.project(project_uuid)
        if project is None:
            raise PackageError("The project was deleted")
        writer = _Writer(output)
        with writer.archive:
            folders = []
            for number, job in enumerate(await ProjectRepository().jobs(project_uuid), 1):
                folders.append(f"audios/{number:04d}")
                await _export_job(
                    settings, writer, folders[-1], str(job["uuid"]), job["file_name"]
                )
            writer.add_json(PROJECT, {
                "project": project,
                "controls": await rows.controls(project_uuid),
                "audios": folders,
            })
            writer.add_manifest(FORMAT)
        return output, await asyncio.to_thread(_digest, output)
    except BaseException:
        output.close()
        raise


async def export_transcription(
    settings: Settings, job_uuid: str, file_name: str
) -> tuple[IO[bytes], str]:
    """One transcribed audio's package, like export_project's."""
    output = tempfile.TemporaryFile()  # pylint: disable=consider-using-with
    try:
        writer = _Writer(output)
        with writer.archive:
            await _export_job(
                settings, writer, TRANSCRIPTION_FOLDER, job_uuid, file_name, alone=True
            )
            writer.add_manifest(TRANSCRIPTION_FORMAT)
        return output, await asyncio.to_thread(_digest, output)
    except BaseException:
        output.close()
        raise


# ---------------------------------------------------------------------------
# Import
# ---------------------------------------------------------------------------


def _read(archive: zipfile.ZipFile, name: str, limit: int = MAX_DOCUMENT_BYTES) -> bytes:
    if archive.getinfo(name).file_size > limit:
        raise PackageError(f"{name} is too large")
    return archive.read(name)


def _verify(settings: Settings, archive: zipfile.ZipFile, package_format: str) -> set[str]:
    """Check the package against its manifest; the names of its (other) files."""
    kind = package_format.removeprefix("meetmemo-")
    names = archive.namelist()
    if MANIFEST not in names:
        raise PackageError(f"It is not a MeetMemo {kind} (no manifest)")
    manifest = json.loads(_read(archive, MANIFEST))
    if manifest["format"] != package_format or manifest["version"] != VERSION:
        raise PackageError(f"It is not a MeetMemo {kind}, or was made by another version")
    files = manifest["files"]
    differences = set(names) ^ {*files, MANIFEST}
    if differences or len(names) != len(set(names)):
        raise PackageError(
            "Its files are not those of its manifest: " + ", ".join(sorted(differences)[:5])
        )
    size = sum(info.file_size for info in archive.infolist())
    if size > shutil.disk_usage(settings.upload_dir).free:
        raise PackageError("There is not enough disk space for it")
    for name, expected in files.items():
        with archive.open(name) as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != expected:
                raise PackageError(f"{name} does not match its SHA-256")
    return set(files)


def _store_job_files(
    settings: Settings, archive: zipfile.ZipFile, files: set[str], folder: str, job_uuid: str
) -> None:
    """Unpack an audio's files under its new UUID."""
    paths = _text_files(settings, job_uuid)
    prefix = f"{folder}/translations/"
    for name in files:
        if name.startswith(prefix):
            target = name.removeprefix(prefix)
            if not _TRANSLATION_NAME.fullmatch(target):
                raise PackageError(f"{name} is not a translation")
            paths[f"translations/{target}"] = os.path.join(
                settings.translation_dir, f"{job_uuid}.{target}"
            )
    for name, path in paths.items():
        if f"{folder}/{name}" in files:
            content = _read(archive, f"{folder}/{name}")
            _check_text(name, content)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "wb") as f:
                f.write(content)
    with (archive.open(f"{folder}/audio.wav") as source,
          open(audio_path(settings, job_uuid), "wb") as target):
        shutil.copyfileobj(source, target, _CHUNK)


async def _import_job(  # pylint: disable=too-many-arguments,too-many-positional-arguments
    settings: Settings, conn, archive: zipfile.ZipFile, files: set[str], folder: str,
    job_uuid: str, owner: dict, controls: dict[str, str],
) -> None:
    """Store one audio: its files, its row and those that hang from it."""
    rows = ProjectPackageRepository()
    data = json.loads(await asyncio.to_thread(_read, archive, f"{folder}/job.json"))
    await asyncio.to_thread(_store_job_files, settings, archive, files, folder, job_uuid)
    if data.get("summary_outdated"):
        mark_summary_outdated(settings, job_uuid)
    job = {
        **data["job"], **owner, "uuid": job_uuid,
        "control_uuid": controls[data["control"]] if data["control"] else None,
        # Measured, not believed: the estimates of everyone's queue use it.
        "audio_seconds": await asyncio.to_thread(wav_seconds, audio_path(settings, job_uuid)),
    }
    if job["workflow_state"] == "completed":
        if f"{folder}/transcript.json" not in files:
            raise PackageError(f"{folder}/transcript.json is missing")
        _CompletedJob.model_validate(job)
    else:
        # Never straight into the queue: a retry is paid with a token, and
        # starts over without what an earlier run left.
        # shortcut: a hand-made package can call an audio completed, and that one is
        # then transcribed again for free; sign packages if tokens ever cost money.
        job |= {"workflow_state": "error", "status_code": 500,
                "transcription_data": None, "diarization_data": None}
    await rows.insert(conn, "jobs", job)
    for table in ("cue_points", "transcript_edits"):
        for row in data[table]:
            await rows.insert(conn, table, {**row, "job_uuid": job_uuid})
    if data["call_record"]:
        content = _read(archive, f"{folder}/call_record.xml", MAX_CALL_RECORD_BYTES)
        if hashlib.sha256(content).hexdigest() != data["call_record"]["sha256"]:
            raise PackageError(f"{folder}/call_record.xml does not match its SHA-256")
        await rows.insert(conn, "call_records", {
            **data["call_record"], "job_uuid": job_uuid, "content": "\\x" + content.hex(),
        })


# What a package that is not what it should be raises while it is read.
_DAMAGED = (
    # Not a ZIP, or one that cannot be unpacked (RuntimeError: encrypted).
    zipfile.BadZipFile, zlib.error, EOFError, RuntimeError,
    # Valid JSON, but not what a package has.
    KeyError, TypeError, AttributeError, ValueError, OverflowError, ValidationError,
    asyncpg.DataError, asyncpg.IntegrityConstraintViolationError,
)


async def import_transcription(
    settings: Settings, package: IO[bytes], user_uuid: str, retention_hours: int
) -> dict:
    """
    Store the package of one transcribed audio as a new audio of the user,
    outside any project, deleted ``retention_hours`` from now.

    Returns:
        {"uuid", "name", "sha256" (of the package)}.

    Raises:
        PackageError: If the package is damaged or not valid; nothing is kept.
    """
    job_uuid = str(uuid_lib.uuid4())
    try:
        digest = (await asyncio.to_thread(hashlib.file_digest, package, "sha256")).hexdigest()
        with zipfile.ZipFile(package) as archive:
            files = await asyncio.to_thread(_verify, settings, archive, TRANSCRIPTION_FORMAT)
            job = json.loads(_read(archive, f"{TRANSCRIPTION_FOLDER}/job.json"))["job"]
            if job["workflow_state"] != "completed":
                raise PackageError("Its audio is not transcribed")
            owner = {
                "project_uuid": None, "user_uuid": user_uuid,
                # The audio keeps its date, so its age cannot say when to delete it.
                "expires_at": (
                    datetime.now(timezone.utc) + timedelta(hours=retention_hours)
                ).isoformat(),
            }
            async with get_db() as conn, conn.transaction():
                await _import_job(
                    settings, conn, archive, files, TRANSCRIPTION_FOLDER, job_uuid, owner, {}
                )
    except BaseException as e:
        await remove_job_files(settings, job_uuid)
        if isinstance(e, _DAMAGED):
            logger.warning("Transcription package refused: %s: %s", type(e).__name__, e)
            raise PackageError("The file is damaged or is not a MeetMemo transcription") from e
        raise
    return {"uuid": job_uuid, "name": job["file_name"], "sha256": digest}


async def import_project(
    settings: Settings, package: IO[bytes], user_uuid: str, retention_days: int
) -> dict:
    """
    Store a package as a new project of the user (its audios get new UUIDs, so
    nothing that exists is ever replaced), expiring ``retention_days`` from now.

    Returns:
        {"uuid", "name", "audio_count", "sha256" (of the package)}.

    Raises:
        PackageError: If the package is damaged or not valid; nothing is kept.
    """
    rows = ProjectPackageRepository()
    project_uuid = str(uuid_lib.uuid4())
    job_uuids: list[str] = []
    try:
        digest = (await asyncio.to_thread(hashlib.file_digest, package, "sha256")).hexdigest()
        with zipfile.ZipFile(package) as archive:
            files = await asyncio.to_thread(_verify, settings, archive, FORMAT)
            data = json.loads(_read(archive, PROJECT))
            project = data["project"]
            for kind in ("targets", "contacts"):
                _NAMED_NUMBERS.validate_python(project[kind])
            async with get_db() as conn, conn.transaction():
                await rows.insert(conn, "projects", {
                    **project, "uuid": project_uuid, "user_uuid": user_uuid,
                    "expires_at": (
                        datetime.now(timezone.utc) + timedelta(days=retention_days)
                    ).isoformat(),
                })
                controls = {}
                for control in data["controls"]:
                    controls[control["name"]] = str(uuid_lib.uuid4())
                    await rows.insert(conn, "project_controls", {
                        **control, "uuid": controls[control["name"]],
                        "project_uuid": project_uuid,
                    })
                owner = {"project_uuid": project_uuid, "user_uuid": user_uuid, "expires_at": None}
                for folder in data["audios"]:
                    job_uuids.append(str(uuid_lib.uuid4()))
                    await _import_job(
                        settings, conn, archive, files, folder, job_uuids[-1], owner, controls
                    )
    except BaseException as e:
        for job_uuid in job_uuids:
            await remove_job_files(settings, job_uuid)
        if isinstance(e, _DAMAGED):
            logger.warning("Project package refused: %s: %s", type(e).__name__, e)
            raise PackageError("The file is damaged or is not a MeetMemo project") from e
        raise
    return {"uuid": project_uuid, "name": project["name"], "audio_count": len(job_uuids),
            "sha256": digest}
