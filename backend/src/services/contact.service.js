import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const storageDirectory = path.resolve(currentDirectory, "../../data");
const storagePath = path.join(storageDirectory, "contact-submissions.json");

function clean(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

export async function createContactSubmission(input) {
  const name = clean(input.name, 120);
  const email = clean(input.email, 180).toLowerCase();
  const organisation = clean(input.organisation, 180);
  const message = clean(input.message, 4000);

  if (!name || !email || !message) throw validationError("Name, work email and message are required.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw validationError("Please provide a valid email address.");

  await mkdir(storageDirectory, { recursive: true });
  let store = { submissions: [] };
  try {
    store = JSON.parse(await readFile(storagePath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const submission = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    name,
    email,
    organisation,
    message
  };

  const submissions = Array.isArray(store.submissions) ? store.submissions : [];
  submissions.push(submission);
  await writeFile(storagePath, `${JSON.stringify({ submissions: submissions.slice(-500) }, null, 2)}\n`, "utf8");

  return { id: submission.id, status: "received" };
}
