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

  function formatInline(value) {
    return escapeHtml(value)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");
  }

  function splitTableRow(value) {
    const row = value.trim().replace(/^\|/, "").replace(/\|$/, "");
    return row.split("|").map((cell) => cell.trim());
  }

  function renderTable(lines) {
    const header = splitTableRow(lines[0]);
    const rows = lines.slice(2).map(splitTableRow);
    return `<div class="assistant-table-wrap"><table><thead><tr>${header.map((cell) => `<th>${formatInline(cell)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${header.map((_, index) => `<td>${formatInline(row[index] || "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }

  function renderMarkdown(value) {
    const lines = String(value || "").replace(/\r/g, "").split("\n");
    const output = [];
    let index = 0;
    while (index < lines.length) {
      const line = lines[index];
      if (!line.trim()) { index += 1; continue; }
      if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) { output.push("<hr />"); index += 1; continue; }
      if (/^```/.test(line.trim())) {
        const code = [];
        index += 1;
        while (index < lines.length && !/^```/.test(lines[index].trim())) { code.push(lines[index]); index += 1; }
        if (index < lines.length) index += 1;
        output.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
        continue;
      }
      if (line.includes("|") && index + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[index + 1])) {
        const tableLines = [line, lines[index + 1]];
        index += 2;
        while (index < lines.length && lines[index].includes("|") && lines[index].trim()) { tableLines.push(lines[index]); index += 1; }
        output.push(renderTable(tableLines));
        continue;
      }
      const heading = line.match(/^\s*(#{1,4})\s+(.+)$/);
      if (heading) {
        const level = Math.min(heading[1].length + 2, 6);
        output.push(`<h${level}>${formatInline(heading[2])}</h${level}>`);
        index += 1;
        continue;
      }
      const unordered = /^\s*[-*+]\s+(.+)$/;
      const ordered = /^\s*\d+[.)]\s+(.+)$/;
      if (unordered.test(line) || ordered.test(line)) {
        const isOrdered = ordered.test(line);
        const items = [];
        while (index < lines.length) {
          const match = lines[index].match(isOrdered ? ordered : unordered);
          if (!match) break;
          items.push(`<li>${formatInline(match[1])}</li>`);
          index += 1;
        }
        output.push(`<${isOrdered ? "ol" : "ul"}>${items.join("")}</${isOrdered ? "ol" : "ul"}>`);
        continue;
      }
      const paragraph = [line.trim()];
      index += 1;
      while (index < lines.length && lines[index].trim() && !/^```/.test(lines[index].trim()) && !/^\s*(#{1,4})\s+/.test(lines[index]) && !/^\s*[-*+]\s+/.test(lines[index]) && !/^\s*\d+[.)]\s+/.test(lines[index]) && !lines[index].includes("|")) {
        paragraph.push(lines[index].trim());
        index += 1;
      }
      output.push(`<p>${formatInline(paragraph.join(" "))}</p>`);
    }
    return output.join("");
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
          response.innerHTML = `${prefix}${renderMarkdown(result.answer || "No explanation was returned.")}`;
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
