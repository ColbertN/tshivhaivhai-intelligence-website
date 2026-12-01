export function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  response.end(`${JSON.stringify(payload)}\n`);
}

export function sendError(response, error) {
  const statusCode = Number(error.statusCode) || 500;
  const message = statusCode >= 500 ? "The development service could not complete the request." : error.message;
  sendJson(response, statusCode, { status: "error", message });
}
