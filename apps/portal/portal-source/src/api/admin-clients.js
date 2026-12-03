// Browser API client for admin clients; keeps endpoint and fetch details out of the screens.
import { api } from "./core.js";

export async function adminListClients() {
  return api.get("/api/admin/clients");
}

export async function adminListAllClients() {
  return api.get("/api/admin/clients/all");
}
export async function adminDeveloperClients(page = 1) {
  return api.get(`/api/admin/developer-clients?page=${page}`);
}
export async function adminDeveloperClientUpdate(id, column, value) {
  return api.post("/api/admin/developer-clients", { id, column, value });
}
export async function adminListAdvisors() {
  return api.get("/api/admin/clients/assign");
}
export async function adminAssignClient(userId, assignedTo) {
  return api.post("/api/admin/clients/assign", { user_id: userId, ...(assignedTo === undefined ? {} : { assigned_to: assignedTo }) });
}
export async function adminConvertMentoriaClient(userId, targetType) {
  return api.post("/api/admin/clients/convert-mentoria", { user_id: userId, target_type: targetType });
}

