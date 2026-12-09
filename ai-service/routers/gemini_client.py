#tried with gemini but didnt work; so changed it to openrouter.
#file name remains unchanged to avoid updating every import — renaming is cosmetic and can be done later.

import os
from openai import OpenAI
from dotenv import load_dotenv

load_dotenv()

# Initialize the OpenRouter client (OpenAI-compatible)
client = OpenAI(
    base_url="https://openrouter.ai/api/v1",
    api_key=os.getenv("OPENROUTER_API_KEY"),
)

MODEL = os.getenv("AI_MODEL", "google/gemma-4-31b-it:free")


def get_client():
    return client


def get_model():
    return MODEL


def resolve_model(requested_model=None):
    """Model chosen in the admin Model Config, or AI_MODEL from .env if none was sent."""
    if requested_model and str(requested_model).strip():
        return str(requested_model).strip()
    return MODEL


def resolve_temperature(requested_temperature, default):
    """Temperature chosen in the admin Model Config, or this stage's own default."""
    if requested_temperature is None:
        return default
    return requested_temperature
