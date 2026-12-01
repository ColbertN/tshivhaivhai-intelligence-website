import { submitContact } from "../controllers/contact.controller.js";
import { sendError, sendJson } from "../middleware/error-handler.js";
import { getCompanyProfile } from "../services/company.service.js";

async function readJsonBody(request, maxBodyBytes) {
  const chunks = [];
  let receivedBytes = 0;

  for await (const chunk of request) {
    receivedBytes += chunk.length;
    if (receivedBytes > maxBodyBytes) {
      const error = new Error("Request body is too large.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.statusCode = 400;
    throw error;
  }
}

export async function handleApiRequest(request, response, url, maxBodyBytes) {
  if (request.method === "GET" && url.pathname === "/api/health") {
    sendJson(response, 200, { status: "ok", service: "tshivhaivhai-intelligence-website-api" });
    return true;
  }

  if (request.method === "GET" && url.pathname === "/api/company") {
    sendJson(response, 200, { status: "ok", company: await getCompanyProfile() });
    return true;
  }

  if (request.method === "POST" && url.pathname === "/api/contact") {
    try {
      const result = await submitContact(await readJsonBody(request, maxBodyBytes));
      sendJson(response, 201, { status: "ok", ...result });
    } catch (error) {
      sendError(response, error);
    }
    return true;
  }

  return false;
}
