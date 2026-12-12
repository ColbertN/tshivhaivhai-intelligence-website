const publicModellingApiUrl = "https://tshivhaivhai-agriculture-api.onrender.com";
const modellingApiBase = window.MODELLING_API_URL || (["localhost", "127.0.0.1"].includes(window.location.hostname) ? "http://127.0.0.1:4200" : publicModellingApiUrl);
const modelCards = document.querySelector("#model-cards");
const modelTitle = document.querySelector("#selected-model-title");
const modelDescription = document.querySelector("#selected-model-description");
const modelContext = document.querySelector("#model-context");
const labStatus = document.querySelector("#lab-status");
const fileInput = document.querySelector("#csv-file");
const dropZone = document.querySelector("#drop-zone");
const fileLabel = document.querySelector("#file-label");
const fileMeta = document.querySelector("#file-meta");
const runButton = document.querySelector("#run-analysis");
const downloadSample = document.querySelector("#download-sample");
const csvUploadBlock = document.querySelector("#csv-upload-block");
const imageUploadBlock = document.querySelector("#image-upload-block");
const imageInput = document.querySelector("#image-file");
const imageFileLabel = document.querySelector("#image-file-label");
const imageFileMeta = document.querySelector("#image-file-meta");
const imagePreview = document.querySelector("#image-preview");
const runImageButton = document.querySelector("#run-image-analysis");
const testingSampleLink = document.querySelector("#testing-sample-link");
const testingSampleAnchor = document.querySelector("#testing-sample-anchor");
const workbenchStatus = document.querySelector("#workbench-status");
const readinessList = document.querySelector("#readiness-list");
const inputContract = document.querySelector("#input-contract");
const resultsSection = document.querySelector("#results");
let models = [];
let selectedModel = null;
const hiddenModelIds = new Set(["agriculture-crop-image"]);
let parsedRows = [];
let parsedHeaders = [];
let lastResult = null;
let selectedImage = null;
const demoModelId = new URLSearchParams(window.location.search).get("demo");

const testingSamples = {
  "credit-risk": "credit-risk-validation-sample.csv",
  "automotive-value": "automotive-value-validation-sample.csv",
  "fraud-monitoring": "fraud-monitoring-validation-sample.csv",
  "vehicle-carbon": "vehicle-carbon-validation-sample.csv",
  "insurance-risk": "insurance-risk-validation-sample.csv",
  "investment-profile": "investment-profile-validation-sample.csv",
  "agriculture-crop-image": "agriculture-crop-image-maize.jpg"
};

function renderTestingSampleLink() {
  const filename = selectedModel ? testingSamples[selectedModel.id] : null;
  if (!testingSampleLink || !testingSampleAnchor) return;
  if (!filename) {
    testingSampleLink.hidden = true;
    testingSampleAnchor.removeAttribute("href");
    return;
  }
  testingSampleAnchor.href = encodeURI(`testing sample/${filename}`);
  testingSampleAnchor.textContent = `Download ${selectedModel.kind === "image-classification" ? "the maize image sample" : "the CSV validation sample"}`;
  testingSampleLink.hidden = false;
}

function setStatus(message, tone = "") { if (workbenchStatus) { workbenchStatus.textContent = message; workbenchStatus.className = `workbench-status ${tone}`.trim(); } }

function renderUploadMode() {
  const imageMode = selectedModel?.kind === "image-classification";
  if (csvUploadBlock) csvUploadBlock.hidden = imageMode;
  if (imageUploadBlock) imageUploadBlock.hidden = !imageMode;
  if (imageMode) {
    runButton.disabled = true;
    if (runImageButton) runImageButton.disabled = !selectedImage || selectedModel.status !== "ready";
  } else if (runImageButton) {
    runImageButton.disabled = true;
  }
  renderTestingSampleLink();
}

function csvParse(text) {
  const rows = [];
  let row = [], value = "", quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index], next = text[index + 1];
    if (char === '"' && quoted && next === '"') { value += '"'; index += 1; continue; }
    if (char === '"') { quoted = !quoted; continue; }
    if (char === "," && !quoted) { row.push(value); value = ""; continue; }
    if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") index += 1;
      row.push(value); value = "";
      if (row.some((cell) => cell.trim() !== "")) rows.push(row);
      row = []; continue;
    }
    value += char;
  }
  if (value.length || row.length) { row.push(value); if (row.some((cell) => cell.trim() !== "")) rows.push(row); }
  if (!rows.length) return { headers: [], rows: [] };
  const headers = rows[0].map((header, index) => header.trim() || `column_${index + 1}`);
  const values = rows.slice(1).slice(0, 5000).map((cells) => Object.fromEntries(headers.map((header, index) => {
    const raw = (cells[index] ?? "").trim();
    if (raw === "") return [header, null];
    const number = Number(raw);
    return [header, Number.isFinite(number) && raw !== "" ? number : raw];
  })));
  return { headers, rows: values };
}

function formatMetric(value, digits = 3) { return value === null || value === undefined || Number.isNaN(Number(value)) ? "—" : Number(value).toFixed(digits); }

function modelCard(model) {
  const icon = model.kind === "classification" ? "R" : model.kind === "anomaly" ? "A" : model.kind === "image-classification" ? "I" : "V";
  const accent = model.kind === "classification" ? "gold" : model.kind === "anomaly" ? "blue" : "teal";
  const status = model.status === "ready" ? "Ready to explore" : model.status === "training" ? "Preparing model…" : model.status;
  const kindLabel = model.kind === "classification" ? "CLASSIFICATION" : model.kind === "anomaly" ? "ANOMALY SCREENING" : model.kind === "image-classification" ? "IMAGE CLASSIFICATION" : "REGRESSION";
  const method = model.kind === "anomaly" ? "Isolation Forest" : model.kind === "image-classification" ? "HOG / ExtraTrees ensemble" : "Optuna";
  const evidence = model.kind === "classification" ? "Calibration" : model.kind === "anomaly" ? "Review queue" : model.kind === "image-classification" ? "Image evidence" : "Prediction ranges";
  return `<article class="model-catalog-card ${selectedModel?.id === model.id ? "is-selected" : ""}" data-model-id="${model.id}"><div class="model-card-top"><span class="model-icon ${accent}">${icon}</span><span class="model-status ${model.status}"><i></i>${status}</span></div><span class="panel-kicker">${kindLabel}</span><span class="model-industry">${model.industry || "Research capability"}</span><h3>${model.title}</h3><p>${model.description}</p><div class="model-tags"><span>${method}</span><span>SHAP</span><span>${evidence}</span></div><button class="button ${selectedModel?.id === model.id ? "button-gold" : "button-outline"}" data-select-model="${model.id}" type="button">${selectedModel?.id === model.id ? "Selected" : model.status === "planned" ? "View roadmap" : "Explore model"}</button></article>`;
}

function renderModels() {
  if (!modelCards) return;
  modelCards.innerHTML = models.length
    ? models.map(modelCard).join("")
    : `<div class="service-offline"><strong>Agriculture image modelling is temporarily offline.</strong><p>The image model is being rebuilt privately after validation review. It is not available in this public preview.</p></div>`;
}

function renderModelContext() {
  if (!modelContext || !selectedModel) return;
  modelContext.innerHTML = `<span class="panel-kicker">MODEL CONTEXT</span><div class="context-grid"><div><strong>What it does</strong><p>${selectedModel.description}</p></div><div><strong>Data used</strong><p>${selectedModel.data_source || "Data source will be documented when the model is activated."}</p></div><div><strong>What to upload</strong><p>${selectedModel.data_needed || "The input contract will be published when the dataset is available."}</p></div><div><strong>Important limits</strong><p>${selectedModel.limitations || "Research demonstration; review the evidence before using any output."}</p></div></div>`;
}

function renderReadiness() {
  if (!readinessList || !selectedModel) return;
  if (selectedModel.kind === "image-classification") {
    readinessList.innerHTML = `<div><span>Model status</span><strong class="ready-value">${selectedModel.status === "ready" ? "Ready" : selectedModel.status}</strong></div><div><span>Images loaded</span><strong>${selectedImage ? "1" : "â€”"}</strong></div><div><span>Classes</span><strong>${selectedModel.classes?.length || 5}</strong></div><div><span>Input type</span><strong>JPEG / PNG / WEBP</strong></div>`;
    if (inputContract) inputContract.innerHTML = `<span class="contract-label">IMAGE INPUT CONTRACT</span><p>Upload one clear JPEG, JPG or PNG image. The audited research catalogue covers ${selectedModel.classes?.join(", ") || "the published agriculture classes"}. Results are exploratory and should be reviewed before use.</p>`;
    return;
  }
  if (selectedModel.status === "planned") {
    readinessList.innerHTML = `<div><span>Model status</span><strong>Roadmap</strong></div><div><span>Rows loaded</span><strong>â€”</strong></div><div><span>Target column</span><strong>To be defined</strong></div><div><span>Schema match</span><strong>Awaiting dataset</strong></div>`;
    if (inputContract) inputContract.innerHTML = `<span class="contract-label">INPUT CONTRACT</span><p>This capability is planned. We will publish the exact columns after the dataset, target definition and governance scope are agreed.</p>`;
    return;
  }
  const target = selectedModel.target_column;
  const present = parsedHeaders.length ? selectedModel.required_columns.filter((column) => parsedHeaders.includes(column)).length : 0;
  const total = selectedModel.required_columns.length;
  readinessList.innerHTML = `<div><span>Model status</span><strong class="ready-value">${selectedModel.status === "ready" ? "Ready" : selectedModel.status}</strong></div><div><span>Rows loaded</span><strong>${parsedRows.length ? parsedRows.length.toLocaleString() : "—"}</strong></div><div><span>Target column</span><strong>${parsedHeaders.includes(target) ? `${target} · labelled` : `${target} · optional`}</strong></div><div><span>Schema match</span><strong>${parsedHeaders.length ? `${present}/${total} columns` : "—"}</strong></div>`;
  if (inputContract) {
    const required = selectedModel.required_columns || [];
    inputContract.innerHTML = `<span class="contract-label">INPUT CONTRACT</span><p>Your CSV must include these ${required.length} input columns:</p><div class="contract-chips">${required.map((column) => `<span class="${parsedHeaders.includes(column) ? "is-present" : ""}">${column}</span>`).join("")}</div><small><strong>${target}</strong> is optional for prediction-only scoring, but required for evaluation metrics.</small>`;
  }
}

async function selectModel(id) {
  selectedModel = models.find((model) => model.id === id) || null;
  if (!selectedModel) return;
  modelTitle.textContent = selectedModel.title;
  modelDescription.textContent = selectedModel.description;
  renderModels(); renderUploadMode(); renderReadiness(); renderModelContext(); renderTestingSampleLink();
  runButton.disabled = !selectedModel || !parsedRows.length || selectedModel.status !== "ready";
  setStatus(selectedModel.status === "ready" ? (selectedModel.kind === "image-classification" ? "Model ready. Upload a crop image to begin." : "Model ready. Upload compatible data to begin.") : "The local service is still preparing this model.");
}

function renderDistributionLegacy(values, kind, comparison = null) {
  const target = document.querySelector("#distribution-chart");
  if (!target) return;
  const reference = comparison?.score_distribution?.reference || [];
  const uploaded = comparison?.score_distribution?.uploaded || values || [];
  if (!reference.length && !uploaded.length) { target.innerHTML = "<p class='empty-chart'>No prediction distribution available.</p>"; return; }
  const labels = [...new Set([...reference, ...uploaded].map((item) => item.label))];
  const refByLabel = Object.fromEntries(reference.map((item) => [item.label, item]));
  const uploadByLabel = Object.fromEntries(uploaded.map((item) => [item.label, item]));
  const max = Math.max(...[...reference, ...uploaded].map((item) => item.count), 1);
  target.innerHTML = `<div class="comparison-legend"><span><i class="legend-swatch reference"></i>Holdout reference</span><span><i class="legend-swatch uploaded"></i>Uploaded data</span></div>${labels.map((label) => { const ref = refByLabel[label]?.count || 0; const upload = uploadByLabel[label]?.count || 0; return `<div class="distribution-compare"><span>${label}</span><div><i class="reference-bar" style="width:${Math.max(ref ? 3 : 0, ref / max * 100)}%"></i><i class="uploaded-bar" style="width:${Math.max(upload ? 3 : 0, upload / max * 100)}%"></i></div><strong>${upload || ref}</strong></div>`; }).join("")}`;
  document.querySelector("#distribution-note").textContent = kind === "classification" || kind === "image-classification" ? "Score distribution: held-out testing reference compared with this upload." : "Prediction distribution: held-out testing reference compared with this upload.";
}

function renderDistribution(values, kind, comparison = null) {
  const target = document.querySelector("#distribution-chart");
  if (!target) return;
  const reference = comparison?.score_distribution?.reference || [];
  const uploaded = comparison?.score_distribution?.uploaded || values || [];
  if (!reference.length && !uploaded.length) { target.innerHTML = "<p class='empty-chart'>No prediction distribution available.</p>"; return; }
  const chart = (items, label, colour) => {
    const max = Math.max(...items.map((item) => item.count), 1);
    return `<div class="distribution-panel"><strong>${label}</strong>${items.map((item) => `<div class="distribution-row"><span>${item.label}</span><div><i class="${colour}" style="width:${Math.max(item.count ? 3 : 0, item.count / max * 100)}%"></i></div><b>${item.count}</b></div>`).join("")}</div>`;
  };
  target.innerHTML = `<div class="distribution-split">${reference.length ? chart(reference, "Holdout testing reference", "reference-bar") : ""}${uploaded.length ? chart(uploaded, "Uploaded data", "uploaded-bar") : ""}</div>`;
  document.querySelector("#distribution-note").textContent = kind === "classification" || kind === "image-classification" ? "Each panel uses its own score range; compare the shape and concentration, not the raw bin labels." : "Each panel uses its own prediction range; compare the shape and concentration, not the raw bin labels.";
}

function renderExplanations(items, comparison = null) {
  const target = document.querySelector("#explanation-list");
  if (!target) return;
  const reference = comparison?.feature_importance?.reference || [];
  const uploaded = comparison?.feature_importance?.uploaded || items || [];
  if (!reference.length && !uploaded.length) { target.innerHTML = "<p class='empty-chart'>Explanation could not be calculated for this run.</p>"; return; }
  const rows = [...new Set([...reference, ...uploaded].map((item) => item.feature))].slice(0, 8);
  const refByFeature = Object.fromEntries(reference.map((item) => [item.feature, item.importance]));
  const uploadByFeature = Object.fromEntries(uploaded.map((item) => [item.feature, item.importance]));
  const refMax = Math.max(...reference.map((item) => item.importance), 0.0001);
  const uploadMax = Math.max(...uploaded.map((item) => item.importance), 0.0001);
  target.innerHTML = `<div class="comparison-legend"><span><i class="legend-swatch reference"></i>Holdout reference</span><span><i class="legend-swatch uploaded"></i>Uploaded data</span></div>${rows.map((feature) => { const ref = refByFeature[feature] || 0; const upload = uploadByFeature[feature] || 0; return `<div class="importance-compare"><div class="explanation-label"><span>${feature}</span><strong>H ${formatMetric(ref, 3)} · U ${formatMetric(upload, 3)}</strong></div><div class="importance-bars"><i class="reference-bar" style="width:${ref / refMax * 100}%"></i><i class="uploaded-bar" style="width:${upload / uploadMax * 100}%"></i></div></div>`; }).join("")}`;
}

function renderCalibrationLegacy(metrics, kind) {
  const target = document.querySelector("#calibration-chart");
  const note = document.querySelector("#validation-note");
  const title = document.querySelector("#validation-title");
  if (kind === "classification" && metrics?.multiclass) {
    title.textContent = "Multiclass validation";
    target.innerHTML = `<div class="interval-visual"><span>${metrics.class_count || "Several"}</span><div><i></i></div><span>profile classes compared</span></div>`;
    note.textContent = "This model compares several profile classes. Probability calibration is withheld when the source sample is too small for reliable calibration.";
  } else if (kind === "classification" && metrics?.calibration?.length) {
    title.textContent = "Calibration curve";
    target.innerHTML = `<div class="calibration-grid"><div class="calibration-axis"><span>Observed</span><div class="calibration-line"></div><span>Predicted</span></div>${metrics.calibration.map((point) => `<span class="calibration-dot" style="left:${point.predicted * 88 + 6}%;bottom:${point.observed * 78 + 6}%" title="Predicted ${formatMetric(point.predicted)} / observed ${formatMetric(point.observed)}"></span>`).join("")}</div>`;
    note.textContent = `Brier score: ${formatMetric(metrics.brier_score)} · lower is better.`;
  } else if (kind === "image-classification") {
    title.textContent = "Image model validation";
    target.innerHTML = `<div class="interval-visual"><span>${metrics?.class_count || "Several"}</span><div><i></i></div><span>crop classes evaluated</span></div>`;
    note.textContent = "Image explanations currently report the focused HOG / ensemble baseline; pixel-level saliency will be added after a farm-representative validation set is available.";
  } else {
    title.textContent = "Validation and uncertainty";
    target.innerHTML = `<div class="interval-visual"><span>90%</span><div><i></i></div><span>prediction interval</span></div>`;
    note.textContent = "Regression uses a holdout residual interval rather than classification calibration.";
  }
}

function renderCalibration(metrics, kind) {
  const target = document.querySelector("#calibration-chart");
  const note = document.querySelector("#validation-note");
  const title = document.querySelector("#validation-title");
  if (kind === "classification" && metrics?.multiclass) {
    title.textContent = "Multiclass validation";
    target.innerHTML = `<div class="interval-visual"><span>${metrics.class_count || "Several"}</span><div><i></i></div><span>profile classes compared</span></div>`;
    note.textContent = "This model compares several profile classes. Score distributions and feature-importance comparisons are shown above; a binary calibration curve is not applicable.";
    return;
  }
  if (kind === "classification" && (metrics?.calibration?.length || selectedModel.metrics?.calibration?.length)) {
    title.textContent = "Observed vs predicted probability";
    const reference = selectedModel.metrics?.calibration || [];
    const uploaded = metrics?.calibration || [];
    const width = 520, height = 270, left = 48, right = 18, top = 18, bottom = 42;
    const plotWidth = width - left - right, plotHeight = height - top - bottom;
    const point = (item) => `${(left + item.predicted * plotWidth).toFixed(1)},${(top + (1 - item.observed) * plotHeight).toFixed(1)}`;
    const curve = (points, colour) => points.length ? `<polyline points="${points.map(point).join(" ")}" fill="none" stroke="${colour}" stroke-width="3" stroke-linejoin="round"/>${points.map((item) => `<circle cx="${left + item.predicted * plotWidth}" cy="${top + (1 - item.observed) * plotHeight}" r="4" fill="${colour}"/>`).join("")}` : "";
    target.innerHTML = `<div class="calibration-plot"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Observed versus predicted probability calibration plot"><line x1="${left}" y1="${top + plotHeight}" x2="${left + plotWidth}" y2="${top}" stroke="#73808c" stroke-width="2" stroke-dasharray="5 5"/><line x1="${left}" y1="${top}" x2="${left}" y2="${top + plotHeight}" stroke="#9aa8b3"/><line x1="${left}" y1="${top + plotHeight}" x2="${left + plotWidth}" y2="${top + plotHeight}" stroke="#9aa8b3"/>${[0, .5, 1].map((tick) => `<text x="${left + tick * plotWidth}" y="${height - 12}" text-anchor="middle">${tick}</text><text x="${left - 10}" y="${top + (1 - tick) * plotHeight + 4}" text-anchor="end">${tick}</text>`).join("")}${curve(reference, "#d4a91f")}${curve(uploaded, "#00a6a6")}<text x="${width / 2}" y="${height - 1}" text-anchor="middle">Mean predicted probability</text><text transform="translate(12 ${height / 2}) rotate(-90)" text-anchor="middle">Observed fraction positive</text></svg><div class="calibration-legend"><span><i class="legend-swatch perfect"></i>Perfectly calibrated</span>${reference.length ? "<span><i class=\"legend-swatch reference\"></i>Holdout testing</span>" : ""}${uploaded.length ? "<span><i class=\"legend-swatch uploaded\"></i>Uploaded labels</span>" : ""}</div></div>`;
    note.textContent = uploaded.length ? `Uploaded Brier score: ${formatMetric(metrics.brier_score)} · compared with the held-out testing curve.` : "No target column was supplied; showing the model's held-out testing curve only.";
    return;
  }
  if (kind === "image-classification") {
    title.textContent = "Image model validation";
    target.innerHTML = `<div class="interval-visual"><span>${metrics?.class_count || "Several"}</span><div><i></i></div><span>crop classes evaluated</span></div>`;
    note.textContent = "Image explanations currently report the focused HOG / ensemble baseline; pixel-level saliency will be added after a farm-representative validation set is available.";
    return;
  }
  title.textContent = "Validation and uncertainty";
  target.innerHTML = `<div class="interval-visual"><span>90%</span><div><i></i></div><span>prediction interval</span></div>`;
  note.textContent = "Regression uses a holdout residual interval rather than classification calibration.";
}

function renderLocal(items) {
  const target = document.querySelector("#local-explanation");
  if (!target) return;
  if (!items?.length) { target.innerHTML = "<p class='empty-chart'>Select a row in the downloaded output for a deeper internal review.</p>"; return; }
  target.innerHTML = items.slice(0, 6).map((item) => `<div class="local-row"><span>${item.feature}</span><strong class="${item.contribution >= 0 ? "positive" : "negative"}">${item.contribution >= 0 ? "+" : ""}${formatMetric(item.contribution, 3)}</strong></div>`).join("");
}

function renderMetrics(result) {
  const grid = document.querySelector("#metric-grid");
  const metrics = result.metrics || selectedModel.metrics || {};
  const entries = selectedModel.kind === "classification" ? [["ROC-AUC", metrics.roc_auc], ["Average precision", metrics.average_precision], ["F1 at tuned threshold", metrics.f1_at_operating_threshold], ["Brier score", metrics.brier_score]] : [["MAE", metrics.mae], ["RMSE", metrics.rmse], ["R²", metrics.r2], ["90% interval", metrics.prediction_interval_90]];
  const displayEntries = selectedModel.kind === "image-classification" ? [["Accuracy", metrics.accuracy], ["Macro F1", metrics.f1_macro], ["Classes", metrics.class_count], ["Images scored", result.rows_scored]] : metrics.multiclass ? [["ROC-AUC", metrics.roc_auc], ["Accuracy", metrics.accuracy], ["Weighted F1", metrics.f1_weighted], ["Classes", metrics.class_count]] : entries;
  grid.innerHTML = displayEntries.map(([label, value]) => `<div class="metric-card"><span>${label}</span><strong>${formatMetric(value)}</strong><small>${result.metrics ? "Uploaded data" : "Holdout evidence"}</small></div>`).join("");
  document.querySelector("#result-summary").textContent = `${result.rows_scored.toLocaleString()} rows scored locally${result.truncated ? " · input capped at 5,000 rows for this research build" : ""}. ${result.metrics ? "Labels were detected, so evaluation is included." : "No compatible labels were supplied; this is a prediction-only view."}`;
}

function renderResults(result) {
  lastResult = result;
  resultsSection.hidden = false;
  renderMetrics(result);
  renderDistribution(result.distribution, selectedModel.kind, result.comparison);
  renderExplanations(result.explanations, result.comparison);
  renderCalibration(result.metrics || selectedModel.metrics, selectedModel.kind);
  renderLocal(result.local_explanations);
  window.TIResultAssistant?.setContext({
    surface: "modelling",
    title: selectedModel.title,
    prediction: result.predictions?.slice(0, 5),
    summary: document.querySelector("#result-summary")?.textContent,
    metrics: result.metrics || selectedModel.metrics,
    top_features: (result.comparison?.feature_importance?.uploaded || result.explanations || []).slice(0, 10),
    holdout_reference: result.comparison?.score_distribution?.reference?.slice(0, 12),
    limitations: selectedModel.limitations || "Research demonstration; review the evidence before using the output.",
  });
  resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function parseFile(file) {
  const parsed = csvParse(await file.text());
  parsedRows = parsed.rows; parsedHeaders = parsed.headers; fileLabel.textContent = file.name; fileMeta.textContent = `${parsedRows.length.toLocaleString()} rows loaded · ${parsedHeaders.length} columns`;
  renderReadiness(); runButton.disabled = !selectedModel || selectedModel.status !== "ready" || !parsedRows.length; setStatus(`${parsedRows.length.toLocaleString()} rows ready for local analysis.`);
}

async function loadDemoSample(model) {
  const filename = testingSamples[model?.id];
  if (!filename || model?.kind === "image-classification") return;
  try {
    setStatus("Loading the prepared public research sample…");
    const response = await fetch(encodeURI(`testing sample/${filename}`), { cache: "no-store" });
    if (!response.ok) throw new Error("The public sample could not be loaded.");
    const file = new File([await response.blob()], filename, { type: "text/csv" });
    await parseFile(file);
    window.setTimeout(() => runAnalysis(), 150);
  } catch (error) {
    setStatus(error.message || "The public sample could not be loaded.", "error");
  }
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function parseImage(file) {
  selectedImage = file;
  imageFileLabel.textContent = file.name;
  imageFileMeta.textContent = `${(file.size / 1024).toFixed(0)} KB image ready`;
  if (imagePreview) {
    imagePreview.src = URL.createObjectURL(file);
    imagePreview.hidden = false;
  }
  renderReadiness(); renderUploadMode();
  setStatus("Crop image ready for local analysis.");
}

function downloadCsv() {
  if (!lastResult?.predictions?.length) return;
  const headers = Object.keys(lastResult.predictions[0]);
  const body = lastResult.predictions.map((row) => headers.map((header) => JSON.stringify(row[header] ?? "")).join(","));
  const blob = new Blob([[headers.join(","), ...body].join("\n")], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = `${selectedModel.id}-predictions.csv`; link.click(); URL.revokeObjectURL(link.href);
}

async function runAnalysis() {
  if (!selectedModel || !parsedRows.length) return;
  runButton.disabled = true; setStatus("Running local model, explanations and diagnostics…");
  try {
    const response = await fetch(`${modellingApiBase}/api/models/${selectedModel.id}/score`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows: parsedRows, target_column: selectedModel.target_column }) });
    const result = await response.json(); if (!response.ok) throw new Error(result.error || "The local analysis failed.");
    renderResults(result); setStatus("Analysis complete. Review the evidence below.", "success");
  } catch (error) { setStatus(error.message, "error"); } finally { runButton.disabled = false; }
}

async function runImageAnalysis() {
  if (!selectedModel || selectedModel.kind !== "image-classification" || !selectedImage) return;
  runImageButton.disabled = true; setStatus("Running local agriculture image model…");
  try {
    const imageBase64 = await readAsDataUrl(selectedImage);
    const response = await fetch(`${modellingApiBase}/api/models/${selectedModel.id}/image-score`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filename: selectedImage.name, image_base64: imageBase64 }) });
    const result = await response.json(); if (!response.ok) throw new Error(result.error || "The image analysis failed.");
    renderResults(result); setStatus("Image analysis complete. Review the evidence below.", "success");
  } catch (error) { setStatus(error.message, "error"); } finally { runImageButton.disabled = false; }
}

async function loadModels() {
  if (!modellingApiBase) { labStatus.textContent = "Modelling service not connected"; return; }
  try { const response = await fetch(`${modellingApiBase}/api/models`); if (!response.ok) throw new Error("unavailable"); const payload = await response.json(); models = (payload.models || []).filter((model) => !hiddenModelIds.has(model.id)); labStatus.textContent = "Modelling service connected"; renderModels(); const requestedModel = demoModelId && models.find((model) => model.id === demoModelId); const initialModel = requestedModel || models[0]; if (initialModel) { await selectModel(initialModel.id); if (requestedModel && requestedModel.status === "ready") await loadDemoSample(requestedModel); } } catch (error) { labStatus.textContent = "Modelling service unavailable"; modelCards.innerHTML = `<div class="service-offline"><strong>Modelling service is starting or unavailable.</strong><p>Please try again in a moment. The public preview will activate when the service is live.</p></div>`; }
}

async function refreshModelStatuses() {
  if (!modellingApiBase) return;
  try {
    const response = await fetch(`${modellingApiBase}/api/models`);
    if (!response.ok) return;
    const payload = await response.json();
    models = (payload.models || []).filter((model) => !hiddenModelIds.has(model.id));
    if (selectedModel) {
      const refreshed = models.find((model) => model.id === selectedModel.id);
      if (refreshed) selectedModel = refreshed;
    }
    renderModels(); renderUploadMode(); renderReadiness(); renderModelContext(); renderTestingSampleLink();
    runButton.disabled = !selectedModel || !parsedRows.length || selectedModel.status !== "ready";
    if (runImageButton) runImageButton.disabled = !selectedImage || selectedModel?.kind !== "image-classification" || selectedModel?.status !== "ready";
    if (selectedModel?.status === "ready" && !parsedRows.length && !selectedImage) setStatus(selectedModel.kind === "image-classification" ? "Model ready. Upload a crop image to begin." : "Model ready. Upload compatible data to begin.");
  } catch (error) { /* The local service may be restarting; the next poll will retry. */ }
}

modelCards?.addEventListener("click", (event) => { const button = event.target.closest("[data-select-model]"); if (button) selectModel(button.dataset.selectModel); });
fileInput?.addEventListener("change", () => { if (fileInput.files[0]) parseFile(fileInput.files[0]); });
imageInput?.addEventListener("change", () => { if (imageInput.files[0]) parseImage(imageInput.files[0]); });
["dragenter", "dragover"].forEach((eventName) => dropZone?.addEventListener(eventName, (event) => { event.preventDefault(); dropZone.classList.add("is-dragging"); }));
["dragleave", "drop"].forEach((eventName) => dropZone?.addEventListener(eventName, (event) => { event.preventDefault(); dropZone.classList.remove("is-dragging"); }));
dropZone?.addEventListener("drop", (event) => { const file = event.dataTransfer.files[0]; if (file) parseFile(file); });
runButton?.addEventListener("click", runAnalysis); runImageButton?.addEventListener("click", runImageAnalysis); document.querySelector("#download-results")?.addEventListener("click", downloadCsv);
downloadSample?.addEventListener("click", () => { if (!selectedModel) return; const headers = selectedModel.required_columns; const blob = new Blob([[headers.join(",")].join("\n")], { type: "text/csv;charset=utf-8" }); const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = `${selectedModel.id}-sample-schema.csv`; link.click(); URL.revokeObjectURL(link.href); });
loadModels();
window.setInterval(refreshModelStatuses, 5000);
