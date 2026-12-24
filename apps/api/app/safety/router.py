"""Safety reports: people raise them, administrators handle them."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response

from app.core.access import Actor, DB, demonstration_environment
from app.core.commands import not_available
from app.safety.schemas import (
    ReportActionCreate, ReportCase, ReportCasePage, ReportCreate, ReportStatus, ReportSummary, ReportSummaryPage,
)

router = APIRouter(tags=["Safety"], dependencies=[Depends(demonstration_environment)])


@router.post("/reports", status_code=201, response_model=ReportSummary)
def create_report(body: ReportCreate, request: Request, response: Response, db: DB, user: Actor):
    not_available()


@router.get("/me/reports", response_model=ReportSummaryPage)
def my_reports(response: Response, db: DB, user: Actor):
    not_available()


@router.get("/admin/reports", response_model=ReportCasePage)
def report_queue(response: Response, db: DB, user: Actor, status: Annotated[ReportStatus | None, Query()] = None):
    not_available()


@router.get("/admin/reports/{report_id}", response_model=ReportCase)
def report_case(report_id: UUID, response: Response, db: DB, user: Actor):
    not_available()


@router.post("/admin/reports/{report_id}/actions", status_code=201, response_model=ReportCase)
def act_on_report(report_id: UUID, body: ReportActionCreate, request: Request, response: Response, db: DB, user: Actor):
    not_available()
