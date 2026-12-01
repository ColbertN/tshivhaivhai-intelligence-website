import http from "node:http";
import { config } from "./config/env.js";
import { sendError, sendJson } from "./middleware/error-handler.js";
import { handleApiRequest } from "./routes/api.routes.js";

function setCorsHeaders(response) {
  response.setHeader("Access-Control-Allow-Origin", config.frontendOrigin);
  response.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
  response.setHeader("Vary", "Origin");
}

const server = http.createServer(async (request, response) => {
  setCorsHeaders(response);

  if (request.method === "OPTIONS") {
    response.writeHead(204);
    response.end();
    return;
  }

  try {
    const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
    const handled = await handleApiRequest(request, response, url, config.maxBodyBytes);
    if (!handled) sendJson(response, 404, { status: "error", message: "Route not found." });
  } catch (error) {
    sendError(response, error);
  }
});

server.listen(config.port, () => {
  console.log(`Tshivhaivhai Intelligence website API running at http://localhost:${config.port}`);
});
