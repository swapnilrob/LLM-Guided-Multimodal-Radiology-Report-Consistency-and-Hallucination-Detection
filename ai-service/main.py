import os

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

load_dotenv()

from routers import claims, consistency, correction, hallucination  # noqa: E402
from routers.llm_client import get_model  # noqa: E402

app = FastAPI(
    title="Radiology Hallucination Detection AI Service",
    description="Multimodal AI pipeline for radiology report consistency and hallucination detection",
    version="1.1.0",
)

# Only the Express backend calls this service. Extra origins can be added with
# AI_CORS_ORIGINS (comma separated), e.g. when the backend runs in Docker.
cors_origins = [
    origin.strip()
    for origin in os.getenv("AI_CORS_ORIGINS", "http://localhost:5000").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(claims.router)
app.include_router(hallucination.router)
app.include_router(consistency.router)
app.include_router(correction.router)


@app.get("/health")
async def health_check():
    return {
        "status": "ok",
        "message": "AI service is running",
        "model": get_model(),
    }
