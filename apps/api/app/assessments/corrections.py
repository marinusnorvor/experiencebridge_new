"""Corrections to a review. The original stays; a new record replaces it as the current one."""

from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response

from app.assessments.schemas import (
    MentorReviewCorrection, MentorReviewView, OrganizationReviewCorrection, OrganizationReviewRead,
)
from app.core.access import Actor, DB, demonstration_environment
from app.core.commands import not_available

router = APIRouter(tags=["Assessments & Reviews"], dependencies=[Depends(demonstration_environment)])


@router.post("/mentor-reviews/{review_id}/corrections", status_code=201, response_model=MentorReviewView)
def correct_mentor_review(review_id: UUID, body: MentorReviewCorrection, request: Request, response: Response, db: DB, user: Actor):
    not_available()


@router.post("/organization-reviews/{review_id}/corrections", status_code=201, response_model=OrganizationReviewRead)
def correct_organization_review(review_id: UUID, body: OrganizationReviewCorrection, request: Request, response: Response, db: DB, user: Actor):
    not_available()
