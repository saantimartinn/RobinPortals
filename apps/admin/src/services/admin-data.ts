// Browser API client for admin data; keeps endpoint and fetch details out of the screens.
import type { Contact, CrmStage, LeadCategory, LeadContactRole, LeadCourse, LostReason } from "@/types/domain";
import { apiPath } from "@/lib/api-path";
import { eventCampaignForLanding, metaCampaignForLanding } from "../../shared/lead-attribution.mjs";

const apiFetch = (input: RequestInfo | URL, init?: RequestInit) =>
  globalThis.fetch(typeof input === "string" ? apiPath(input) : input, init);

export type EditableMetricRecord = { id: string; label: string; value: string; detail: string; group?: string };
export type CrmEmailDraft = { subject: string; body: string; recipientIds: string[]; campaignFilter: string };
export type CrmEmailTemplate = { id: string; name: string; subject: string; body: string; updatedAt?: string };
export type LeadReactivationStatus = { campaignId?: string; campaignTitle?: string; enabled: boolean; setupPending?: boolean; blocked?: boolean; enrollment: { status: string; stop_reason?: string; enrolled_at: string } | null; exclusion?: string; count: number; testTo: string; templates: Array<{ number: number; day?: number; subject: string }>; messages: Array<{ id: string; message_number: number; status: string; scheduled_at: string; sent_at?: string; delivery_status?: string; error?: string }> };
// Consultation booked on the website (hello@ calendar), matched to leads by email.
export type WebBooking = { eventId: string; start: string; end?: string; emails: string[]; name?: string | null; meetUrl?: string | null };
export type LeadTeamNote = { id: string; leadId: string; body: string; authorName: string; createdAt: string };
export type LeadCall = { id: string; leadId: string; kind: "call" | "message"; durationMinutes: number | null; notes: string; authorName: string; occurredAt: string };
export type RecommenderSession = {
  id: string;
  createdAt: string;
  firstName: string;
  lastName: string;
  school: string;
  originCity: string;
  originCountry: string;
  selectedArea: string;
  academicSystem: string;
  academicSubjects: Array<{ name: string; level?: string }>;
  course: string;
  blocks: Array<{ title: string; items: Array<{ q: string; a: unknown }> }>;
  recommendations: Array<{ career_name: string; university: string; city: string; compatibility: number; reason?: string }>;
};
export type RecommenderHistory = { count: number; latest: RecommenderSession | null };
export type FutureAcademicYear = "2027-28" | "2028-29";
export type FutureLead = Contact & { academicYear: FutureAcademicYear; archivedAt: string };
export type ReferralStudent = { id: string; name: string; email: string };
export type ReferralInput = { referrerStudentId?: string; requestId?: string };
type LeadPatch = { course?: LeadCourse; owner?: string; source?: string; category?: LeadCategory | ""; stage?: CrmStage; heat?: number; notes?: string; contactRole?: LeadContactRole | ""; lostAt?: string; lostReason?: LostReason | ""; lostReasonDetail?: string };

function statusFor(stage: CrmStage): Contact["status"] {
  if (stage === "Por contactar") return "Nuevo";
  if (stage === "Propuesta enviada") return "Propuesta";
  if (stage === "Llamada programada" || stage === "Llamada tenida") return "Reunión";
  if (stage === "Cliente") return "Cliente";
  return "Contactado";
}

function sourceFor(row: Record<string, any>): string {
  const source = String(row.source_payload?.source || "").trim().toLowerCase();
  if (source === "website") {
    const utmSource = String(row.source_payload?.utm_source || "").trim().toLowerCase();
    if (/(^|\W)(meta|facebook|instagram|fb|ig)(\W|$)/.test(utmSource)) return "Meta Ads";
    if (/(^|\W)(google|adwords)(\W|$)/.test(utmSource)) return "Google Ads";
    if (/(^|\W)(tiktok|tik_tok)(\W|$)/.test(utmSource)) return "TikTok Ads";
    if (/(^|\W)(email|newsletter|mail)(\W|$)/.test(utmSource)) return "Email";
    if (utmSource && !["website", "web", "direct", "(direct)"].includes(utmSource)) return `Web · ${utmSource}`;
    return "Página web";
  }
  if (source === "meta") return "Meta Ads";
  if (["google", "google_ads", "adwords"].includes(source)) return "Google Ads";
  if (["tiktok", "tiktok_ads", "tik_tok"].includes(source)) return "TikTok Ads";
  if (["email", "newsletter", "email_fallback"].includes(source)) return "Email";
  if (["event", "events", "webinar"].includes(source)) return "Eventos";
  if (["organic", "organico"].includes(source)) return "Orgánico";
  if (["organic_social", "organico_rrss", "rrss"].includes(source)) return "Orgánico RRSS";
  if (["referral", "referido", "referidos"].includes(source)) return "Referidos";
  if (["schools", "school", "colegio", "colegios"].includes(source)) return "Colegios";
  if (["manual", "other", "otro", "otros"].includes(source)) return "Otros";
  if (row.campaign_notion_urls?.length) return "Meta Ads";
  return "Sin origen";
}

function normalizedFields(row: Record<string, any>): Record<string, unknown> {
  const toFields = (raw: unknown): Record<string, unknown> => {
    if (!raw || typeof raw !== "object") return {};
    if (!Array.isArray(raw)) return raw as Record<string, unknown>;
    return Object.fromEntries(raw.map((field: any) => [field.name, Array.isArray(field.values) ? field.values.filter(Boolean).join(", ") : field.values]));
  };
  return {
    ...toFields(row.source_payload?.questionnaire || row.source_payload?.cuestionario),
    ...toFields(row.source_payload?.field_data),
  };
}

function fieldValue(fields: Record<string, unknown>, ...patterns: RegExp[]) {
  for (const [key, value] of Object.entries(fields)) {
    const normalized = key.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_");
    if (patterns.some((pattern) => pattern.test(normalized)) && value != null && String(value).trim()) return String(value).trim();
  }
  return "";
}

function labeledCommentValue(comment: unknown, ...patterns: RegExp[]) {
  for (const line of String(comment || "").split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const label = line.slice(0, separator).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_");
    const value = line.slice(separator + 1).trim();
    if (value && patterns.some((pattern) => pattern.test(label))) return value;
  }
  return "";
}

function humanizeLeadField(value: unknown) {
  const text = Array.isArray(value) ? value.filter(Boolean).join(", ") : String(value || "");
  return text.replace(/_+/g, " ").trim();
}

function countryFromComment(comment: unknown) {
  const text = String(comment || "");
  const inlineMatch = text.match(/(?:^|[\n·;|])\s*(?:pa[ií]s|country)\s*:\s*([^\n·;|]+)/i);
  const value = inlineMatch?.[1]?.trim() || labeledCommentValue(text, /(^|_)(pais|country)($|_)/);
  if (!value) return "Otros";
  const normalized = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  if (["es", "espana", "spain"].includes(normalized) || /^(espana|spain)\b/.test(normalized)) return "España";
  if (["pt", "portugal"].includes(normalized) || /^portugal\b/.test(normalized)) return "Portugal";
  return "Otros";
}

function databaseFieldValues(row: Record<string, any>): Record<string, string> {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value == null ? "" : Array.isArray(value) ? value.join(", ") : typeof value === "object" ? JSON.stringify(value) : String(value)]));
}

function toContact(row: Record<string, any>): Contact {
  const fields = normalizedFields(row);
  const fullName = fieldValue(fields, /^(full_?name|nombre_?(completo|y_?apellidos?)|name|nombre)$/);
  const firstName = fieldValue(fields, /^(first_?name|nombre|nombres)$/);
  const lastName = fieldValue(fields, /^(last_?name|apellido|apellidos)$/);
  const recoveredName = fullName || [firstName, lastName].filter(Boolean).join(" ");
  const storedName = String(row.name || "").trim();
  const placeholderName = !storedName || /^(lead\s+)?sin\s+nombre$/i.test(storedName);
  const name = placeholderName ? recoveredName || row.email || row.phone || "Sin nombre" : storedName;
  const stage = (row.crm_stage || "Por contactar") as CrmStage;
  const category = row.lead_type === "Delft" ? "delft" : row.lead_type;
  const formName = String(row.source_payload?.form_name || row.source_payload?.form || (String(row.comment || "").match(/Formulario:\s*([^\n·]+)/i)?.[1] ?? "")).trim().toLowerCase();
  const formNotes = fieldValue(fields, /(message|mensaje|notes?|notas?|comentario|comments?|details?|detalles?|respuesta|response|consulta)/);
  const payloadValue = (...keys: string[]) => keys.map((key) => row.source_payload?.[key]).find((value) => value != null && String(value).trim());
  const sourceComment = row.comment || row.body_text || row.summary || "";
  const pageUrl = String(payloadValue("page_url") || labeledCommentValue(sourceComment, /^pagina$/, /^page$/) || "").trim();
  const eventLandingCampaign = eventCampaignForLanding(pageUrl);
  const landingCampaign = metaCampaignForLanding(pageUrl, row.source_created_at || row.created_at);
  const course = humanizeLeadField(
    payloadValue("course", "curso", "academic_course", "school_year", "year_of_study", "grado")
      || fieldValue(fields, /(^|_)(course|curso|grado)($|_)/, /(^|_)school_?year($|_)/, /(^|_)year_?of_?study($|_)/)
      || labeledCommentValue(sourceComment, /(^|_)(course|curso|grado)($|_)/, /(^|_)school_?year($|_)/, /(^|_)year_?of_?study($|_)/)
  );
  const interest = humanizeLeadField(
    payloadValue("interest", "interes", "interests", "intereses", "interested_in")
      || fieldValue(fields, /interes/, /interest/, /carreras?.*(gustan|interesan)/)
      || labeledCommentValue(sourceComment, /interes/, /interest/, /carreras?.*(gustan|interesan)/)
  );
  const remainingFormDetails = Object.entries(fields)
    .filter(([key, value]) => value != null && String(value).trim() && !/(name|nombre|apellido|mail|correo|phone|telefono|movil|course|curso|grado|interest|interes)/i.test(key))
    .map(([key, value]) => `${key.replace(/_/g, " ")}: ${String(value).trim()}`)
    .join("\n");
  const storedCampaign = String(row.campaign_notion_urls?.[0] || "").trim();
  const payloadCampaign = String(row.source_payload?.campaign_name || "").trim();
  const isNotionUrl = (value: string) => /^https?:\/\/(?:www\.)?notion\.(?:so|site|com)\//i.test(value);
  const originalCampaign = eventLandingCampaign || landingCampaign || [payloadCampaign, storedCampaign].find((value) => value && !value.startsWith("meta-ad:") && !isNotionUrl(value)) || "Pendiente de identificar";
  const isRecommender = [originalCampaign, formName, row.source_payload?.source]
    .some((value) => String(value || "").trim().toLowerCase() === "recomendador");
  const isUnitour = /^unitour (lisboa|canarias|valencia)$/i.test(originalCampaign.trim());
  const isLisbonFair = formName === "feria" && row.source_payload?.tag === "unitour-lisboa-portugal";
  const enteredAt = Date.parse(row.source_created_at || row.created_at || "");
  // Lisboa está en UTC el 17/11/2026; se incluyen las 10:00 y las 18:00.
  const isLisbonRecommender = isRecommender && enteredAt >= Date.parse("2026-11-17T10:00:00Z") && enteredAt <= Date.parse("2026-11-17T18:00:00Z");
  const campaign = eventLandingCampaign || (!isUnitour && (isLisbonFair || isLisbonRecommender) ? "Unitour Lisboa" : originalCampaign);
  const source = ["webinar 19-12", "salesianos utrera"].includes(campaign.trim().toLowerCase()) ? "Eventos" : landingCampaign ? "Meta Ads" : isUnitour || campaign === "Unitour Lisboa" ? "Eventos" : sourceFor(row);
  const comment = row.comment || row.body_text || row.summary || formNotes || remainingFormDetails || "";
  const countryField = fieldValue(fields, /(^|_)(pais|country)($|_)/);
  const commentCountry = countryFromComment(sourceComment) === "Otros" ? countryFromComment(`País: ${countryField}`) : countryFromComment(sourceComment);
  // Website forms only tag Portugal pages; otherwise the form language tells the market.
  const webLang = row.source_payload?.source === "website" || row.source_payload?.created_via === "website_form" ? String(row.source_payload?.lang || "").toLowerCase() : "";
  const country = commentCountry !== "Otros" ? commentCountry : campaign.toLowerCase() === "webinar 21-11" ? "España" : webLang === "es" ? "España" : webLang === "pt" ? "Portugal" : "Otros";
  return { id: row.id, crmNotes: Array.isArray(row.source_payload?.crm_notes) ? row.source_payload.crm_notes : [], displayId: row.display_id || undefined, name, initials: name.split(/\s+/).slice(0, 2).map((part: string) => part[0] || "").join("").toUpperCase(), email: row.email || fieldValue(fields, /^e?mail$/, /^correo/) || "", phone: row.phone || fieldValue(fields, /phone/, /telefono/, /movil/) || "", country, university: row.school_name || "", course, interest, comment, contactAt: row.contact_at || undefined, contactRole: row.contact_role || undefined, product: "Aplicación", status: statusFor(stage), source, referrerName: row.source_payload?.referral?.student_name, referralKind: row.source_payload?.referral?.kind, campaign, owner: row.owner_names?.[0] || "", probability: Number(row.heat || 0), nextAction: "", lastContact: row.contact_at || "—", value: 0, tags: [], databaseFields: databaseFieldValues(row), formName, inboxReturnedAt: row.source_payload?.inbox_returned_at || undefined, retargetingReservationAt: row.source_payload?.retargeting_reservation?.received_at || undefined, retargetingReservationEmail: row.source_payload?.retargeting_reservation?.email || undefined, pageUrl: row.source_payload?.source === "website" || eventLandingCampaign ? pageUrl : undefined, category: category as LeadCategory | undefined, heat: Number(row.heat ?? 50), notes: comment, stage, lostAt: row.lost_at || undefined, lostReason: row.source_payload?.lost_reason || undefined, lostReasonDetail: row.source_payload?.lost_reason_detail || undefined, portalAccounts: row.source_payload?.portal_accounts || (row.source_payload?.target_portal && row.source_payload?.target_user_id ? { [row.source_payload.target_portal]: row.source_payload.target_user_id } : {}), createdAt: row.source_created_at || row.created_at || undefined, clientAt: row.inside_at || undefined };
}

export const adminDataClient = {
  async listReferralStudents(): Promise<ReferralStudent[]> {
    const response = await apiFetch('/api/admin/crm/leads?action=referral-students', { credentials: 'include' });
    if (!response.ok) throw new Error('No se pudieron cargar los alumnos del portal.');
    return (await response.json()).students || [];
  },
  async returnLeadToInbox(id: string, fromFuture: boolean): Promise<Contact> {
    const response = await apiFetch("/api/admin/crm/leads", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "return_to_inbox", id, fromFuture }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || "No se pudo devolver el lead a la bandeja");
    return toContact(payload.lead);
  },
  async listFutureLeads(): Promise<FutureLead[]> {
    const response = await apiFetch("/api/admin/crm/future-leads", { credentials: "include" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || "No se pudieron cargar los leads de próximos cursos");
    return (payload.leads || []).map((row: Record<string, any>) => ({
      ...toContact({
        ...row.lead_snapshot,
        id: row.id, name: row.name, email: row.email, phone: row.phone,
        owner_names: row.owner_name ? [row.owner_name] : [],
        lead_type: row.lead_type, heat: row.heat, contact_role: row.contact_role,
        source_created_at: row.source_created_at || row.lead_snapshot?.source_created_at,
        source_payload: { ...row.lead_snapshot?.source_payload, source: row.source, campaign_name: row.campaign_name, course: row.course || row.lead_snapshot?.source_payload?.course },
      }),
      academicYear: row.academic_year,
      archivedAt: row.moved_at,
    }));
  },
  async moveLeadToFuture(leadId: string, academicYear: FutureAcademicYear) {
    const response = await apiFetch("/api/admin/crm/future-leads", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ leadId, academicYear }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || "No se pudo mover el lead al próximo curso");
    return payload;
  },
  async listLeadCalls(leadId: string): Promise<LeadCall[]> {
    const response = await apiFetch(`/api/admin/crm/lead-calls?leadId=${encodeURIComponent(leadId)}`, { credentials: "include" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || "No se pudieron cargar las llamadas");
    return payload.calls || [];
  },
  async recommenderHistory(leadId: string): Promise<RecommenderHistory> {
    const response = await apiFetch(`/api/admin/crm/recommender?leadId=${encodeURIComponent(leadId)}`, { credentials: "include" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || "No se pudo cargar el historial del recomendador");
    return payload as RecommenderHistory;
  },
  async addLeadCall(leadId: string, kind: "call" | "message", durationMinutes: number | null, notes = ""): Promise<LeadCall> {
    const response = await apiFetch("/api/admin/crm/lead-calls", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ leadId, kind, durationMinutes, notes }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || "No se pudo registrar el contacto");
    return payload.call;
  },
  async listLeadTeamNotes(leadId: string): Promise<LeadTeamNote[]> {
    const response = await apiFetch(`/api/admin/crm/lead-notes?leadId=${encodeURIComponent(leadId)}`, { credentials: "include" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || "No se pudieron cargar las notas del equipo");
    return payload.notes || [];
  },
  async addLeadTeamNote(leadId: string, body: string): Promise<LeadTeamNote> {
    const response = await apiFetch("/api/admin/crm/lead-notes", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ leadId, body }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || "No se pudo guardar la nota del equipo");
    return payload.note;
  },
  async listBookings(): Promise<WebBooking[]> {
    const response = await apiFetch("/api/admin/crm/bookings", { credentials: "include" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()).bookings || [];
  },
  async leadReactivation(leadId: string): Promise<LeadReactivationStatus> {
    const response = await apiFetch(`/api/admin/crm/reactivation?${new URLSearchParams({ leadId })}`, { credentials: "include" });
    if (!response.ok) throw new Error("No se pudo cargar la secuencia de reactivación");
    return response.json();
  },
  async previewReactivation(leadId: string, messageNumber: number): Promise<{ subject: string; html: string }> {
    const response = await apiFetch(`/api/admin/crm/reactivation?${new URLSearchParams({ action: "preview", leadId, messageNumber: String(messageNumber) })}`, { credentials: "include" });
    if (!response.ok) throw new Error("No se pudo cargar el correo");
    return response.json();
  },
  async testReactivation(leadId: string, messageNumber: number): Promise<{ to: string }> {
    const response = await apiFetch("/api/admin/crm/reactivation", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "test", leadId, messageNumber }) });
    if (!response.ok) throw new Error("No se pudo enviar el correo de prueba");
    return response.json();
  },
  async listLeads(): Promise<Contact[]> {
    const response = await apiFetch("/api/admin/crm/leads", { credentials: "include" });
    if (!response.ok) throw new Error(response.status === 503 ? "Falta configurar la base de datos del CRM" : "No se pudieron cargar los leads");
    const payload = await response.json();
    return (payload.leads || []).map(toContact);
  },
  async updateLead(id: string, patch: LeadPatch) {
    const update: Record<string, unknown> = {};
    if (patch.owner !== undefined) update.owner_names = patch.owner ? [patch.owner] : [];
    if (patch.source !== undefined) update.source = patch.source;
    if (patch.category !== undefined) update.lead_type = patch.category === "delft" ? "Delft" : patch.category || null;
    if (patch.stage !== undefined) update.crm_stage = patch.stage;
    if (patch.heat !== undefined) update.heat = patch.heat;
    if (patch.notes !== undefined) update.comment = patch.notes;
    if (patch.contactRole !== undefined) update.contact_role = patch.contactRole || null;
    if (patch.course !== undefined) update.course = patch.course;
    if (patch.lostAt !== undefined) update.lost_at = patch.lostAt || null;
    if (patch.lostReason !== undefined) update.lost_reason = patch.lostReason || null;
    if (patch.lostReasonDetail !== undefined) update.lost_reason_detail = patch.lostReasonDetail.trim() || null;
    const response = await apiFetch("/api/admin/crm/leads", { method: "PATCH", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, patch: update }) });
    if (!response.ok) throw new Error("No se pudo actualizar el lead");
    return { ok: true };
  },
  async deleteLead(id: string) {
    const response = await apiFetch("/api/admin/crm/leads", { method: "DELETE", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) });
    if (!response.ok) throw new Error("No se pudo eliminar el lead");
    return { ok: true };
  },
  async deleteLeads(ids: string[]) {
    const response = await apiFetch("/api/admin/crm/leads", { method: "DELETE", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) });
    if (!response.ok) throw new Error("No se pudieron eliminar los leads seleccionados");
    return { ok: true };
  },
  async createLead(input: ReferralInput & { name: string; email?: string; phone?: string; notes?: string; owner?: string; source?: string }): Promise<Contact> {
    const response = await apiFetch("/api/admin/crm/leads", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || (payload.error === "name_required" ? "El nombre es obligatorio" : "No se pudo crear el lead"));
    return toContact(payload.lead);
  },
  async createLeads(inputs: Array<ReferralInput & { name: string; email?: string; phone?: string; schoolName?: string; area?: string; leadType?: string; lifecycle?: string; taskStatus?: string; heat?: number; campaign?: string; notes?: string; owner?: string; source?: string; groupName?: string }>): Promise<Contact[]> {
    const response = await apiFetch("/api/admin/crm/leads", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ leads: inputs }) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || (payload.error === "name_required" ? "Todas las filas completadas necesitan un nombre" : "No se pudo guardar el grupo de leads"));
    return (payload.leads || []).map(toContact);
  },
  async getCrmEmailWorkspace(): Promise<{ draft: CrmEmailDraft | null; templates: CrmEmailTemplate[] }> {
    const response = await apiFetch("/api/admin/crm/email", { credentials: "include" });
    if (!response.ok) throw new Error("No se pudieron cargar borradores y plantillas de correo");
    return response.json();
  },
  async getCrmGmailStatus(): Promise<{ ready: boolean; reason?: string; sender?: string }> {
    const response = await apiFetch("/api/admin/crm/email?action=gmail-status", { credentials: "include" });
    if (!response.ok) throw new Error("No se pudo comprobar la conexión con Gmail");
    return response.json();
  },
  async sendCrmEmail(input: { recipientIds: string[]; subject: string; body: string }): Promise<{ sent: Array<{ id: string; email: string; messageId: string }>; skipped: Array<{ id: string; reason: string }>; failed: Array<{ id: string; email: string; reason: string }> }> {
    const response = await apiFetch("/api/admin/crm/email?action=send", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "No se pudo enviar el correo");
    return payload;
  },
  async saveCrmEmailDraft(draft: CrmEmailDraft): Promise<void> {
    const response = await apiFetch("/api/admin/crm/email", { method: "PUT", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(draft) });
    if (!response.ok) throw new Error("No se pudo guardar el borrador en la base de datos");
  },
  async saveCrmEmailTemplate(template: Partial<CrmEmailTemplate> & Pick<CrmEmailTemplate, "name" | "subject" | "body">): Promise<CrmEmailTemplate> {
    const response = await apiFetch("/api/admin/crm/email", { method: template.id ? "PATCH" : "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(template) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "No se pudo guardar la plantilla");
    return payload.template;
  },
  async deleteCrmEmailTemplate(id: string): Promise<void> {
    const response = await apiFetch("/api/admin/crm/email", { method: "DELETE", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) });
    if (!response.ok) throw new Error("No se pudo eliminar la plantilla");
  },
  subscribe(onChange: () => void) {
    const timer = window.setInterval(onChange, 30_000);
    return () => window.clearInterval(timer);
  },
  listMetrics: async (): Promise<EditableMetricRecord[]> => [],
  replaceMetrics: async () => ({ ok: true }),
};
