"""BayaanAI FastAPI Application Entry Point."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.database import init_db
from app.routers import auth_router, projects_router, studio_router, system_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("bayaanai")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    get_settings().validate_runtime_security()
    init_db()
    yield


settings = get_settings()
app = FastAPI(
    title="BayaanAI API",
    description="Code-Switched Urdu-English Lecture & Meeting Summarizer API",
    version=settings.app_version,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", request.method, request.url.path, exc_info=exc)
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error. Please try again later."},
    )

app.include_router(system_router.router)
app.include_router(auth_router.router)
app.include_router(projects_router.router)
app.include_router(studio_router.router)
