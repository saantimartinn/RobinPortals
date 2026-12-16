import React,{useEffect,useState} from 'react';
import {isLeadNote} from './client-notes.mjs';

export function MeetingHistory({clientId,portal,notes=[]}){
  const [data,setData]=useState(null),[error,setError]=useState('');
  const leadNotes=notes.filter(isLeadNote).sort((a,b)=>(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0));
  useEffect(()=>{let active=true;setData(null);setError('');fetch(`/api/admin/client-history?portal=${portal}&user_id=${encodeURIComponent(clientId)}`,{credentials:'same-origin',cache:'no-store'}).then(async response=>{if(!response.ok)throw new Error();return response.json();}).then(result=>{if(active)setData(result);}).catch(()=>{if(active)setError('No se pudo cargar el historial de llamadas.');});return()=>{active=false;};},[clientId,portal]);
  return <section className="ui-card rounded-2xl border border-slate-200 bg-white p-6"><h2 className="text-lg font-semibold text-slate-800">Historial de llamadas</h2><p className="text-sm text-slate-500 mt-1">Comentarios y contactos de la etapa de lead, junto con las notas de las reuniones.</p>
    {leadNotes.length>0&&<div className="mt-5"><h3 className="text-sm font-semibold text-slate-800">Antes de ser cliente</h3><p className="text-xs text-slate-500 mt-1">Historial comercial del lead, del más reciente al más antiguo.</p>
      {leadNotes.map(note=>{const date=new Date(note.createdAt||'');const type=note.kind==='call'?'Llamada':note.kind==='message'?'Mensaje':'Comentario';return <details key={note.id} className="rounded-xl border border-slate-200 p-4 mt-3"><summary className="cursor-pointer text-sm font-semibold">{type} del lead · {Number.isNaN(date.getTime())?'Fecha no disponible':<time dateTime={date.toISOString()}>{date.toLocaleString('es-ES',{dateStyle:'medium',timeStyle:'short'})}</time>}</summary><p className="text-xs text-slate-500 mt-2">{note.authorName||'Equipo Robin'}{note.editedAt?' · Editado':''}</p><p className="whitespace-pre-wrap text-sm text-slate-700 mt-3">{note.body}</p></details>;})}
    </div>}
    {leadNotes.length>0&&(data?.meetings?.length>0||data?.historial)&&<h3 className="text-sm font-semibold text-slate-800 mt-6">Reuniones</h3>}
    {error&&<p role="alert" className="text-sm text-rose-700 mt-3">{error}</p>}
    {!data&&!error&&<p role="status" className="text-sm text-slate-500 mt-3">Cargando historial…</p>}
    {data?.meetings?.map(meeting=><details key={meeting.id} className="rounded-xl border border-slate-200 p-4 mt-3"><summary className="cursor-pointer text-sm font-semibold">{new Date(meeting.meeting_at).toLocaleDateString('es-ES')} · {meeting.title}</summary><p className="whitespace-pre-wrap text-sm text-slate-700 mt-3">{meeting.summary}</p></details>)}
    {data&&!data.meetings?.length&&(data.historial?<p className="whitespace-pre-wrap text-sm text-slate-700 mt-3">{data.historial}</p>:!leadNotes.length&&<p className="text-sm text-slate-500 mt-3">Todavía no hay notas de reuniones.</p>)}
  </section>;
}
