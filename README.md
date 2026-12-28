<h1 align="center">MeetMemo</h1>

<p align="center">
  <strong>AI-powered meeting transcription with speaker diarization and intelligent summarization</strong>
</p>

<p align="center">
  <a href="#features">Features</a> •
  <a href="#quick-start">Quick Start</a> •
  <a href="#usage">Usage</a> •
  <a href="#documentation">Documentation</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/FastAPI-009688?style=flat&logo=fastapi&logoColor=white" alt="FastAPI"/>
  <img src="https://img.shields.io/badge/React-61DAFB?style=flat&logo=react&logoColor=black" alt="React"/>
  <img src="https://img.shields.io/badge/PyTorch-EE4C2C?style=flat&logo=pytorch&logoColor=white" alt="PyTorch"/>
  <img src="https://img.shields.io/badge/Docker-2496ED?style=flat&logo=docker&logoColor=white" alt="Docker"/>
  <img src="https://img.shields.io/badge/PostgreSQL-4169E1?style=flat&logo=postgresql&logoColor=white" alt="PostgreSQL"/>
  <img src="https://img.shields.io/badge/NVIDIA-CUDA-76B900?style=flat&logo=nvidia&logoColor=white" alt="CUDA"/>
  <img src="https://img.shields.io/github/license/NotYuSheng/MeetMemo" alt="License"/>
</p>

---

A meeting transcription application that runs entirely offline. It converts speech to text, identifies different speakers (diarization), and generates intelligent summaries of discussions. Connect it to your local LLM server for customized summarization. Perfect for meetings, interviews, lectures, or any audio where you need a clear transcript and actionable insights.

<div align="center">

![MeetMemo Demo](https://raw.githubusercontent.com/NotYuSheng/MeetMemo/main/sample-files/MeetMemo-Demo.gif)

</div>

## Features

| Feature | Description |
|---------|-------------|
| **Audio Upload** | Upload files (MP3, WAV, M4A, FLAC, WebM, OGG) |
| **Speech Recognition** | faster-whisper with CTranslate2 (4x speedup, 99+ languages) |
| **Speaker Diarization** | PyAnnote.audio 3.1 / community-1, or NVIDIA Nemotron 3 Diarization (chosen in the admin panel) for automatic speaker identification and labeling |
| **Audio Playback & Sync** | Built-in audio player with transcript synchronization - click any segment to jump to that timestamp |
| **AI Summarization** | LLM-powered summaries with key points, action items, and insights, made in the background on the server (the page shows the queue and progress; it can be closed meanwhile, and a slow model is never cut off by a proxy timeout) |
| **Real-time Progress** | Live status updates and job management for long-running tasks |
| **Server Activity** | "Atividade" in the header shows your tasks under way or waiting (step, progress, place in the queue, time left), how many belong to other users (never whose or what); the administrator sees everyone's tasks, and the use of the processor, memory, graphics card, its memory and the disk |
| **Speaker Management** | Edit speaker names with persistent storage across sessions |
| **Edit History** | Every save of the transcript (edits, speaker renames, a re-transcription) is recorded with the user, date and time and the lines before and after, in an append-only table that goes only with the audio; "Histórico de edições" shows it and the changes from the automatic transcript, and exports note "Transcrição revista manualmente: N falas alteradas" (also the `{{revisao}}` marker of the Word template) |
| **Word Template Fields** | The Word export (its table and the template's markers) carries the inquiry's `{{nuipc}}` and `{{nai}}`, the target's `{{operadora}}` and `{{imei}}`, `{{direcao_chamada}}` (Emissor / Receptor, as seen from the target), `{{start}}` and `{{data_exportacao}}`; the administration's Template tab lists every marker |
| **Export Options** | Professional PDF and Markdown exports for transcripts and summaries |
| **Spelling** | Misspelt words of a Portuguese transcript stay underlined in red, also after an edit, until they are right (European Portuguese dictionary, checked in the browser) |
| **Multi-language** | Automatic language detection or specify target language, with detected-language confidence shown in the UI; below 80% confidence the audio can be transcribed again in a chosen language (free of tokens; the old transcript, its edits, summary, translations and exports are replaced) |
| **Kanban Transcript View** | View the transcript as one column per speaker, ordered by timestamp; drag a line to another speaker to correct misattributed segments |
| **Portuguese Translation** | Translate the transcript to Portuguese on demand (cached per job), in the background like summaries, block by block with progress; a failed or interrupted translation resumes where it stopped. Engine chosen in the admin panel: the LLM, or NLLB-200 offline |
| **User Accounts** | Sign-in required, on one page for users and the administrator; accounts are created by the administrator in the admin panel (temporary password, changed at first sign-in). Each user sees only their own audios and projects; the administrator can open everyone's |
| **Tokens** | Each transcription costs one token, charged when the audio is accepted and refunded automatically if processing fails. Users can have a daily quota (full again every midnight, not cumulative) spent before the extra balance the administrator grants; the administrator sets a default quota, per-user overrides and sees each user's history |
| **Call data** | An intercepted audio's `TranslatedPRI.xml` (in its product folder, above `__CLIENT__`) is imported with it when the product folder (or a case folder, in a project) is chosen, or attached afterwards: caller and callee, start, end and duration, case, target and interception, cells and events. Shown with the transcript, in the exports, and in the project's list; the AI summary is told only who called whom, when and for how long. The file is kept byte for byte with its SHA-256 |
| **Projects** | Group several audios of the same case: upload them at once, the server processes them one at a time (the page can be closed), and the project with every file it produced is deleted automatically after its retention (7 days by default, set in the admin panel) |

## Quick Start

### Prerequisites

| Software | Version | Purpose |
|----------|---------|---------|
| Docker | Latest | Container runtime |
| Docker Compose | 2.24+ | Multi-container orchestration (`docker-compose.rocm.yml` uses `!reset`) |
| NVIDIA GPU | CUDA 12.1+ | ML model inference (optional, CPU fallback available) |
| LLM Server | Any OpenAI-compatible API | Summarization (e.g., LM Studio, Ollama, OpenAI) |

**Minimum Hardware:**
- GPU: 4GB VRAM (8GB+ recommended)
- RAM: 8GB (16GB+ recommended)
- Storage: 10GB (for models and data)

### Hardware profiles

MeetMemo fits itself to your machine via the `HARDWARE_PROFILE` setting. Leave it
at `auto` (the default) and it detects your GPU VRAM and picks a profile at
startup; the choice is logged and exposed read-only at `GET /api/v1/system` (and
shown to the administrator in the app footer). Any individual setting (e.g. `WHISPER_MODEL_NAME`)
always overrides the profile.

| Profile | Target VRAM | Whisper | Precision | Diarization | Translation (NLLB-200) |
|---------|-------------|---------|-----------|-------------|------------------------|
| `cpu` | none (CPU) | large-v3 | int8 | speaker-diarization-3.1 | distilled-600M |
| `low` | ~4 GB | turbo | int8_float16 | speaker-diarization-3.1 | distilled-600M |
| `balanced` | ~8 GB | large-v3 | float16 | speaker-diarization-3.1 | distilled-600M |
| `high` | 12 GB+ | large-v3 | float16 | speaker-diarization-community-1 | distilled-1.3B |
| `ultra` | 20 GB+ | large-v3 | float16 | speaker-diarization-community-1 | 3.3B |
| `custom` | — | (your env vars only) | | | |

> The `ultra` profile (e.g. RTX 3090/4090, RX 7900 XTX) adds the largest NLLB-200
> (3.3B) for offline translation; converting it once needs about 14 GB of RAM.

> The `high` profile uses **pyannote community-1**, which is more accurate but
> needs ~12 GB VRAM and a one-time license acceptance on Hugging Face. On smaller
> GPUs, stick with `balanced` (or let `auto` decide).

**European Portuguese model.** The administrator can enable a second Whisper
model, used **only for audio in Portuguese** (**Transcription** tab, "Whisper
model for Portuguese"; off by default): INESC-ID's
[WhisperLv3-EP-X-CPP](https://huggingface.co/inesc-id/WhisperLv3-EP-X-CPP),
Whisper large-v3 fine-tuned on European Portuguese, with capitals, punctuation
and the current spelling. The general model still detects the language and
transcribes the others. See [docs/CONFIGURATION.md](docs/CONFIGURATION.md) for
its memory cost and licence note.

**Nemotron 3 Diarization.** The administrator can also choose
[NVIDIA Nemotron 3 Diarization](https://huggingface.co/nvidia/Nemotron-3-Diarization)
as the diarization model (**Transcription** tab of the admin panel; it applies
from the next audio, with no restart). It is one end-to-end model (100 M
parameters, OpenMDW licence, no Hugging Face conditions to accept), runs far
faster than real time even on a CPU, and supports up to 8 speakers. It has no
setting for the number of speakers, so the number given at upload is ignored
with it. It runs through Transformers (5.18 or newer, see `requirements.txt`).

### AMD GPUs (ROCm)

Radeon RX 6000/7000/9000 GPUs (e.g. RX 7900 XTX) run every model on the GPU
through ROCm: start with the ROCm override instead of the default command in
step 6 below.

```bash
docker compose -f docker-compose.yml -f docker-compose.rocm.yml up -d --build
```

The host needs only the `amdgpu` kernel driver (in any recent kernel); the image
brings ROCm 7.2, the ROCm build of PyTorch, and CTranslate2's ROCm wheel for
faster-whisper and NLLB-200. `GET /api/v1/system` shows `"gpu_backend": "rocm"`
once the GPU is in use. On a Ryzen CPU with integrated graphics, set
`HIP_VISIBLE_DEVICES` if the discrete GPU is not device 0.

### Installation

**1. Clone the (private) repository**

On a server, use a read-only **deploy key**: it reaches this repository only and
can be revoked without touching your account.

```bash
ssh-keygen -t ed25519 -f ~/.ssh/meetmemo_deploy -N "" -C "meetmemo-server"
cat ~/.ssh/meetmemo_deploy.pub
```

Add the public key in **GitHub → the repository → Settings → Deploy keys → Add
deploy key**, with **Allow write access** off. Then:

```bash
cat >> ~/.ssh/config <<'EOF'
Host github-meetmemo
    HostName github.com
    User git
    IdentityFile ~/.ssh/meetmemo_deploy
    IdentitiesOnly yes
EOF
git clone git@github-meetmemo:miguelsilv6/MeetMemo.git
cd MeetMemo
```

`gh auth login` also works, but gives the machine access to your whole account.
A fine-grained token with only **Contents: Read** on this repository works too;
never put it in the clone URL (it would stay in `.git/config` and the shell
history).

**2. Prepare the GPU**

- **AMD (ROCm)**: only the `amdgpu` kernel driver; check that `/dev/kfd` and
  `/dev/dri` exist (`ls -l /dev/kfd /dev/dri`).
- **NVIDIA**: the NVIDIA driver and the NVIDIA Container Toolkit, then:

  ```bash
  sudo nvidia-ctk runtime configure --runtime=docker && sudo systemctl restart docker
  docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi
  ```

**3. Accept Hugging Face model licenses** (with the account of the token below):
- [speaker-diarization-3.1](https://huggingface.co/pyannote/speaker-diarization-3.1) → Accept
- [segmentation-3.0](https://huggingface.co/pyannote/segmentation-3.0) → Accept
- [speaker-diarization-community-1](https://huggingface.co/pyannote/speaker-diarization-community-1) → Accept (used by the `high` and `ultra` profiles)
- Create a token at [HF Tokens](https://huggingface.co/settings/tokens) with **Read** access

**4. Configure `.env`:**
```bash
cp example.env .env && chmod 600 .env
```

```env
# Required
HF_TOKEN=hf_your_token_here
POSTGRES_PASSWORD=...           # e.g. openssl rand -hex 24
ADMIN_PASSWORD=...              # 12+ characters; used on the first start only

# Optional
# TOKENS_TIMEZONE=Europe/Lisbon # Time zone of export dates and of the daily quota

# The LLM (local Ollama or one at another IP) and its model are chosen in the
# admin panel, LLM tab. These are only optional defaults:
# LLM_API_URL=http://192.168.1.20:11434
# LLM_MODEL_NAME=qwen2.5:14b
# LLM_API_KEY=                  # secrets stay in .env
```

**5. Local Ollama (summaries and translation, optional):** on the same machine,
Ollama must listen on an address the containers reach:

```bash
curl -fsSL https://ollama.com/install.sh | sh
sudo systemctl edit ollama      # add: [Service] Environment="OLLAMA_HOST=0.0.0.0"
sudo systemctl restart ollama
ollama pull qwen2.5:14b
```

Ollama has no authentication: keep port 11434 closed to the outside network in
the firewall (only the Docker network needs it).

**6. Start the application:**
```bash
# NVIDIA (or CPU)
docker compose up -d --build

# AMD (ROCm)
docker compose -f docker-compose.yml -f docker-compose.rocm.yml up -d --build
```

The first build and start take a while (images and models are several GB):
`docker compose logs -f meetmemo-backend`.

**7. Check and finish the setup:**

```bash
curl -sk https://localhost/api/v1/system   # gpu_backend: "cuda" or "rocm", and the profile
```

Open **https://localhost** (or the machine's IP) in your browser and sign in as
the administrator. In the **LLM** tab choose **Local** (or **External** with
the server's address), click "Verificar ligação e procurar modelos", pick the
model and save. Then remove `ADMIN_PASSWORD` from `.env`: the password is
managed in the panel from now on.

> **Note**: You'll see a certificate warning (self-signed SSL). Click "Advanced" → "Proceed" - this is expected.

**Updating:** `git pull`, then the same `docker compose ... up -d --build`
command as in step 6. Database migrations run by themselves at startup.

## Usage

### Basic Workflow

```mermaid
graph LR
    A[Upload Audio] --> B[Transcribe]
    B --> C[Review Transcript]
    C --> D[Edit Speaker Names]
    D --> E[Generate Summary]
    E --> F[Export PDF/Markdown]
```

1. **Upload** - Upload an audio file
2. **Transcribe** - Click "Start Transcription" to process with Whisper + PyAnnote
3. **Review** - View diarized transcript with speaker labels and timestamps
4. **Playback** - Use the audio player to listen while following along with highlighted transcript segments
5. **Customize** - Click speaker names to rename them (persists across sessions)
6. **Summarize** - Generate AI summary with key insights and action items
7. **Export** - Download professional PDF or Markdown files

Everyone signs in first, on the same page: users and the administrator alike
(with the administrator's username, `ADMIN_USERNAME`, which no user account may
take), and the administrator then lands on the admin panel. The administrator
creates the accounts in the admin
panel (**Users**), with a temporary password that the user replaces at first
sign-in, and can deactivate, reset or delete an account (deleting removes all
of its audios, projects and files). Upgrading an installation from before
accounts existed deletes the audios and projects it had, with their files,
since they have no owner.

Each transcription costs one **token**. The balance is shown in the header;
a token is charged when an audio is accepted and given back if its processing
fails or if it is deleted while still queued. Duplicates, summaries,
translations and exports cost nothing. With no tokens left, uploading is
disabled until the administrator adds more (**Users** → tokens, where every
charge, refund and adjustment is listed).

Tokens can also come from a **daily quota**: a number of tokens per day that is
full again at midnight (in `TOKENS_TIMEZONE`, `Europe/Lisbon` by default) and
does not accumulate. Uploads spend the day's quota first and the extra balance
after it; the header shows both (e.g. "2 of 5 today · +8", or just "2 of 5
today" with no extra balance). The default quota
is set in the admin panel (**Uploads** tab, 0 = none) and each account can have
its own (**Users** → tokens). A failed audio gives its token back to where it
came from; a daily token only while it is still the same day.

An account can also have **unlimited tokens** (**Users** → tokens → "Unlimited
tokens"): its transcriptions use no tokens and its uploads are never blocked,
and the header shows "∞". Its daily quota and extra balance are kept as they
are and count again once the option is turned off; each change is in the
panel's history.

For several audios of the same case, open **Projects** in the header: create a
project, drop all the audios on it, and they are queued and processed on the
server one after another. Duplicates within a project are skipped, a failed
audio can be retried, and each completed audio opens in the usual transcript
view. **Summarize all** queues an AI summary of every transcribed audio without
one, and a single Word document then gives each call's product number, from, to,
date and time and summary, without the transcripts (an audio still without a
summary is listed as such). The project's expiry date is fixed when it is created; at expiry the
project and all its audios, transcripts, summaries, translations and exports
are deleted.

A project's controls are listed in the order they were created, until the user
moves one (dragging its title, or with its arrows); the new order is kept with
the project. Clicking a control's title closes it, hiding its audios (remembered
in the browser). Within a control, the audios are grouped by their call's target
("Alvo" in its data). Each target can be given a title
there: it is the project's target name, so it shows wherever that target does. Editing the
project manages its targets and contacts, and suggests the calls' numbers that have
no name yet.

**Export project** downloads everything in a project as one ZIP file, and
**Import project** (on the projects page) brings it back as a new project, here
or in another installation. The SHA-256 of every file is checked before anything
is stored: a package with a file changed, missing or added is refused whole. The
name of the exported file ends with the SHA-256 of the package, which the import
shows again; keep it apart from the file to rule out deliberate changes (see
[docs/API.md](docs/API.md)). The package is not encrypted.

Users with unlimited tokens can do the same with one transcription: **Exportar
transcrição (.zip)** on its page or its summary's, and **Importar transcrição**
where audios are uploaded. The administrator can only export.

Translations into Portuguese are made by the engine selected in the admin panel
(**Language & retention** → **Translation**):

- **Language model (LLM)**, the default: the configured LLM, following European
  Portuguese. Needs the LLM server and is the slowest option.
- **NLLB-200 (offline)**: Meta's `facebook/nllb-200-distilled-600M`, run on the
  server itself with CTranslate2 (like Whisper), for about 200 languages; much
  faster than a local LLM on CPU and independent of it. The first translation
  downloads Meta's model (about 2.5 GB) and converts it locally to about
  600 MB, kept in the Hugging Face cache volume (a few minutes, and about 5 GB
  of memory while converting); to do it ahead of time:
  `docker compose exec meetmemo-backend python -m services.nllb_setup`.
  Its Portuguese is generic (it may follow Brazilian usage), and a transcript
  in a language NLLB lacks (Latin, Hawaiian, Breton) needs the LLM engine.
  The model's license is **CC-BY-NC 4.0: non-commercial use only**.
  `NLLB_MODEL` and `NLLB_DEVICE` (see `example.env`) change the model and where
  it runs.

The page shows which engine made the translation on screen, and each engine
keeps its own cached translation.

### Supported Audio Formats

MP3, WAV, M4A, FLAC, WebM, OGG (max 100 MB per file by default; the administrator can change it in the admin panel, up to 500 MB)

## Tech Stack

| Component | Technology |
|-----------|------------|
| **Backend** | FastAPI, Python 3.10+, Uvicorn, Pydantic Settings |
| **Architecture** | Layered architecture (API → Service → Repository → Database) |
| **Frontend** | React 19, Vite, Lucide Icons |
| **Reverse Proxy** | Nginx with SSL/TLS (self-signed certs included) |
| **ML Models** | faster-whisper with CTranslate2, PyAnnote.audio 3.1 |
| **Database** | PostgreSQL 16 with asyncpg |
| **Containerization** | Docker, Docker Compose, NVIDIA Container Toolkit |
| **PDF Generation** | ReportLab, svglib |

## Documentation

Comprehensive documentation is available in the [`docs/`](docs/) directory:

| Document | Description |
|----------|-------------|
| **[Architecture](docs/ARCHITECTURE.md)** | System architecture, design patterns, data flow |
| **[API Reference](docs/API.md)** | Complete REST API documentation with examples |
| **[Configuration](docs/CONFIGURATION.md)** | Environment variables, model selection, settings |
| **[Database](docs/DATABASE.md)** | Schema, queries, backup/restore, maintenance |
| **[Deployment](docs/DEPLOYMENT.md)** | Production deployment with HTTPS options |
| **[Development](docs/DEVELOPMENT.md)** | Developer guide for contributing |
| **[Evaluation](docs/EVALUATION.md)** | Measuring transcription and language-detection reliability (WER, CER) |
| **[Troubleshooting](docs/TROUBLESHOOTING.md)** | Common issues and solutions |

## Common Tasks

### View Logs

```bash
# All services
docker compose logs -f

# Specific service
docker compose logs -f meetmemo-backend
```

### Restart Services

```bash
# Restart all
docker compose restart

# Restart backend only
docker compose restart meetmemo-backend
```

### Backup Data

```bash
# Backup database
docker exec meetmemo-postgres pg_dump -U meetmemo meetmemo > backup.sql

# Backup all volumes
sudo tar -czf meetmemo_backup.tar.gz /var/lib/docker/volumes/meetmemo_*
```

### Access Database

```bash
docker exec -it meetmemo-postgres psql -U meetmemo meetmemo
```

## Deployment

MeetMemo includes **HTTPS with self-signed certificates out of the box**. For production:

- **Internal/Development**: Use built-in self-signed certs (works immediately)
- **Production**: Replace with real certificates or use Cloudflare Tunnel

See [Deployment Guide](docs/DEPLOYMENT.md) for detailed instructions.

## Security

- **Local Processing**: Transcription runs entirely on your server
- **Data Privacy**: Audio never leaves your infrastructure (except LLM summarization)
- **HTTPS**: SSL/TLS enabled by default
- **Database**: PostgreSQL not exposed outside Docker network
- **Accounts**: Sign-in required; sessions in HttpOnly, SameSite=Strict cookies, and each user can only reach their own audios and projects

## Performance

- **GPU Acceleration**: Automatic CUDA support for faster processing
- **Model Caching**: ML models loaded once at startup
- **Async I/O**: All operations use async/await for concurrency
- **Background Cleanup**: Automatic cleanup of old jobs and exports

## Troubleshooting

Having issues? Check the [Troubleshooting Guide](docs/TROUBLESHOOTING.md) for solutions to:

- GPU not detected
- Model download failures
- Container startup issues
- Performance problems

## Contributing

Contributions are welcome! Please see [Development Guide](docs/DEVELOPMENT.md) for:

- Development setup
- Code structure
- Testing guidelines
- Commit conventions

## Sample Outputs

The [`sample-files/`](sample-files/) directory contains example outputs:

- Sample audio files (MP3, WAV)
- Generated transcripts (PDF, Markdown)
- AI summaries with action items
- Application demo GIFs

## Star History

<a href="https://www.star-history.com/?repos=NotYuSheng%2FMeetMemo&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=NotYuSheng/MeetMemo&type=date&theme=dark&legend=top-left&sealed_token=HmgVg4N1rckeahOz_2zMziwI-2o4Hr6C0elPi2zON29MjhNmx3vBuKxs60D0eXQLamwiMmJP8U5zSaqfH2IGPMlbPb9tCxV-LgF8deoZkiy8iBM-Q_1GHwScuLs3MynpyKCoPh3FnK0e0n-4N2HEmMfZvucYowt2nYaRN8Hhz96oSRn5akRM-CSWAn0V" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=NotYuSheng/MeetMemo&type=date&legend=top-left&sealed_token=HmgVg4N1rckeahOz_2zMziwI-2o4Hr6C0elPi2zON29MjhNmx3vBuKxs60D0eXQLamwiMmJP8U5zSaqfH2IGPMlbPb9tCxV-LgF8deoZkiy8iBM-Q_1GHwScuLs3MynpyKCoPh3FnK0e0n-4N2HEmMfZvucYowt2nYaRN8Hhz96oSRn5akRM-CSWAn0V" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=NotYuSheng/MeetMemo&type=date&legend=top-left&sealed_token=HmgVg4N1rckeahOz_2zMziwI-2o4Hr6C0elPi2zON29MjhNmx3vBuKxs60D0eXQLamwiMmJP8U5zSaqfH2IGPMlbPb9tCxV-LgF8deoZkiy8iBM-Q_1GHwScuLs3MynpyKCoPh3FnK0e0n-4N2HEmMfZvucYowt2nYaRN8Hhz96oSRn5akRM-CSWAn0V" />
 </picture>
</a>

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.
