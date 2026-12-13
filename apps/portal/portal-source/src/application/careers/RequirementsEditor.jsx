import { useId, useEffect, useState } from 'react';
import { adminDocumentCatalogue } from '../../api.js';
import { DocumentDescriptionField } from '../../../../../../packages/student-documents/DocumentDescriptionField.jsx';
import catalogueHelpers from '../../../../../../packages/student-documents/document-catalogue.cjs';
import { Trash2 } from 'lucide-react';
import { newCareerRequirement, documentNameSuggestions } from '../documents/document-utils.js';
import { DocumentDeadlineSelect } from '../documents/DocumentDeadlineSelect.jsx';

export function RequirementsEditor({ requirements, setRequirements, university = '', careerName = '', disabled = false, label = 'Requerimientos', onValidityChange }) {
  const listId = useId();
  const [catalogue, setCatalogue] = useState([]);
  const [catalogueState, setCatalogueState] = useState('loading');
  useEffect(() => {
    let active = true;
    adminDocumentCatalogue().then(result => { if (active) { setCatalogue(result.catalogue || []); setCatalogueState('ready'); } })
      .catch(() => { if (active) setCatalogueState('error'); });
    return () => { active = false; };
  }, []);
  const invalidDescription = requirements.some(item => item.type !== 'event' && item.name.trim()
    && !catalogueHelpers.findDocumentType(catalogue, item.name, { university, careerName }) && !item.description?.trim());
  useEffect(() => { onValidityChange?.(catalogueState === 'ready' && !invalidDescription); }, [catalogueState, invalidDescription, onValidityChange]);
  function setDocField(i, k, v) {
    setRequirements((arr) => arr.map((d, idx) => idx === i ? { ...d, [k]: v } : d));
  }
  function setRequirementType(i, type) {
    setRequirements((arr) => arr.map((d, idx) => idx === i ? {
      ...d, type, required: type === "document", no_deadline: false,
      ...(type === "event" ? { template_file: null, template_path: null, template_filename: null, template_mime: null } : {}),
    } : d));
  }
  function addDoc() {
    setRequirements((arr) => [...arr, newCareerRequirement("document")]);
  }
  function addEvent() {
    setRequirements((arr) => [...arr, newCareerRequirement("event")]);
  }
  function removeDoc(i) {
    setRequirements((arr) => arr.filter((_, idx) => idx !== i));
  }
  function attachTemplate(i, file) {
    if (!file) return;
    setRequirements((arr) => arr.map((d, idx) => idx === i ? {
      ...d, template_file: file, template_filename: file.name, template_mime: file.type || "application/octet-stream",
    } : d));
  }
  function clearTemplate(i) {
    setRequirements((arr) => arr.map((d, idx) => idx === i ? { ...d, template_file: null, template_path: null, template_filename: null, template_mime: null } : d));
  }
  return <fieldset disabled={disabled || catalogueState !== 'ready'} aria-label={label} className="min-w-0">
    {catalogueState === 'loading' && <p role="status" className="text-xs text-slate-500">Cargando descripciones…</p>}
    {catalogueState === 'error' && <p role="alert" className="text-sm text-rose-700">No se pudieron cargar las descripciones. Recarga antes de guardar.</p>}
    <div className="space-y-2">
      {requirements.map((d, i) => (
        <div key={i} className="rounded-xl border border-slate-100 bg-white px-3 py-2.5 space-y-2">
          <div className="grid grid-cols-1 md:grid-cols-[130px_1fr_220px_auto] gap-2 items-center">
            <select value={d.type || "document"} onChange={(e) => setRequirementType(i, e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm">
              <option value="document">Documento</option>
              <option value="event">Evento</option>
            </select>
            <div className="min-w-0 space-y-2"><input aria-label={d.type === "event" ? "Nombre del evento" : "Nombre del documento"} value={d.name} onChange={(e) => {
              setRequirements(arr => arr.map((item, index) => index === i ? { ...item, name: e.target.value, description: '' } : item));
            }}
              list={d.type === "event" ? undefined : listId}
              placeholder={d.type === "event" ? "Nombre del evento" : "Nombre del documento"}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm" />
              {d.type !== 'event' && <DocumentDescriptionField name={d.name} catalogue={catalogue} value={d.description}
                onChange={value => setDocField(i, 'description', value)} context={{ university, careerName }} />}
            </div>
            <div className="space-y-1.5">
              {d.type === 'event' ? <input type="date" value={d.deadline || ''} onChange={(e) => setDocField(i, 'deadline', e.target.value)}
                aria-label={`Deadline de ${d.name || 'requerimiento'}`} className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm" />
                : <DocumentDeadlineSelect value={d.no_deadline ? '' : d.deadline || ''} onChange={value => setDocField(i, 'deadline', value)}
                  disabled={d.no_deadline} aria-label={`Deadline de ${d.name || 'requerimiento'}`}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm disabled:opacity-50" />}
              {d.type !== "event" && <label className="flex items-center gap-1.5 text-sm text-slate-600">
                <input type="checkbox" checked={!!d.no_deadline} onChange={(e) => setDocField(i, "no_deadline", e.target.checked)}
                  aria-label={`Sin deadline para ${d.name || "documento"}`} />
                Sin deadline
              </label>}
            </div>
            <button type="button" onClick={() => removeDoc(i)} title="Quitar" className="text-slate-300 hover:text-rose-500 justify-self-end">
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
                <button type="button" onClick={() => clearTemplate(i)} className="text-slate-400 hover:text-rose-500 underline text-[11px]">Quitar</button>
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
        <button type="button" onClick={addDoc} className="text-xs text-slate-500 hover:text-slate-800 underline">+ Añadir documento</button>
        <button type="button" onClick={addEvent} className="text-xs text-slate-500 hover:text-slate-800 underline">+ Añadir evento</button>
      </div>
    </div>
    <datalist id={listId}>{[...new Set([...documentNameSuggestions(university), ...catalogue.map(item => item.name)])].map(name => <option key={name} value={name} />)}</datalist>
  </fieldset>;
}
