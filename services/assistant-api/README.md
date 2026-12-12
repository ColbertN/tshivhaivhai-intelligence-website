# Tshivhaivhai assistant gateway

This is a private-first, OpenAI-compatible gateway for the website's **Ask the result** panels and the public **AI learning agent**. It sends only a small result summary to an open-weight model through the server-side Hugging Face router. Raw CSV files, images and model recipes are not forwarded.

Hugging Face is the default provider. Any provider that exposes an OpenAI-compatible chat endpoint can be selected server-side with `LLM_BASE_URL`, `LLM_MODEL` and `LLM_API_KEY`. The browser never chooses the provider and never receives the key.

## Local setup

Copy the website's `.env.example` to `.env`, add a Hugging Face token with Inference Providers permission, and start the website with `START_WEBSITE.ps1`. The launcher loads `.env` automatically; the browser never receives this token. Keep `.env` private and never commit it.

The token itself can be created without paying, but hosted Inference Providers are not unlimited free inference. If the gateway returns HTTP 402, add inference credits or configure a separately billed provider key. See the [Hugging Face pricing guide](https://huggingface.co/docs/inference-providers/en/pricing).

```powershell
$env:HF_TOKEN = "hf_your_server_token"
$env:LLM_BASE_URL = "https://router.huggingface.co/v1"
$env:LLM_MODEL = "Qwen/Qwen3-4B-Instruct-2507:fastest"
$env:LLM_CHAT_MODEL = "Qwen/Qwen3-Coder-30B-A3B-Instruct:fastest"
```

The website will use `http://127.0.0.1:4300` automatically when opened through the local preview. Start the gateway with:

```powershell
python app.py --port 4300
```

For a self-hosted vLLM, TGI or Ollama server later, override `LLM_BASE_URL`, `LLM_MODEL` and `LLM_CHAT_MODEL`; the gateway remains unchanged.

The browser never receives the model API key. Keep provider credentials in the gateway environment only.

If no Hugging Face token or model response is available, the website uses a narrow offline evidence explainer. It routes common questions differently (features, holdout testing, solar/battery assumptions and limitations), but it is not a multilingual LLM. The selected language is passed to the live model; it cannot translate an answer by itself.
