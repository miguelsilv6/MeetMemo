"""
Repository layer for data access.

Repositories wrap database operations with domain-focused interfaces,
providing a clean abstraction over the database module.
"""
from .job_repository import JobRepository

__all__ = ['JobRepository']
