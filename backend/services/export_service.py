"""
Export service for Word and Markdown generation.

This service handles export file generation and provides methods
for generating summary and transcript exports in Word and Markdown formats.
"""
import json
import logging
import re
from datetime import datetime
from io import BytesIO
from typing import Optional

from config import Settings
from utils.docx_generator import generate_transcript_docx
from utils.markdown_generator import (
    generate_summary_markdown,
    generate_transcript_markdown,
)

logger = logging.getLogger(__name__)


class ExportService:
    """Service for export operations."""

    def __init__(self, settings: Settings):
        """
        Initialize ExportService.

        Args:
            settings: Application settings
        """
        self.settings = settings

    def generate_filename(
        self, file_name: str, extension: str, is_transcript_only: bool = False
    ) -> str:
        """An export's name, e.g. "Chamada_12_Transcript_2027-01-02_14-30.docx"."""
        title = re.sub(r'\.(mp3|wav|m4a|webm|ogg|flac|aac|mp4)$', '', file_name, flags=re.IGNORECASE)
        # Cut so the whole name fits a file system's 255 bytes, accents included.
        title = re.sub(r'[^\w-]+', '_', title)[:100].strip('_') or 'MeetMemo'
        kind = '_Transcript' if is_transcript_only else ''
        return f"{title}{kind}_{datetime.now(self.settings.timezone):%Y-%m-%d_%H-%M}.{extension}"

    def generate_summary_markdown_export(
        self,
        meeting_title: str,
        summary_content: str,
        transcript_json: str,
        generated_on: str = None,
        call_record: Optional[dict] = None,
        revision: Optional[str] = None,
        audio_hash: Optional[str] = None,
    ) -> BytesIO:
        """
        Generate Markdown export with summary and transcript.

        Args:
            meeting_title: Meeting title/filename
            summary_content: Summary text
            transcript_json: JSON string of transcript data
            generated_on: Optional formatted timestamp

        Returns:
            BytesIO buffer containing the Markdown
        """
        transcript_data = json.loads(transcript_json) if transcript_json else []

        return generate_summary_markdown(
            meeting_title,
            summary_content,
            transcript_data,
            generated_on,
            self.settings,
            call_record=call_record,
            revision=revision,
            audio_hash=audio_hash,
        )

    def generate_transcript_markdown_export(
        self,
        meeting_title: str,
        transcript_json: str,
        generated_on: str = None,
        call_record: Optional[dict] = None,
        revision: Optional[str] = None,
        audio_hash: Optional[str] = None,
        only_lines: bool = False,
    ) -> BytesIO:
        """
        Generate Markdown export with transcript only (no summary).

        Args:
            meeting_title: Meeting title/filename
            transcript_json: JSON string of transcript data
            generated_on: Optional formatted timestamp
            only_lines: Leave out all but the transcript's lines

        Returns:
            BytesIO buffer containing the Markdown
        """
        transcript_data = json.loads(transcript_json) if transcript_json else []

        return generate_transcript_markdown(
            meeting_title,
            transcript_data,
            generated_on,
            self.settings,
            call_record=call_record,
            revision=revision,
            audio_hash=audio_hash,
            only_lines=only_lines,
        )

    def generate_transcript_docx_export(
        self,
        meeting_title: str,
        transcript_json: str,
        generated_on: str = None,
        call_record: Optional[dict] = None,
        template: Optional[bytes] = None,
        revision: Optional[str] = None,
        audio_hash: Optional[str] = None,
        only_lines: bool = False,
        case: Optional[dict] = None,
    ) -> BytesIO:
        """
        Generate DOCX export with transcript only (no summary), in the
        administrator's Word template when there is one.

        Args:
            meeting_title: Meeting title/filename
            transcript_json: JSON string of transcript data
            generated_on: Optional formatted timestamp
            only_lines: Leave out all but the transcript's lines

        Returns:
            BytesIO buffer containing the DOCX file
        """
        transcript_data = json.loads(transcript_json) if transcript_json else []

        return generate_transcript_docx(
            meeting_title,
            transcript_data,
            generated_on,
            self.settings,
            call_record=call_record,
            template=template,
            revision=revision,
            audio_hash=audio_hash,
            only_lines=only_lines,
            case=case,
        )
