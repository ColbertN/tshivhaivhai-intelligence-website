(function () {
  const localPreview = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  const apiBase = window.ASSISTANT_API_URL || (localPreview ? "http://127.0.0.1:4300" : "");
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
      if (status) status.textContent = "The public agent is being prepared. Use the local preview for the Hugging Face-backed model.";
      return;
    }
    busy = true;
    addMessage("user", text);
    if (question) question.value = "";
    if (send) { send.disabled = true; send.textContent = "Thinking..."; }
    if (status) status.textContent = "The Hugging Face agent is reading your question...";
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
        const billingRequired = /402|payment required|credits/i.test(payload.detail || "");
        status.textContent = payload.status === "fallback"
          ? (billingRequired ? "Hugging Face is connected, but this account has no inference credits. The site is showing the offline learning preview." : "Offline learning preview - the Hugging Face request did not return a live answer. Check the gateway log and token/model settings.")
          : "Live Hugging Face open-weight answer returned.";
      }
    } catch (error) {
      if (status) status.textContent = error instanceof TypeError && error.message === "Failed to fetch"
        ? "Learning agent unavailable. Start the site with START_WEBSITE.ps1 so port 4300 is running."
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
        if (!health.configured && status) status.textContent = "Hugging Face token not configured - offline learning preview is available; add HF_TOKEN to enable live answers.";
      })
      .catch(() => {
        if (status) status.textContent = "Learning agent unavailable. Start the site with START_WEBSITE.ps1 so port 4300 is running.";
      });
  }
})();
