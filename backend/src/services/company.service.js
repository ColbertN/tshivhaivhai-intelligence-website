import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const companyProfilePath = path.resolve(currentDirectory, "../../../shared/company-profile.json");

export async function getCompanyProfile() {
  const content = await readFile(companyProfilePath, "utf8");
  return JSON.parse(content);
}
