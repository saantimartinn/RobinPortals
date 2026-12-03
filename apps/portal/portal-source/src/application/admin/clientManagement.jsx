// Admin workspace module for client management; AdminPortal composes these views.
import { useEffect, useMemo, useRef, useState } from "react";
import { Search, Users, Plus, ChevronRight, Loader2, Folder, FolderPlus, Pencil, Trash2 } from "lucide-react";
import { Badge, Btn, Card, CardContent, CardHeader } from "../../ui.jsx";
import { ClientAvatar } from "./ClientAvatar.jsx";
import { useDebounced } from "./useDebounced.js";
import { api } from "../../api/core.js";
import { adminAssignClient, adminListAdvisors } from "../../api/admin-clients.js";
import { APP_STEPS } from "../../application-steps.js";
import arrivalPack from '../../../../shared/arrival-pack.cjs';
import { clientsInFolder, folderPath } from "../../../../../../packages/client-folders/model.mjs";
import "../../../../../../packages/client-folders/folders.css";

const PHASE_COLORS = [
  ["#e5f0ff", "#254e87"], ["#f0e9fc", "#6743a0"], ["#fff1d8", "#865610"],
  ["#fce9ed", "#9a3c55"], ["#e0f3ef", "#286a60"], ["#fff0e3", "#94551f"],
  ["#e8ebfa", "#465396"], ["#e7f4e8", "#397441"], ["#ddf3e6", "#22633f"],
];
const ARRIVAL_PHASE = { key: 'arrival', label: 'Pack Llegada' };
function clientPhase(client) {
  return arrivalPack.isArrivalClient(client) ? ARRIVAL_PHASE
    : APP_STEPS.find((step) => step.key === Number(client.application_phase || 1)) || APP_STEPS[0];
}
function phaseColors(phase) {
  return phase.key === 'arrival' ? ['#edf0f5', '#536079'] : PHASE_COLORS[phase.key - 1];
}
function ClientPhaseBadge({ client }) {
  if (arrivalPack.isArrivalClient(client)) return <div className="admin-client-phase-label">{client.requires_onboarding && <Badge tone="amber">Registro pendiente</Badge>}<Badge tone="navy">Pack Llegada</Badge></div>;
  const phase = clientPhase(client);
  const [background, color] = phaseColors(phase);
  return <div className="admin-client-phase-label">
    {client.requires_onboarding && <Badge tone="amber">Registro pendiente</Badge>}
    <span className="admin-phase-chip" style={{ background, color, borderColor: `${color}30` }}>Fase {phase.key} · {phase.label}</span>
  </div>;
}

function FolderedClients({ clients, totalCount, onSelect }) {
  const [data, setData] = useState({ folders: [], items: [] });
  const [selectedId, setSelectedId] = useState(() => sessionStorage.getItem('robin_client_folder_open'));
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(null);
  useEffect(() => { let active = true; api.get('/api/admin/client-folders').then((result) => { if (active) setData(result); }).catch((cause) => { if (active) setError(cause.message); }); return () => { active = false; }; }, []);
  function open(id) { setSelectedId(id); if (id) sessionStorage.setItem('robin_client_folder_open', id); else sessionStorage.removeItem('robin_client_folder_open'); }
  async function change(payload) {
    setBusy(true); setError('');
    try { await api.post('/api/admin/client-folders', payload); const result = await api.get('/api/admin/client-folders'); setData(result); }
    catch (cause) { setError(cause.message || 'No se pudo guardar la carpeta'); }
    finally { setBusy(false); }
  }
  function drop(event, id) {
    event.preventDefault(); setDragOver(null);
    try { const payload = JSON.parse(event.dataTransfer.getData('application/x-robin-client')); if (payload.source === 'alumno' && clients.some((client) => client.id === payload.id)) void change({ action: 'moveClient', source: 'alumno', clientId: payload.id, folderId: id }); } catch (_) { return; }
  }
  function dropProps(id) { return { 'data-drop-active': dragOver === (id || 'root') ? 'true' : undefined, onDragOver: (event) => { if (event.dataTransfer.types.includes('application/x-robin-client')) { event.preventDefault(); setDragOver(id || 'root'); } }, onDragLeave: () => setDragOver(null), onDrop: (event) => drop(event, id) }; }
  const folders = data.folders || [];
  const items = data.items || [];
  const children = folders.filter((folder) => folder.parent_id === selectedId).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const visible = clientsInFolder(clients, items, 'alumno', selectedId);
  const groups = [...APP_STEPS, ARRIVAL_PHASE].map((phase) => ({
    ...phase, clients: visible.filter((client) => clientPhase(client).key === phase.key),
  })).filter((group) => group.clients.length);
  return <div className="client-folder-browser">
    <div className="client-folder-bar"><nav aria-label="Ruta de carpetas"><button type="button" {...dropProps(null)} onClick={() => open(null)}>Todos los clientes</button>{folderPath(folders, selectedId).map((folder) => <span key={folder.id}><ChevronRight /><button type="button" {...dropProps(folder.id)} onClick={() => open(folder.id)}>{folder.name}</button></span>)}</nav><form onSubmit={(event) => { event.preventDefault(); if (name.trim()) void change({ action: 'create', name: name.trim(), parentId: selectedId }).then(() => setName('')); }}><input aria-label="Nombre de nueva carpeta" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} placeholder="Nueva carpeta" /><button type="submit" disabled={busy || !name.trim()}><FolderPlus />Crear carpeta</button></form></div>
    {error && <p role="alert" className="client-folder-error">{error}</p>}
    <div className="client-folder-tiles">{children.map((folder) => <div className="client-folder-tile" key={folder.id} {...dropProps(folder.id)}><button type="button" className="client-folder-open" onClick={() => open(folder.id)}><Folder /><span>{folder.name}</span><small>{items.filter((item) => item.folder_id === folder.id).length} clientes</small></button><button type="button" title="Renombrar" aria-label={`Renombrar ${folder.name}`} onClick={() => { const value = window.prompt('Nombre de la carpeta', folder.name); if (value?.trim()) void change({ action: 'rename', folderId: folder.id, name: value.trim() }); }}><Pencil /></button><button type="button" title="Eliminar carpeta vacía" aria-label={`Eliminar ${folder.name}`} onClick={() => { if (window.confirm(`¿Eliminar la carpeta vacía «${folder.name}»?`)) void change({ action: 'delete', folderId: folder.id }); }}><Trash2 /></button></div>)}</div>
    <div className="admin-client-phase-groups">{groups.map((group) => {
      const [background, color] = phaseColors(group);
      return <section className="admin-client-phase-group" key={group.key} aria-labelledby={`client-phase-${group.key}`} style={{ '--phase-background': background, '--phase-color': color }}>
        <header className="admin-client-phase-group-header"><h3 id={`client-phase-${group.key}`}>{group.key !== 'arrival' && <span>Fase {group.key}</span>}{' '}{group.label}</h3><span>{group.clients.length} {group.clients.length === 1 ? 'alumno' : 'alumnos'}</span></header>
        <div className="client-folder-client-grid">{group.clients.map((c) => (
          <div className="client-folder-client" key={c.id} draggable onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('application/x-robin-client', JSON.stringify({ source: 'alumno', id: c.id })); }}>
            <button onClick={() => onSelect(c)} className="admin-client-row w-full rounded-xl border border-slate-100 bg-white px-4 py-3 hover:border-slate-300 hover:bg-slate-50 transition text-left">
              <ClientAvatar nombre={c.nombre} apellidos={c.apellidos} size="lg" />
              <div className="admin-client-row-identity">
                <div className="admin-client-row-name text-sm font-semibold text-slate-900">{c.nombre} {c.apellidos}</div>
                <div className="admin-client-row-meta text-xs text-slate-400">{c.email && `${c.email} · `}ID: {c.lead_id || c.id}</div>
              </div>
              {c.shared_by && <span className="admin-client-row-shared text-xs rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-amber-800">Compartido por {c.shared_by}</span>}
              <ClientPhaseBadge client={c} />
              <ChevronRight className="admin-client-row-arrow h-4 w-4 text-slate-300" />
            </button>
          </div>
        ))}</div>
      </section>;
    })}</div>

    {!children.length && !visible.length && <p className="client-folder-empty">{totalCount === 0 ? 'Aún no tienes clientes asignados.' : 'No hay clientes en esta carpeta o búsqueda.'}</p>}
  </div>;
}

export function AdminClientesList({ clients, totalCount, searchQ, onSearch, onSelect, loading, loadError, onOpenAssign }) {
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Tus clientes" subtitle={`${totalCount} cliente(s) asignado(s) · Organizados por fase`} icon={Users}
          right={
            <div className="flex items-center gap-2">
              <Badge tone="navy">{clients.length} mostrando</Badge>
              <Btn size="sm" variant="secondary" onClick={onOpenAssign}>
                <Plus className="h-3.5 w-3.5" /> Asignar cliente
              </Btn>
            </div>
          }
        />
        <CardContent>
          <div className="relative mb-4">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQ}
              onChange={(e) => onSearch(e.target.value)}
              placeholder="Buscar por nombre, email, username o Lead ID…"
              aria-label="Buscar en mis clientes"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-4 py-2.5 text-sm outline-none focus:ring-2 focus:bg-white transition"
            />
          </div>

          {loading ? (
            <div className="text-sm text-slate-400 text-center py-10 flex items-center justify-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" /> Cargando tus clientes…
            </div>
          ) : loadError ? (
            <div className="text-sm text-rose-600 bg-rose-50 rounded-xl px-3 py-3 text-center">{loadError}</div>
          ) : <FolderedClients clients={clients} totalCount={totalCount} onSelect={onSelect} />}
        </CardContent>
      </Card>
    </div>
  );
}

export function AssignClientModal({ canReassign = false, adminEmail, list, loading, error, busyId, onAssign, onClose }) {
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 200);
  const visibles = useMemo(() => {
    const s = (dq || "").trim().toLowerCase();
    if (!s) return list;
    return list.filter((c) => `${c.nombre || ""} ${c.apellidos || ""} ${c.email || ""} ${c.username || ""} ${c.lead_id || ""} ${c.assigned_to || ""}`.toLowerCase().includes(s));
  }, [list, dq]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4" style={{ background: "rgba(15,23,42,0.5)" }}>
      <div className="w-full max-w-2xl bg-white rounded-2xl border border-slate-100 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div>
            <div className="text-base font-bold text-slate-900" style={{ fontFamily: "var(--robin-font-display)" }}>Asignar cliente</div>
            <div className="text-xs text-slate-500">Selecciona un cliente para asignártelo (assigned_to = {adminEmail})</div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 text-2xl leading-none">×</button>
        </div>
        <div className="p-6">
          <div className="relative mb-4">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar por nombre, email, username, Lead ID o asignado…"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-4 py-2.5 text-sm outline-none focus:ring-2 focus:bg-white transition" />
          </div>
          {error && (
            <div className="text-sm text-rose-600 bg-rose-50 rounded-xl px-3 py-2 mb-3">{error}</div>
          )}
          <div className="max-h-[60vh] overflow-auto space-y-2">
            {loading ? (
              <div className="text-sm text-slate-400 text-center py-10 flex items-center justify-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" /> Cargando…
              </div>
            ) : visibles.length === 0 ? (
              <div className="text-sm text-slate-400 text-center py-10">Sin resultados.</div>
            ) : visibles.map((c) => {
              const mine = (c.assigned_to || "").toLowerCase() === (adminEmail || "").toLowerCase();
              const other = !!c.assigned_to && !mine;
              return (
                <div key={c.id} className="flex items-center gap-3 rounded-xl border border-slate-100 bg-white px-3 py-2.5">
                  <ClientAvatar nombre={c.nombre} apellidos={c.apellidos} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-slate-900 truncate">
                      {c.nombre || "—"} {c.apellidos || ""}
                    </div>
                    <div className="text-xs text-slate-400 truncate">
                      {c.email || c.username} · {c.lead_id}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate mt-0.5">
                      {c.assigned_to ? `Asignado a: ${c.assigned_to}` : "Sin asignar"}
                    </div>
                  </div>
                  {mine ? (
                    <Badge tone="green">Tuyo</Badge>
                  ) : (
                    <Btn size="sm" variant={other ? "secondary" : "primary"}
                      onClick={() => onAssign(c.id)} disabled={busyId === c.id || (other && !canReassign)}>
                      {busyId === c.id ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> …</> : (other ? canReassign ? "Reasignar a mí" : "Solo consulta" : "Asignar")}
                    </Btn>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export function TransferClientModal({ client, onTransferred, onClose }) {
  const dialogRef = useRef(null);
  const [advisors, setAdvisors] = useState([]);
  const [assignedTo, setAssignedTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const name = [client.nombre, client.apellidos].filter(Boolean).join(' ') || client.email || 'Alumno';
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;
    dialog.showModal();
    let active = true;
    adminListAdvisors().then((result) => {
      if (active) setAdvisors((result.advisors || []).filter((advisor) => advisor.email !== client.assigned_to?.toLowerCase()));
    }).catch(() => { if (active) setError('No se pudo cargar la lista de asesores.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; dialog.close(); previousFocus?.focus(); };
  }, [client.id]);
  async function transfer(event) {
    event.preventDefault();
    if (!assignedTo || busy) return;
    setBusy(true); setError('');
    try {
      const result = await adminAssignClient(client.id, assignedTo);
      onTransferred(result, advisors.find((advisor) => advisor.email === assignedTo));
    } catch (cause) {
      const code = cause.data?.error;
      setError(code === 'assignment_conflict' ? 'La asignación ha cambiado. Recarga el expediente antes de continuar.'
        : code === 'only_pro_can_reassign' ? 'Solo puedes transferir alumnos que tengas asignados.'
        : code === 'invalid_advisor' ? 'Este asesor ya no está disponible. Recarga el expediente.' : 'No se pudo cambiar el asesor. Vuelve a intentarlo.');
    } finally { setBusy(false); }
  }
  return <dialog ref={dialogRef} className="admin-client-picker admin-transfer-dialog" aria-labelledby="transfer-client-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={transfer}>
      <div className="admin-picker-header"><h2 id="transfer-client-title">Cambiar asesor</h2><button type="button" aria-label="Cerrar cambio de asesor" disabled={busy} onClick={onClose}>×</button></div>
      <p className="admin-picker-hint">Transfiere el expediente de <strong>{name}</strong> a otro asesor. Se conservarán sus documentos, progreso y comentarios internos.</p>
      <label className="admin-transfer-field">Nuevo asesor
        <select autoFocus required value={assignedTo} disabled={loading || busy} onChange={(event) => setAssignedTo(event.target.value)}>
          <option value="">{loading ? 'Cargando asesores…' : 'Selecciona un asesor'}</option>
          {advisors.map((advisor) => <option key={advisor.id} value={advisor.email}>{advisor.name} · {advisor.email}</option>)}
        </select>
      </label>
      {!loading && !error && !advisors.length && <p className="admin-picker-hint">No hay otros asesores disponibles para este portal.</p>}
      {error && <p role="alert" className="admin-profile-status is-error">{error}</p>}
      <div className="admin-note-actions"><Btn type="button" variant="secondary" disabled={busy} onClick={onClose}>Cancelar</Btn><Btn type="submit" disabled={loading || busy || !assignedTo}>{busy ? 'Transfiriendo…' : 'Transferir alumno'}</Btn></div>
    </form>
  </dialog>;
}
