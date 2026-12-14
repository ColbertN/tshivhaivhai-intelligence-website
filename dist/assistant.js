/* Context-aware assistant for the public research demonstrations. */
(function () {
  const localPreview = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  const assistantBase = window.ASSISTANT_API_URL || (localPreview ? "http://127.0.0.1:4300" : "https://tshivhaivhai-assistant-api.onrender.com");
  const languages = [
    ["en", "English"], ["af", "Afrikaans"], ["zu", "isiZulu"], ["xh", "isiXhosa"], ["nr", "isiNdebele"],
    ["nso", "Sepedi"], ["st", "Sesotho"], ["tn", "Setswana"], ["ss", "siSwati"], ["ve", "Tshivenda"], ["ts", "itsonga"]
  ];
  let context = {};
  let requestBusy = false;

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[character]));
  }

  function renderMarkdown(value) {
    return escapeHtml(value)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/^### (.+)$/gm, "<h5>$1</h5>")
      .replace(/^## (.+)$/gm, "<h4>$1</h4>")
      .replace(/\n\n/g, "</p><p>")
      .replace(/\n/g, "<br />");
  }

  function mount(root) {
    if (!root || root.dataset.assistantMounted === "true") return;
    root.dataset.assistantMounted = "true";
    const language = root.querySelector("[data-assistant-language]");
    if (language) language.innerHTML = languages.map(([code, label]) => `<option value="${code}">${label}</option>`).join("");
    const status = root.querySelector("[data-assistant-status]");
    const response = root.querySelector("[data-assistant-response]");
    const question = root.querySelector("[data-assistant-question]");
    const submit = root.querySelector("[data-assistant-submit]");
    root.dataset.liveModelAvailable = "unknown";
    const setStatus = (message, tone = "") => { if (status) { status.textContent = message; status.className = `assistant-status ${tone}`.trim(); } };
    const ask = async (prompt) => {
      if (requestBusy) return;
      const text = String(prompt || question?.value || "").trim();
      if (!text) { setStatus("Ask a question about the visible result.", "error"); return; }
      if (!assistantBase) { setStatus("The public assistant is being prepared. The local preview is ready for the open-weight model.", "error"); return; }
      if (root.dataset.liveModelAvailable === "false") {
        setStatus("Live AI is unavailable. This panel is showing evidence-only guidance, not an LLM answer.", "error");
        return;
      }
      requestBusy = true;
      if (submit) { submit.disabled = true; submit.textContent = "Thinking…"; }
      setStatus("Reading the evidence…");
      try {
        const result = await fetch(`${assistantBase}/api/assistant/explain`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: text, language: language?.value || "en", context })
        }).then(async (res) => { const payload = await res.json(); if (!res.ok) throw new Error(payload.error || "Assistant request failed."); return payload; });
        if (response) {
          response.hidden = false;
          const prefix = result.status === "fallback" ? "<p><strong>Evidence-only guidance — not a live AI answer.</strong></p>" : "";
          response.innerHTML = `${prefix}<p>${renderMarkdown(result.answer || "No explanation was returned.")}</p>`;
        }
        setStatus(result.status === "fallback" ? "Live model unavailable — evidence-only guidance shown." : "Live AI explanation returned.", result.status === "fallback" ? "notice" : "success");
      } catch (error) {
        const message = error instanceof TypeError && error.message === "Failed to fetch"
          ? (localPreview ? "Assistant gateway unavailable. Start the site with START_WEBSITE.ps1 so port 4300 is running." : "Public assistant service unavailable. Please try again in a moment.")
          : error.message || "The assistant could not respond.";
        setStatus(message, "error");
      } finally {
        requestBusy = false;
        if (submit) { submit.disabled = false; submit.textContent = "Ask the result"; }
      }
    };
    root.querySelectorAll("[data-assistant-prompt]").forEach((button) => button.addEventListener("click", () => { if (question) question.value = button.dataset.assistantPrompt; ask(button.dataset.assistantPrompt); }));
    submit?.addEventListener("click", () => ask());
    question?.addEventListener("keydown", (event) => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") ask(); });
    setStatus(assistantBase ? "Checking whether the live open-weight model is available..." : "Live AI is not connected on this public page.", "notice");
  }

  function setContext(nextContext) {
    context = JSON.parse(JSON.stringify(nextContext || {}));
    document.querySelectorAll("[data-result-assistant]").forEach(mount);
  }

  document.querySelectorAll("[data-result-assistant]").forEach(mount);
  window.TIResultAssistant = { setContext, mount };
  if (assistantBase) {
    fetch(`${assistantBase}/api/health`).then(async (healthResponse) => {
      const health = await healthResponse.json();
      document.querySelectorAll("[data-result-assistant]").forEach((root) => {
        root.dataset.liveModelAvailable = health.available ? "true" : "false";
        const node = root.querySelector("[data-assistant-status]");
        if (!node) return;
        node.textContent = health.available
          ? `${health.provider_label || "Live open-weight model"} connected. Ask about the visible evidence.`
          : `Live AI unavailable: ${health.detail || "the configured model is not running."} This panel will not present the fallback as an AI answer.`;
        node.className = `assistant-status ${health.available ? "success" : "error"}`;
      });
    }).catch(() => document.querySelectorAll("[data-assistant-status]").forEach((node) => {
      node.textContent = localPreview ? "Assistant gateway unavailable. Start the local website launcher so port 4300 is running." : "Public assistant service unavailable. Please try again in a moment.";
      node.className = "assistant-status error";
    }));
  }
})();
