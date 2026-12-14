(function () {
  const localPreview = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  const apiBase = window.ASSISTANT_API_URL || (localPreview ? "http://127.0.0.1:4300" : "https://tshivhaivhai-assistant-api.onrender.com");
  const languages = [["en", "English"], ["af", "Afrikaans"], ["zu", "isiZulu"], ["xh", "isiXhosa"], ["nr", "isiNdebele"], ["nso", "Sepedi"], ["st", "Sesotho"], ["tn", "Setswana"], ["ss", "siSwati"], ["ve", "Tshivenda"], ["ts", "itsonga"]];
  const languageSelect = document.querySelector("#agent-language");
  const question = document.querySelector("#agent-question");
  const send = document.querySelector("#agent-send");
  const messages = document.querySelector("#agent-messages");
  const status = document.querySelector("#agent-status");
  let busy = false;

  if (languageSelect) languageSelect.innerHTML = languages.map(([code, label]) => `<option value="${code}">${label}</option>`).join("");

  function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[character])).replace(/\n/g, "<br />");
  }

  function addMessage(role, text) {
    const item = document.createElement("div");
    item.className = `agent-message agent-message-${role}`;
    item.innerHTML = `<span>${role === "user" ? "You" : "Agent"}</span><p>${escapeHtml(text)}</p>`;
    messages?.appendChild(item);
    messages?.scrollTo({ top: messages.scrollHeight, behavior: "smooth" });
  }

  async function ask(prompt) {
    const text = String(prompt || question?.value || "").trim();
    if (!text || busy) return;
    if (!apiBase) {
      if (status) status.textContent = "The public agent is being prepared. Please try again in a moment.";
      return;
    }
    busy = true;
    addMessage("user", text);
    if (question) question.value = "";
    if (send) { send.disabled = true; send.textContent = "Thinking..."; }
    if (status) status.textContent = "The open-weight agent is reading your question...";
    try {
      const response = await fetch(`${apiBase}/api/assistant/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text, language: languageSelect?.value || "en" })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "The agent could not respond.");
      addMessage("agent", payload.answer || "No answer returned.");
      if (status) {
        status.textContent = payload.status === "fallback"
          ? "Offline learning preview - the configured local model did not return a live answer. Check that the runtime is running and the model is downloaded."
          : "Live open-weight answer returned.";
      }
    } catch (error) {
      if (status) status.textContent = error instanceof TypeError && error.message === "Failed to fetch"
        ? (localPreview ? "Learning agent unavailable. Start the site with START_WEBSITE.ps1 so port 4300 is running." : "Public learning agent unavailable. Please try again in a moment.")
        : error.message || "The agent could not respond.";
    } finally {
      busy = false;
      if (send) { send.disabled = false; send.textContent = "Ask the agent"; }
    }
  }

  document.querySelectorAll("[data-agent-prompt]").forEach((button) => button.addEventListener("click", () => {
    if (question) question.value = button.dataset.agentPrompt;
    ask(button.dataset.agentPrompt);
  }));
  send?.addEventListener("click", () => ask());
  question?.addEventListener("keydown", (event) => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") ask(); });

  if (apiBase) {
    fetch(`${apiBase}/api/health`)
      .then((response) => response.json())
      .then((health) => {
        if (health.configured && status) status.textContent = `${health.provider_label || "Local open-weight model"} ready.`;
        if (!health.configured && status) status.textContent = "Open-weight model runtime not configured - offline learning preview is available.";
      })
      .catch(() => {
        if (status) status.textContent = localPreview ? "Learning agent unavailable. Start the site with START_WEBSITE.ps1 so port 4300 is running." : "Public learning agent unavailable. Please try again in a moment.";
      });
  }
})();
