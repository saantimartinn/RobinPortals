// Admin workspace module for admin carreras new; AdminPortal composes these views.
import { useState, useEffect, useRef } from "react";
import { Check, Plus, Trash2, BookOpen, Loader2, Pencil, X } from "lucide-react";
import { SOFT, NAVY } from "../../theme.js";
import { Btn, Card, CardContent, CardHeader, Divider, Field } from "../../ui.jsx";
import { buildDefaultDocs, normalizeCareerRequirement, universityKey } from "../documents/document-utils.js";
import { UniversitySelect } from "../careers/UniversitySelect.jsx";
import { RequirementsEditor } from "../careers/RequirementsEditor.jsx";
import { CareerRequirementsTimeline } from "../careers/CareerRequirementsTimeline.jsx";
import { careerRequirementsForUniversity, groupCareersByUniversity, mergeCareerRequirements, universityName, universityOptions, universityRequirements, universityTemplate } from "../careers/universities.js";
import { adminCareersListAll, adminCareersCreate, adminCareersDelete, adminCareersAssign, adminCareersUnassign, adminCareersSetApplied, adminUniversitiesList, adminUniversitySave } from "../../api.js";

export function AdminCarrerasNew({ client }) {
  const [library, setLibrary] = useState([]);
  const [assigned, setAssigned] = useState([]); // career_template_ids asignados a este cliente
  const [applied, setApplied] = useState({});
  const [savingApplication, setSavingApplication] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const formRef = useRef(null);
  const universityRef = useRef(null);
  const [universityOpen, setUniversityOpen] = useState(false);
  const [universityTemplates, setUniversityTemplates] = useState([]);
  const [universityDraft, setUniversityDraft] = useState(null);
  const [universityStatus, setUniversityStatus] = useState('');

  // formulario crear carrera
  const [cName, setCName] = useState("");
  const [cUni, setCUni] = useState("");
  const [cCity, setCCity] = useState("");
  const initLevel = client?.application_level === "maestria" ? "maestria" : "grado";
  const [cLevel, setCLevel] = useState(initLevel);
  const [cDocs, setCDocs] = useState(() => buildDefaultDocs(initLevel));
  const [editingId, setEditingId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [validDescriptions, setValidDescriptions] = useState(false);
  const invalidRequirements = !validDescriptions || cDocs.some((item) => !item.name.trim() || (!item.deadline && !item.no_deadline));
  const universityReference = {
    maastricht: 'https://www.maastrichtuniversity.nl/additional-subject-requirements',
    eindhoven: 'https://www.tue.nl/en/education/become-a-tue-student/admission-and-enrollment/documents-for-admission',
  }[universityKey(cUni)];

  function changeLevel(lv) {
    setCLevel(lv);
    setCDocs(careerRequirementsForUniversity(lv, cUni, library, universityTemplates));
  }
  function changeUniversity(value) {
    if (value !== cUni) setCDocs(current => editingId
      ? mergeCareerRequirements(current, universityRequirements(value, library, universityTemplates))
      : careerRequirementsForUniversity(cLevel, value, library, universityTemplates));
    setCUni(value);
    setUniversityStatus('');
  }

  async function refresh() {
    setLoading(true); setError("");
    try {
      const [all, universityData] = await Promise.all([adminCareersListAll(client.id), adminUniversitiesList()]);
      setLibrary(all.templates || []);
      setAssigned(all.assigned_template_ids || []);
      setApplied(Object.fromEntries((all.assignments || []).map(item => [item.career_template_id, item.is_applied === true])));
      setUniversityTemplates(universityData.universities || []);
    } catch (e) {
      setError(e.message || "Error al cargar.");
    } finally { setLoading(false); }
  }
  useEffect(() => { refresh(); }, [client?.id]);

  function resetForm() {
    setEditingId(null); setCName(""); setCUni(""); setCCity("");
    setUniversityStatus('');
    setCDocs(buildDefaultDocs(cLevel));
  }
  function editTemplate(template) {
    setUniversityStatus('');
    setEditingId(template.id);
    setCName(template.name || ""); setCUni(universityName(template.university)); setCCity(template.city || "");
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
      setApplied(current => ({ ...current, [tplId]: false }));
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
  async function toggleApplied(tplId) {
    if (busy) return;
    setBusy(true); setSavingApplication(tplId); setError('');
    try {
      const result = await adminCareersSetApplied(client.id, tplId, !applied[tplId]);
      setApplied(current => ({ ...current, [tplId]: result.assignment.is_applied }));
    } catch (e) { setError(e.message || 'No se pudo guardar el estado de la solicitud.'); }
    finally { setBusy(false); setSavingApplication(null); }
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

  const assignedIds = new Set(assigned);
  const selectedCareers = library.filter(template => assignedIds.has(template.id));
  const selectedUniversityGroups = groupCareersByUniversity(selectedCareers);
  const universityGroups = groupCareersByUniversity(library.filter(template => !assignedIds.has(template.id)));
  const universities = universityOptions([...library, ...universityTemplates.map(template => ({ university: template.name }))], cUni);
  function openUniversityEditor() {
    setUniversityDraft({ ...universityTemplate(universityTemplates, cUni), name: cUni,
      required_docs: universityRequirements(cUni, library, universityTemplates) });
    setUniversityOpen(true);
  }
  function universitySaved(template) {
    const nextTemplates = [...universityTemplates.filter(item => item.id !== template.id), template];
    setUniversityTemplates(nextTemplates);
    if (!editingId) {
      setCUni(template.name);
      setCDocs(current => cUni !== template.name ? careerRequirementsForUniversity(cLevel, template.name, library, nextTemplates)
        : mergeCareerRequirements(current, template.required_docs));
    }
    setUniversityStatus(editingId ? 'Universidad guardada. Esta carrera conserva sus requisitos; puedes incorporar los de universidad de forma manual.'
      : 'Universidad guardada. Sus requisitos se han incorporado al borrador de esta carrera; guarda la carrera para aplicarlos.');
    setUniversityOpen(false);
  }

  function careerGroup([university, careers]) {
    return <details key={university} open aria-label={university || "Sin universidad"}>
      <summary className="cursor-pointer border-b border-slate-100 pb-2 text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">
        <h3 className="inline text-sm font-semibold">{university || "Sin universidad"}{' '}<span className="ml-2 text-xs font-normal text-slate-500">{careers.length} carrera(s)</span></h3>
      </summary>
      <div className="space-y-2 pt-3">{careers.map(careerRow)}</div>
    </details>;
  }

  function careerRow(template) {
    const selected = assignedIds.has(template.id);
    const isApplied = applied[template.id] === true;
    return <article key={template.id} data-career-id={template.id} className="flex flex-wrap items-center gap-3 rounded-xl border px-3 py-3"
      style={selected ? { background: SOFT, borderColor: NAVY } : { background: "#FFFDF5", borderColor: "#EDECDB" }}>
      {selected ? <button type="button" className="h-8 w-8 rounded-lg flex-shrink-0 grid place-items-center transition disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ background: isApplied ? '#15803D' : '#B91C1C', color: '#FFFFFF' }}
        aria-label={`Carrera aplicada: ${template.name}`} aria-pressed={isApplied} aria-busy={savingApplication === template.id}
        title={isApplied ? 'Aplicada. Marcar como no aplicada' : 'No aplicada. Marcar como aplicada'}
        disabled={busy} onClick={() => toggleApplied(template.id)}>
        {savingApplication === template.id ? <Loader2 className="h-4 w-4 animate-spin" /> : isApplied ? <Check className="h-4 w-4" /> : <X className="h-4 w-4" />}
      </button> : <div className="h-8 w-8 rounded-lg flex-shrink-0 grid place-items-center" aria-hidden="true" style={{ background: '#FFFDF5', color: '#687088' }}><BookOpen className="h-4 w-4" /></div>}
      <div className="flex-1 min-w-0 basis-40">
        <div className="text-sm font-semibold text-slate-900 break-words">{template.name}</div>
        {selected && <div className={`text-xs font-medium mt-1 ${isApplied ? 'text-green-700' : 'text-red-700'}`}>{isApplied ? 'Aplicada' : 'No aplicada'}</div>}
        <div className="text-xs text-slate-500 mt-1 break-words">{universityName(template.university) || "Sin universidad"}{template.city ? ` · ${template.city}` : ""} · {(template.required_docs || []).filter(r => r.type !== "event").length} documento(s) · {(template.required_docs || []).filter(r => r.type === "event").length} evento(s)</div>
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
        <CardHeader title="Biblioteca de carreras" subtitle="Carreras asignadas y disponibles, agrupadas por universidad" icon={BookOpen}
          right={<Btn variant="secondary" size="sm" onClick={openForm}>{editingId ? "Continuar edición" : "Crear nueva carrera"}</Btn>} />
        <CardContent>
          {error && <div role="alert" className="text-sm text-rose-600 bg-rose-50 rounded-xl px-3 py-2 mb-3">{error}</div>}
          {loading ? <div className="text-sm text-slate-400 text-center py-6 flex items-center justify-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</div>
            : library.length === 0 ? <div className="text-sm text-slate-500 text-center py-6">Crea la primera carrera con el formulario de abajo.</div>
            : <div className="space-y-8">
              <section aria-labelledby="assigned-careers-title" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="assigned-careers-title" className="text-base font-semibold text-slate-900">Carreras asignadas al alumno</h2><span className="text-xs text-slate-500">{selectedCareers.length} asignada(s)</span></div>
                {selectedCareers.length ? selectedUniversityGroups.map(careerGroup) : <p className="text-sm text-slate-500">Este alumno todavía no tiene carreras asignadas.</p>}
              </section>
              <section aria-labelledby="available-careers-title" className="space-y-5 border-t border-slate-100 pt-6">
                <h2 id="available-careers-title" className="text-base font-semibold text-slate-900">Otras carreras por universidad</h2>
                {universityGroups.map(careerGroup)}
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
            <div className="min-w-0"><UniversitySelect buttonRef={universityRef} value={cUni} options={universities} disabled={loading || busy} onChange={changeUniversity} onAdd={() => { setUniversityDraft(null); setUniversityOpen(true); }} />
              {cUni && <button type="button" className="admin-university-edit" disabled={busy || loading} onClick={openUniversityEditor}><Pencil size={14} />Editar requisitos de universidad</button>}
            </div>
            <Field label="Ciudad (opcional)" value={cCity} onChange={setCCity} placeholder="Maastricht" />
          </div>
          {universityStatus && <p role="status" className="text-xs text-emerald-700">{universityStatus}</p>}
          {editingId && cUni && <Btn type="button" variant="secondary" size="sm" disabled={busy} onClick={() => {
            setCDocs(current => mergeCareerRequirements(current, universityRequirements(cUni, library, universityTemplates)));
            setUniversityStatus('Requisitos de universidad incorporados sin eliminar los propios de esta carrera. Guarda los cambios para aplicarlos.');
          }}>Incorporar requisitos de la universidad</Btn>}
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
          <RequirementsEditor requirements={cDocs} setRequirements={setCDocs} university={cUni} careerName={cName} disabled={busy} label="Requerimientos de la carrera" onValidityChange={setValidDescriptions} />
          <div className="flex justify-end">
            <Btn onClick={create} disabled={busy || !cName.trim() || !cUni.trim() || invalidRequirements}>
              {editingId ? <Pencil className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />} {editingId ? "Guardar cambios" : "Crear carrera"}
            </Btn>
          </div>
        </CardContent>
      </Card>
      </div>
      <CareerRequirementsTimeline careers={library.filter((template) => assigned.includes(template.id))} title="Timeline del alumno" />
      {universityOpen && <UniversityDialog template={universityDraft} returnRef={universityRef} onClose={() => setUniversityOpen(false)} onSaved={universitySaved} />}
    </div>
  );
}


function UniversityDialog({ template, onSaved, onClose, returnRef }) {
  const dialogRef = useRef(null);
  const [name, setName] = useState(template?.name || '');
  const [requirements, setRequirements] = useState(() => (template?.required_docs || []).map(normalizeCareerRequirement));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [validDescriptions, setValidDescriptions] = useState(false);
  const invalid = !validDescriptions || requirements.some(item => !item.name.trim() || (!item.deadline && !item.no_deadline));
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => { dialog.close(); returnRef.current?.focus(); };
  }, [returnRef]);
  async function save(event) {
    event.preventDefault(); if (busy || invalid || !name.trim()) return;
    setBusy(true); setError('');
    try { const result = await adminUniversitySave({ id: template?.id, name, required_docs: requirements, expected_updated_at: template?.updated_at }); onSaved(result.university); }
    catch (cause) { setError(cause.data?.error === 'university_exists' ? 'Esta universidad ya está guardada. Selecciónala para editar sus requisitos.'
      : cause.data?.error === 'edit_conflict' ? 'Otro asesor ha modificado la universidad. Recarga la página antes de guardar.' : 'No se pudo guardar la universidad. Vuelve a intentarlo.'); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialogRef} className="admin-client-picker admin-transfer-dialog admin-university-dialog" aria-labelledby="add-university-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={save}>
      <div className="admin-picker-header"><h2 id="add-university-title">{template ? 'Editar requisitos de universidad' : 'Añadir universidad'}</h2><button type="button" aria-label="Cerrar universidad" disabled={busy} onClick={onClose}><X size={20} /></button></div>
      <p className="admin-picker-hint">Añade los documentos y eventos propios de esta universidad. Se cargarán en las nuevas carreras; las carreras ya creadas conservarán sus requisitos.</p>
      <label className="admin-transfer-field">Nombre de la universidad<input autoFocus required maxLength={180} readOnly={!!template} disabled={busy} value={name} onChange={(event) => setName(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" /></label>
      <h3 className="text-sm font-semibold">Requisitos propios de la universidad</h3>
      <RequirementsEditor requirements={requirements} setRequirements={setRequirements} university={name} disabled={busy} label="Requisitos propios de la universidad" onValidityChange={setValidDescriptions} />
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="admin-note-actions"><Btn type="button" variant="secondary" disabled={busy} onClick={onClose}>Cancelar</Btn><Btn type="submit" disabled={busy || invalid || !name.trim()}>{busy ? 'Guardando…' : 'Guardar universidad'}</Btn></div>
    </form>
  </dialog>;
}
