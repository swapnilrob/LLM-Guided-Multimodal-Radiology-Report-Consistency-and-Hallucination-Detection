<div align="center">

# LLM-Guided Multimodal Radiology Report Consistency and Hallucination Detection

### Detecting AI-Generated Errors in Chest X-Ray Reports Through Multimodal Cross-Verification

A full-stack research platform that extracts clinical claims from a radiology report, checks each claim against the chest X-ray using a multimodal LLM, maps claims to anatomical regions, finds contradictions between the Findings and Impression sections, scores the report's reliability (0–100), and drafts a corrected report for clinician review.

**Undergraduate Thesis · BRAC University**

[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.141-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose_9-47A248?logo=mongodb&logoColor=white)](https://mongoosejs.com/)
[![Status](https://img.shields.io/badge/Status-In%20Development-orange)]()

</div>

---

## The Problem

AI-generated radiology reports are becoming common in clinical workflows, but they can contain **hallucinated findings**: clinically plausible statements that have no basis in the actual medical image. A report might say "lungs are clear bilaterally" when the X-ray shows opacities, or "no pleural effusion" when one is visible. These errors carry real clinical risk.

This platform addresses two failure modes:

1. **Image–report hallucination**: claims in the report that the chest X-ray does not support
2. **Internal inconsistency**: contradictions between the Findings and Impression sections of the same report (for example, a finding described in Findings but negated in Impression)

---

## How It Works

Every submitted report goes through a **6-stage pipeline**. Four stages are LLM calls to the FastAPI service, one stage (anatomical mapping) is returned inside the hallucination-detection call, and one stage (reliability scoring) is a deterministic formula computed in the Express backend.

```mermaid
flowchart LR
    IN["Chest X-ray<br/>+ report text"] --> S1["1. Claim Extraction<br/>(LLM, text)"]
    S1 --> S2["2. Hallucination Detection<br/>(multimodal LLM, image + claims)"]
    S2 --- S3["3. Anatomical Mapping<br/>(region + bounding box,<br/>same call as stage 2)"]
    S2 --> S4["4. Consistency Checking<br/>(LLM, Findings vs Impression)"]
    S4 --> S5["5. Reliability Scoring<br/>(formula in backend)"]
    S5 --> S6["6. Report Correction<br/>(LLM, text)"]
    S6 --> OUT["Verdicts + explanations<br/>+ score + corrected draft"]
    OUT --> DOC["Clinician review:<br/>Accept / Overrule & Edit /<br/>Mark as Valid"]
```

### Stage Details

| # | Stage | Where it runs | Input | Output |
|---|---|---|---|---|
| 1 | **Claim Extraction** | `POST /claims/extract` | Report text | Atomic clinical claims, each tagged with an anatomical region |
| 2 | **Hallucination Detection** | `POST /hallucination/detect` | X-ray image URL + all claims (one multimodal call) | Per-claim verdict (`supported` / `uncertain` / `hallucinated`), risk score (0–100), explanation |
| 3 | **Anatomical Mapping** | Returned by the stage 2 call | Claim regions from stage 1 + the image | Bounding box per claim, as percentages of image width/height, drawn on the X-ray in the results view |
| 4 | **Consistency Checking** | `POST /consistency/check` and/or `POST /consistency/pairwise` | Report text, or the extracted claims | Contradictions, each with the two sentences and an explanation. Mode chosen in Admin → Model Config: Findings vs Impression (default), pairwise claim comparison (every pair of claims, optional multi-pass voting), or both |
| 5 | **Reliability Scoring** | Express backend (`pipelineService.js`) | Stage 2 verdicts + stage 4 violation count | Reliability score (0–100) |
| 6 | **Report Correction** | `POST /correction/correct` | Original report + flagged claims + violations | Corrected report + list of changes. Runs only when at least one claim is not `supported` or a violation was found |

Risk score meaning: 0 = fully supported by the image, 50 = cannot confirm or deny, 100 = clearly contradicted. Stages 1, 2 and 4 use temperature 0.2 (pairwise checks 0.0); stage 6 uses 0.3.

**Confidence (F09).** Claims that come back `uncertain` or with a risk score of 30–70 are re-checked k = 5 times at temperature 0.7 (`POST /hallucination/resample`). The share of samples that agree with the verdict is stored as `confidence`, with a 95% Wilson interval in `confidenceInterval`. Admins can sample every claim or switch this off.

**Location check (F04).** Claims that name a region get one more AI call (`POST /hallucination/locations`): is the finding where the report says it is? The result is stored in `locationCheck`, shown as "Location error", and changes neither the verdict nor the reliability score. It can be switched off in Admin → Model Config.

**Attribution.** Each hallucinated claim is tagged `flaggedBy: 'stage2'`, each violation `flaggedBy: 'stage4'`, and every analysis stores `detectionSource` (stage2 / stage4 / both / none) and `pipelineMeta` (model and settings used).

### Reliability Score

```
base    = (supported × 100 + uncertain × 50 + hallucinated × 0) / total_claims
penalty = min(violation_count × 10, 30)
score   = max(round(base − penalty), 0)
```

| Score | Band | Suggested action |
|---|---|---|
| 66–100 | High (green) | Quick review |
| 36–65 | Moderate (orange) | Review flagged claims and the corrected draft |
| 0–35 | Low (red) | Review the whole report against the image |

The bands are provisional. Because the base score averages over all claims, a single hallucinated claim in a long report can still land in the green band (see [Evaluation](#evaluation)).

### Pipeline Status and Retries

The backend updates `Analysis.status` as it runs: `processing` → `extracting_claims` → `detecting_hallucinations` → `checking_consistency` → `generating_correction` → `complete` (or `failed`). Status changes are pushed over Socket.io; the progress page also polls every 10 seconds as a fallback.

OpenRouter rate limits are handled in two layers. The AI service returns HTTP 429 (with `Retry-After` when the provider sends one) and retries an invalid-JSON answer once. `aiService.js` retries a 429 up to `AI_MAX_RETRIES` times (default 5) with exponential backoff and jitter, retries 502/503/504 twice, and never retries other 4xx errors; if the retries are exhausted, `pipelineService.js` restarts that stage up to 3 times. All numbers are env variables (see `.env.example`).

**Batch analysis (F11).** `POST /api/batches` takes 2–10 image–report pairs; they are processed one after another and the batch page ranks them by reliability score.

---

## Evaluation

The Pre-Thesis 2 evaluation ran the full pipeline (through the backend API) on 200 IU-Xray samples. Scripts live in `evaluation/scripts/`; see `evaluation/README.md` for the full workflow (balanced test set, run ids, correction-quality and attribution scoring).

**Data.** 200 reports from IU-Xray, one frontal X-ray each, converted to grayscale PNG and resized so the longest side is at most 1024 px. 100 reports were left unchanged and 100 were corrupted by a rule-based script (`build_ground_truth.py`, fixed random seed) with one of four error types: fabrication (32), negation (28), contradiction (39) and anatomy swap (1).

**Scoring.** Report-level, binary. A report counts as flagged when at least one claim is `hallucinated`; for contradiction-type samples, a consistency violation also counts (`score_results.py`).

| Metric | Value | 95% CI |
|---|---|---|
| Precision | 82.4% (61/74) | 72.2–89.4% |
| Recall | 61.0% (61/100) | 51.2–70.0% |
| F1 | 70.1% | 61.8–77.4% |
| Accuracy | 74.0% (148/200) | 67.5–79.6% |

| Corruption type | Detected |
|---|---|
| Fabrication | 32/32 (100%) |
| Negation | 21/28 (75%) |
| Contradiction | 7/39 (18%) |
| Anatomy swap | 1/1 (single sample, not conclusive) |

Mean reliability score: 94.3 for clean reports and 79.2 for corrupted reports. 32 of the 39 missed reports are contradiction-type, so consistency checking is the main target for improvement. Correction quality was not measured in this round.

---

## Tech Stack

| Layer | Technology | Purpose |
|---|---|---|
| **Frontend** | React 19, React Router 7, Tailwind CSS 3, Recharts 3, Lucide icons | Upload UI, pipeline progress, results view, history, analytics, admin panel |
| **Backend API** | Express 5, Node.js, Mongoose 9 | Auth, sessions, analysis CRUD, pipeline orchestration, reliability scoring |
| **AI Service** | Python FastAPI, OpenAI SDK pointed at the OpenRouter API | Claim extraction, hallucination detection + anatomical mapping, consistency checking, report correction |
| **Database** | MongoDB (Mongoose ODM) | Users, analyses, audit logs, sessions, teams, annotations |
| **Image Storage** | Cloudinary | Chest X-ray hosting; the model receives the image by URL |
| **Security** | JWT (access + refresh), TOTP 2FA (Speakeasy), AES-256-CBC, Helmet, express-rate-limit | Auth, data protection, audit trail |

### Default AI Model

`google/gemma-4-31b-it:free` via [OpenRouter](https://openrouter.ai/), set through `AI_MODEL` in `.env`. Because the AI service uses the OpenAI SDK against OpenRouter's API, switching models only requires changing that variable. The same model is used for every LLM stage, with a different prompt per stage.

---

## Security Architecture

| Feature | Implementation |
|---|---|
| **Authentication** | JWT access + refresh token pair; refresh token in an httpOnly cookie |
| **Two-Factor Auth** | Authenticator app (TOTP) or codes by email, with ten one-time recovery codes. `REQUIRE_2FA=true` makes it mandatory for clinicians and admins |
| **Token rotation** | Each refresh token works once; using an old one ends the session and alerts the admins |
| **Data Encryption** | Report text encrypted at rest with AES-256-CBC (random IV per record) |
| **Rate Limiting** | express-rate-limit: 5 / min on login, register and 2FA; 10 new analyses / hour and 3 batches / hour per user; 300 requests / 15 min per IP on `/api` (all configurable in `.env`) |
| **Data Retention** | Users choose auto-deletion after 7, 30 or 90 days; admins can set a system-wide limit. Deleting an analysis also removes its image, comments, feedback, annotations, shares and notifications |
| **Upload Validation** | Type, size and file-signature (magic byte) checks. JPEG/PNG up to 10 MB; DICOM up to 40 MB is converted to PNG and its patient data dropped |
| **Private Images** | Optional (`CLOUDINARY_SIGNED_URLS=true`): new X-rays have no public URL and are served through signed links that expire |
| **Alerts** | Sign-ins from a new device or country (user), and repeated failed sign-ins or mass deletions (admins) |
| **Audit Logging** | Append-only; optionally in its own database (`AUDIT_MONGODB_URI`). Auth, 2FA, session, analysis and admin actions logged with user ID, IP and timestamp |
| **RBAC** | Three roles: `general_user`, `clinician`, `admin`, enforced in middleware |

---

## Project Structure

```
├── client/                         # React frontend (CRA + Tailwind)
│   ├── src/
│   │   ├── api/                    # Axios instance + auth, analysis, admin endpoint modules
│   │   ├── components/
│   │   │   ├── common/             # ReliabilityGauge, StatusBadge, SectionHeader
│   │   │   ├── layout/             # Layout, Navbar, Sidebar, NotificationDropdown
│   │   │   └── results/            # ClaimRow, ImageViewer (bounding boxes), ReportComparison
│   │   ├── context/                # AuthContext, ThemeContext
│   │   ├── pages/
│   │   │   ├── admin/              # 8 admin sub-pages: users, model config, quotas, metrics,
│   │   │   │                       #   audit logs, announcements, feedback, research export
│   │   │   ├── LoginPage.jsx, RegisterPage.jsx, TwoFactorPage.jsx
│   │   │   ├── DashboardPage.jsx
│   │   │   ├── UploadPage.jsx      # Drag-and-drop X-ray + report text submission
│   │   │   ├── ProcessingPage.jsx  # Pipeline progress (live over Socket.io)
│   │   │   ├── ResultsPage.jsx     # Claim verdicts, image viewer, report comparison
│   │   │   ├── HistoryPage.jsx     # Past analyses
│   │   │   ├── AnalyticsPage.jsx   # Usage charts (Recharts)
│   │   │   ├── SettingsPage.jsx
│   │   │   └── AdminPage.jsx
│   │   └── utils/                  # PDF export
│   └── package.json
│
├── server/                         # Express backend (CommonJS)
│   ├── config/                     # MongoDB + Cloudinary setup
│   ├── controllers/                # Auth, analysis, admin, session, 2FA
│   ├── middleware/                 # JWT protect, rate limiter, upload validator
│   ├── models/                     # 10 Mongoose schemas
│   ├── routes/                     # Auth, analysis, session, admin
│   ├── services/
│   │   ├── pipelineService.js      # 6-stage pipeline orchestrator + reliability score, step restarts
│   │   ├── aiService.js            # HTTP client to FastAPI with 429 retry logic
│   │   ├── batchService.js         # F11 batch queue
│   │   ├── analysisCleanupService.js # F19 auto-deletion, full delete (M7)
│   │   └── cloudinaryService.js    # Image upload / delete
│   ├── utils/                      # AES-256 encryption, audit logger
│   └── server.js                   # Entry point
│
├── ai-service/                     # Python FastAPI microservice
│   ├── main.py                     # App + CORS + router registration
│   ├── routers/
│   │   ├── claims.py               # POST /claims/extract           (stage 1)
│   │   ├── hallucination.py        # POST /hallucination/detect     (stages 2 + 3), /hallucination/resample (F09)
│   │   ├── consistency.py          # POST /consistency/check        (stage 4), /consistency/pairwise
│   │   ├── correction.py           # POST /correction/correct       (stage 6)
│   │   └── llm_client.py           # OpenRouter client (OpenAI SDK), JSON retry, HTTP 429 mapping
│   ├── tests/                      # pytest
│   └── requirements.txt
│
├── evaluation/                     # IU-Xray evaluation (see evaluation/README.md)
│   ├── scripts/                    # subset selection, image prep, ground truth, run + score, charts
│   └── charts/                     # confusion matrix, detection by type, metrics, score distribution
│
├── .env.example                    # All required environment variables
└── .gitignore
```

---

## Local Development

### Prerequisites

- **Node.js 18+** and **npm**
- **Python 3.10+** and **pip**
- **MongoDB** (local or [Atlas](https://cloud.mongodb.com/) free tier)
- A [Cloudinary](https://cloudinary.com/) account (free tier works)
- An [OpenRouter](https://openrouter.ai/) API key (free models available)

### 1. Clone

```bash
git clone https://github.com/swapnilrob/LLM-Guided-Multimodal-Radiology-Report-Consistency-and-Hallucination-Detection.git
cd LLM-Guided-Multimodal-Radiology-Report-Consistency-and-Hallucination-Detection
```

### 2. Environment Variables

```bash
cp .env.example .env
```

Fill in these values in `.env`:

```env
# Server
PORT=5000
NODE_ENV=development
CLIENT_URL=http://localhost:3000
MONGODB_URI=mongodb://localhost:27017/radiology-hallucination-detector

# Auth
JWT_SECRET=<random-string-32-chars-min>
JWT_REFRESH_SECRET=<another-random-string>

# Cloudinary (from your dashboard)
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret

# AI Service
AI_SERVICE_URL=http://localhost:8000
OPENROUTER_API_KEY=your_openrouter_key
AI_MODEL=google/gemma-4-31b-it:free

# Encryption (generate: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
ENCRYPTION_KEY=<64-char-hex-string>

# Email (optional): sign-in codes, password resets, notifications
EMAIL_USER=
EMAIL_PASS=

# Frontend
REACT_APP_API_URL=http://localhost:5000
```

### 3. Start the AI Service

```bash
cd ai-service
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

### 4. Start the Backend

```bash
cd server
npm install
npm run dev
```

### 5. Start the Frontend

```bash
cd client
npm install
npm start
```

The app opens at `http://localhost:3000`.

### Tests

```bash
cd server && npm test                                   # Jest + Supertest (no database needed)
cd client && npm test -- --watchAll=false               # React Testing Library
cd ai-service && pip install -r requirements-dev.txt && python -m pytest -q
```

The same checks run on GitHub Actions for every push and pull request (`.github/workflows/ci.yml`).

The tests in `server/tests/integration.test.js` use a real MongoDB. They run when `TEST_MONGODB_URI` is set, and **empty that database**, so never point it at a real one:

```bash
cd server && TEST_MONGODB_URI=mongodb://127.0.0.1:27017/test-db npm test
```

### Docker

```bash
docker compose up --build      # MongoDB, AI service, backend and frontend
```

`server/.env` and `ai-service/.env` must exist; the compose file points the backend at the `mongo` and `ai-service` containers.

---

## API Reference

All backend routes are under `/api`. `GET /api/health` returns the server status.

### Auth: `/api/auth`

| Method | Endpoint | Access | Description |
|---|---|---|---|
| `POST` | `/register` | Public | Create account |
| `POST` | `/login` | Public | Get JWT access + refresh tokens |
| `POST` | `/refresh` | Public | Rotate access token via refresh cookie |
| `POST` | `/logout` | Public | Clear refresh cookie |
| `GET` | `/me` | Private | Current user profile |
| `POST` | `/2fa/setup` | Private | Generate TOTP secret + QR code |
| `POST` | `/2fa/verify` | Private | Verify TOTP code and enable 2FA |
| `POST` | `/2fa/disable` | Private | Disable 2FA |

### Sessions: `/api/sessions`

| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/` | Private | List the user's active sessions |
| `DELETE` | `/:sessionId` | Private | Revoke a session |

### Analyses: `/api/analyses`

| Method | Endpoint | Access | Description |
|---|---|---|---|
| `POST` | `/` | Private | Submit X-ray image (`image` field) + report text; starts the pipeline |
| `GET` | `/` | Private | List the user's analyses (summary view) |
| `GET` | `/:id` | Private | Full analysis: claims, verdicts, bounding boxes, violations, score, corrected report |
| `DELETE` | `/:id` | Private | Delete an analysis |

### Admin: `/api/admin` (admin role only)

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/metrics` | System metrics |
| `GET` | `/users` | List all users |
| `PATCH` | `/users/:id/role` | Change user role |
| `PATCH` | `/users/:id/suspend` | Suspend / reactivate account |
| `DELETE` | `/users/:id` | Delete user |
| `PATCH` | `/users/:id/quota` | Update storage quota |
| `GET` | `/audit-logs` | Search audit logs |
| `GET` | `/announcements` | List announcements |
| `POST` | `/announcements` | Create announcement |
| `DELETE` | `/announcements/:id` | Delete announcement |
| `GET` | `/model-config` | Current model configuration |
| `PUT` | `/model-config` | Update model configuration |
| `GET` | `/feedback` | User feedback inbox |
| `GET` | `/research-export` | Aggregate statistics of completed analyses (optional `dateFrom` / `dateTo`) |

### AI Service (internal): FastAPI on `:8000`

| Method | Endpoint | Stage | Description |
|---|---|---|---|
| `POST` | `/claims/extract` | 1 | Extract atomic clinical claims with anatomical regions |
| `POST` | `/hallucination/detect` | 2 + 3 | Verify all claims against the X-ray; returns verdicts, risk scores, explanations, bounding boxes |
| `POST` | `/consistency/check` | 4 | Find Findings ↔ Impression contradictions |
| `POST` | `/correction/correct` | 6 | Generate corrected report + list of changes |
| `GET` | `/health` | | Service health + current model name |

Stage 5 (reliability scoring) has no endpoint; it is computed in the backend.

---

## Data Models

| Model | Purpose |
|---|---|
| `User` | Accounts with roles (general_user / clinician / admin), 2FA, storage quota |
| `Analysis` | Core entity: image URL, encrypted report, claims (verdict, risk score, region, bounding box, explanation), consistency violations, reliability score, corrected report, pipeline status |
| `Session` | Login sessions for token management |
| `AuditLog` | Action log (who did what, when, from where) |
| `Feedback` | User feedback on analysis quality |
| `Annotation` | Clinician annotations on analysis results |
| `Comment` | Discussion threads on analyses |
| `Notification` | In-app notification queue |
| `Team` | Group management for collaborative review |
| `Announcement` | Admin-broadcast messages |

---

## Current Status

> This project is under active development as an undergraduate thesis.

**Completed:**
- Three-service architecture (React + Express + FastAPI)
- JWT authentication with refresh tokens and TOTP 2FA
- AES-256-CBC encryption for report text at rest
- Rate limiting, audit logging, upload validation
- Full 6-stage analysis pipeline
- Results view with per-claim verdicts, risk scores, explanations and bounding-box overlay
- Analysis history and analytics pages
- Admin panel (users, model config, quotas, metrics, audit logs, announcements, feedback, research export)
- PDF export of analysis results
- Batch analysis (F11), calibrated per-claim confidence (F09), diff-style report comparison with per-change accept/reject (F27), auto-deletion and retention (F19)
- Collaboration: report sharing, clinician annotations, team workspaces with shared storage and batch queue, comments on claims, violations and image areas with @mentions, AI verdict feedback, institutional REST API with Swagger
- Onboarding walkthrough, glossary and help tips, bug reports with an admin inbox, comparison of analyses, JSON export with audit trail
- Email notifications with per-user settings, monthly analysis limits, text size and high-contrast settings
- Automated tests (Jest, React Testing Library, pytest), Docker Compose and GitHub Actions CI
- Pre-Thesis 2 evaluation on 200 IU-Xray samples (see [Evaluation](#evaluation))

**In Progress:**
- Re-running the evaluation with the balanced test set, pairwise consistency checking and correction-quality scoring (the code is in place; see `evaluation/README.md`)
- A dedicated NLI model for contradiction detection (fallback if pairwise checking is not enough)
- Larger, balanced evaluation (MIMIC-CXR)
- Deployment to cloud infrastructure

---

## Credits

Sign-in locations use GeoLite2 data created by MaxMind, available from [maxmind.com](https://www.maxmind.com), through the `geoip-country` package.

---

## License

This project is developed as an undergraduate thesis at BRAC University and is intended for academic and research purposes.
