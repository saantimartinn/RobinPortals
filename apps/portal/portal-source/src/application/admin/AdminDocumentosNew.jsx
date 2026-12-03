// Admin workspace module for admin documentos new; AdminPortal composes these views.
import { useState, useEffect, useRef } from "react";
import { FileText, UploadCloud, Download, Eye, Plus, Trash2, Loader2, BookOpen } from "lucide-react";
import { Badge, Btn, Card, CardContent, CardHeader } from "../../ui.jsx";
import { statusLabel, formatDocumentDeadline, groupStudentDocumentsByCareer, documentNameSuggestions } from "../documents/document-utils.js";
import { documentsGet, adminDocumentsList, adminDocumentsReview, adminDocumentsAdd, adminDocumentsDelete, adminCareersListAll } from "../../api.js";

export function AdminDocumentosNew({ client }) {
  const currentClient = useRef(client.id);
  currentClient.current = client.id;
  const [docs, setDocs] = useState([]);
  const [careers, setCareers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState(null);

  const [newName, setNewName] = useState("");
  const [newCareerId, setNewCareerId] = useState("");
  const [newRequired, setNewRequired] = useState(true);
  const [newDeadline, setNewDeadline] = useState("");
  const [newNoDeadline, setNewNoDeadline] = useState(false);
  const [newTemplate, setNewTemplate] = useState(null);

  async function refresh() {
    if (client.id !== currentClient.current) return;
    setLoading(true); setError("");
    try {
      const [res, careerState] = await Promise.all([adminDocumentsList(client.id), adminCareersListAll(client.id)]);
      if (client.id !== currentClient.current) return;
      setDocs(res.documents || []);
      const assigned = new Set(careerState.assigned_template_ids || []);
      setCareers((careerState.templates || []).filter(career => assigned.has(career.id)));
    } catch (e) { if (client.id === currentClient.current) setError(e.message || "Error."); }
    finally { if (client.id === currentClient.current) setLoading(false); }
  }
  useEffect(() => { setDocs([]); setCareers([]); setNewCareerId(""); setNewName(""); setBusyId(null); void refresh(); }, [client?.id]);

  async function review(d, decision, reason) {
    setBusyId(d.id);
    try { await adminDocumentsReview(d.id, decision, reason); await refresh(); }
    catch (e) { setError(e.message || "Error."); }
    finally { setBusyId(null); }
  }
  async function addCustom() {
    if (!newName.trim() || (!newDeadline && !newNoDeadline)) return;
    setBusyId("new"); setError("");
    try {
      const payload = { user_id: client.id, name: newName.trim(), required: newRequired,
        ...(newCareerId ? { career_template_id: newCareerId } : {}),
        deadline: newNoDeadline ? null : newDeadline, no_deadline: newNoDeadline };
      await adminDocumentsAdd(payload, newTemplate);
      if (client.id !== currentClient.current) return;
      setNewName(""); setNewRequired(true); setNewTemplate(null);
      setNewDeadline(""); setNewNoDeadline(false);
      await refresh();
    } catch (e) { setError(e.message || "Error."); }
    finally { setBusyId(null); }
  }
  async function delDoc(d) {
    if (!confirm("¿Eliminar este documento?")) return;
    setBusyId(d.id);
    try { await adminDocumentsDelete(d.id); await refresh(); }
    catch (e) { setError(e.message || "Error."); }
    finally { setBusyId(null); }
  }
  async function viewFile(d) {
    const full = await documentsGet(d.id);
    if (full.document?.file_url) window.open(full.document.file_url, "_blank");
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
  const documentGroups = [
    ...groups.map(group => ({ ...group, key: group.career.id })),
    ...(ungrouped.length ? [{ key: "general", label: "Documentos generales / sin carrera", documents: ungrouped }] : []),
  ];

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Pedir documento al alumno" subtitle="Opcionalmente adjunta una plantilla" icon={UploadCloud} />
        <CardContent className="space-y-3">
          <label className="block text-sm text-slate-700">Carrera
            <select aria-label="Carrera del documento" value={newCareerId} onChange={event => setNewCareerId(event.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
              <option value="">General / sin carrera</option>
              {careers.map(career => <option key={career.id} value={career.id}>{career.name} · {career.university}</option>)}
            </select>
          </label>
          <label className="block text-sm text-slate-700">Nombre del documento
            <input value={newName} onChange={event => setNewName(event.target.value)} list="admin-document-names"
              placeholder="Nombre oficial del documento" className="mt-1 block w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
            <datalist id="admin-document-names">{documentNameSuggestions(careers.find(career => career.id === newCareerId)?.university).map(name => <option key={name} value={name} />)}</datalist>
          </label>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block">
              <span className="text-xs font-semibold text-slate-500">Deadline</span>
              <input type="date" value={newNoDeadline ? "" : newDeadline} onChange={(e) => setNewDeadline(e.target.value)}
                disabled={newNoDeadline} aria-label="Deadline del documento"
                className="mt-1 block rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm disabled:opacity-50" />
            </label>
            <label className="flex items-center gap-1.5 py-2 text-sm text-slate-600">
              <input type="checkbox" checked={newNoDeadline} onChange={(e) => setNewNoDeadline(e.target.checked)} />
              Sin deadline
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={newRequired} onChange={(e) => setNewRequired(e.target.checked)} /> Obligatorio
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-slate-500 ">Plantilla (opcional)</span>
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-sm text-slate-500 mt-1 cursor-pointer hover:bg-slate-100">
              {newTemplate ? `📎 ${newTemplate.name}` : "Selecciona un archivo…"}
              <input type="file" className="hidden" onChange={(e) => setNewTemplate(e.target.files?.[0] || null)} />
            </div>
          </label>
          <Btn size="sm" onClick={addCustom} disabled={busyId === "new" || !newName.trim() || (!newDeadline && !newNoDeadline)}>
            <Plus className="h-3.5 w-3.5" /> Añadir solicitud
          </Btn>
        </CardContent>
      </Card>

      <Card>
        <CardHeader title="Documentos del alumno" subtitle={`${docs.length} total`} icon={FileText} />
        <CardContent>
          {error && <div className="text-sm text-rose-600 bg-rose-50 rounded-xl px-3 py-2 mb-3">{error}</div>}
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
                      <Badge tone={info.tone}>{info.label}</Badge>
                    </div>
                    <div className="flex flex-wrap gap-1 mt-2">
                      {d.has_template && (
                        <Btn variant="secondary" size="sm" onClick={() => viewTpl(d)}>
                          <Download className="h-3.5 w-3.5" /> Plantilla
                        </Btn>
                      )}
                      {d.has_file && (
                        <Btn variant="secondary" size="sm" onClick={() => viewFile(d)}>
                          <Eye className="h-3.5 w-3.5" /> Ver archivo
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
