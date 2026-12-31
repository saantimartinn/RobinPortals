// Admin workspace module for admin documentos new; AdminPortal composes these views.
import { DocumentCommentButton } from "../../../../../../packages/student-documents/DocumentDialogs.jsx";
import { useState, useEffect, useRef } from "react";
import { DocumentInfo } from "../../../../../../packages/student-documents/DocumentInfo.jsx";
import { DocumentDescriptionField } from "../../../../../../packages/student-documents/DocumentDescriptionField.jsx";
import catalogueHelpers from "../../../../../../packages/student-documents/document-catalogue.cjs";
import { FileText, UploadCloud, Download, Eye, Plus, Trash2, Loader2, BookOpen } from "lucide-react";
import { Badge, Btn, Card, CardContent, CardHeader } from "../../ui.jsx";
import { statusLabel, formatDocumentDeadline, groupStudentDocumentsByCareer, documentNameSuggestions } from "../documents/document-utils.js";
import { UniversitySelect } from "../careers/UniversitySelect.jsx";
import { universityOptions } from "../careers/universities.js";
import { CareerRequirementsTimeline } from "../careers/CareerRequirementsTimeline.jsx";
import { DocumentDeadlineSelect } from '../documents/DocumentDeadlineSelect.jsx';
import { documentsGet, adminDocumentsList, adminDocumentCatalogue, adminDocumentsReview, adminDocumentsAdd, adminDocumentsDelete, adminCareersListAll, adminUniversitiesList } from "../../api.js";

export function AdminDocumentosNew({ client }) {
  const currentClient = useRef(client.id);
  currentClient.current = client.id;
  const [docs, setDocs] = useState([]);
  const [careers, setCareers] = useState([]);
  const [universities, setUniversities] = useState([]);
  const [events, setEvents] = useState([]);
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState(null);

  const [newName, setNewName] = useState("");
  const [catalogue, setCatalogue] = useState([]);
  const [newDescription, setNewDescription] = useState("");
  const [newUniversity, setNewUniversity] = useState("");
  const [independent, setIndependent] = useState(true);
  const [newType, setNewType] = useState("document");
  const isEvent = newType === "event";
  const [newRequired, setNewRequired] = useState(true);
  const [newDeadline, setNewDeadline] = useState("");
  const [newNoDeadline, setNewNoDeadline] = useState(false);
  const [newTemplate, setNewTemplate] = useState(null);

  async function refresh() {
    if (client.id !== currentClient.current) return;
    setLoading(true); setError("");
    try {
      const [res, careerState, universityState, catalogueState] = await Promise.all([adminDocumentsList(client.id), adminCareersListAll(client.id), adminUniversitiesList(), adminDocumentCatalogue()]);
      if (client.id !== currentClient.current) return;
      setDocs(res.documents || []);
      setCatalogue(catalogueState.catalogue || []);
      setEvents(res.events || []);
      setUniversities(universityOptions([...(careerState.templates || []), ...(universityState.universities || []).map(item => ({ university: item.name }))]));
      const assigned = new Set(careerState.assigned_template_ids || []);
      setCareers((careerState.templates || []).filter(career => assigned.has(career.id)));
    } catch (e) { if (client.id === currentClient.current) setError(e.message || "Error."); }
    finally { if (client.id === currentClient.current) setLoading(false); }
  }
  useEffect(() => { setDocs([]); setCareers([]); setEvents([]); setUniversities([]); setNewUniversity(""); setIndependent(true); setNewType("document"); setSuccess(""); setNewName(""); setNewDeadline(""); setNewNoDeadline(false); setNewRequired(true); setNewTemplate(null); setBusyId(null); void refresh(); }, [client?.id]);

  async function review(d, decision, reason) {
    setBusyId(d.id);
    try { await adminDocumentsReview(d.id, decision, reason); await refresh(); }
    catch (e) { setError(e.message || "Error."); }
    finally { setBusyId(null); }
  }
  async function addCustom() {
    if (missingDescription) return;
    if (!newName.trim() || (!newDeadline && (isEvent || !newNoDeadline)) || (!independent && !newUniversity)) return;
    setBusyId("new"); setError(""); setSuccess("");
    try {
      const payload = { user_id: client.id, name: newName.trim(), type: newType, required: newRequired, description: newDescription,
        scope: independent ? "independent" : "university", ...(!independent ? { university: newUniversity } : {}),
        deadline: !isEvent && newNoDeadline ? null : newDeadline, no_deadline: !isEvent && newNoDeadline };
      const result = await adminDocumentsAdd(payload, isEvent ? null : newTemplate);
      if (client.id !== currentClient.current) return;
      setNewName(""); setNewRequired(true); setNewTemplate(null);
      setNewDescription("");
      setNewDeadline(""); setNewNoDeadline(false);
      await refresh();
      if (client.id !== currentClient.current) return;
      setSuccess(result.scope === "university" ? `Requisito guardado en ${result.university}. Carreras actualizadas: ${result.careers_updated}. Solicitudes nuevas para alumnos: ${result.documents_created}. Los requisitos que ya existían se han conservado.` : `${isEvent ? "Evento" : "Documento"} añadido solo a este alumno.`);
    } catch (e) { setError(e.message === 'document_description_required' ? 'Añade una descripción para el documento nuevo antes de guardarlo.' : e.message === "edit_conflict" ? "Los requisitos han cambiado mientras guardabas. Recarga y vuelve a intentarlo." : e.message || "Error."); }
    finally { setBusyId(null); }
  }
  async function delDoc(d) {
    if (!confirm(d.type === "event" ? "¿Eliminar este evento independiente?" : "¿Eliminar este documento?")) return;
    setBusyId(d.id);
    try { await adminDocumentsDelete(d.id, d.type); await refresh(); }
    catch (e) { setError(e.message || "Error."); }
    finally { setBusyId(null); }
  }
  async function viewFile(d, index = 0) {
    const full = await documentsGet(d.id);
    const url = full.document?.files?.[index]?.url || (index === 0 ? full.document?.file_url : null);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  }
  async function viewTpl(d) {
    const full = await documentsGet(d.id);
    if (!full.document?.template_url) return;
    const a = document.createElement("a");
    a.href = full.document.template_url;
    a.download = full.document.template_filename || (d.name + ".file");
    document.body.appendChild(a); a.click(); a.remove();
  }

  const { groups, ungrouped } = groupStudentDocumentsByCareer(docs, careers);
  const missingDescription = !isEvent && !catalogueHelpers.findDocumentType(catalogue, newName, { university: newUniversity }) && !newDescription.trim();
  const suggestions = [...new Set([...documentNameSuggestions(newUniversity), ...catalogue.map(item => item.name)])];
  const documentGroups = [
    ...groups.map(group => ({ ...group, key: group.career.id })),
    ...(ungrouped.length ? [{ key: "general", label: "Documentos generales / sin carrera", documents: ungrouped }] : []),
  ];

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Añadir documento o evento" subtitle="Asócialo a una universidad o añádelo solo a este alumno" icon={UploadCloud} />
        <CardContent className="space-y-3">
          {error && <div role="alert" className="text-sm text-rose-600 bg-rose-50 rounded-xl px-3 py-2">{error}</div>}
          {success && <div role="status" className="text-sm text-emerald-700 bg-emerald-50 rounded-xl px-3 py-2">{success}</div>}
          <fieldset disabled={busyId === "new" || loading} className="space-y-3 min-w-0">
            <label className="block text-sm text-slate-700">Tipo de requisito
              <select aria-label="Tipo de requisito" value={newType} onChange={event => { setNewType(event.target.value); setNewDeadline(""); setNewNoDeadline(false); setNewTemplate(null); }} className="mt-1 block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                <option value="document">Documento</option><option value="event">Evento</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={independent} onChange={event => { setIndependent(event.target.checked); if (event.target.checked) setNewUniversity(""); }} /> Independiente
            </label>
            <UniversitySelect value={newUniversity} options={universities} disabled={independent || loading || busyId === "new"} onChange={setNewUniversity} />
            <p className="text-xs text-slate-500">{independent ? "Se añadirá solo a este alumno, sin universidad ni carrera." : "Se guardará para todas las carreras actuales y futuras de esta universidad. Los alumnos con esas carreras recibirán el nuevo requisito."}</p>
            <label className="block text-sm text-slate-700">{isEvent ? "Nombre del evento" : "Nombre del documento"}
              <input value={newName} onChange={event => { setNewName(event.target.value); setNewDescription(''); }} list={isEvent ? undefined : "admin-document-names"}
                placeholder={isEvent ? "Nombre del evento" : "Nombre oficial del documento"} className="mt-1 block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
              <datalist id="admin-document-names">{suggestions.map(name => <option key={name} value={name} />)}</datalist>
            </label>
            {!isEvent && <DocumentDescriptionField name={newName} catalogue={catalogue} value={newDescription} onChange={setNewDescription} context={{ university: newUniversity }} />}
            <div className="flex flex-wrap items-end gap-3">
              <label className="block">
                <span className="text-xs font-semibold text-slate-500">{isEvent ? "Fecha del evento" : "Deadline"}</span>
                {isEvent ? <input type="date" aria-label="Fecha del evento" value={newDeadline} onChange={event => setNewDeadline(event.target.value)} className="mt-1 block rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm" /> : <DocumentDeadlineSelect value={newNoDeadline ? "" : newDeadline} onChange={setNewDeadline}
                  disabled={newNoDeadline} aria-label="Deadline del documento"
                  className="mt-1 block rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm disabled:opacity-50" />}
              </label>
              {!isEvent && <label className="flex items-center gap-1.5 py-2 text-sm text-slate-600">
                <input type="checkbox" checked={newNoDeadline} onChange={(e) => setNewNoDeadline(e.target.checked)} />
                Sin deadline
              </label>}
            </div>
            {!isEvent && <><label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={newRequired} onChange={(e) => setNewRequired(e.target.checked)} /> Obligatorio
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-500 ">Plantilla (opcional)</span>
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-sm text-slate-500 mt-1 cursor-pointer hover:bg-slate-100">
                {newTemplate ? `📎 ${newTemplate.name}` : "Selecciona un archivo…"}
                <input type="file" className="hidden" onChange={(e) => setNewTemplate(e.target.files?.[0] || null)} />
              </div>
            </label>
            </>}
            <Btn size="sm" onClick={addCustom} disabled={busyId === "new" || missingDescription || !newName.trim() || (!newDeadline && (isEvent || !newNoDeadline)) || (!independent && !newUniversity)}>
              <Plus className="h-3.5 w-3.5" /> {independent ? isEvent ? "Añadir evento" : "Añadir solicitud" : "Añadir a la universidad"}
            </Btn>
          </fieldset>
        </CardContent>
      </Card>

      <CareerRequirementsTimeline careers={careers} events={events} eventsOnly title="Eventos del alumno" onDeleteEvent={event => delDoc({ ...event, type: "event" })} deletingId={busyId} />

      <Card>
        <CardHeader title="Documentos del alumno" subtitle={`${docs.length} total`} icon={FileText} />
        <CardContent>
          {loading ? (
            <div className="text-sm text-slate-400 text-center py-6 flex items-center justify-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" /> Cargando…
            </div>
          ) : docs.length === 0 ? (
            <div className="text-sm text-slate-400 text-center py-6">Aún sin documentos.</div>
          ) : (
            <div className="space-y-4">
              {documentGroups.map(group => <details key={group.key} className="rounded-xl border border-slate-200" open>
                <summary className="cursor-pointer rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700">
                  <span className="inline-flex items-center gap-2 font-semibold"><BookOpen className="h-4 w-4" />{group.career?.name || group.label}</span>
                  {group.career?.university && <span className="ml-2 text-xs text-slate-500">{group.career.university}</span>}
                  <span className="ml-2 text-xs text-slate-500">{group.documents.length} documento(s)</span>
                </summary>
                <div className="space-y-2 p-3">
              {group.documents.map(({ document: d, deadline: dueDate, noDeadline }) => {
                const info = statusLabel(d.status);
                const deadline = noDeadline ? null : formatDocumentDeadline(dueDate);
                return (
                  <div key={d.id} className="rounded-xl border border-slate-100 bg-white px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-slate-900 break-words">{d.name}</div>
                        {d.instructions && <p className="mt-1 whitespace-pre-line text-xs text-slate-600">{d.instructions}</p>}
                        <div className="mt-0.5 text-xs text-slate-600">
                          {deadline ? <>Fecha límite: <time dateTime={dueDate}>{deadline}</time></> : noDeadline ? "Sin deadline" : "Sin fecha asignada"}
                        </div>
                        <div className="text-xs text-slate-400">
                          {d.required ? "Obligatorio" : "Opcional"}
                          {d.uploaded_at && ` · subido ${new Date(d.uploaded_at).toLocaleDateString("es-ES")} por ${d.uploaded_by === "admin" ? "ti" : "el alumno"}`}
                          {d.source === "career_template" && " · de carrera asignada"}
                          {d.source === "admin_custom" && " · custom"}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 self-start">
                        <DocumentInfo name={d.name} description={d.description} />
                        <Badge tone={info.tone}>{info.label}</Badge>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1 mt-2">
                      {d.has_template && (
                        <Btn variant="secondary" size="sm" onClick={() => viewTpl(d)}>
                          <Download className="h-3.5 w-3.5" /> Plantilla
                        </Btn>
                      )}
                      {d.status === "pending_review" && (
                        <>
                          <Btn size="sm" onClick={() => review(d, "validate")} disabled={busyId === d.id}>Validar</Btn>
                          <Btn variant="secondary" size="sm" onClick={() => review(d, "reject")} disabled={busyId === d.id}>No validado</Btn>
                        </>
                      )}
                      {d.status === "validated" && (
                        <Btn variant="secondary" size="sm" onClick={() => review(d, "reject")} disabled={busyId === d.id}>Marcar no válido</Btn>
                      )}
                      <button onClick={() => delDoc(d)} title="Eliminar" className="text-slate-300 hover:text-rose-500 ml-auto">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {d.has_file && <ul className="student-document-files">{(d.files?.length ? d.files : [{ filename: d.file_filename || d.name }]).map((file, index) => <li key={index}>
                      <button type="button" onClick={() => viewFile(d, index)}><Eye size={14} aria-hidden="true" /><span>{file.filename}</span><span className="sr-only">Abrir archivo</span></button>
                    </li>)}</ul>}
                    <div className="mt-3 flex justify-start"><DocumentCommentButton document={d} /></div>
                  </div>
                );
              })}
                </div>
              </details>)}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
