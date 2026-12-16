import { useEffect, useRef, useState } from 'react';
import { Loader2, MessageSquare, Plus, X } from 'lucide-react';
import { Btn } from '../../ui.jsx';
import { adminClientNoteSave } from '../../api/admin-operations.js';
import { isLeadNote } from '../../../../../../packages/admin-collaboration/client-notes.mjs';

function CommentDate({ value }) {
  const date = new Date(value || '');
  return Number.isNaN(date.getTime()) ? <span>Fecha no disponible</span>
    : <time dateTime={date.toISOString()}>{date.toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' })}</time>;
}

function Comment({ note, onSave, busy }) {
  const [text, setText] = useState(note.body || '');
  const [editing, setEditing] = useState(false);
  useEffect(() => { setText(note.body || ''); setEditing(false); }, [note.id, note.body]);
  return <article className="admin-comment">
    <header><strong>{note.authorName || 'Equipo Robin'}</strong><CommentDate value={note.createdAt} />{note.editedAt && <span>Editado</span>}</header>
    {editing ? <>
      <textarea aria-label="Editar comentario interno" maxLength={10000} value={text} disabled={busy} onChange={(event) => setText(event.target.value)} />
      <div className="admin-note-actions"><Btn size="sm" variant="secondary" disabled={busy} onClick={() => { setText(note.body || ''); setEditing(false); }}>Cancelar</Btn><Btn size="sm" disabled={busy || !text.trim()} onClick={async () => { if (await onSave({ operation: 'edit', note_id: note.id, text })) setEditing(false); }}>Guardar comentario</Btn></div>
    </> : <>
      <p>{note.body}</p>
      <button type="button" className="admin-comment-edit" disabled={busy} onClick={() => setEditing(true)}>Editar comentario</button>
    </>}
  </article>;
}

export function ClientComments({ client, onRefresh }) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState(client.crm_notes || []);
  const [version, setVersion] = useState(client.crm_notes_updated_at || null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const dialogRef = useRef(null);
  const triggerRef = useRef(null);
  const sortedNotes = notes.filter(note => !isLeadNote(note)).sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  const latest = sortedNotes[0];
  const name = [client.nombre, client.apellidos].filter(Boolean).join(' ') || client.email || 'Alumno';
  useEffect(() => { setNotes(client.crm_notes || []); setVersion(client.crm_notes_updated_at || null); }, [client.crm_notes_updated_at]);
  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => { dialog.close(); triggerRef.current?.focus(); };
  }, [open]);

  async function save(data) {
    setBusy(true); setStatus(null);
    try {
      const result = await adminClientNoteSave(client.id, data, version);
      setNotes(result.crm_notes); setVersion(result.crm_notes_updated_at);
      await onRefresh?.();
      setStatus({ type: 'success', text: 'Comentario guardado.' });
      return true;
    } catch (error) {
      setStatus({ type: 'error', text: error.data?.error === 'edit_conflict'
        ? 'Otro asesor ha actualizado los comentarios. Cierra y vuelve a abrir el historial antes de guardar.'
        : 'No se pudo guardar el comentario. Vuelve a intentarlo.' });
      if (error.data?.error === 'edit_conflict') await onRefresh?.();
      return false;
    } finally { setBusy(false); }
  }

  return <>
    <button ref={triggerRef} type="button" className="admin-comments-trigger" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <MessageSquare size={16} /><span><strong>Último comentario</strong><span>{latest ? `Por ${latest.authorName || 'Equipo Robin'}` : 'Sin comentarios'}</span></span>
    </button>
    {open && <dialog ref={dialogRef} className="admin-client-picker admin-comments-dialog" aria-labelledby="client-comments-title" aria-describedby="client-comments-privacy" onCancel={(event) => { event.preventDefault(); if (!busy) setOpen(false); }}>
      <div className="admin-picker-header"><div><h2 id="client-comments-title">Historial de comentarios</h2><p>{name}</p></div><button type="button" aria-label="Cerrar comentarios" disabled={busy} onClick={() => setOpen(false)}><X size={20} /></button></div>
      <p id="client-comments-privacy" className="admin-comments-privacy">Solo visible para asesores con acceso al expediente. El alumno no puede ver estos comentarios.</p>
      <ol className="admin-comments-history" aria-label="Comentarios del alumno, del más reciente al más antiguo">
        {sortedNotes.length ? sortedNotes.map((note) => <li key={note.id}><Comment note={note} busy={busy} onSave={save} /></li>) : <li className="admin-comments-empty">Todavía no hay comentarios. Añade el primero para el equipo.</li>}
      </ol>
      <form className="admin-comment-compose" onSubmit={async (event) => { event.preventDefault(); if (!busy && text.trim() && await save({ operation: 'add', text })) setText(''); }}>
        <label htmlFor={`new-note-${client.id}`}>Nuevo comentario interno</label>
        <textarea id={`new-note-${client.id}`} maxLength={10000} value={text} disabled={busy} onChange={(event) => setText(event.target.value)} placeholder="Añade información para los demás asesores…" />
        <div className="admin-comment-footer"><p role={status?.type === 'error' ? 'alert' : 'status'} className={`admin-profile-status ${status ? `is-${status.type}` : ''}`}>{status?.text}</p><Btn type="submit" size="sm" disabled={busy || !text.trim()}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}Publicar comentario</Btn></div>
      </form>
    </dialog>}
  </>;
}
