import os
import json
import io
from pathlib import Path

from fastapi import FastAPI, File, UploadFile, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import HTMLResponse
from google import genai
from google.genai import types
from PIL import Image
from dotenv import load_dotenv

load_dotenv()

GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-1.5-flash")
client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))

app = FastAPI(title="KYC Document Extractor")
app.mount("/static", StaticFiles(directory="static"), name="static")

EXTRACTION_PROMPT = """You are a KYC document analysis expert specializing in Belgian identity documents.

Analyze the provided document image and return structured data.

Step 1 — Identify the document type:
- "belgian_id"       Belgian National Identity Card (eID)
- "drivers_license"  Belgian or EU Driver's License
- "passport"         Any country's passport (including Belgian)
- "unknown"          Cannot determine

Step 2 — Extract all visible fields with a confidence score per field (0.0 = not readable, 1.0 = certain).

Return ONLY valid JSON — no markdown, no explanation — in this exact schema:

{
  "document_type": "<type>",
  "document_type_confidence": <0.0-1.0>,
  "fields": {
    "<field_name>": {
      "value": "<extracted string or null if absent/unreadable>",
      "confidence": <0.0-1.0>
    }
  },
  "mrz": {
    "line_1": { "value": "<MRZ text or null>", "confidence": <0.0-1.0> },
    "line_2": { "value": "<MRZ text or null>", "confidence": <0.0-1.0> },
    "line_3": { "value": "<MRZ text or null>", "confidence": <0.0-1.0> }
  },
  "warnings": ["<any image quality or data issues>"],
  "overall_quality_score": <0.0-1.0>
}

Field names per document type:

belgian_id:
  surname, given_names, nationality, date_of_birth, place_of_birth,
  sex, date_of_issue, date_of_expiry, card_number, national_registry_number,
  chip_number (if visible)

drivers_license:
  surname, given_names, date_of_birth, place_of_birth, date_of_issue,
  date_of_expiry, license_number, issuing_authority, issuing_country,
  categories, address

passport:
  surname, given_names, nationality, date_of_birth, place_of_birth,
  sex, date_of_issue, date_of_expiry, passport_number, personal_number,
  issuing_country, issuing_authority

Rules:
- Use null for any field not present or unreadable (set confidence <= 0.3)
- Dates: preserve the format exactly as printed (e.g. "15.03.1990" or "15 MAR 1990")
- Never invent or hallucinate values
- MRZ: transcribe character-for-character, including < padding
- If no document is visible, set document_type to "unknown" and all fields to null
"""

SUPPORTED_MIME_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}
MAX_FILE_SIZE_BYTES  = 10 * 1024 * 1024  # 10 MB


@app.get("/", response_class=HTMLResponse)
async def root():
    return Path("static/index.html").read_text(encoding="utf-8")


@app.get("/health")
async def health():
    return {"status": "ok", "model": GEMINI_MODEL, "provider": "Google Gemini"}


@app.post("/extract")
async def extract_document(file: UploadFile = File(...)):
    if file.content_type not in SUPPORTED_MIME_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{file.content_type}'. Upload a JPEG, PNG, or WebP image.",
        )

    content = await file.read()
    if len(content) > MAX_FILE_SIZE_BYTES:
        raise HTTPException(status_code=400, detail="File exceeds 10 MB limit.")

    try:
        image = Image.open(io.BytesIO(content))
        response = client.models.generate_content(
            model=GEMINI_MODEL,
            contents=[EXTRACTION_PROMPT, image],
            config=types.GenerateContentConfig(temperature=0),
        )
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Gemini error: {exc}")

    raw = response.text.strip()

    # Strip ```json ... ``` fences if the model wraps output
    if raw.startswith("```"):
        lines = raw.splitlines()
        raw = "\n".join(lines[1:-1] if lines[-1].strip() == "```" else lines[1:])

    try:
        result = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Model returned non-JSON output: {exc}. Raw: {raw[:300]}",
        )

    result["_meta"] = {
        "model": GEMINI_MODEL,
        "provider": "Google Gemini",
        "filename": file.filename,
        "input_tokens":  response.usage_metadata.prompt_token_count if response.usage_metadata else None,
        "output_tokens": response.usage_metadata.candidates_token_count if response.usage_metadata else None,
    }

    return result
