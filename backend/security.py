"""Security utilities for input validation and sanitization."""
import re
from pathlib import Path

from fastapi import HTTPException


def sanitize_filename(filename: str, max_length: int = 255) -> str:
    """
    Sanitize filename to prevent path traversal and other attacks.

    Args:
        filename: The filename to sanitize
        max_length: Maximum allowed filename length

    Returns:
        Sanitized filename

    Raises:
        HTTPException: If filename is invalid
    """
    if not filename or not filename.strip():
        raise HTTPException(status_code=400, detail="Filename cannot be empty")

    # Get just the filename, removing any path components
    filename = Path(filename).name

    # Check for path traversal attempts
    if ".." in filename or "/" in filename or "\\" in filename:
        raise HTTPException(
            status_code=400,
            detail="Invalid filename: path traversal detected"
        )

    # Remove or replace dangerous characters, keep only safe ones
    # Allow: alphanumeric, spaces, hyphens, underscores, periods
    safe_filename = re.sub(r'[^\w\s\-\.]', '', filename)

    if not safe_filename or safe_filename != filename:
        raise HTTPException(
            status_code=400,
            detail="Invalid filename: contains illegal characters"
        )

    # Limit length
    if len(safe_filename) > max_length:
        raise HTTPException(
            status_code=400,
            detail=f"Filename too long: maximum {max_length} characters"
        )

    # Ensure filename has an extension
    if '.' not in safe_filename:
        raise HTTPException(
            status_code=400,
            detail="Filename must have an extension"
        )

    return safe_filename


def sanitize_log_data(data: str) -> str:
    """
    What logs may say about sensitive data (a transcript): its size, never its content.

    Args:
        data: The data to sanitize

    Returns:
        Sanitized string safe for logging
    """
    if not data:
        return "[empty]"

    return f"[{len(data)} chars]"
