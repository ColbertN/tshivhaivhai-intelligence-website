# Tshivhaivhai assistant gateway

This is a private-first, OpenAI-compatible gateway for the website's **Ask the result** panels and the public **AI learning agent**. It sends only a small result summary to an open-weight model. Raw CSV files, images and model recipes are not forwarded.

Ollama is the default local provider. Any provider that exposes an OpenAI-compatible chat endpoint can be selected server-side with `LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_MODEL` and `LLM_API_KEY`. The browser never chooses the provider and never receives the key.

## Local setup

Copy the website's `.env.example` to `.env`, install Ollama, download the selected model, and start the website with `START_WEBSITE.ps1`. The launcher loads `.env` automatically. Keep `.env` private and never commit it.

Recommended local setup:

```powershell
ollama pull qwen3:4b
ollama run qwen3:4b
```

Ollama serves a local OpenAI-compatible endpoint at `http://127.0.0.1:11434/v1`; local requests do not need a provider token. For image-aware experiments, `gemma3:4b` is another local option, but the current website assistant sends text/result context only.

```powershell
$env:LLM_PROVIDER = "ollama"
$env:LLM_BASE_URL = "http://127.0.0.1:11434/v1"
$env:LLM_MODEL = "qwen3:4b"
$env:LLM_CHAT_MODEL = "qwen3:4b"
```

The website will use `http://127.0.0.1:4300` automatically when opened through the local preview. Start the gateway with:

```powershell
python app.py --port 4300
```

For LM Studio, llama.cpp, vLLM, TGI or a hosted OpenAI-compatible provider, override `LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_MODEL` and `LLM_CHAT_MODEL`; the gateway remains unchanged. Direct `transformers` inference is best kept as an optional research backend because loading a model inside the gateway consumes more RAM and is harder to operate than a local model server.

The browser never receives the model API key. Keep provider credentials in the gateway environment only.

If no local runtime or model response is available, the website uses a narrow offline evidence explainer. It routes common questions differently (features, holdout testing, solar/battery assumptions and limitations), but it is not a multilingual LLM. The selected language is passed to the live model; it cannot translate an answer by itself.

## Provider choice

- **Ollama + Qwen3 4B:** recommended local default for the website and learning agent.
- **Ollama + Gemma3 4B:** useful for future image-aware explanations.
- **Transformers:** useful in notebooks and experiments when we need direct model control; it downloads the model from Hugging Face and runs it locally, so hosted inference credits are not involved.
- **OpenRouter free models:** optional public-demo fallback only. Free endpoints are rate limited and provider/model availability can change; do not send confidential customer data.

## Public Render deployment

The repository's `render.yaml` defines a separate `tshivhaivhai-assistant-api` service. In Render, set its secret environment variable:

```text
LLM_API_KEY=<your OpenRouter key, without quotation marks>
```

The public frontend calls `https://tshivhaivhai-assistant-api.onrender.com`. The key belongs only in the Render service environment, never in `.env.example`, JavaScript, HTML or a public repository file.
