import { createContactSubmission } from "../services/contact.service.js";

export async function submitContact(requestBody) {
  return createContactSubmission(requestBody);
}
