document.documentElement.classList.add("js");

const isLocalPreview = ["localhost", "127.0.0.1"].includes(window.location.hostname);
const configuredApiUrl = window.TSHIVHAIVHAI_API_URL || window.SOLAR_API_BASE_URL || "";
const publicApiUrl = "https://tshivhaivhai-solar-api.onrender.com";
const API_BASE_URL = configuredApiUrl || (isLocalPreview ? "http://localhost:4100" : publicApiUrl);
const OSM_OVERPASS_ENDPOINTS = [
  // Africa extract with browser CORS support; updated daily from OSM.
  "https://ovp.dresel.systems/api-af/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass-api.de/api/interpreter"
];

async function fetchOverpassJson(query, timeoutMs = 20000, requireElements = false) {
  let lastError = new Error("No OpenStreetMap query service was available.");
  for (const endpoint of OSM_OVERPASS_ENDPOINTS) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${endpoint}?data=${encodeURIComponent(query)}`, {
        headers: { Accept: "application/json" },
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`OpenStreetMap service returned ${response.status}.`);
      const payload = await response.json();
      if (!Array.isArray(payload.elements)) throw new Error("OpenStreetMap returned an invalid response.");
      if (requireElements && payload.elements.length === 0) throw new Error("OpenStreetMap returned no matching features.");
      return payload;
    } catch (error) {
      lastError = error;
    } finally {
      window.clearTimeout(timeout);
    }
  }
  throw lastError;
}
const menuToggle = document.querySelector(".menu-toggle");
const siteNav = document.querySelector(".site-nav");
const productToggle = document.querySelector(".product-toggle");
const productShelf = document.querySelector("#sustainability-products");

if (isLocalPreview && siteNav && !siteNav.querySelector("a[href='modelling.html']")) {
  const modellingLink = document.createElement("a");
  modellingLink.href = "modelling.html";
  modellingLink.textContent = "Modelling lab";
  modellingLink.dataset.localOnly = "true";
  siteNav.insertBefore(modellingLink, siteNav.querySelector(".button") || null);
}

if (productToggle && productShelf) {
  productToggle.addEventListener("click", () => {
    const isOpen = productShelf.classList.toggle("is-open");
    productToggle.setAttribute("aria-expanded", String(isOpen));
    productShelf.setAttribute("aria-hidden", String(!isOpen));
    if (isOpen) productShelf.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

if (menuToggle && siteNav) {
  menuToggle.addEventListener("click", () => {
    const isOpen = siteNav.classList.toggle("open");
    menuToggle.setAttribute("aria-expanded", String(isOpen));
  });

  siteNav.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => {
      siteNav.classList.remove("open");
      menuToggle.setAttribute("aria-expanded", "false");
    });
  });
}

const year = document.querySelector("#current-year");
if (year) year.textContent = new Date().getFullYear();

const revealItems = document.querySelectorAll(".reveal");
if ("IntersectionObserver" in window) {
  const observer = new IntersectionObserver((entries, currentObserver) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        currentObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.14 });
  revealItems.forEach((item) => observer.observe(item));
} else {
  revealItems.forEach((item) => item.classList.add("is-visible"));
}

const contactForm = document.querySelector("#contact-form");
const formStatus = document.querySelector("#form-status");

function setFormStatus(message, type = "") {
  if (!formStatus) return;
  formStatus.textContent = message;
  formStatus.className = `form-status ${type}`.trim();
}

if (new URLSearchParams(window.location.search).get("enquiry") === "sent") {
  setFormStatus("Thank you. Your enquiry has been sent and will be reviewed shortly.", "success");
}

if (contactForm) {
  contactForm.addEventListener("submit", async (event) => {
    const submitButton = contactForm.querySelector("button[type='submit']");

    if (!API_BASE_URL && contactForm.dataset.delivery === "formsubmit") {
      setFormStatus("Submitting your enquiry...");
      return;
    }

    event.preventDefault();
    const formData = new FormData(contactForm);
    const payload = Object.fromEntries(formData.entries());

    if (!API_BASE_URL) {
      setFormStatus("The public enquiry channel is being connected. Official contact details will be added here before launch.", "error");
      return;
    }

    submitButton.disabled = true;
    submitButton.setAttribute("aria-busy", "true");
    setFormStatus("Sending your enquiry…");

    try {
      const response = await fetch(`${API_BASE_URL}/api/contact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || "The enquiry could not be sent.");

      contactForm.reset();
      setFormStatus("Thank you. Your enquiry has been received by the local development service.", "success");
    } catch (error) {
      setFormStatus(`${error.message} Start the backend with “npm start” or connect the form to the official production contact service before launch.`, "error");
    } finally {
      submitButton.disabled = false;
      submitButton.removeAttribute("aria-busy");
    }
  });
}

const solarDemoForm = document.querySelector("#solar-demo-form");
const solarOutput = document.querySelector(".solar-output");
const solarLocationInput = document.querySelector("#solar-location");
const solarLatitudeInput = document.querySelector("#solar-latitude");
const solarLongitudeInput = document.querySelector("#solar-longitude");
const solarSuggestions = document.querySelector("#solar-location-suggestions");
const solarCoordinateStatus = document.querySelector("#solar-coordinate-status");
let solarSuggestionTimer;
let solarSuggestionController;
let solarSuggestionRequestId = 0;
let solarSearchRequestId = 0;

function setSolarCoordinateStatus(message, isError = false) {
  if (!solarCoordinateStatus) return;
  solarCoordinateStatus.textContent = message;
  solarCoordinateStatus.classList.toggle("is-error", isError);
}

function hideSolarSuggestions() {
  if (!solarSuggestions) return;
  solarSuggestions.hidden = true;
  solarSuggestions.replaceChildren();
  solarLocationInput?.removeAttribute("aria-activedescendant");
}

function photonLabel(feature) {
  const properties = feature.properties || {};
  const title = properties.name || properties.street || properties.city || properties.county || "Location result";
  const detail = [
    properties.street && properties.name !== properties.street ? properties.street : "",
    properties.city || properties.locality || properties.county,
    properties.state,
    properties.country
  ].filter(Boolean).filter((value, index, values) => values.indexOf(value) === index && value !== title).join(", ");
  return { title, detail };
}

function selectSolarSuggestion(feature) {
  const [longitude, latitude] = feature.geometry?.coordinates || [];
  const label = photonLabel(feature);
  if (solarLocationInput) solarLocationInput.value = [label.title, label.detail].filter(Boolean).join(", ");
  if (solarLatitudeInput && Number.isFinite(latitude)) solarLatitudeInput.value = latitude.toFixed(6);
  if (solarLongitudeInput && Number.isFinite(longitude)) solarLongitudeInput.value = longitude.toFixed(6);
  if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
    const coordinates = { latitude, longitude };
    const displayLabel = [label.title, label.detail].filter(Boolean).join(", ");
    updateSolarReadiness(displayLabel, document.querySelector("#solar-site-type")?.value || "residential", coordinates);
  }
  setSolarCoordinateStatus("Location selected. Coordinates were filled in automatically.");
  hideSolarSuggestions();
}

function renderSolarSuggestions(features) {
  if (!solarSuggestions || !features.length) {
    hideSolarSuggestions();
    return;
  }

  solarSuggestions.replaceChildren();
  features.forEach((feature, index) => {
    const label = photonLabel(feature);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "solar-location-suggestion";
    button.id = `solar-location-suggestion-${index}`;
    button.setAttribute("role", "option");
    const title = document.createElement("strong");
    title.textContent = label.title;
    const detail = document.createElement("span");
    detail.textContent = label.detail;
    button.append(title, detail);
    button.addEventListener("click", () => selectSolarSuggestion(feature));
    solarSuggestions.append(button);
  });
  solarSuggestions.hidden = false;
}

async function searchSolarLocations(query) {
  if (!solarSuggestions || query.length < 3) {
    hideSolarSuggestions();
    return;
  }

  const requestId = ++solarSuggestionRequestId;
  solarSuggestionController?.abort();
  solarSuggestionController = new AbortController();
  const params = new URLSearchParams({
    q: query,
    limit: "5",
    lang: "en",
    lat: "-26.2041",
    lon: "28.0473",
    bbox: "26.2,-27.5,29.5,-24.8"
  });

  try {
    const response = await fetch(`https://photon.komoot.io/api/?${params}`, {
      headers: { Accept: "application/json" },
      signal: solarSuggestionController.signal
    });
    if (!response.ok) throw new Error("Address search unavailable");
    const result = await response.json();
    if (requestId !== solarSuggestionRequestId || solarLocationInput?.value.trim() !== query) return;
    renderSolarSuggestions(result.features || []);
  } catch (error) {
    if (error.name !== "AbortError") {
      hideSolarSuggestions();
      setSolarCoordinateStatus("Address suggestions are temporarily unavailable. You can continue typing or use coordinates.");
    }
  }
}

if (solarLocationInput) {
  solarLocationInput.addEventListener("input", () => {
    solarSuggestionRequestId += 1;
    solarSearchRequestId += 1;
    solarMapRequestId += 1;
    solarSuggestionController?.abort();
    if (solarLatitudeInput) solarLatitudeInput.value = "";
    if (solarLongitudeInput) solarLongitudeInput.value = "";
    setSolarCoordinateStatus("Use a full address, or provide both coordinates for an exact point.");
    window.clearTimeout(solarSuggestionTimer);
    solarSuggestionTimer = window.setTimeout(() => searchSolarLocations(solarLocationInput.value.trim()), 500);
  });
  solarLocationInput.addEventListener("focus", () => {
    if (solarLocationInput.value.trim().length >= 3) searchSolarLocations(solarLocationInput.value.trim());
  });
}

document.addEventListener("click", (event) => {
  if (solarSuggestions && !solarSuggestions.contains(event.target) && event.target !== solarLocationInput) hideSolarSuggestions();
});

function readSolarCoordinates() {
  const latitudeText = solarLatitudeInput?.value.trim() || "";
  const longitudeText = solarLongitudeInput?.value.trim() || "";
  if (!latitudeText && !longitudeText) return null;
  if (!latitudeText || !longitudeText) return { error: "Enter both latitude and longitude, or leave both blank." };

  const latitude = Number(latitudeText);
  const longitude = Number(longitudeText);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return { error: "Latitude must be a number between -90 and 90." };
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) return { error: "Longitude must be a number between -180 and 180." };
  return { latitude, longitude };
}

function setSolarBar(id, value) {
  const bar = document.querySelector(id);
  if (bar) bar.style.width = value + "%";
}

let solarLeafletMap;
let solarMapMarker;
let solarBuildingLayers = [];
let solarBuildingTargets = [];
let solarArrayLayers = [];
let solarFeatureLayers = [];
let solarStreetLayer;
let solarSatelliteLayer;
let solarTerrainLayer;
let solarGoogleImageryLayer;
let solarGoogleImageryPayload = null;
let solarSelectedRecord = null;
let solarSelectedLayer = null;
let solarSelectedRecords = [];
let solarSelectionMode = "single";
let solarAutomaticModelBusy = false;
let solarCurrentLocation = "Gauteng";
let solarCurrentCoordinates = null;
let solarSearchLocation = "Gauteng";
let solarSearchCoordinates = null;
let solarActiveRecordCode = null;
let solarSelectedAssessmentRequest = 0;
let solarMapRequestId = 0;
let solarImageryRequestId = 0;
let solarMapSizeButton;

function setSolarMapExpanded(expanded) {
  const mapContainer = document.querySelector("#solar-map");
  if (!mapContainer) return;
  mapContainer.classList.toggle("solar-map-expanded", expanded);
  if (solarMapSizeButton) {
    solarMapSizeButton.textContent = expanded ? "Exit full screen" : "Expand map";
    solarMapSizeButton.setAttribute("aria-expanded", String(expanded));
    solarMapSizeButton.setAttribute("aria-label", expanded ? "Exit full-screen map" : "Expand map to full screen");
  }
  window.setTimeout(() => {
    solarLeafletMap?.invalidateSize({ animate: true });
    if (expanded) solarLeafletMap?.setView(solarLeafletMap.getCenter(), solarLeafletMap.getZoom(), { animate: false });
  }, 180);
}

function solarLocationContext() {
  const label = solarSearchLocation || "Gauteng";
  const parts = label.split(",").map((part) => part.trim()).filter(Boolean);
  const provinces = ["Gauteng", "Limpopo", "Mpumalanga", "North West", "Free State", "KwaZulu-Natal", "Eastern Cape", "Western Cape", "Northern Cape"];
  const provinceIndex = parts.findIndex((part) => provinces.some((province) => part.toLowerCase().includes(province.toLowerCase())));
  const province = provinceIndex >= 0 ? provinces.find((item) => parts[provinceIndex].toLowerCase().includes(item.toLowerCase())) : "Gauteng";
  const suburb = parts[0] || "Unknown";
  const town = parts[Math.max(0, provinceIndex > 0 ? provinceIndex - 1 : 1)] || suburb || "Unknown";
  return { province, town, suburb, property_segment: solarPropertySegmentLabel() };
}

function solarPropertySegmentLabel() {
  const value = document.querySelector("#solar-site-type")?.value || "residential";
  if (value === "commercial") return "Commercial (working classification)";
  if (value === "mixed") return "Mixed area (working classification)";
  return "Residential (working classification)";
}

function solarCsvValue(value) {
  const text = value === null || value === undefined || value === "" ? "Unknown" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function ensureSolarDataPanel() {
  const readout = document.querySelector(".solar-readout");
  if (!readout) return null;
  let panel = document.querySelector("#solar-selected-data");
  if (panel) return panel;
  panel = document.createElement("section");
  panel.id = "solar-selected-data";
  panel.className = "solar-selected-data";
  panel.innerHTML = "<div class=\"solar-selected-data-heading\"><div><span>Selected record(s)</span><strong id=\"solar-selected-title\">Select a mapped feature</strong></div><button type=\"button\" class=\"solar-download-csv\" id=\"solar-download-csv\" disabled>Download CSV</button></div><div class=\"solar-selection-toolbar\"><span>Selection mode</span><button type=\"button\" class=\"solar-selection-mode is-active\" data-selection-mode=\"single\">Single</button><button type=\"button\" class=\"solar-selection-mode\" data-selection-mode=\"multiple\">Multiple</button><button type=\"button\" class=\"solar-selection-action\" id=\"solar-select-all\">Select all visible</button><button type=\"button\" class=\"solar-selection-action\" id=\"solar-clear-selection\">Clear</button></div><p class=\"solar-selected-note\" id=\"solar-selected-note\">Single selects one footprint. Multiple lets you toggle buildings. Select all visible selects the loaded map features. Unknown fields are not inferred.</p><div class=\"solar-selected-table-wrap\"><table class=\"solar-selected-table\"><tbody id=\"solar-selected-table-body\"></tbody></table></div>";
  readout.appendChild(panel);
  panel.querySelector("#solar-download-csv")?.addEventListener("click", downloadSolarSelectedCsv);
  panel.querySelectorAll("[data-selection-mode]").forEach((button) => button.addEventListener("click", () => setSolarSelectionMode(button.dataset.selectionMode)));
  panel.querySelector("#solar-select-all")?.addEventListener("click", selectAllSolarBuildings);
  panel.querySelector("#solar-clear-selection")?.addEventListener("click", () => clearSolarSelection());
  return panel;
}

function clearSolarSelection() {
  const restore = (layer) => {
    if (layer.__solarBaseStyle && layer.setStyle) layer.setStyle(layer.__solarBaseStyle);
    layer.getElement?.()?.classList.remove("solar-selected-feature");
  };
  solarSelectedRecords.forEach((item) => {
    if (!item.layer) return;
    if (item.layer.eachLayer) item.layer.eachLayer(restore);
    else restore(item.layer);
  });
  solarSelectedLayer = null;
  solarSelectedRecord = null;
  solarSelectedRecords = [];
  solarActiveRecordCode = null;
  solarSelectedAssessmentRequest += 1;
  solarCurrentLocation = solarSearchLocation || "Gauteng";
  solarCurrentCoordinates = solarSearchCoordinates;
  if (solarSearchCoordinates) {
    if (solarLatitudeInput) solarLatitudeInput.value = Number(solarSearchCoordinates.latitude).toFixed(6);
    if (solarLongitudeInput) solarLongitudeInput.value = Number(solarSearchCoordinates.longitude).toFixed(6);
    setSolarMapMarker(solarSearchCoordinates, solarSearchLocation || "Selected location");
  }
  const panel = document.querySelector("#solar-selected-data");
  if (panel) {
    panel.querySelector("#solar-selected-title").textContent = "Select a mapped feature";
    panel.querySelector("#solar-download-csv").disabled = true;
    panel.querySelector("#solar-selected-table-body").replaceChildren();
  }
  const modelResults = document.querySelector("#solar-model-results");
  if (modelResults) modelResults.hidden = true;
  const modelMessage = document.querySelector("#solar-model-message");
  if (modelMessage && !solarAutomaticModelBusy) modelMessage.textContent = "Select a building after live imagery loads to run the model automatically.";
  updateSolarAutomaticModelButton();
}

function updateSolarAutomaticModelButton() {
  const button = document.querySelector("#solar-model-auto-run");
  if (!button) return;
  const ready = Boolean(!solarAutomaticModelBusy && API_BASE_URL && solarGoogleImageryPayload && solarSelectedRecords.length > 0 && solarSelectedRecords.every((item) => item.layer?.getBounds));
  button.disabled = !ready;
  button.textContent = solarSelectedRecords.length > 1 ? `Analyze ${solarSelectedRecords.length} selected buildings` : "Analyze selected building";
}

function solarRecordRows(record) {
  return [
    ["Record code", record.record_code],
    ["Province", record.province],
    ["Town", record.town],
    ["Suburb", record.suburb],
    ["Latitude", record.latitude],
    ["Longitude", record.longitude],
    ["Feature type", record.feature_type],
    ["Property type", record.property_segment],
    ["Solar panels", record.solar_panel_presence],
    ["Solar thermal/geyser screening", record.solar_thermal_candidate],
    ["Panel size (W/module, potential)", record.panel_size_w],
    ["Panel count (potential)", record.panel_count],
    ["Experimental panel count (model estimate)", record.model_estimated_panel_count],
    ["PV capacity (kWp, potential)", record.pv_capacity_kwp],
    ["Usable roof area (m², potential)", record.max_array_area_m2],
    ["Whole roof area (m²)", record.whole_roof_area_m2],
    ["Sunshine hours/year", record.max_sunshine_hours_per_year],
    ["Annual generation estimate", record.estimated_annual_generation_kwh],
    ["Inverter estimate (kW)", record.estimated_inverter_kw],
    ["Battery estimate (kWh)", record.estimated_battery_kwh],
    ["Estimate basis", record.estimate_basis],
    ["JoJo / water tank", record.jojo_tank_presence],
    ["Tank size", record.tank_size_litres],
    ["Swimming pool", record.pool_presence],
    ["Building area (m²)", record.building_area_m2],
    ["Experimental PV model result", record.model_pv_result],
    ["Experimental mask area", record.model_mask_area_fraction],
    ["Experimental score", record.model_experimental_score],
    ["Model image", record.model_image_name],
    ["Source", record.source],
    ["Verification status", record.verification_status]
  ];
}

function renderSolarSelectedRecord(record) {
  const panel = ensureSolarDataPanel();
  if (!panel) return;
  const title = panel.querySelector("#solar-selected-title");
  const note = panel.querySelector("#solar-selected-note");
  const body = panel.querySelector("#solar-selected-table-body");
  const download = panel.querySelector("#solar-download-csv");
  if (title) title.textContent = record.record_code || "Selected record";
  if (note) note.textContent = record.model_pv_result
    ? "Experimental model evidence is attached to this selected building. It is not yet independently reviewed or a verified installation record."
    : "Mapped and observed values are shown separately. A building footprint does not prove that solar panels are installed.";
  if (body) {
    body.replaceChildren();
    solarRecordRows(record).forEach(([label, value]) => {
      const row = document.createElement("tr");
      const labelCell = document.createElement("th");
      const valueCell = document.createElement("td");
      labelCell.textContent = label;
      valueCell.textContent = value === null || value === undefined || value === "" ? "Unknown" : String(value);
      row.append(labelCell, valueCell);
      body.appendChild(row);
    });
  }
  if (download) download.disabled = false;
}

function renderSolarSelectedRecords(records) {
  if (!records.length) {
    const panel = ensureSolarDataPanel();
    if (!panel) return;
    panel.querySelector("#solar-selected-title").textContent = "Select a mapped feature";
    panel.querySelector("#solar-selected-note").textContent = "Single selects one footprint. Multiple lets you toggle buildings. Select all visible selects the loaded map features. Unknown fields are not inferred.";
    panel.querySelector("#solar-selected-table-body").replaceChildren();
    panel.querySelector("#solar-download-csv").disabled = true;
    return;
  }
  if (records.length <= 1) {
    if (records[0]) renderSolarSelectedRecord(records[0]);
    return;
  }
  const panel = ensureSolarDataPanel();
  if (!panel) return;
  panel.querySelector("#solar-selected-title").textContent = `${records.length} features selected`;
  panel.querySelector("#solar-selected-note").textContent = "Multiple mapped features selected. Download CSV for one row per selected feature; solar fields remain unverified until evidence is reviewed.";
  const body = panel.querySelector("#solar-selected-table-body");
  body.replaceChildren();
  [["Selected features", records.length], ["Selection mode", solarSelectionMode === "multiple" ? "Multiple" : "All visible"], ["Model results attached", records.filter((record) => record.model_pv_result).length], ["Source", [...new Set(records.map((record) => record.source))].join(", ")], ["Verification", "Mapped context only; not solar detections"]].forEach(([label, value]) => {
    const row = document.createElement("tr");
    const labelCell = document.createElement("th");
    const valueCell = document.createElement("td");
    labelCell.textContent = label;
    valueCell.textContent = value;
    row.append(labelCell, valueCell);
    body.appendChild(row);
  });
  panel.querySelector("#solar-download-csv").disabled = false;
}

function setSolarSelectionMode(mode) {
  solarSelectionMode = mode === "multiple" ? "multiple" : "single";
  clearSolarSelection();
  const panel = ensureSolarDataPanel();
  panel?.querySelectorAll("[data-selection-mode]").forEach((button) => button.classList.toggle("is-active", button.dataset.selectionMode === solarSelectionMode));
}

function selectAllSolarBuildings() {
  const visibleBounds = solarLeafletMap?.getBounds?.();
  const visibleTargets = solarBuildingTargets.filter((target) => {
    const targetBounds = target.layer?.getBounds?.();
    return visibleBounds?.isValid?.() && targetBounds?.isValid?.() && visibleBounds.intersects(targetBounds);
  });
  if (!visibleTargets.length) {
    setSolarMapMessage(solarBuildingTargets.length ? "No building footprints are visible in the current map view" : "No building footprints are loaded at this location", false);
    return;
  }
  clearSolarSelection();
  solarSelectionMode = "multiple";
  const panel = ensureSolarDataPanel();
  panel?.querySelectorAll("[data-selection-mode]").forEach((button) => button.classList.toggle("is-active", button.dataset.selectionMode === "multiple"));
  solarSelectedRecords = visibleTargets.map(({ record, layer }) => ({ record, layer }));
  solarSelectedRecord = solarSelectedRecords[0]?.record || null;
  solarSelectedLayer = solarSelectedRecords[0]?.layer || null;
  solarSelectedRecords.forEach(({ layer }) => {
    if (layer?.eachLayer) layer.eachLayer((child) => highlightSolarLayer(child));
    else if (layer) highlightSolarLayer(layer);
  });
  if (solarSelectedRecord) setSolarActiveLocation(solarSelectedRecord);
  renderSolarSelectedRecords(solarSelectedRecords.map((item) => item.record));
  updateSolarAutomaticModelButton();
}

function highlightSolarLayer(child) {
  if (child.setStyle) {
    child.__solarBaseStyle = child.__solarBaseStyle || { weight: child.options.weight, color: child.options.color, fillColor: child.options.fillColor, fillOpacity: child.options.fillOpacity };
    child.setStyle({ weight: 4, color: "#ffffff", fillColor: "#ffd447", fillOpacity: 0.78 });
    child.bringToFront?.();
  }
  child.getElement?.()?.classList.add("solar-selected-feature");
}

function setSolarSelectedRecord(record, layer = null) {
  const existing = solarSelectedRecords.findIndex((item) => item.record === record);
  if (solarSelectionMode === "single") clearSolarSelection();
  else if (existing >= 0) {
    const selected = solarSelectedRecords.splice(existing, 1)[0];
    if (selected.layer?.eachLayer) selected.layer.eachLayer((child) => restoreSolarLayer(child));
    else if (selected.layer) restoreSolarLayer(selected.layer);
    solarSelectedRecord = solarSelectedRecords[0]?.record || null;
    solarSelectedLayer = solarSelectedRecords[0]?.layer || null;
    if (solarSelectedRecord) setSolarActiveLocation(solarSelectedRecord);
    else clearSolarSelection();
    renderSolarSelectedRecords(solarSelectedRecords.map((item) => item.record));
    updateSolarAutomaticModelButton();
    return;
  }
  solarSelectedRecords.push({ record, layer });
  solarSelectedRecord = record;
  solarSelectedLayer = layer;
  setSolarActiveLocation(record);
  if (layer) {
    if (layer.eachLayer) layer.eachLayer(highlightSolarLayer);
    else highlightSolarLayer(layer);
    if (solarSelectionMode === "single" && solarLeafletMap?.getBounds && layer.getBounds) solarLeafletMap.fitBounds(layer.getBounds().pad(0.25), { maxZoom: 21, animate: true });
    else if (solarSelectionMode === "single" && solarLeafletMap && record.latitude !== "Unknown" && record.longitude !== "Unknown") solarLeafletMap.setView([Number(record.latitude), Number(record.longitude)], 21, { animate: true });
    layer.openPopup?.();
  }
  renderSolarSelectedRecords(solarSelectedRecords.map((item) => item.record));
  updateSolarAutomaticModelButton();
  refreshGoogleSolarAssessmentForSelectedRecord(record);
  if (solarGoogleImageryPayload && layer?.getBounds && !String(record.model_image_name || "").startsWith("google-solar-")) {
    window.setTimeout(() => runSolarModelAutomatically(), 0);
  }
}

function restoreSolarLayer(child) {
  if (child.__solarBaseStyle && child.setStyle) child.setStyle(child.__solarBaseStyle);
  child.getElement?.()?.classList.remove("solar-selected-feature");
}

function downloadSolarSelectedCsv() {
  const records = solarSelectedRecords.map((item) => item.record);
  if (!records.length) return;
  const columns = ["record_code", "province", "town", "suburb", "latitude", "longitude", "feature_type", "property_segment", "solar_panel_presence", "solar_thermal_candidate", "panel_size_w", "panel_count", "model_estimated_panel_count", "pv_capacity_kwp", "max_array_area_m2", "whole_roof_area_m2", "max_sunshine_hours_per_year", "estimated_annual_generation_kwh", "estimated_inverter_kw", "estimated_battery_kwh", "estimate_basis", "jojo_tank_presence", "tank_size_litres", "pool_presence", "building_area_m2", "model_pv_result", "model_mask_area_fraction", "model_experimental_score", "model_image_name", "source", "verification_status"];
  const csv = [columns.join(","), ...records.map((record) => columns.map((column) => solarCsvValue(record[column])).join(","))].join("\r\n") + "\r\n";
  const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = records.length === 1 ? `${records[0].record_code || "solar-intelligence-selected"}.csv` : `solar-intelligence-selected-${records.length}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function solarCoordinatesFromGeometry(geometry) {
  const ring = geometry?.coordinates?.[0];
  if (!Array.isArray(ring) || !ring.length) return solarCurrentCoordinates || { latitude: "Unknown", longitude: "Unknown" };
  const center = ring.reduce((result, point) => [result[0] + Number(point[0]), result[1] + Number(point[1])], [0, 0]);
  return { latitude: (center[1] / ring.length).toFixed(6), longitude: (center[0] / ring.length).toFixed(6) };
}

function solarTargetContainsPoint(target, point, toleranceMeters = 6) {
  const tolerance = toleranceMeters / 111000;
  return point.lat >= target.bounds.minLat - tolerance && point.lat <= target.bounds.maxLat + tolerance && point.lng >= target.bounds.minLng - tolerance && point.lng <= target.bounds.maxLng + tolerance;
}

function solarTargetDistance(target, point) {
  const lat = Math.max(target.bounds.minLat, Math.min(target.bounds.maxLat, point.lat));
  const lng = Math.max(target.bounds.minLng, Math.min(target.bounds.maxLng, point.lng));
  return Math.hypot(point.lat - lat, point.lng - lng);
}

function solarFeatureNearPoint(feature, latitude, longitude, radiusM) {
  const coordinates = feature.geometry?.coordinates?.[0];
  if (!Array.isArray(coordinates) || !coordinates.length) return false;
  const latitudeDelta = radiusM / 111320;
  const longitudeDelta = radiusM / (111320 * Math.max(Math.cos(latitude * Math.PI / 180), 0.2));
  const longitudes = coordinates.map((point) => Number(point[0])).filter(Number.isFinite);
  const latitudes = coordinates.map((point) => Number(point[1])).filter(Number.isFinite);
  if (!longitudes.length || !latitudes.length) return false;
  return Math.max(latitudes) >= latitude - latitudeDelta && Math.min(latitudes) <= latitude + latitudeDelta
    && Math.max(longitudes) >= longitude - longitudeDelta && Math.min(longitudes) <= longitude + longitudeDelta;
}

function solarBuildingBoundsTouch(first, second, tolerance = 0.00003) {
  return !(first.maxLat + tolerance < second.minLat || second.maxLat + tolerance < first.minLat || first.maxLng + tolerance < second.minLng || second.maxLng + tolerance < first.minLng);
}

function initialiseSolarMap() {
  const canvas = document.querySelector("#solar-map-canvas");
  if (!canvas || !window.L) return null;
  if (solarLeafletMap) return solarLeafletMap;
  solarLeafletMap = window.L.map(canvas, { zoomControl: true, scrollWheelZoom: true, maxZoom: 22 }).setView([-26.2041, 28.0473], 9);
  solarStreetLayer = window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxNativeZoom: 19,
    maxZoom: 22,
    attribution: "© OpenStreetMap contributors"
  }).addTo(solarLeafletMap);
  solarSatelliteLayer = window.L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
    maxNativeZoom: 19,
    maxZoom: 22,
    attribution: "Tiles © Esri, Vantor, Earthstar Geographics, and the GIS User Community"
  });
  solarTerrainLayer = window.L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
    maxNativeZoom: 17,
    maxZoom: 22,
    attribution: "Map data © OpenStreetMap contributors, SRTM | Map style © OpenTopoMap"
  });
  window.L.control.layers({
    "Street map": solarStreetLayer,
    "Satellite imagery": solarSatelliteLayer,
    "Terrain": solarTerrainLayer
  }, null, { collapsed: false, position: "topright" }).addTo(solarLeafletMap);
  const mapContainer = document.querySelector("#solar-map");
  if (mapContainer && !mapContainer.querySelector(".solar-map-size-control")) {
    solarMapSizeButton = document.createElement("button");
    solarMapSizeButton.type = "button";
    solarMapSizeButton.className = "solar-map-size-control";
    solarMapSizeButton.textContent = "Expand map";
    solarMapSizeButton.setAttribute("aria-expanded", "false");
    solarMapSizeButton.setAttribute("aria-label", "Expand map to full screen");
    solarMapSizeButton.addEventListener("click", () => setSolarMapExpanded(!mapContainer.classList.contains("solar-map-expanded")));
    mapContainer.appendChild(solarMapSizeButton);
  }
  if (mapContainer && !mapContainer.querySelector(".solar-map-legend")) {
    const legend = document.createElement("div");
    legend.className = "solar-map-legend";
    legend.setAttribute("aria-label", "Map feature legend");
    legend.innerHTML = [
      ["building", "Building footprint"],
      ["solar", "Mapped solar array"],
      ["tank", "Mapped JoJo / water tank"],
      ["pool", "Mapped swimming pool"]
    ].map(([kind, label]) => `<span><i class="solar-feature-icon solar-feature-${kind}">${kind === "solar" ? "☀" : kind === "tank" ? "T" : kind === "pool" ? "P" : "□"}</i>${label}</span>`).join("");
    mapContainer.appendChild(legend);
  }
  if (!document.body.dataset.solarMapEscapeHandler) {
    document.body.dataset.solarMapEscapeHandler = "true";
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && document.querySelector("#solar-map")?.classList.contains("solar-map-expanded")) setSolarMapExpanded(false);
    });
  }
  if (!solarLeafletMap.__solarBuildingClickHandler) {
    solarLeafletMap.__solarBuildingClickHandler = true;
    solarLeafletMap.on("click", (event) => {
      if (event.originalEvent?.target?.closest?.(".leaflet-marker-icon")) return;
      const candidates = solarBuildingTargets.filter((target) => solarTargetContainsPoint(target, event.latlng));
      const nearest = candidates.sort((a, b) => solarTargetDistance(a, event.latlng) - solarTargetDistance(b, event.latlng))[0];
      if (nearest) setSolarSelectedRecord(nearest.record, nearest.layer);
    });
  }
  window.setTimeout(() => solarLeafletMap?.invalidateSize(), 100);
  return solarLeafletMap;
}

function setSolarMapMessage(message, hidden = false) {
  const element = document.querySelector("#solar-map-loading");
  if (!element) return;
  element.textContent = message;
  element.hidden = hidden;
}

function clearSolarBuildingLayers() {
  solarBuildingLayers.forEach((layer) => layer.remove());
  solarBuildingLayers = [];
  solarBuildingTargets = [];
}

function clearSolarArrayLayers() {
  solarArrayLayers.forEach((layer) => layer.remove());
  solarArrayLayers = [];
}

function clearSolarFeatureLayers() {
  solarFeatureLayers.forEach((layer) => layer.remove());
  solarFeatureLayers = [];
}

function createSolarFeatureIcon(kind) {
  const glyph = kind === "solar" ? "☀" : kind === "tank" ? "T" : "P";
  return window.L.divIcon({
    className: "solar-feature-icon-wrap",
    html: `<span class="solar-feature-icon solar-feature-${kind}">${glyph}</span>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12]
  });
}

function drawDetectedSolarArrays(detectedArrays, solarPotential = {}) {
  const map = initialiseSolarMap();
  if (!map) return;
  clearSolarArrayLayers();
  const arrays = Array.isArray(detectedArrays?.arrays) ? detectedArrays.arrays : [];
  arrays.forEach((item, index) => {
    const geometry = item?.polygonGeojson;
    if (!geometry) return;
    const layer = window.L.geoJSON(geometry, {
      color: "#ffd447",
      weight: 2,
      fillColor: "#ffd447",
      fillOpacity: 0.7
    }).addTo(map);
    layer.bindTooltip("Google-detected rooftop solar array", { sticky: true });
    layer.on("click", () => {
      const point = solarCoordinatesFromGeometry(geometry);
      setSolarSelectedRecord({
        record_code: `GOOGLE-ARRAY-${index + 1}`,
        ...solarLocationContext(),
        latitude: point.latitude,
        longitude: point.longitude,
        feature_type: "Detected rooftop PV array",
        property_segment: solarPropertySegmentLabel(),
        solar_panel_presence: "Yes - Google detected array",
        solar_thermal_candidate: "Not assessed",
        panel_size_w: item.panelCapacityWatts || item.panel_capacity_watts || solarPotential.panel_capacity_watts || "Unknown",
        panel_count: item.panelCount || item.panel_count || "Unknown",
        model_estimated_panel_count: "Not calculated",
        pv_capacity_kwp: item.capacityWatts ? (Number(item.capacityWatts) / 1000).toFixed(2) : "Unknown",
        jojo_tank_presence: "Not assessed",
        tank_size_litres: "Unknown",
        pool_presence: "Not assessed",
        building_area_m2: "Unknown",
        estimated_annual_generation_kwh: "Not calculated",
        estimated_inverter_kw: "Not calculated",
        estimated_battery_kwh: item.capacityWatts ? indicativeBatteryScenario(Number(item.capacityWatts) / 1000) : "Requires load data",
        estimate_basis: "Google detected array; battery scenario is indicative; installed specifications not verified",
        source: "Google Solar API",
        verification_status: "Google detected rooftop array; installed specifications are not verified"
      }, layer);
    });
    solarArrayLayers.push(layer);
    const ring = geometry.coordinates?.[0] || [];
    if (ring.length) {
      const center = ring.reduce((result, point) => [result[0] + point[0], result[1] + point[1]], [0, 0]).map((value) => value / ring.length);
      const marker = window.L.marker([center[1], center[0]], { icon: createSolarFeatureIcon("solar") }).addTo(map);
      marker.bindTooltip("Google-detected rooftop solar array", { sticky: true });
      marker.on("click", () => layer.fire("click"));
      solarArrayLayers.push(marker);
    }
  });
}

async function loadGoogleSolarRgbImagery(coordinates, mapRequestId = solarMapRequestId) {
  const map = initialiseSolarMap();
  if (!map || !coordinates) return;
  const imageryRequestId = ++solarImageryRequestId;
  const status = document.querySelector("#solar-output-status");
  const evidence = document.querySelector("#solar-evidence");
  solarGoogleImageryPayload = null;
  updateSolarAutomaticModelButton();
  try {
    const payload = await fetchSolarApiJson("/api/solar/google/rgb-imagery", {
      lat: String(coordinates.latitude),
      lng: String(coordinates.longitude),
      radius_m: "100",
      pixel_size_m: "0.25",
      quality: "HIGH"
    });
    if (mapRequestId !== solarMapRequestId || imageryRequestId !== solarImageryRequestId) return null;
    solarGoogleImageryPayload = payload;
    updateSolarAutomaticModelButton();
    const selectedItem = solarSelectedRecords[0] || null;
    if (selectedItem?.layer?.getBounds && solarSelectedRecords.every((item) => item.layer?.getBounds) && !solarAutomaticModelBusy) {
      window.setTimeout(() => runSolarModelAutomatically(), 0);
    }
    if (solarGoogleImageryLayer) solarGoogleImageryLayer.remove();
    solarGoogleImageryLayer = window.L.imageOverlay(payload.image_data_url, payload.bounds, {
      opacity: 0.92,
      interactive: false,
      zIndex: 180
    }).addTo(map);
    const capture = payload.imagery?.capture_date;
    const captureLabel = capture ? `captured ${capture.year}-${String(capture.month).padStart(2, "0")}-${String(capture.day).padStart(2, "0")}` : "capture date unavailable";
    if (status) status.textContent = "LIVE GOOGLE SOLAR IMAGERY";
    if (evidence) evidence.textContent = `Google Solar API RGB · ${captureLabel} · temporary live overlay · not stored as training data`;
    const activeLayer = solarSelectedRecords.length === 1 ? solarSelectedRecords[0]?.layer : null;
    if (activeLayer?.getBounds) {
      map.fitBounds(activeLayer.getBounds().pad(0.35), { padding: [24, 24], maxZoom: 22 });
    } else {
      map.fitBounds(payload.bounds, { padding: [24, 24], maxZoom: 20 });
    }
    window.setTimeout(() => map.invalidateSize(), 100);
    return payload;
  } catch (error) {
    // The live imagery layer is optional; keep the map and assessment usable.
    if (status && error.status === 503) status.textContent = "GOOGLE IMAGERY NEEDS LOCAL SETUP";
    if (evidence && error.status === 503) evidence.textContent = "Google Solar assessment loaded; live RGB overlay needs rasterio in the API environment.";
    return null;
  }
}

async function loadOpenStreetMapFeatures(latitude, longitude, requestId = solarMapRequestId) {
  const map = initialiseSolarMap();
  if (!map || requestId !== solarMapRequestId) return;
  clearSolarFeatureLayers();
  const delta = 0.004;
  const south = (latitude - delta).toFixed(5);
  const west = (longitude - delta).toFixed(5);
  const north = (latitude + delta).toFixed(5);
  const east = (longitude + delta).toFixed(5);
  const query = `[out:json][timeout:20];(nwr["generator:source"="solar"](${south},${west},${north},${east});nwr["man_made"="water_tank"](${south},${west},${north},${east});nwr["water"="tank"](${south},${west},${north},${east});nwr["leisure"="swimming_pool"](${south},${west},${north},${east}););out center;`;
  try {
    const payload = await fetchOverpassJson(query);
    if (requestId !== solarMapRequestId) return;
    (payload.elements || []).forEach((element) => {
      const tags = element.tags || {};
      const point = element.lat !== undefined
        ? [element.lat, element.lon]
        : element.center?.lat !== undefined
          ? [element.center.lat, element.center.lon]
          : null;
      if (!point) return;
      const kind = tags["generator:source"] === "solar" ? "solar" : tags.man_made === "water_tank" || tags.water === "tank" ? "tank" : "pool";
      const label = kind === "solar" ? "Mapped solar feature" : kind === "tank" ? "Mapped JoJo / water tank" : "Mapped swimming pool";
      const marker = window.L.marker(point, { icon: createSolarFeatureIcon(kind) }).addTo(map);
      marker.bindTooltip(`${label} · OpenStreetMap`, { sticky: true });
      const context = solarLocationContext();
      marker.on("click", () => setSolarSelectedRecord({
        record_code: `OSM-${kind.toUpperCase()}-${element.type || "feature"}-${element.id || "unknown"}`,
        ...context,
        latitude: Number(point[0]).toFixed(6),
        longitude: Number(point[1]).toFixed(6),
        feature_type: label,
        property_segment: solarPropertySegmentLabel(),
        solar_panel_presence: kind === "solar" ? "Mapped feature (OSM)" : "Not assessed",
        solar_thermal_candidate: "Not assessed",
        panel_size_w: tags["generator:output:electricity"] || tags["solar:panel_w"] || "Unknown",
        panel_count: tags["solar:panels"] || tags.panel_count || "Unknown",
        model_estimated_panel_count: "Not calculated",
        pv_capacity_kwp: "Unknown",
        jojo_tank_presence: kind === "tank" ? "Mapped feature (OSM)" : "Not assessed",
        tank_size_litres: kind === "tank" ? (tags.capacity || tags["tank:capacity"] || tags["water:capacity"] || "Unknown") : "Unknown",
        pool_presence: kind === "pool" ? "Mapped feature (OSM)" : "Not assessed",
        building_area_m2: "Unknown",
        estimated_annual_generation_kwh: "Not calculated",
        estimated_inverter_kw: "Not calculated",
        estimated_battery_kwh: "Requires load data",
        estimate_basis: "No live roof-potential estimate attached",
        source: "OpenStreetMap",
        verification_status: "Mapped OSM feature; not independently verified from imagery"
      }, marker));
      solarFeatureLayers.push(marker);
    });
  } catch (error) {
    // Feature tagging is optional; the map and building footprints remain usable.
  }
}

async function loadOpenStreetMapBuildings(latitude, longitude, requestId = solarMapRequestId) {
  const map = initialiseSolarMap();
  if (!map || requestId !== solarMapRequestId) return;
  clearSolarBuildingLayers();
  setSolarMapMessage("Loading building footprints…");

  const drawFeatures = (features, label) => {
    if (requestId !== solarMapRequestId) return 0;
    const valid = features.map((feature) => {
      const coordinates = feature.geometry?.coordinates?.[0];
      if (!Array.isArray(coordinates) || coordinates.length < 3) return null;
      const points = coordinates.map(([longitudeValue, latitudeValue]) => [Number(latitudeValue), Number(longitudeValue)]);
      return {
        feature,
        points,
        bounds: {
          minLat: Math.min(...points.map((point) => point[0])),
          maxLat: Math.max(...points.map((point) => point[0])),
          minLng: Math.min(...points.map((point) => point[1])),
          maxLng: Math.max(...points.map((point) => point[1]))
        }
      };
    }).filter(Boolean);
    // Keep each source footprint independently selectable. The previous
    // bounds-touch grouping could highlight neighbouring buildings together.
    valid.forEach((item) => {
      const polygons = [window.L.polygon(item.points, {
        color: "#087f83",
        weight: 1,
        fillColor: "#55c2b4",
        fillOpacity: 0.34,
        bubblingMouseEvents: true
      })];
      const layer = window.L.featureGroup(polygons).addTo(map);
      const id = item.feature.properties?.building_id || item.feature.id || "building";
      const point = {
        latitude: (item.points.reduce((value, coordinate) => value + coordinate[0], 0) / item.points.length).toFixed(6),
        longitude: (item.points.reduce((value, coordinate) => value + coordinate[1], 0) / item.points.length).toFixed(6)
      };
      const area = Number(item.feature.properties?.area_m2);
      const record = {
        record_code: `OB-${id}`,
        ...solarLocationContext(),
        latitude: point.latitude,
        longitude: point.longitude,
        feature_type: "Building footprint",
        property_segment: solarPropertySegmentLabel(),
        solar_panel_presence: "Not assessed",
        solar_thermal_candidate: "Not assessed",
        panel_size_w: "Unknown",
        panel_count: "Unknown",
        model_estimated_panel_count: "Not calculated",
        pv_capacity_kwp: "Unknown",
        jojo_tank_presence: "Not assessed",
        tank_size_litres: "Unknown",
        pool_presence: "Not assessed",
        building_area_m2: Number.isFinite(area) ? area.toFixed(2) : "Unknown",
        estimated_annual_generation_kwh: "Not calculated",
        estimated_inverter_kw: "Not calculated",
        estimated_battery_kwh: "Requires load data",
        estimate_basis: "Building footprint only; no roof-potential estimate attached",
        source: label.includes("Open Buildings") ? "Google Open Buildings V3" : "OpenStreetMap",
        verification_status: "Mapped building footprint; not a solar detection"
      };
      const select = () => setSolarSelectedRecord(record, layer);
      const polygon = polygons[0];
      polygon.bindTooltip(`${label} ${id}`, { sticky: true });
      polygon.on("click", (event) => {
        event.originalEvent?.stopPropagation?.();
        select();
      });
      solarBuildingLayers.push(layer);
      solarBuildingTargets.push({ layer, bounds: item.bounds, record });
    });
    return valid.length;
  };

  try {
    const payload = await fetchSolarApiJson("/api/solar/buildings/open", {
      lat: String(latitude),
      lng: String(longitude),
      radius_m: "500"
    });
    const features = (payload.features || []).slice(0, 500);
    if (requestId !== solarMapRequestId) return;
    if (features.length) {
      const drawn = drawFeatures(features, "Open Buildings");
      if (drawn) {
        setSolarMapMessage(`${drawn} Open Buildings footprints`, false);
        return;
      }
    }
    // An empty local extract is not proof that an estate has no buildings.
    // Continue to the live OSM fallback below.
    throw new Error("Open Buildings returned no features");
  } catch (localError) {
    // Keep a public fallback while the local extract is being prepared or when
    // the static website is used without the Python API running.
    try {
      const staticResponse = await fetch("data/public-building-footprints.geojson", {
        headers: { Accept: "application/geo+json, application/json" },
        cache: "no-store"
      });
      if (staticResponse.ok) {
        const staticPayload = await staticResponse.json();
        if (requestId !== solarMapRequestId) return;
        const staticFeatures = (staticPayload.features || [])
          .filter((feature) => solarFeatureNearPoint(feature, latitude, longitude, 500))
          .slice(0, 500);
        const staticDrawn = drawFeatures(staticFeatures, "Public Gauteng pilot");
        if (staticDrawn) {
          setSolarMapMessage(`${staticDrawn} public pilot building footprints`, false);
          return;
        }
      }
    } catch (staticError) {
      // Continue to the live OSM fallback when the static pilot is unavailable.
    }
    try {
      const delta = 0.006;
      const query = `[out:json][timeout:25];way["building"](${(latitude - delta).toFixed(5)},${(longitude - delta).toFixed(5)},${(latitude + delta).toFixed(5)},${(longitude + delta).toFixed(5)});out geom;`;
      const payload = await fetchOverpassJson(query, 20000, true);
      if (requestId !== solarMapRequestId) return;
      const features = (payload.elements || []).filter((element) => Array.isArray(element.geometry) && element.geometry.length >= 3).map((element) => ({
        id: element.id,
        properties: { building: element.tags?.building || "yes" },
        geometry: { type: "Polygon", coordinates: [element.geometry.map((point) => [point.lon, point.lat])] }
      })).slice(0, 250);
      const drawn = drawFeatures(features, "OSM Africa");
      setSolarMapMessage(drawn ? `${drawn} OSM building footprints` : "No mapped buildings in this area", false);
    } catch (fallbackError) {
      if (requestId === solarMapRequestId) setSolarMapMessage("Building footprints unavailable; map location is still live", false);
    }
  }
}

function setSolarMapMarker(coordinates, label = "Selected location") {
  if (!solarLeafletMap || !coordinates) return;
  const latitude = Number(coordinates.latitude);
  const longitude = Number(coordinates.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
  if (solarMapMarker) solarMapMarker.remove();
  solarMapMarker = window.L.circleMarker([latitude, longitude], {
    radius: 8,
    color: "#ffffff",
    weight: 2,
    fillColor: "#e34a4a",
    fillOpacity: 1,
    bubblingMouseEvents: false
  }).addTo(solarLeafletMap).bindTooltip(label, { permanent: false });
  solarMapMarker.bringToFront?.();
}

function selectedSolarFallbackAddress(record) {
  return [record?.suburb, record?.town, record?.province, "South Africa"]
    .filter((value, index, values) => value && values.indexOf(value) === index)
    .join(", ");
}

function setSolarActiveLocation(record, reverseGeocode = true) {
  const latitude = Number(record?.latitude);
  const longitude = Number(record?.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
  const coordinates = { latitude, longitude };
  const fallbackAddress = selectedSolarFallbackAddress(record) || `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
  const markerLabel = `Selected building · ${record.record_code || "mapped feature"}`;
  solarCurrentCoordinates = coordinates;
  solarCurrentLocation = fallbackAddress;
  solarActiveRecordCode = record.record_code || null;
  if (solarLatitudeInput) solarLatitudeInput.value = latitude.toFixed(6);
  if (solarLongitudeInput) solarLongitudeInput.value = longitude.toFixed(6);
  if (solarLocationInput) solarLocationInput.value = fallbackAddress;
  setSolarMapMarker(coordinates, markerLabel);
  const locationLabel = document.querySelector("#solar-location-label");
  const mapLabel = document.querySelector("#solar-map-label");
  if (locationLabel) locationLabel.textContent = fallbackAddress;
  if (mapLabel) mapLabel.textContent = "Selected building";
  setSolarCoordinateStatus("Selected building coordinates loaded. Exact point is now active.");

  if (!reverseGeocode) return;
  const selectedCode = solarActiveRecordCode;
  const reverseRequest = API_BASE_URL
    ? fetchSolarApiJson("/api/solar/google/geocode", { lat: latitude.toFixed(6), lng: longitude.toFixed(6) })
        .then((payload) => payload.results?.[0]?.formatted_address || "")
    : fetch(`https://photon.komoot.io/reverse?lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}`, {
        headers: { Accept: "application/json" }
      })
        .then((response) => response.ok ? response.json() : null)
        .then((payload) => {
          const feature = payload?.features?.[0];
          if (!feature) return "";
          const label = photonLabel(feature);
          return [label.title, label.detail].filter(Boolean).join(", ");
        });
  reverseRequest.then((formatted) => {
    if (!formatted || solarActiveRecordCode !== selectedCode) return;
    if (solarLocationInput) solarLocationInput.value = formatted;
    if (locationLabel) locationLabel.textContent = formatted;
  }).catch(() => {
    // The contextual suburb/town/province label remains useful when reverse geocoding is unavailable.
  });
}

async function refreshGoogleSolarAssessmentForSelectedRecord(record) {
  if (!API_BASE_URL || solarSelectionMode !== "single" || record?.feature_type !== "Building footprint") return;
  const latitude = Number(record.latitude);
  const longitude = Number(record.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
  const requestId = ++solarSelectedAssessmentRequest;
  try {
    const result = await fetchGoogleSolarAssessment(solarLocationInput?.value || selectedSolarFallbackAddress(record), { latitude, longitude });
    if (requestId !== solarSelectedAssessmentRequest || solarSelectedRecord !== record) return;
    applyGoogleSolarAssessment(result, document.querySelector("#solar-site-type")?.value || "residential", true);
    setSolarCoordinateStatus("Selected building live solar assessment loaded.");
  } catch (error) {
    if (requestId === solarSelectedAssessmentRequest && solarSelectedRecord === record) {
      setSolarCoordinateStatus("Selected building is active. Live solar assessment was not available at this exact point; the model can still use the live RGB imagery.", true);
    }
  }
}

function updateSolarMap(coordinates, label = "Selected location", requestId = solarMapRequestId) {
  const map = initialiseSolarMap();
  if (!map || !coordinates) return;
  const point = [coordinates.latitude, coordinates.longitude];
  map.setView(point, 17, { animate: true });
  clearSolarArrayLayers();
  setSolarMapMarker(coordinates, label);
  loadOpenStreetMapBuildings(coordinates.latitude, coordinates.longitude, requestId);
  loadOpenStreetMapFeatures(coordinates.latitude, coordinates.longitude, requestId);
}

function updateSolarReadiness(location, segment, coordinates = null) {
  const requestId = ++solarMapRequestId;
  solarImageryRequestId += 1;
  solarSearchLocation = location.trim() || "Gauteng";
  solarSearchCoordinates = coordinates;
  solarCurrentLocation = solarSearchLocation;
  solarCurrentCoordinates = coordinates;
  solarActiveRecordCode = null;
  clearSolarSelection();
  solarSelectedRecord = null;
  const selectedPanel = ensureSolarDataPanel();
  selectedPanel?.querySelector("#solar-selected-title") && (selectedPanel.querySelector("#solar-selected-title").textContent = "Select a mapped feature");
  selectedPanel?.querySelector("#solar-download-csv") && (selectedPanel.querySelector("#solar-download-csv").disabled = true);
  const displayLocation = location.trim() || (coordinates ? `${coordinates.latitude.toFixed(6)}, ${coordinates.longitude.toFixed(6)}` : "Gauteng");
  const segmentLabel = segment === "commercial" ? "Commercial segment" : segment === "mixed" ? "Mixed area segment" : "Residential segment";
  const locationLabel = document.querySelector("#solar-location-label");
  const municipality = document.querySelector("#solar-municipality");
  const siteLabel = document.querySelector("#solar-site-label");
  const mapLabel = document.querySelector("#solar-map-label");
  const map = document.querySelector("#solar-map");

  if (locationLabel) locationLabel.textContent = displayLocation;
  if (municipality) municipality.textContent = coordinates ? "Exact point supplied · evidence pending" : "Gauteng pilot · evidence pending";
  if (siteLabel) siteLabel.textContent = segmentLabel;
  if (municipality) municipality.textContent = coordinates ? "Exact point supplied - building context only" : "Gauteng pilot - building context only";
  if (mapLabel) mapLabel.textContent = coordinates ? "Selected location" : "Select an address or coordinates";
  if (map) map.setAttribute("aria-label", "Interactive OpenStreetMap solar assessment view for " + displayLocation);
  if (coordinates) updateSolarMap(coordinates, displayLocation, requestId);
  else initialiseSolarMap();
  const coordinatesLink = document.querySelector("#solar-coordinates-link");
  if (coordinatesLink) {
    if (coordinates) {
      coordinatesLink.href = `https://www.openstreetmap.org/?mlat=${coordinates.latitude}&mlon=${coordinates.longitude}#map=18/${coordinates.latitude}/${coordinates.longitude}`;
      coordinatesLink.hidden = false;
    } else {
      coordinatesLink.hidden = true;
    }
  }

  const pvScore = document.querySelector("#solar-pv-score");
  const thermalScore = document.querySelector("#solar-thermal-score");
  const unknownScore = document.querySelector("#solar-unknown-score");
  if (pvScore) pvScore.textContent = "—";
  if (thermalScore) thermalScore.textContent = "—";
  if (unknownScore) unknownScore.textContent = "Needs solar evidence";
  setSolarBar("#solar-pv-bar", 0);
  setSolarBar("#solar-thermal-bar", 0);
  setSolarBar("#solar-unknown-bar", 100);

  const capacity = document.querySelector("#solar-capacity");
  const battery = document.querySelector("#solar-battery");
  const inverter = document.querySelector("#solar-inverter");
  const confidence = document.querySelector("#solar-confidence");
  const evidence = document.querySelector("#solar-evidence");
  if (capacity) capacity.textContent = "Awaiting imagery";
  if (battery) battery.textContent = "Requires load data";
  if (inverter) inverter.textContent = "Requires load data";
  if (confidence) confidence.textContent = "Not assessed";
  if (evidence) evidence.textContent = "Sources registered · imagery pending · labels pending";
  if (evidence) evidence.textContent = "Building footprints loaded - solar assessment unavailable";
  if (solarOutput) {
    solarOutput.classList.remove("solar-output-updated");
    window.requestAnimationFrame(() => solarOutput.classList.add("solar-output-updated"));
  }
}

const solarApiBaseUrl = (API_BASE_URL || "").replace(/\/+$/, "");

async function fetchSolarApiJson(path, params) {
  const query = new URLSearchParams(params);
  const response = await fetch(`${solarApiBaseUrl}${path}?${query.toString()}`, {
    headers: { Accept: "application/json" }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.message || "The live solar service did not return a result.");
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

async function fetchGoogleSolarAssessment(location, coordinates) {
  let resolvedCoordinates = coordinates;
  let resolvedAddress = location.trim();

  if (!resolvedCoordinates) {
    const geocode = await fetchSolarApiJson("/api/solar/google/geocode", {
      address: location.trim()
    });
    const firstResult = geocode.results?.[0];
    if (!firstResult?.location) throw new Error("Google could not resolve that address to coordinates.");
    resolvedCoordinates = {
      latitude: Number(firstResult.location.latitude),
      longitude: Number(firstResult.location.longitude)
    };
    resolvedAddress = firstResult.formatted_address || resolvedAddress;
  }

  const assessment = await fetchSolarApiJson("/api/solar/google/building-insights", {
    lat: String(resolvedCoordinates.latitude),
    lng: String(resolvedCoordinates.longitude),
    quality: "BASE",
    detected_arrays: "true"
  });
  return { assessment, coordinates: resolvedCoordinates, address: resolvedAddress };
}

function applyGooglePotentialToRecord(record, result) {
  if (!record || !result?.assessment) return;
  const potential = result.assessment.solar_potential || {};
  const panelCount = Number.isFinite(Number(potential.max_array_panels)) ? Number(potential.max_array_panels) : null;
  const panelWatts = Number.isFinite(Number(potential.panel_capacity_watts)) ? Number(potential.panel_capacity_watts) : null;
  const capacity = panelCount !== null && panelWatts !== null ? (panelCount * panelWatts) / 1000 : null;
  const detectedArrays = result.assessment.detected_arrays?.available === true;
  record.property_segment = solarPropertySegmentLabel();
  record.solar_panel_presence = detectedArrays ? "Google detected array (live)" : "Roof potential available (live)";
  record.panel_size_w = panelWatts === null ? "Not returned by Google" : panelWatts;
  record.panel_count = panelCount === null ? "Not returned by Google" : panelCount;
  record.pv_capacity_kwp = capacity === null ? "Not returned by Google" : capacity.toFixed(2);
  record.max_array_area_m2 = potential.max_array_area_m2 === null || potential.max_array_area_m2 === undefined ? "Not returned by Google" : Number(potential.max_array_area_m2).toFixed(2);
  record.whole_roof_area_m2 = potential.whole_roof_area_m2 === null || potential.whole_roof_area_m2 === undefined ? "Not returned by Google" : Number(potential.whole_roof_area_m2).toFixed(2);
  record.max_sunshine_hours_per_year = potential.max_sunshine_hours_per_year === null || potential.max_sunshine_hours_per_year === undefined ? "Not returned by Google" : Number(potential.max_sunshine_hours_per_year).toFixed(1);
  record.estimated_annual_generation_kwh = capacity === null ? "Not calculated" : `${Math.round(capacity * 1400)}-${Math.round(capacity * 1800)}`;
  record.estimated_inverter_kw = capacity === null ? "Not calculated" : `${(capacity / 1.4).toFixed(2)}-${capacity.toFixed(2)}`;
  record.estimated_battery_kwh = indicativeBatteryScenario(capacity);
  record.estimate_basis = "Google Solar roof-potential estimate; battery scenario uses 1.25-2.5 kWh per kWp as an indicative assumption; load data required for final sizing; not installed-system verification";
  if (potential.building_area_m2 !== null && potential.building_area_m2 !== undefined) record.building_area_m2 = Number(potential.building_area_m2).toFixed(2);
}

function applyGoogleSolarAssessment(result, segment, preserveSelection = false) {
  const payload = result.assessment;
  const potential = payload.solar_potential || {};
  const detectedArrays = payload.detected_arrays?.available === true;
  drawDetectedSolarArrays(payload.detected_arrays?.data, potential);
  const panelCount = Number.isFinite(Number(potential.max_array_panels)) ? Number(potential.max_array_panels) : null;
  const panelWatts = Number.isFinite(Number(potential.panel_capacity_watts)) ? Number(potential.panel_capacity_watts) : null;
  const imageryQuality = payload.imagery?.quality || "available";
  const captureDate = payload.imagery?.capture_date
    ? ` captured ${payload.imagery.capture_date.year}-${String(payload.imagery.capture_date.month).padStart(2, "0")}-${String(payload.imagery.capture_date.day).padStart(2, "0")}`
    : "";

  const selectedRecord = preserveSelection && solarSelectedRecords.length === 1 ? solarSelectedRecords[0]?.record : null;
  if (selectedRecord) {
    applyGooglePotentialToRecord(selectedRecord, result);
    renderSolarSelectedRecord(selectedRecord);
  }

  if (!preserveSelection) updateSolarReadiness(result.address, segment, result.coordinates);
  else {
    solarCurrentCoordinates = result.coordinates;
    const activeLabel = solarLocationInput?.value || solarCurrentLocation;
    const locationLabel = document.querySelector("#solar-location-label");
    if (locationLabel) locationLabel.textContent = activeLabel;
  }
  loadGoogleSolarRgbImagery(result.coordinates, solarMapRequestId);

  const status = document.querySelector("#solar-output-status");
  const municipality = document.querySelector("#solar-municipality");
  const mapLabel = document.querySelector("#solar-map-label");
  const pvScore = document.querySelector("#solar-pv-score");
  const thermalScore = document.querySelector("#solar-thermal-score");
  const unknownScore = document.querySelector("#solar-unknown-score");
  const capacity = document.querySelector("#solar-capacity");
  const battery = document.querySelector("#solar-battery");
  const inverter = document.querySelector("#solar-inverter");
  const confidence = document.querySelector("#solar-confidence");
  const evidence = document.querySelector("#solar-evidence");

  if (status) status.textContent = "LIVE GOOGLE SOLAR ASSESSMENT";
  if (municipality) municipality.textContent = `Google Solar API · ${imageryQuality} imagery`;
  if (mapLabel) mapLabel.textContent = detectedArrays ? "Solar array data available" : "Roof potential available";
  if (pvScore) pvScore.textContent = detectedArrays ? "Array data" : panelCount !== null ? "Potential" : "Available";
  if (thermalScore) thermalScore.textContent = "Not assessed";
  if (unknownScore) unknownScore.textContent = "Not inferred";
  setSolarBar("#solar-pv-bar", detectedArrays || panelCount !== null ? 100 : 40);
  setSolarBar("#solar-thermal-bar", 0);
  setSolarBar("#solar-unknown-bar", 35);
  if (capacity) {
    capacity.textContent = panelCount !== null
      ? `Up to ${panelCount} panels${panelWatts !== null ? ` · ${panelWatts} W/module` : ""}`
      : "Roof potential available";
  }
  if (battery) battery.textContent = indicativeBatteryScenario(capacity);
  if (inverter) inverter.textContent = "Not provided by Google";
  if (confidence) confidence.textContent = `${imageryQuality} imagery · no model score`;
  if (evidence) evidence.textContent = `Google Solar API · live assessment${captureDate} · not an installed-system verification`;
  if (solarOutput) {
    solarOutput.classList.remove("solar-output-updated");
    window.requestAnimationFrame(() => solarOutput.classList.add("solar-output-updated"));
  }
}

if (solarDemoForm) {
  solarDemoForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const location = document.querySelector("#solar-location")?.value.trim() || "";
    const segment = document.querySelector("#solar-site-type")?.value || "residential";
    const coordinates = readSolarCoordinates();
    if (coordinates?.error) {
      setSolarCoordinateStatus(coordinates.error, true);
      return;
    }
    if (!location && !coordinates) {
      setSolarCoordinateStatus("Enter a location or provide both latitude and longitude.", true);
      solarLocationInput?.focus();
      return;
    }
    updateSolarReadiness(location, segment, coordinates);
    const submitButton = solarDemoForm.querySelector('button[type="submit"]');
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "Loading live solar data…";
    }
    setSolarCoordinateStatus("Resolving the location and checking live Google Solar coverage…");
    try {
      const requestId = ++solarSearchRequestId;
      const result = await fetchGoogleSolarAssessment(location, coordinates);
      if (requestId !== solarSearchRequestId) return;
      applyGoogleSolarAssessment(result, segment);
      setSolarCoordinateStatus("Live Google Solar assessment loaded. Results are location and imagery dependent.");
    } catch (error) {
      const message = error.status === 404
        ? "Google has no usable building imagery at this point. Try an exact address or coordinates."
        : error.status === 502 && error.payload?.hint
          ? `Google Solar API access was denied (HTTP ${error.payload.google_status_code || "403"}). ${error.payload.google_error_message || error.payload.hint}`
        : error.message || "The live solar service could not be reached.";
      const status = document.querySelector("#solar-output-status");
      const evidence = document.querySelector("#solar-evidence");
      if (status && error.status === 502) status.textContent = "GOOGLE SOLAR API ACCESS NEEDS CONFIGURATION";
      if (status && error.status === 404) status.textContent = "NO SOLAR IMAGERY COVERAGE AT THIS LOCATION";
      if (evidence && error.status === 502) evidence.textContent = "Google Solar API denied the live request; building footprints remain available.";
      if (evidence && error.status === 404) evidence.textContent = "Google has no usable solar imagery for this point; building footprints remain available.";
      setSolarCoordinateStatus(`${message} The readiness panel remains evidence-led.`, true);
    } finally {
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = "Check live solar data";
      }
    }
  });

  updateSolarReadiness(
    document.querySelector("#solar-location")?.value || "Gauteng",
    document.querySelector("#solar-site-type")?.value || "residential",
    readSolarCoordinates()
  );
}

const solarModelInput = document.querySelector("#solar-model-image");
const solarModelRun = document.querySelector("#solar-model-run");
let solarModelFile = null;

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("The selected image could not be read."));
    reader.readAsDataURL(file);
  });
}

async function loadSolarModelStatus() {
  const status = document.querySelector("#solar-model-status");
  const message = document.querySelector("#solar-model-message");
  if (!status || !message) return;
  if (!API_BASE_URL) {
    status.textContent = "Analysis API required";
    message.textContent = "The solar analysis service is not configured for this page.";
    return;
  }
  try {
    const response = await fetch(`${API_BASE_URL}/api/solar/model/status`);
    const result = await response.json();
    status.textContent = result.status === "ready" ? "Baseline ready" : "Model unavailable";
    message.textContent = result.status === "ready"
      ? "Select one building after live imagery loads to run the model automatically. A manual image remains available as a fallback."
      : result.load_error || "Install the ML requirements and place the trained checkpoint in models/.";
  } catch (error) {
    status.textContent = "API unavailable";
    message.textContent = "The public solar analysis service is not responding. Please try again shortly.";
  }
}

function showSolarModelResult(result, inputDataUrl) {
  const prediction = result.prediction || {};
  document.querySelector("#solar-model-results").hidden = false;
  document.querySelector("#solar-model-input-preview").src = inputDataUrl;
  document.querySelector("#solar-model-mask-preview").src = result.mask_png_base64;
  document.querySelector("#solar-model-detected").textContent = prediction.pv_detected ? "Yes" : "No threshold crossing";
  document.querySelector("#solar-model-area").textContent = prediction.mask_area_fraction == null ? "Not returned" : `${(prediction.mask_area_fraction * 100).toFixed(2)}%`;
  document.querySelector("#solar-model-score").textContent = prediction.experimental_score == null ? "Not returned" : prediction.experimental_score;
  document.querySelector("#solar-model-scope").textContent = result.model?.scope || "Experimental baseline";
  document.querySelector("#solar-model-message").textContent = result.warning || "Experimental prediction returned.";
  const selectedRecord = solarSelectedRecords.length === 1 ? solarSelectedRecords[0].record : null;
  window.TIResultAssistant?.setContext({
    surface: "solar",
    title: "Solar Intelligence experimental building result",
    prediction: {
      pv_detected: Boolean(prediction.pv_detected),
      mask_area_fraction: prediction.mask_area_fraction,
      experimental_score: prediction.experimental_score,
    },
    building: selectedRecord ? {
      record_code: selectedRecord.record_code,
      location: [selectedRecord.suburb, selectedRecord.town, selectedRecord.province].filter(Boolean).join(", "),
      building_area_m2: selectedRecord.building_area_m2,
      panel_count: selectedRecord.model_estimated_panel_count || selectedRecord.panel_count,
      pv_capacity_kwp: selectedRecord.pv_capacity_kwp,
      inverter_estimate_kw: selectedRecord.estimated_inverter_kw,
      battery_estimate_kwh: selectedRecord.estimated_battery_kwh,
      solar_thermal_candidate: selectedRecord.solar_thermal_candidate,
    } : null,
    limitations: result.warning || "Experimental imagery evidence is not installed-system verification. Battery sizing still requires load data.",
  });
}

function classifySolarThermalCandidate(detected, estimatedPanelCount) {
  if (!detected || !Number.isFinite(estimatedPanelCount)) return "Not assessed";
  if (estimatedPanelCount >= 1 && estimatedPanelCount <= 3) {
    return "Possible solar thermal / geyser (low confidence; review required)";
  }
  return "No low-count thermal cue";
}

function indicativeBatteryScenario(capacityKwp) {
  const capacity = Number(capacityKwp);
  if (!Number.isFinite(capacity) || capacity <= 0) return "Requires load data";
  const low = Math.max(2, Math.round(capacity * 1.25));
  const high = Math.max(low, Math.round(capacity * 2.5));
  const range = low === high ? `${low} kWh` : `${low}-${high} kWh`;
  return `${range} (indicative; load data required)`;
}

function updateSolarThermalSummary(record) {
  const thermalScore = document.querySelector("#solar-thermal-score");
  if (!thermalScore) return;
  const candidate = String(record?.solar_thermal_candidate || "");
  const detected = String(record?.model_pv_result || "") === "PV-like pixels detected";
  const possible = candidate.startsWith("Possible solar thermal");
  thermalScore.textContent = possible ? "Possible geyser" : detected ? "Not indicated" : "Not assessed";
  setSolarBar("#solar-thermal-bar", possible ? 25 : 0);
}

function attachSolarModelResult(result, imageName, targetRecord = null) {
  const record = targetRecord || (solarSelectedRecords.length === 1 ? solarSelectedRecords[0].record : null);
  if (!record) return false;
  const prediction = result.prediction || {};
  const detected = Boolean(prediction.pv_detected);
  const automatic = String(imageName || "").startsWith("google-solar-");
  record.solar_panel_presence = detected ? "PV-like pixels detected (experimental)" : "No PV-like pixels detected (experimental)";
  record.property_segment = record.property_segment || solarPropertySegmentLabel();
  const hasGooglePotential = String(record.estimate_basis || "").startsWith("Google Solar roof-potential");
  const buildingArea = Number(record.building_area_m2);
  const maskFraction = Number(prediction.mask_area_fraction);
  const experimentalPanelCount = Number.isFinite(buildingArea) && buildingArea > 0 && Number.isFinite(maskFraction) && maskFraction > 0
    ? Math.max(1, Math.round((buildingArea * maskFraction) / 1.7))
    : null;
  record.model_estimated_panel_count = experimentalPanelCount === null ? "Not calculated" : `${experimentalPanelCount} (experimental mask estimate)`;
  record.solar_thermal_candidate = classifySolarThermalCandidate(detected, experimentalPanelCount);
  if (!hasGooglePotential && Number.isFinite(buildingArea) && buildingArea > 0 && Number.isFinite(maskFraction) && maskFraction > 0) {
    const panelCount = experimentalPanelCount;
    const panelWatts = 400;
    const capacity = panelCount * panelWatts / 1000;
    record.panel_size_w = `${panelWatts} (assumption)`;
    record.panel_count = `${panelCount} (experimental mask estimate)`;
    record.pv_capacity_kwp = `${capacity.toFixed(2)} (experimental)`;
    record.estimated_annual_generation_kwh = `${Math.round(capacity * 1400)}-${Math.round(capacity * 1800)} (experimental)`;
    record.estimated_inverter_kw = `${(capacity / 1.4).toFixed(2)}-${capacity.toFixed(2)} (experimental)`;
    record.estimated_battery_kwh = indicativeBatteryScenario(capacity);
    record.estimate_basis = "Experimental mask area × 1.7 m²/panel × 400 W/module assumption; battery scenario uses 1.25-2.5 kWh per kWp as an indicative assumption; load data required for final sizing; not verified";
  } else if (!hasGooglePotential) {
    record.panel_size_w = "Not calculated";
    record.panel_count = "Not calculated";
    record.pv_capacity_kwp = "Not calculated";
    record.estimated_annual_generation_kwh = "Not calculated";
    record.estimated_inverter_kw = "Not calculated";
    record.estimated_battery_kwh = "Requires load data";
    record.estimate_basis = "Model result did not include usable area and mask measurements";
  }
  if (hasGooglePotential) record.estimated_battery_kwh = indicativeBatteryScenario(Number(record.pv_capacity_kwp));
  record.model_pv_result = prediction.pv_detected ? "PV-like pixels detected" : "No threshold crossing";
  record.model_mask_area_fraction = prediction.mask_area_fraction == null ? "Unknown" : `${(prediction.mask_area_fraction * 100).toFixed(2)}%`;
  record.model_experimental_score = prediction.experimental_score == null ? "Unknown" : prediction.experimental_score;
  record.model_image_name = imageName || "Uploaded image";
  record.verification_status = automatic
    ? "Google Solar RGB imagery + experimental BDAPPV/IGN baseline; review required"
    : "User-supplied image + experimental BDAPPV/IGN baseline; review required";
  updateSolarThermalSummary(record);
  if (solarSelectedRecords.length === 1) renderSolarSelectedRecord(record);
  else renderSolarSelectedRecords(solarSelectedRecords.map((item) => item.record));
  const status = document.querySelector("#solar-output-status");
  const evidence = document.querySelector("#solar-evidence");
  if (status) status.textContent = "EXPERIMENTAL PV MODEL RESULT ATTACHED";
  if (automatic && evidence) evidence.textContent = "Selected building + temporary Google Solar RGB imagery · experimental evidence · review pending";
  if (evidence) evidence.textContent = "Building footprint + user-supplied model image Â· experimental evidence Â· review pending";
  if (automatic && evidence) evidence.textContent = "Selected building + temporary Google Solar RGB imagery · experimental evidence · review pending";
  return true;
}

function loadSolarModelImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The live imagery could not be prepared for the model."));
    image.src = dataUrl;
  });
}

async function cropGoogleImageryToSelectedBuilding(item = solarSelectedRecords[0]) {
  const payload = solarGoogleImageryPayload;
  if (!item?.layer?.getBounds || !payload?.image_data_url || !Array.isArray(payload.bounds)) {
    throw new Error("Select one building after live Google Solar imagery has loaded.");
  }
  const image = await loadSolarModelImage(payload.image_data_url);
  const imageBounds = payload.bounds;
  const south = Number(imageBounds[0]?.[0]);
  const west = Number(imageBounds[0]?.[1]);
  const north = Number(imageBounds[1]?.[0]);
  const east = Number(imageBounds[1]?.[1]);
  const selectedBounds = item.layer.getBounds();
  if (![south, west, north, east].every(Number.isFinite) || !selectedBounds.isValid()) {
    throw new Error("The selected building does not have usable geographic bounds.");
  }
  const paddingDegrees = 0.00004;
  const minLat = Math.max(south, selectedBounds.getSouth() - paddingDegrees);
  const maxLat = Math.min(north, selectedBounds.getNorth() + paddingDegrees);
  const minLng = Math.max(west, selectedBounds.getWest() - paddingDegrees);
  const maxLng = Math.min(east, selectedBounds.getEast() + paddingDegrees);
  if (minLat >= maxLat || minLng >= maxLng) {
    throw new Error("The selected building is outside the available live imagery area.");
  }
  const sourceX = Math.max(0, ((minLng - west) / (east - west)) * image.naturalWidth);
  const sourceY = Math.max(0, ((north - maxLat) / (north - south)) * image.naturalHeight);
  const sourceRight = Math.min(image.naturalWidth, ((maxLng - west) / (east - west)) * image.naturalWidth);
  const sourceBottom = Math.min(image.naturalHeight, ((north - minLat) / (north - south)) * image.naturalHeight);
  const sourceWidth = Math.max(2, sourceRight - sourceX);
  const sourceHeight = Math.max(2, sourceBottom - sourceY);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(32, Math.round(sourceWidth));
  canvas.height = Math.max(32, Math.round(sourceHeight));
  const context = canvas.getContext("2d");
  context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

async function runSolarModelAutomatically() {
  const button = document.querySelector("#solar-model-auto-run");
  const message = document.querySelector("#solar-model-message");
  if (!button || solarAutomaticModelBusy) return;
  if (!solarSelectedRecords.length) {
    if (message) message.textContent = "Select at least one building on the map first.";
    return;
  }
  solarAutomaticModelBusy = true;
  button.disabled = true;
  let completed = 0;
  if (message) message.textContent = "Cropping live imagery and running the PV model…";
  try {
    const targets = solarSelectedRecords.filter((item) => item.layer?.getBounds);
    if (!targets.length) throw new Error("Select mapped building footprints, not only map markers.");
    for (const item of targets) {
      if (String(item.record.model_image_name || "").startsWith("google-solar-")) {
        completed += 1;
        continue;
      }
      if (message) message.textContent = `Analyzing building ${completed + 1} of ${targets.length}…`;
      let inputDataUrl;
      try {
        inputDataUrl = await cropGoogleImageryToSelectedBuilding(item);
      } catch (cropError) {
        if (!String(cropError.message || "").includes("outside the available live imagery area")) throw cropError;
        const center = item.layer.getBounds().getCenter();
        if (message) message.textContent = `Loading imagery around building ${completed + 1} of ${targets.length}…`;
        const refreshedImagery = await loadGoogleSolarRgbImagery({ latitude: center.lat, longitude: center.lng });
        if (!refreshedImagery) throw cropError;
        inputDataUrl = await cropGoogleImageryToSelectedBuilding(item);
      }
      const response = await fetch(`${API_BASE_URL}/api/solar/model/predict`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: inputDataUrl, threshold: 0.5 })
      });
      const result = await response.json();
      if (!response.ok || result.status !== "ok") throw new Error(result.message || "The PV model could not run.");
      showSolarModelResult(result, inputDataUrl);
      attachSolarModelResult(result, `google-solar-${item.record.record_code || "selected-building"}.png`, item.record);
      completed += 1;
    }
    if (message) message.textContent = `Experimental PV results attached to ${completed} selected building${completed === 1 ? "" : "s"} and CSV.`;
  } catch (error) {
    if (message) message.textContent = error.message || "The selected building could not be analyzed.";
  } finally {
    solarAutomaticModelBusy = false;
    updateSolarAutomaticModelButton();
    if (completed > 0 && solarSelectedRecords.some((item) => !String(item.record.model_image_name || "").startsWith("google-solar-"))) {
      window.setTimeout(() => runSolarModelAutomatically(), 0);
    }
  }
}

async function runSolarModel() {
  const message = document.querySelector("#solar-model-message");
  if (!solarModelFile || !API_BASE_URL) {
    message.textContent = "Select an image and make sure the solar analysis API is available.";
    return;
  }
  solarModelRun.disabled = true;
  message.textContent = "Running the PV segmentation model…";
  try {
    const inputDataUrl = await readFileAsDataUrl(solarModelFile);
    const response = await fetch(`${API_BASE_URL}/api/solar/model/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: inputDataUrl, threshold: 0.5 })
    });
    const result = await response.json();
    if (!response.ok || result.status !== "ok") throw new Error(result.message || "The PV model could not run.");
    showSolarModelResult(result, inputDataUrl);
    if (attachSolarModelResult(result, solarModelFile.name)) {
      message.textContent = "Experimental PV result attached to the selected building record and CSV.";
    } else if (solarSelectedRecords.length > 1) {
      message.textContent = "Model result displayed, but not attached: select exactly one building before running the model.";
    }
  } catch (error) {
    document.querySelector("#solar-model-results").hidden = true;
    message.textContent = error.message || "The PV model request failed.";
  } finally {
    solarModelRun.disabled = false;
  }
}

if (solarModelInput && solarModelRun) {
  solarModelInput.addEventListener("change", () => {
    solarModelFile = solarModelInput.files?.[0] || null;
    solarModelRun.disabled = !solarModelFile || !API_BASE_URL;
    if (solarModelFile) document.querySelector("#solar-model-message").textContent = `${solarModelFile.name} selected. Ready to run.`;
  });
  solarModelRun.addEventListener("click", runSolarModel);
  loadSolarModelStatus();
}

document.querySelector("#solar-model-auto-run")?.addEventListener("click", runSolarModelAutomatically);
updateSolarAutomaticModelButton();
