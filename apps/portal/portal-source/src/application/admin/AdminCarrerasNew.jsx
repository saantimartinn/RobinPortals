// Admin workspace module for admin carreras new; AdminPortal composes these views.
import { useState, useEffect, useRef } from "react";
import { CheckCircle2, Plus, Trash2, BookOpen, Loader2, Pencil } from "lucide-react";
import { SOFT, NAVY } from "../../theme.js";
import { Btn, Card, CardContent, CardHeader, Divider, Field } from "../../ui.jsx";
import { buildDefaultDocs, newCareerRequirement, normalizeCareerRequirement, documentNameSuggestions, universityKey } from "../documents/document-utils.js";
import { CareerRequirementsTimeline } from "../careers/CareerRequirementsTimeline.jsx";
import { adminCareersListAll, adminCareersCreate, adminCareersDelete, adminCareersAssign, adminCareersUnassign } from "../../api.js";

export function AdminCarrerasNew({ client }) {
  const [library, setLibrary] = useState([]);
  const [assigned, setAssigned] = useState([]); // career_template_ids asignados a este cliente
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const formRef = useRef(null);

  // formulario crear carrera
  const [cName, setCName] = useState("");
  const [cUni, setCUni] = useState("");
  const [cCity, setCCity] = useState("");
  const initLevel = client?.application_level === "maestria" ? "maestria" : "grado";
  const [cLevel, setCLevel] = useState(initLevel);
  const [cDocs, setCDocs] = useState(() => buildDefaultDocs(initLevel));
  const [editingId, setEditingId] = useState(null);
  const [busy, setBusy] = useState(false);
  const invalidRequirements = cDocs.some((item) => !item.name.trim() || (!item.deadline && !item.no_deadline));
  const universityReference = {
    maastricht: 'https://www.maastrichtuniversity.nl/additional-subject-requirements',
    eindhoven: 'https://www.tue.nl/en/education/become-a-tue-student/admission-and-enrollment/documents-for-admission',
  }[universityKey(cUni)];

  function changeLevel(lv) {
    setCLevel(lv);
    setCDocs(buildDefaultDocs(lv, cUni, library));
  }
  function changeUniversity(value) {
    if (!editingId && universityKey(value) !== universityKey(cUni)) setCDocs(buildDefaultDocs(cLevel, value, library));
    setCUni(value);
  }

  async function refresh() {
    setLoading(true); setError("");
    try {
      const all = await adminCareersListAll(client.id);
      setLibrary(all.templates || []);
      setAssigned(all.assigned_template_ids || []);
    } catch (e) {
      setError(e.message || "Error al cargar.");
    } finally { setLoading(false); }
  }
  useEffect(() => { refresh(); }, [client?.id]);

  function setDocField(i, k, v) {
    setCDocs((arr) => arr.map((d, idx) => idx === i ? { ...d, [k]: v } : d));
  }
  function setRequirementType(i, type) {
    setCDocs((arr) => arr.map((d, idx) => idx === i ? {
      ...d, type, required: type === "document", no_deadline: false,
      ...(type === "event" ? { template_file: null, template_path: null, template_filename: null, template_mime: null } : {}),
    } : d));
  }
  function addDoc() {
    setCDocs((arr) => [...arr, newCareerRequirement("document")]);
  }
  function addEvent() {
    setCDocs((arr) => [...arr, newCareerRequirement("event")]);
  }
  function removeDoc(i) {
    setCDocs((arr) => arr.filter((_, idx) => idx !== i));
  }
  function attachTemplate(i, file) {
    if (!file) return;
    setCDocs((arr) => arr.map((d, idx) => idx === i ? {
      ...d, template_file: file, template_filename: file.name, template_mime: file.type || "application/octet-stream",
    } : d));
  }
  function clearTemplate(i) {
    setCDocs((arr) => arr.map((d, idx) => idx === i ? { ...d, template_file: null, template_path: null, template_filename: null, template_mime: null } : d));
  }
  function resetForm() {
    setEditingId(null); setCName(""); setCUni(""); setCCity("");
    setCDocs(buildDefaultDocs(cLevel));
  }
  function editTemplate(template) {
    setEditingId(template.id);
    setCName(template.name || ""); setCUni(template.university || ""); setCCity(template.city || "");
    setCDocs((template.required_docs || []).map(normalizeCareerRequirement));
    openForm();
  }
  async function create() {
    if (!cName.trim() || !cUni.trim()) return;
    if (invalidRequirements) {
      setError("Cada requerimiento necesita un nombre. Indica un deadline o marca «Sin deadline» en los documentos que no tengan fecha límite.");
      return;
    }
    setBusy(true); setError("");
    try {
      const payload = {
        id: editingId || undefined,
        name: cName, university: cUni, city: cCity,
        required_docs: cDocs.filter((d) => d.name && d.name.trim()),
      };
      await adminCareersCreate(payload);
      resetForm();
      await refresh();
    } catch (e) { setError(e.message || "Error al crear."); }
    finally { setBusy(false); }
  }
  async function assign(tplId) {
    setBusy(true); setError("");
    try {
      await adminCareersAssign(client.id, tplId);
      setAssigned((arr) => [...new Set([...arr, tplId])]);
    } catch (e) { setError(e.message || "Error al asignar."); }
    finally { setBusy(false); }
  }
  async function unassign(tplId) {
    setBusy(true); setError("");
    try {
      await adminCareersUnassign(client.id, tplId);
      setAssigned((arr) => arr.filter((x) => x !== tplId));
    } catch (e) { setError(e.message || "Error al quitar."); }
    finally { setBusy(false); }
  }
  async function deleteTpl(tplId) {
    if (!confirm("¿Eliminar esta carrera de la biblioteca? No quita las ya asignadas.")) return;
    setBusy(true);
    try {
      await adminCareersDelete(tplId);
      await refresh();
    } catch (e) { setError(e.message || "Error."); }
    finally { setBusy(false); }
  }

  function openForm() {
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    formRef.current?.querySelector("input")?.focus({ preventScroll: true });
  }

  const collator = new Intl.Collator("es", { sensitivity: "base", numeric: true });
  const byName = (a, b) => collator.compare(a.name || "", b.name || "");
  const assignedIds = new Set(assigned);
  const selectedCareers = library.filter(template => assignedIds.has(template.id)).sort(byName);
  const universities = new Map();
  for (const template of library) {
    if (assignedIds.has(template.id)) continue;
    const university = String(template.university || "").trim();
    if (!universities.has(university)) universities.set(university, []);
    universities.get(university).push(template);
  }
  const universityGroups = [...universities].sort(([a], [b]) => !a ? 1 : !b ? -1 : collator.compare(a, b));

  function careerRow(template) {
    const selected = assignedIds.has(template.id);
    return <article key={template.id} data-career-id={template.id} className="flex flex-wrap items-center gap-3 rounded-xl border px-3 py-3"
      style={selected ? { background: SOFT, borderColor: NAVY } : { background: "#FFFDF5", borderColor: "#EDECDB" }}>
      <div className="h-8 w-8 rounded-lg flex-shrink-0 grid place-items-center" aria-hidden="true"
        style={selected ? { background: NAVY, color: "#FEFBE5" } : { background: "#FFFDF5", color: "#687088" }}>
        {selected ? <CheckCircle2 className="h-4 w-4" /> : <BookOpen className="h-4 w-4" />}
      </div>
      <div className="flex-1 min-w-0 basis-40">
        <div className="text-sm font-semibold text-slate-900 break-words">{template.name}</div>
        <div className="text-xs text-slate-500 mt-1 break-words">{template.university?.trim() || "Sin universidad"}{template.city ? ` · ${template.city}` : ""} · {(template.required_docs || []).filter(r => r.type !== "event").length} documento(s) · {(template.required_docs || []).filter(r => r.type === "event").length} evento(s)</div>
      </div>
      <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
        <Btn variant="secondary" size="sm" onClick={() => editTemplate(template)} disabled={busy}><Pencil className="h-3.5 w-3.5" /> Editar</Btn>
        {selected ? <Btn variant="secondary" size="sm" onClick={() => unassign(template.id)} disabled={busy}>Quitar asignación</Btn>
          : <Btn size="sm" onClick={() => assign(template.id)} disabled={busy}>Asignar al alumno</Btn>}
        <button onClick={() => deleteTpl(template.id)} disabled={busy} className="text-slate-400 hover:text-rose-500 disabled:opacity-40" title="Eliminar de la biblioteca" aria-label={`Eliminar ${template.name} de la biblioteca`}>
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </article>;
  }

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Biblioteca de carreras" subtitle="Las asignadas al alumno aparecen primero; el resto, por universidad" icon={BookOpen}
          right={<Btn variant="secondary" size="sm" onClick={openForm}>{editingId ? "Continuar edición" : "Crear nueva carrera"}</Btn>} />
        <CardContent>
          {error && <div role="alert" className="text-sm text-rose-600 bg-rose-50 rounded-xl px-3 py-2 mb-3">{error}</div>}
          {loading ? <div className="text-sm text-slate-400 text-center py-6 flex items-center justify-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</div>
            : library.length === 0 ? <div className="text-sm text-slate-500 text-center py-6">Crea la primera carrera con el formulario de abajo.</div>
            : <div className="space-y-8">
              <section aria-labelledby="assigned-careers-title" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="assigned-careers-title" className="text-base font-semibold text-slate-900">Carreras asignadas al alumno</h2><span className="text-xs text-slate-500">{selectedCareers.length} asignada(s)</span></div>
                {selectedCareers.length ? selectedCareers.map(careerRow) : <p className="text-sm text-slate-500">Este alumno todavía no tiene carreras asignadas.</p>}
              </section>
              <section aria-labelledby="available-careers-title" className="space-y-5 border-t border-slate-100 pt-6">
                <h2 id="available-careers-title" className="text-base font-semibold text-slate-900">Otras carreras por universidad</h2>
                {universityGroups.map(([university, careers]) => <details key={university} open aria-label={university || "Sin universidad"}>
                  <summary className="cursor-pointer border-b border-slate-100 pb-2 text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
                    <h3 className="inline text-sm font-semibold">{university || "Sin universidad"}<span className="ml-2 text-xs font-normal text-slate-500">{careers.length} carrera(s)</span></h3>
                  </summary>
                  <div className="space-y-2 pt-3">{careers.sort(byName).map(careerRow)}</div>
                </details>)}
                {!universityGroups.length && <p className="text-sm text-slate-500">Todas las carreras de la biblioteca están asignadas a este alumno.</p>}
              </section>
            </div>}
        </CardContent>
      </Card>
      <div ref={formRef} className="scroll-mt-72">
      <Card>
        <CardHeader title={editingId ? "Editar carrera" : "Crear nueva carrera"} subtitle="Define documentos con o sin deadline y eventos con fecha; los cambios se sincronizan con los alumnos asignados" icon={editingId ? Pencil : Plus}
          right={editingId && <Btn variant="secondary" size="sm" onClick={resetForm}>Cancelar edición</Btn>} />
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Field label="Nombre" value={cName} onChange={setCName} placeholder="International Business" />
            <label className="block text-sm text-slate-600">Universidad
              <input value={cUni} onChange={event => changeUniversity(event.target.value)} list="career-university-options"
                placeholder="Maastricht University" className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" />
              <datalist id="career-university-options">{[...new Set(library.map(career => career.university).filter(Boolean))].sort().map(university => <option key={university} value={university} />)}</datalist>
            </label>
            <Field label="Ciudad (opcional)" value={cCity} onChange={setCCity} placeholder="Maastricht" />
          </div>
          <Divider />
          <div>
            <div className="text-xs font-semibold text-slate-600 mb-2">Nivel del programa</div>
            <div className="flex gap-2">
              <button type="button" onClick={() => changeLevel("grado")}
                className="px-4 py-2 rounded-xl border text-sm font-medium transition"
                style={cLevel === "grado" ? { background: NAVY, color: "#FEFBE5", borderColor: NAVY } : { background: "#FFFDF5", color: "#4E5979", borderColor: "#EDECDB" }}>
                Grado
              </button>
              <button type="button" onClick={() => changeLevel("maestria")}
                className="px-4 py-2 rounded-xl border text-sm font-medium transition"
                style={cLevel === "maestria" ? { background: NAVY, color: "#FEFBE5", borderColor: NAVY } : { background: "#FFFDF5", color: "#4E5979", borderColor: "#EDECDB" }}>
                Máster
              </button>
            </div>
            <div className="text-xs text-slate-500 mt-1.5">Las nuevas carreras cargan los documentos comunes y los específicos de la universidad. Puedes ajustar la lista y sus fechas.</div>
            {universityReference && <a href={universityReference} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs text-slate-600 underline">Consultar los requisitos de la universidad</a>}
          </div>
          <div className="text-xs font-semibold text-slate-600 ">Requerimientos de la carrera</div>
          <div className="space-y-2">
            {cDocs.map((d, i) => (
              <div key={i} className="rounded-xl border border-slate-100 bg-white px-3 py-2.5 space-y-2">
                <div className="grid grid-cols-1 md:grid-cols-[130px_1fr_170px_auto] gap-2 items-center">
                  <select value={d.type || "document"} onChange={(e) => setRequirementType(i, e.target.value)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm">
                    <option value="document">Documento</option>
                    <option value="event">Evento</option>
                  </select>
                  <input value={d.name} onChange={(e) => setDocField(i, "name", e.target.value)}
                    list={d.type === "event" ? undefined : "career-document-names"}
                    placeholder={d.type === "event" ? "Nombre del evento" : "Nombre del documento"}
                    className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm" />
                  <div className="space-y-1.5">
                    <input type="date" value={d.no_deadline ? "" : d.deadline || ""} onChange={(e) => setDocField(i, "deadline", e.target.value)}
                      disabled={d.no_deadline}
                      aria-label={`Deadline de ${d.name || "requerimiento"}`}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm disabled:opacity-50" />
                    {d.type !== "event" && <label className="flex items-center gap-1.5 text-sm text-slate-600">
                      <input type="checkbox" checked={!!d.no_deadline} onChange={(e) => setDocField(i, "no_deadline", e.target.checked)}
                        aria-label={`Sin deadline para ${d.name || "documento"}`} />
                      Sin deadline
                    </label>}
                  </div>
                  <button onClick={() => removeDoc(i)} title="Quitar" className="text-slate-300 hover:text-rose-500 justify-self-end">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {d.type !== "event" && <div className="flex items-center gap-3 pl-1">
                  <label className="flex items-center gap-1 text-xs text-slate-600">
                    <input type="checkbox" checked={!!d.required} onChange={(e) => setDocField(i, "required", e.target.checked)} />
                    Obligatorio
                  </label>
                  {d.template_file || d.template_path ? (
                    <span className="text-xs text-emerald-600 flex items-center gap-2">
                      📎 Plantilla: {d.template_filename || "Archivo adjunto"}
                      <button onClick={() => clearTemplate(i)} className="text-slate-400 hover:text-rose-500 underline text-[11px]">Quitar</button>
                    </span>
                  ) : (
                    <label className="cursor-pointer text-xs text-slate-500 underline">
                      Adjuntar plantilla (opcional)
                      <input type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) attachTemplate(i, f); e.target.value = ""; }} />
                    </label>
                  )}
                </div>}
                {d.instructions && <p className="text-xs text-slate-600">{d.instructions}</p>}
              </div>
            ))}
            <div className="flex flex-wrap gap-4">
              <button onClick={addDoc} className="text-xs text-slate-500 hover:text-slate-800 underline">+ Añadir documento</button>
              <button onClick={addEvent} className="text-xs text-slate-500 hover:text-slate-800 underline">+ Añadir evento</button>
            </div>
          </div>
          <datalist id="career-document-names">{documentNameSuggestions(cUni).map(name => <option key={name} value={name} />)}</datalist>
          <div className="flex justify-end">
            <Btn onClick={create} disabled={busy || !cName.trim() || !cUni.trim() || invalidRequirements}>
              {editingId ? <Pencil className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />} {editingId ? "Guardar cambios" : "Crear carrera"}
            </Btn>
          </div>
        </CardContent>
      </Card>
      </div>
      <CareerRequirementsTimeline careers={library.filter((template) => assigned.includes(template.id))} title="Timeline del alumno" />
    </div>
  );
}
