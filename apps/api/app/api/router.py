"""Central API router registry and domain module manifest."""

from __future__ import annotations

from fastapi import APIRouter

from app import (
    applications,
    assessments,
    identity,
    mentorship,
    organizations,
    passports,
    projects,
)
from app.core.domains import DomainModuleSpec
from app.api.health import router as health_router
from app.administration.router import router as administration_router
from app.assessments.corrections import router as corrections_router
from app.identity.account import router as account_router
from app.identity.auth_router import router as authentication_router
from app.organizations.router import router as organizations_router
from app.passports.router import router as passports_router
from app.projects.lifecycle import router as lifecycle_router
from app.safety.router import router as safety_router

DOMAIN_MODULES: tuple[DomainModuleSpec, ...] = (
    identity.MODULE_SPEC,
    organizations.MODULE_SPEC,
    projects.MODULE_SPEC,
    applications.MODULE_SPEC,
    mentorship.MODULE_SPEC,
    assessments.MODULE_SPEC,
    passports.MODULE_SPEC,
)

api_v1_router = APIRouter(prefix="/api/v1")
api_v1_router.include_router(health_router)
api_v1_router.include_router(authentication_router)
api_v1_router.include_router(organizations_router)
api_v1_router.include_router(administration_router)
for domain_pkg in (
    identity,
    projects,
    applications,
    mentorship,
    assessments,
):
    api_v1_router.include_router(domain_pkg.router)
for extra_router in (account_router, lifecycle_router, corrections_router, passports_router, safety_router):
    api_v1_router.include_router(extra_router)
