"""Closing a project to new applications, and cancelling it."""

from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response

from app.core.access import Actor, DB, demonstration_environment
from app.core.commands import not_available
from app.projects.schemas import Empty, ProjectRead, RequiredReason

router = APIRouter(tags=["Supervisor workflow"], dependencies=[Depends(demonstration_environment)])


@router.post("/projects/{project_id}/close-applications", response_model=ProjectRead)
def close_applications(project_id: UUID, body: Empty, request: Request, response: Response, db: DB, user: Actor):
    not_available()


@router.post("/projects/{project_id}/cancel", response_model=ProjectRead)
def cancel_project(project_id: UUID, body: RequiredReason, request: Request, response: Response, db: DB, user: Actor):
    not_available()
