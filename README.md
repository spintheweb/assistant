# Spin the Web Assistant

Optional AI service for Spin the Web Studio, listening strictly on
`127.0.0.1:11435`. It supports **Gemini** (via the official Interactions API v1,
`store: false`, zero-live-data schema search tool, and `training/knowledge/*.yaml`
RAG) or **local Ollama** (`127.0.0.1:11434`). It has no access to Webbase files,
live database rows, or credentials, and returns review-before-save proposals only.

### Running with Gemini (recommended for enterprise portal design)

Set the same long, randomly generated `STW_ASSISTANT_TOKEN` in both this service
and Webspinner, along with your `GEMINI_API_KEY`:

```powershell
$env:STW_ASSISTANT_TOKEN = '<same secret configured in Webspinner>'
$env:STW_ASSISTANT_PROVIDER = 'gemini'
$env:GEMINI_API_KEY = '<your Gemini API key>'
$env:STW_ASSISTANT_MODEL = 'gemini-4-hydrogen' # or gemini-4-argon, gemini-4-neon, gemini-4-carbon
npm start
```

In Webspinner's `.env`, set `ALLOW_DEV=true`, `ALLOW_AI=true`,
`STW_ASSISTANT_TOKEN`, and `STW_ASSISTANT_CLOUD_OK=true` (and optionally
`STW_ASSISTANT_MAX_CLOUD_PRIVACY=3` to automatically redact elements whose
`metadata.privacy` exceeds that threshold before sending structure to a cloud
model).

### Running locally with Ollama

Install Ollama and a local model, for example `ollama pull qwen2.5-coder:7b`.
Set `OLLAMA_NO_CLOUD=1` for Ollama and restart it to disable cloud features.
Use a smaller model such as `qwen2.5-coder:1.5b` if necessary. Model downloads
require network access; inference is local.

```powershell
$env:STW_ASSISTANT_TOKEN = '<same secret configured in Webspinner>'
$env:STW_ASSISTANT_PROVIDER = 'ollama'
$env:STW_ASSISTANT_MODEL = 'qwen2.5-coder:7b'
npm start
```

### Interaction log

The service appends each exchange to a local JSON Lines file (default
`.data/interactions.jsonl`; set `STW_ASSISTANT_LOG` to another path or `off`).
Every `/chat` response includes a `proposalId`; `POST /feedback` with
`{"id", "outcome": "accepted" | "edited" | "rejected", "final"?}` records the
developer's review decision under the same id. The log never leaves this
machine; validated entries are curated into the private training corpus.

### Bash launcher

With the assistant and Webspinner repositories side by side, `.data/start.sh`
reads the token and optional assistant port from Webspinner's `.env`, starts
Ollama with cloud features disabled, and starts the assistant. Install the
desired model beforehand. The launcher stops its Ollama process on exit and
does not start Webspinner; use Run and Debug as usual. Stop any existing Ollama
instance first: the launcher cannot verify how it was configured.

On Windows, run from PowerShell using Git Bash:

```powershell
& 'C:\Program Files\Git\bin\bash.exe' 'D:\Projects\spintheweb\assistant\.data\start.sh'
```

Keep the window open and press Ctrl+C to stop both services. If Run and Debug
overrides the token or port in its environment, those values must match the
ones in `.env`. Set `STW_ASSISTANT_MODEL` before starting the launcher to use a
model other than `qwen2.5-coder:7b`.

Run `npm test` for service tests.
