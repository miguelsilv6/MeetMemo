# Configuration Guide

Complete reference for configuring MeetMemo.

## Environment Variables

Create a `.env` file in the project root:

```bash
cp example.env .env
```

### Required Variables

| Variable | Description | Example |
|----------|-------------|---------|
| `HF_TOKEN` | Hugging Face API token for PyAnnote models | `hf_abc...` |
| `DATABASE_URL` | PostgreSQL connection string (auto-set in Docker) | `postgresql://...` |

### Optional Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `LLM_API_URL` | Default LLM server for the admin panel (no `/v1/chat/completions` suffix). Set: the panel starts on "external" with this address; unset: on the local Ollama | unset |
| `LLM_MODEL_NAME` | Default model, until one is chosen in the admin panel | unset |
| `LLM_LOCAL_URL` | Where the "local" Ollama of the admin panel is reached | `http://host.docker.internal:11434` |
| `LLM_API_KEY` | API key for LLM service (kept in the environment, never in the panel) | Empty (none) |
| `LLM_TIMEOUT` | Default of the per-request LLM timeout (summary, translation), then set in the admin panel; `0` = no limit | `60` |
| `NLLB_MODEL` | Model of the offline translation engine (NLLB-200, selected in the admin panel): Meta's Hugging Face repository, downloaded on first use and converted locally for CTranslate2 | from the hardware profile: `facebook/nllb-200-distilled-600M`; `-distilled-1.3B` (`high`); `facebook/nllb-200-3.3B` (`ultra`) |
| `NLLB_DEVICE` | Where NLLB-200 runs: `auto` (the GPU if there is one), `cpu` or `cuda` | `auto` |
| `POSTGRES_PASSWORD` | PostgreSQL password | `changeme` |
| `WHISPER_MODEL_NAME` | Whisper model for transcription | `turbo` |
| `COMPUTE_TYPE` | Inference precision (float16/int8) | `float16` |
| `WHISPER_CPU_THREADS` | CPU threads for transcription on CPU; `0` uses every CPU available to the container (faster-whisper alone would use 4) | `0` |
| `TIMEZONE_OFFSET` | Fixed UTC offset (hours) of export dates | unset: `TOKENS_TIMEZONE` |
| `NVIDIA_VISIBLE_DEVICES` | GPU selection (`all`, `0`, `0,1`) | `all` |
| `HTTP_PORT` | External HTTP port for nginx | `80` |
| `HTTPS_PORT` | External HTTPS port for nginx | `443` |
| `TRUSTED_PROXY` | Address whose `CF-Connecting-IP` header nginx believes: only for a [Cloudflare Tunnel](DEPLOYMENT.md#option-3-cloudflare-tunnel-advanced) | `127.0.0.1` (none) |
| `IMAGE_TAG` | Version of the published images that `docker-compose.prod.yml` runs, e.g. a release's `v2.1.0` | `latest` |
| `HF_HUB_DISABLE_XET` | `1` downloads the models over plain HTTPS, if a download stalls | - |
| `HF_HUB_OFFLINE` | `1` never contacts Hugging Face (only once every model is downloaded) | - |

## Whisper Model Selection

MeetMemo uses **faster-whisper** with CTranslate2 for 4x faster transcription compared to openai-whisper, while maintaining the same accuracy and 99+ language support.

Set `WHISPER_MODEL_NAME` environment variable:

| Model | VRAM | Speed | Accuracy | Use Case |
|-------|------|-------|----------|----------|
| `tiny` | ~1GB | Fastest | Basic | Quick drafts, testing |
| `base` | ~1GB | Fast | Good | General use |
| `small` | ~2GB | Moderate | Better | Most meetings |
| `medium` | ~5GB | Slow | High | Important recordings |
| `large` | ~10GB | Slowest | Highest | Critical accuracy needs |
| **`turbo`** | **~6GB** | **Fast** | **High** | **Default - Best balance** |
| `large-v3` | ~10GB | Very Slow | Highest+ | 10-20% better than large-v2 |

### Whisper model for Portuguese

The administrator can enable a second model that transcribes **Portuguese only** (admin panel, **Transcription** tab, "Whisper model for Portuguese"; off by default, applied from the next audio, no restart). Today the choice is `inesc-id/WhisperLv3-EP-X-CPP`, Whisper large-v3 fine-tuned by INESC-ID on 425 h of European Portuguese (CAMÕES benchmark, WER 12.3 against 19–25 for the original large-v3). It writes capitals, punctuation and the current spelling. Its model page gives no licence: check it before using it beyond research.

- The general model (`WHISPER_MODEL_NAME`, or the panel's) still **detects the language** and transcribes every other language. The Portuguese model is only used when the language is Portuguese, detected or given (at upload, or the panel's default language). A call with one speaker per channel chooses channel by channel.
- Both models stay loaded: about 3 GB of VRAM (RAM on a CPU) more than the general model alone. The model is 3.1 GB and is downloaded on its first use.
- The detection does not tell European from Brazilian Portuguese, so Brazilian audio also goes to this model, where it is slightly worse than with the original large-v3.
- Each audio records the model that transcribed it (and the one that detected its language); the administrator's information button shows them.
- To compare with and without it on your own recordings, see [EVALUATION.md](EVALUATION.md): `--portuguese-model off` and then `--portuguese-model inesc-id/WhisperLv3-EP-X-CPP`.

### Compute Type Configuration

Control inference precision with `COMPUTE_TYPE` environment variable:

| Compute Type | Memory Usage | Speed | Quality | Best For |
|-------------|--------------|-------|---------|----------|
| **`float16`** | Medium | Fast | High | **GPU (default, recommended)** |
| `int8` | Low | Very Fast | Good | CPU or low VRAM |
| `int8_float16` | Low-Medium | Fast | Good-High | Hybrid scenarios |

**Example:**
```bash
# In .env file
WHISPER_MODEL_NAME=turbo
COMPUTE_TYPE=float16
```

## File Storage Limits

Configure in `backend/config.py`:

```python
max_file_size: int = 100 * 1024 * 1024  # 100MB
```

## Cleanup Configuration

Auto-cleanup of old jobs (and of files a deleted audio left on disk):

```python
cleanup_interval_hours: int = 1      # Check every hour
job_retention_hours: int = 12        # Keep jobs for 12 hours
```

## Docker Volumes

All runtime data is stored in named Docker volumes:

| Volume | Purpose | Path in Container |
|--------|---------|-------------------|
| `meetmemo_audiofiles` | Uploaded audio files | `/app/audiofiles` |
| `meetmemo_transcripts` | Transcription JSONs | `/app/transcripts` |
| `meetmemo_summary` | Summary files | `/app/summary` |
| `meetmemo_exports` | Unused (emptied at startup) | `/app/exports` |
| `meetmemo_logs` | Application logs | `/app/logs` |
| `meetmemo_whisper_cache` | Legacy (unused) | `/root/.cache/whisper` |
| `meetmemo_huggingface_cache` | Whisper + PyAnnote models | `/root/.cache/huggingface` |
| `meetmemo_torch_cache` | PyTorch cache | `/root/.cache/torch` |
| `meetmemo_postgres_data` | Database | `/var/lib/postgresql/data` |

## Database Configuration

The PostgreSQL connection pool holds 5 to 20 connections (`init_database` in `backend/database.py`).

## Logging Configuration

Configure in `backend/config.py`:

```python
log_level: str = "INFO"              # DEBUG, INFO, WARNING, ERROR, CRITICAL
log_file: str = "logs/app.log"
log_max_bytes: int = 10 * 1024 * 1024   # 10MB per file
log_backup_count: int = 5                # Keep 5 rotated files
log_to_console: bool = True              # Also output to stdout
```

## GPU Configuration

### Select Specific GPUs

In `.env`:
```bash
NVIDIA_VISIBLE_DEVICES=0        # Use only GPU 0
NVIDIA_VISIBLE_DEVICES=0,1      # Use GPUs 0 and 1
NVIDIA_VISIBLE_DEVICES=all      # Use all GPUs (default)
```

### Disable GPU (CPU-only mode)

Remove the `runtime: nvidia` line from `docker-compose.yml`:

```yaml
meetmemo-backend:
  # runtime: nvidia   # Comment out this line
```

**Note**: CPU-only mode is significantly slower for transcription and diarization.

## Timezone Configuration

Dates in exported files use `TOKENS_TIMEZONE` (default `Europe/Lisbon`), summer time included. To use a fixed offset instead:

```bash
TIMEZONE_OFFSET=-5     # GMT-5 (hours from UTC)
```

## LLM Configuration

The LLM server and model are set in the **admin panel, LLM tab**:

- **Local**: the Ollama on the Docker host (`LLM_LOCAL_URL`, reached through
  `host.docker.internal`, which compose maps to the host gateway). Ollama must
  listen on an address the containers reach (`OLLAMA_HOST=0.0.0.0`).
- **External**: an Ollama (or other OpenAI-compatible server) at another IP or
  host name, e.g. `192.168.1.20` (port 11434 is assumed when none is given).

"Verificar ligação e procurar modelos" probes the server and lists its models;
the chosen one is used for summaries and translations. The values below are
only the panel's defaults until it is saved; the API key stays in `.env`.

### OpenAI-Compatible APIs

MeetMemo works with any OpenAI-compatible API:

```bash
# Local LM Studio
LLM_API_URL=http://localhost:1234
LLM_MODEL_NAME=qwen2.5-14b-instruct
LLM_API_KEY=

# Ollama with OpenAI compatibility (no /v1: MeetMemo adds /v1/chat/completions)
LLM_API_URL=http://localhost:11434
LLM_MODEL_NAME=llama3
LLM_API_KEY=

# OpenAI
LLM_API_URL=https://api.openai.com
LLM_MODEL_NAME=gpt-4
LLM_API_KEY=sk-...
```

### LiteLLM as gateway to Ollama

[LiteLLM](https://github.com/BerriAI/litellm) can sit between MeetMemo and
Ollama: MeetMemo talks to LiteLLM's OpenAI-compatible API with a key, and
LiteLLM forwards each request to Ollama. The compose files include it as an
optional service (profile `litellm`), reachable only inside the compose
network. Its configuration is `litellm/config.yaml`: MeetMemo asks for the
model `meetmemo-llm`, which LiteLLM sends to `LITELLM_OLLAMA_MODEL`.

```bash
# .env
LITELLM_MASTER_KEY=sk-<random>               # e.g. sk-$(openssl rand -hex 32)
LITELLM_OLLAMA_MODEL=ollama_chat/qwen2.5:14b # ollama_chat/<model as in `ollama list`>
OLLAMA_API_BASE=http://host.docker.internal:11434  # Ollama on the host

LLM_API_URL=http://litellm:4000
LLM_MODEL_NAME=meetmemo-llm
LLM_API_KEY=sk-<the same value as LITELLM_MASTER_KEY>
```

```bash
docker compose --profile litellm up -d
```

- LiteLLM refuses to start without `LITELLM_MASTER_KEY`, and rejects
  requests without it (HTTP 401).
- It downloads nothing at start (`LITELLM_LOCAL_MODEL_COST_MAP=True`), sends no
  telemetry (`telemetry: false`) and its admin web UI is off. For an offline
  server, pull the image beforehand and pin it with `LITELLM_IMAGE_TAG`.
- For a Qwen3 model, give it a name containing `qwen3` in `config.yaml` and in
  `LLM_MODEL_NAME` (see below): MeetMemo recognises Qwen3 by the name.
- The admin panel's System tab shows "LiteLLM (gateway)" and which Ollama model
  the configured name is sent to. What Ollama has loaded in memory is not
  visible through the gateway.

### Timeout Settings

Set `LLM_TIMEOUT` in `.env` (seconds per LLM request, default 60), then
rebuild the backend. A local model on CPU may need several minutes:

```bash
LLM_TIMEOUT=180
```

`LLM_TIMEOUT=0` removes the limit: each request waits as long as the model
needs, and a summary or translation task is no longer stopped after 30
minutes. Gateways and proxies keep their own limits: raise the
`request_timeout` of a LiteLLM server too. A summary generated during a
synchronous export still ends at nginx's 600 s `proxy_read_timeout`, so
generate the summary first and export afterwards.

### Reasoning ("thinking") models

Models such as **Qwen3** reason before answering. With a small model on CPU
that reasoning can use the whole output budget and leave the answer empty
(Ollama returns it separately, as `reasoning`, with `finish_reason: "length"`).
For any model whose name contains `qwen3`, MeetMemo appends Qwen3's `/no_think`
switch to summary and translation requests, which also
makes them several times faster. Reasoning left inline as `<think>…</think>`
by any model is removed before the answer is used.

## Port Configuration

### Using Environment Variables (Recommended)

Configure external ports via `.env` file:

```bash
HTTP_PORT=8080
HTTPS_PORT=8443
```

Then access via `https://localhost:8443`

This is the recommended approach as it keeps your configuration in one place and doesn't require editing `docker-compose.yml`.

### Manual Configuration

Alternatively, you can edit `docker-compose.yml` directly:

```yaml
nginx:
  ports:
    - "8080:80"      # HTTP (redirects to HTTPS)
    - "8443:443"     # HTTPS
```

**Note**: If both environment variables and manual configuration are present, environment variables take precedence.

## Nginx Configuration

SSL/TLS settings in `nginx/nginx.conf`:

```nginx
ssl_protocols TLSv1.2 TLSv1.3;
ssl_ciphers HIGH:!aNULL:!MD5;
client_max_body_size 500M;  # Max upload size (in the audio uploads' location)
```

Proxy timeouts for long-running transcriptions:

```nginx
proxy_connect_timeout 600s;
proxy_send_timeout 600s;
proxy_read_timeout 600s;
```
