# Tshivhaivhai assistant gateway

This is a private-first, OpenAI-compatible gateway for the website's **Ask the result** panels. It sends only a small result summary to a local open-weight model. Raw CSV files, images and model recipes are not forwarded.

## Local setup

Install Ollama, start it, and pull an open-weight model:

```powershell
ollama serve
ollama pull qwen3:8b
```

In another terminal:

```powershell
python app.py --port 4300
```

The website will use `http://127.0.0.1:4300` automatically when opened through the local preview. For vLLM or another OpenAI-compatible server, set:

```powershell
$env:LLM_BASE_URL = "http://127.0.0.1:8000/v1"
$env:LLM_MODEL = "Qwen/Qwen3-4B-Instruct"
python app.py --port 4300
```

The browser never receives the model API key. Keep provider credentials in the gateway environment only.
