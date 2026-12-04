const { getSupabase } = require('./supabase');
const { getJuniorSupabase } = require('./junior-supabase');
const { getAdminSupabase } = require('./admin-supabase');
const { isApplicationAdmin, normalizeEmail } = require('./authorization');
const { isTestRecord } = require('../../../packages/auth/release-test.cjs');
const { normalizeDocumentName } = require('../../portal/lib/career-documents');
const { sendEmail } = require('./email');

const RECIPIENTS = ['maria@project-robin.com', 'manuel@project-robin.com'];
const FROM = 'Project Robin <no-reply@project-robin.com>';
const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', hourCycle: 'h23' });
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function madridParts(now) {
  return Object.fromEntries(formatter.formatToParts(now).filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
}
function isMadridFridayEight(now = new Date()) {
  const parts = madridParts(now);
  return parts.weekday === 'Fri' && parts.hour === '08';
}
function digestDate(now) {
  const p = madridParts(now);
  return `${p.year}-${p.month}-${p.day}`;
}
function needsUpload(document) {
  return document.required === true && (document.status === 'rejected' || (document.status === 'required' && !document.file_path && !document.has_file));
}

async function buildStudentMessages({ users, documents, assignments, templates, portal = 'portal', excludedLeadIds = [] }) {
  const { groupStudentDocumentsByCareer, formatDocumentDeadline } = await import('../../../packages/student-documents/document-groups.mjs');
  const templateById = new Map(templates.map(t => [t.id, t]));
  const excluded = new Set(excludedLeadIds.map(String));
  const students = [];
  for (const user of users) {
    if (isApplicationAdmin(user) || isTestRecord(user) || excluded.has(String(user.lead_id || ''))) continue;
    const userDocs = documents.filter(d => d.user_id === user.id);
    if (!userDocs.some(needsUpload)) continue;
    const careers = assignments.filter(a => a.user_id === user.id).map(a => {
      const career = templateById.get(a.career_template_id);
      if (!career) throw new Error('Assigned career template is missing');
      return career;
    });
    const grouped = groupStudentDocumentsByCareer(userDocs, careers);
    const missingGroups = [];
    const uniqueDocumentIds = new Set();
    for (const group of [...grouped.groups, { label: 'Documentación general', documents: grouped.ungrouped }]) {
      const eventNames = new Set((group.career?.required_docs || []).filter(r => r.type === 'event').map(r => normalizeDocumentName(r.name)));
      const deliveredNames = new Set(group.documents.filter(({ document }) => ['pending_review', 'validated'].includes(document.status) || (document.status !== 'rejected' && (document.file_path || document.has_file))).map(({ document }) => normalizeDocumentName(document.name)));
      const seen = new Set();
      const missing = group.documents.filter(({ document }) => {
        const key = normalizeDocumentName(document.name);
        if (!key || eventNames.has(key) || !needsUpload(document) || deliveredNames.has(key) || seen.has(key)) return false;
        seen.add(key); uniqueDocumentIds.add(document.id);
        return true;
      }).map(entry => ({ name: entry.document.name, resubmit: Boolean(entry.document.rejection_reason) || entry.document.status === 'rejected', deadline: entry.noDeadline ? null : formatDocumentDeadline(entry.deadline) }));
      if (missing.length) missingGroups.push({ label: group.label, documents: missing });
    }
    if (!missingGroups.length) continue;
    const givenName = String(user.nombre || '').trim() || 'alumno';
    const name = [user.nombre, user.apellidos].filter(Boolean).join(' ').trim() || 'Alumno sin nombre';
    const intro = `¡Hola, ${givenName}! 😊 Antes de que empiece el finde, te dejo por aquí los documentos que tenemos pendientes para que puedas aprovechar estos días y subirlos. ¡Así seguimos avanzando con tus solicitudes! 🙌`;
    const careerText = missingGroups.map(group => `*${group.label}*\n${group.documents.map(d => `• ${d.name}${d.resubmit ? ' (corregir y volver a subir)' : ''}${d.deadline ? ` [${d.deadline}]` : ''}`).join('\n')}`).join('\n\n');
    const dateNotice = missingGroups.some(g => g.documents.some(d => d.deadline)) ? 'Fechas del portal entre corchetes.\n\n' : '';
    const message = `${intro}\n\n${dateNotice}${careerText}\n\n¿Puedes dejarlos subidos antes del domingo por la noche? Así los revisamos el lunes. Prioriza las fechas indicadas. Si no puedes conseguir alguno, avísanos hoy. ¡Vamos a avanzar este finde! 💪\n\nSube los documentos aquí: https://project-robin.com/${portal === 'robinjr' ? 'robinjr' : 'portal'}/`;
    students.push({ name, portal, assignedTo: normalizeEmail(user.assigned_to), groups: missingGroups, pendingCount: uniqueDocumentIds.size, message });
  }
  return students.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

async function paged(db, table, columns) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from(table).select(columns).order('id').range(offset, offset + 999).abortSignal(AbortSignal.timeout(12000));
    if (error) throw new Error(`Could not read ${table}: ${error.code}`);
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

async function collectStudentMessages({ portalDb = getSupabase(), juniorDb = getJuniorSupabase(), crmDb = getAdminSupabase() } = {}) {
  const testLeads = await paged(crmDb, 'crm_leads', 'id,is_test,source_payload');
  const excludedLeadIds = testLeads.filter(isTestRecord).map(row => row.id);
  const load = async (db, portal) => {
    const [users, documents, assignments, templates] = await Promise.all([
      paged(db, 'users', 'id,lead_id,email,username,role,nombre,apellidos,contract_data,assigned_to'),
      paged(db, 'documents', `id,user_id,name,required,status,file_path,source,career_template_id,deadline,rejection_reason${portal === 'portal' ? ',no_deadline' : ''}`),
      paged(db, 'client_careers', 'id,user_id,career_template_id'),
      paged(db, 'career_templates', 'id,name,university,required_docs'),
    ]);
    return buildStudentMessages({ users, documents, assignments, templates, portal, excludedLeadIds });
  };
  return (await Promise.all([load(portalDb, 'portal'), load(juniorDb, 'robinjr')])).flat().sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

function renderDigest(students, { now = new Date(), demo = false, part = 1, totalParts = 1, totalStudents = students.length } = {}) {
  const date = new Intl.DateTimeFormat('es-ES', { dateStyle: 'long', timeZone: 'Europe/Madrid' }).format(now);
  const documentCount = students.reduce((n, s) => n + s.pendingCount, 0);
  const heading = `${demo ? '[PRUEBA] ' : ''}Documentos pendientes · ${totalStudents} alumnos · ${date}${totalParts > 1 ? ` · parte ${part}/${totalParts}` : ''}`;
  function html(interactive) {
    // The direct app handoff preserves emojis that the wa.me redirect can replace.
    const whatsappUrl = message => `https://api.whatsapp.com/send/?${new URLSearchParams({ text: message })}`;
    const cards = students.map((student, i) => `<tr><td class="student">
<p class="student-meta">${student.portal === 'robinjr' ? 'Robin Jr' : 'Portal del Alumno'} · ${student.pendingCount} documentos pendientes</p><h2>${escapeHtml(student.name)}</h2>
${interactive ? '' : `<div class="documents" data-document-preview>${(student.groups || []).map(group => `<h3>${escapeHtml(group.label)}</h3><ul>${group.documents.map(document => `<li>${escapeHtml(document.name)}${document.resubmit ? ' (volver a subir)' : ''}${document.deadline ? ` [${escapeHtml(document.deadline)}]` : ''}</li>`).join('')}</ul>`).join('')}</div>`}
<p class="actions">${interactive ? `<button type="button" data-copy="mensaje-${i}">Copiar mensaje</button>` : ''}<a href="${escapeHtml(whatsappUrl(student.message))}" style="display:block;padding:14px;background:#ECB450;color:#2D3A64;text-align:center;text-decoration:none"${interactive ? ' target="_blank" rel="noopener noreferrer"' : ''}>Abrir en WhatsApp</a></p>
${interactive ? `<p data-copy-status class="student-meta" aria-live="polite"></p><div id="mensaje-${i}" class="message">${escapeHtml(student.message)}</div>` : ''}
</td></tr>`).join('');
    return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(heading)}</title>
<style>.student{padding:24px 28px;border-bottom:1px solid #EDECDB;background:#FFFDF5}.student-meta{margin:0 0 6px;font-size:12px;color:#687088}.student h2{margin:0 0 18px;font-size:21px;color:#2D3A64}.documents{font-size:14px;line-height:1.5;overflow-wrap:anywhere}.documents h3{margin:16px 0 6px;font-size:15px}.documents ul{margin:0 0 16px;padding-left:20px}.documents li{margin:0 0 5px}.message{white-space:pre-wrap;overflow-wrap:anywhere;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.65;color:#2D3A64;-webkit-user-select:text;user-select:text}.actions{margin:0 0 14px}.actions a{border-radius:6px;font:700 16px Arial;line-height:20px;min-height:48px;box-sizing:border-box}.actions button{display:block;width:100%;box-sizing:border-box;border:0;border-radius:6px;padding:14px 16px;margin:0 0 10px;font:700 16px Arial;line-height:20px;cursor:pointer;background:#2D3A64;color:#FEFBE5}@media(max-width:500px){.student{padding:20px 16px}}</style></head>
<body style="margin:0;background:#FEFBE5;color:#2D3A64;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center"><table role="presentation" width="700" cellpadding="0" cellspacing="0" style="width:100%;max-width:700px;background:#FFFFFF;border-radius:14px;overflow:hidden">
<tr><td style="padding:28px;background:#2D3A64;color:#FEFBE5"><div style="font-size:38px;font-weight:700">Robin<span style="color:#ECB450">.</span></div><h1 style="margin:18px 0 10px;font-size:27px;line-height:1.25;color:#FEFBE5">Antes del finde,<br>dejamos los documentos listos.</h1><p style="margin:0;font-size:14px;color:#FEFBE5">${escapeHtml(date)}${demo ? ' · PRUEBA PARA MANUEL' : ' · Seguimiento semanal'}</p></td></tr>
<tr><td style="padding:24px 28px"><p style="margin:0 0 12px;font-size:17px"><strong>${students.length} alumnos</strong> · ${documentCount} documentos pendientes de subir</p>
${totalParts > 1 ? `<p style="margin:0 0 12px;font-size:14px;font-weight:700">Parte ${part} de ${totalParts} · ${totalStudents} alumnos en total. Dividido para que Gmail muestre todos los documentos.</p>` : ''}
<p style="margin:0;font-size:14px;line-height:1.6">${interactive ? 'Los botones están al principio de cada alumno. Pulsa «Copiar mensaje» o ábrelo preparado en WhatsApp.' : 'Revisa los documentos de cada carrera antes de pulsar «Abrir en WhatsApp». Allí puedes borrar del borrador cualquier documento que no quieras mencionar, antes de enviarlo. La introducción y el cierre están en el mensaje preparado. Copia desde ordenador: HTML adjunto.'}</p>${demo ? '<p style="margin:14px 0 0;padding:12px;background:#FCF2D3;font-size:13px;line-height:1.5">Prueba solo para Manuel · envío semanal sin activar.</p>' : ''}</td></tr>
${cards || '<tr><td style="padding:0 28px 28px"><p>No hay documentos obligatorios pendientes de subir. ¡Todo al día!</p></td></tr>'}
<tr><td style="padding:20px 28px;background:#F6F3E0;font-size:12px;line-height:1.6;color:#4E5979">Solo documentos obligatorios pendientes o que necesitan una nueva subida. No se incluyen los ya subidos o en revisión, los opcionales ni las cuentas de prueba.<br>Los documentos compartidos pueden aparecer bajo varias carreras, pero se cuentan una sola vez por alumno.</td></tr>
</table></td></tr></table>${interactive ? `<script>
document.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', async () => {
  const message = document.getElementById(button.dataset.copy).textContent;
  const status = button.closest('td').querySelector('[data-copy-status]');
  try {
    try { if (!navigator.clipboard?.writeText) throw new Error('clipboard'); await navigator.clipboard.writeText(message); }
    catch (_) { const field = document.createElement('textarea'); field.value = message; document.body.append(field); field.select(); const copied = document.execCommand('copy'); field.remove(); if (!copied) throw new Error('copy'); }
    status.textContent = 'Mensaje copiado. Ya puedes pegarlo en WhatsApp.';
  } catch (_) { const range = document.createRange(); range.selectNodeContents(document.getElementById(button.dataset.copy)); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); status.textContent = window.matchMedia('(pointer: coarse)').matches ? 'Texto seleccionado: mantén pulsado el mensaje y elige Copiar.' : 'Texto seleccionado: pulsa Ctrl+C o ⌘C para copiarlo.'; }
}));
</script>` : ''}</body></html>`;
  }
  return { subject: heading, dateKey: digestDate(now), studentCount: students.length, documentCount,
    html: html(false), copyHtml: html(true), text: `${heading}\n\n${students.map(s => `${s.name}\n${s.message}`).join('\n\n──────────\n\n')}` };
}

function renderDigestParts(students, options = {}) {
  const { maxEmailBytes = 90000, ...renderOptions } = options;
  const now = renderOptions.now || new Date();
  const chunks = [];
  let chunk = [];
  // Leave room for the part number and total in both the subject and header.
  const limit = maxEmailBytes - 1200;
  for (const student of students) {
    const candidate = [...chunk, student];
    const size = Buffer.byteLength(renderDigest(candidate, { ...renderOptions, now }).html);
    if (chunk.length && size > limit) { chunks.push(chunk); chunk = [student]; }
    else chunk = candidate;
  }
  if (chunk.length || !chunks.length) chunks.push(chunk);
  return chunks.map((items, index) => {
    const digest = renderDigest(items, { ...renderOptions, now, part: index + 1, totalParts: chunks.length, totalStudents: students.length });
    if (Buffer.byteLength(digest.html) > maxEmailBytes) throw new Error('One student exceeds the safe email size; no documents were truncated');
    return { ...digest, part: index + 1, totalParts: chunks.length };
  });
}

async function sendStudentDocumentsDigest({ now = new Date(), mailer = sendEmail, collect = collectStudentMessages } = {}) {
  const students = await collect();
  const digests = RECIPIENTS.flatMap(recipient => renderDigestParts(students.filter(student => student.assignedTo === recipient), { now })
    .map(digest => ({ ...digest, recipient })));
  const messageIds = [];
  for (const digest of digests) {
    const suffix = digest.totalParts > 1 ? `-parte-${digest.part}` : '';
    const result = await mailer({ to: [digest.recipient], from: FROM, subject: digest.subject, html: digest.html, text: digest.text,
      tag: 'student_documents_weekly_digest', idempotencyKey: `student-documents-weekly/${digest.dateKey}/${digest.recipient}${suffix}`,
      attachments: [{ filename: `mensajes-documentos-${digest.dateKey}${suffix}.html`, content: Buffer.from(digest.copyHtml, 'utf8').toString('base64') }], timeoutMs: 12000 });
    if (!result.sent) throw new Error(`student_documents_digest_send_failed:part_${digest.part}:${result.reason || 'unknown'}`);
    messageIds.push(result.id);
  }
  return { studentCount: digests.reduce((n, d) => n + d.studentCount, 0), documentCount: digests.reduce((n, d) => n + d.documentCount, 0), messageId: messageIds[0], messageIds, parts: digests.length };
}

module.exports = { RECIPIENTS, FROM, isMadridFridayEight, buildStudentMessages, collectStudentMessages, renderDigest, renderDigestParts, sendStudentDocumentsDigest };
