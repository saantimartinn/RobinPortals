const ADDRESS_URL = 'https://project-robin.com/portal/confirmar-direccion/';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const addressHtml = address => esc(address).replace(/\r?\n/g, '<br>');

function shell(title, body, isTest = false) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Robin</title></head>
<body style="margin:0;background:#FEFBE5;color:#2D3A64;font-family:Arial,Helvetica,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#FFFFFF;border-radius:12px;overflow:hidden">
<tr><td style="padding:28px 24px;background:#2D3A64;color:#FEFBE5"><div style="font-size:36px;font-weight:700">Robin<span style="color:#ECB450">.</span></div><h1 style="margin:18px 0 0;font-size:27px;line-height:1.3;color:#FEFBE5">${esc(title)}</h1></td></tr>
<tr><td style="padding:28px 24px;font-size:16px;line-height:1.65">${isTest ? '<p style="margin:0 0 20px;padding:12px;background:#FCF2D3;font-size:13px">PRUEBA · Dirección de ejemplo. Tus respuestas no modifican ninguna ficha real.</p>' : ''}${body}</td></tr>
<tr><td style="padding:20px 24px;background:#F6F3E0;color:#4E5979;font-size:12px;line-height:1.6">El equipo de Robin · Si necesitas ayuda, contacta con tu asesor.</td></tr></table></td></tr></table></body></html>`;
}
function button(href, label, secondary = false) {
  return `<a href="${esc(href)}" style="display:block;box-sizing:border-box;margin:12px 0 0;padding:14px 12px;border:2px solid ${secondary ? '#2D3A64' : '#ECB450'};border-radius:6px;background:${secondary ? '#FFFFFF' : '#ECB450'};color:#2D3A64;font-size:16px;font-weight:700;line-height:22px;text-decoration:none;text-align:center">${esc(label)}</a>`;
}
function addressBox(address) {
  return `<div style="margin:20px 0;padding:20px;background:#F6F3E0;border-radius:6px;overflow-wrap:anywhere"><p style="margin:0 0 8px;font-size:12px;color:#687088">DIRECCIÓN REGISTRADA</p><p style="margin:0;font-size:18px;font-weight:700;line-height:1.6">${addressHtml(address)}</p></div>`;
}
function responseUrl(token, choice) {
  return `${ADDRESS_URL}?${new URLSearchParams({ token, choice })}`;
}

function renderAddressEmail(request, token, { reminder = false } = {}) {
  const address = String(request.original_address || '').trim();
  const name = String(request.name || '').trim().split(/\s+/)[0];
  const greeting = name ? `¡Hola, ${name}!` : '¡Hola!';
  const subject = `${request.is_test ? '[PRUEBA] ' : ''}${reminder ? 'Recordatorio: confirma tu dirección' : '¿Es esta tu dirección?'} · Robin`;
  const yes = responseUrl(token, 'confirm'), no = responseUrl(token, 'edit');
  const body = `<p style="margin:0 0 16px;font-size:20px;font-weight:700">${esc(greeting)}</p>
<p style="margin:0 0 16px">${reminder ? 'Seguimos pendientes de que revises tu dirección para poder avanzar con tus trámites.' : 'Queremos comprobar que tenemos tu dirección correcta.'}</p>
${address ? addressBox(address) : '<p style="padding:20px;background:#F6F3E0;border-radius:6px">Todavía no tenemos tu dirección completa. Puedes añadirla a continuación.</p>'}
<p style="margin:0 0 24px"><strong>Confirma tu dirección para que Robin pueda seguir con los trámites.</strong></p>
${address ? button(yes, 'Sí, es mi dirección') : ''}${button(no, address ? 'No, quiero corregirla' : 'Añadir mi dirección', Boolean(address))}
<p style="margin:24px 0 0;font-size:14px;color:#687088">Si necesitas corregirla, podrás introducir tu dirección completa y guardarla en la siguiente pantalla.${reminder ? ' Dejarás de recibir recordatorios en cuanto confirmes o corrijas tu dirección.' : ''}</p>`;
  const text = `${request.is_test ? 'PRUEBA · No modifica ninguna ficha real.\n\n' : ''}${greeting}\n\n¿Es esta tu dirección?\n\n${address || 'Todavía no tenemos tu dirección completa.'}\n\nConfirma tu dirección para que Robin pueda seguir con los trámites.\n\n${address ? `Sí, es mi dirección: ${yes}\n\n` : ''}${address ? 'No, quiero corregirla' : 'Añadir mi dirección'}: ${no}\n\nEl equipo de Robin`;
  return { subject, html: shell(reminder ? 'Confirma tu dirección' : '¿Es esta tu dirección?', body, request.is_test), text: `${reminder ? 'RECORDATORIO · Seguimos pendientes de tu confirmación.\n\n' : ''}${text}${reminder ? '\n\nDejarás de recibir recordatorios en cuanto confirmes o corrijas tu dirección.' : ''}` };
}

function renderAddressPage({ request, currentAddress, token }, { choice = 'confirm', error = '', submittedAddress } = {}) {
  const complete = request.status !== 'pending';
  const edit = choice === 'edit' || !currentAddress;
  const title = edit ? 'Indícanos tu dirección' : complete ? 'Tu dirección está confirmada' : 'Confirma tu dirección';
  const hidden = `<input type="hidden" name="token" value="${esc(token)}"><input type="hidden" name="expected_address" value="${esc(currentAddress)}">`;
  let body = error ? `<p role="alert" style="padding:14px;background:#FFF0E8;border-radius:6px">${esc(error)}</p>` : '';
  if (edit) {
    body += `<p style="margin:0 0 20px">Introduce tu dirección completa para que Robin pueda seguir con los trámites.</p><form method="POST" action="${new URL(ADDRESS_URL).pathname}">${hidden}<input type="hidden" name="action" value="update"><label for="address" style="display:block;font-weight:700;margin-bottom:8px">Tu dirección completa</label><textarea id="address" name="address" rows="5" minlength="8" maxlength="500" required autocomplete="street-address" style="width:100%;box-sizing:border-box;padding:14px;border:1px solid #687088;border-radius:6px;font:16px/1.6 Arial;color:#2D3A64">${esc(submittedAddress ?? currentAddress)}</textarea><p style="margin:8px 0 20px;font-size:13px;color:#687088">Incluye calle, número, piso si corresponde, código postal, ciudad y país.</p><button type="submit" style="width:100%;box-sizing:border-box;padding:16px 12px;border:0;border-radius:6px;background:#ECB450;color:#2D3A64;font:700 16px/22px Arial;cursor:pointer">Guardar y confirmar dirección</button></form>`;
  } else if (complete) {
    body += `<p style="margin:0 0 16px">¡Gracias! Hemos guardado tu ${request.status === 'updated' ? 'dirección actualizada' : 'confirmación'}.</p>${addressBox(request.confirmed_address || currentAddress)}<p style="margin:0">Robin puede continuar con los trámites.</p>${button(responseUrl(token, 'edit'), 'Necesito corregirla', true)}`;
  } else {
    body += `<p style="margin:0 0 16px">Revisa tu dirección y confirma que es correcta.</p>${addressBox(currentAddress)}<form method="POST" action="${new URL(ADDRESS_URL).pathname}">${hidden}<input type="hidden" name="action" value="confirm"><button type="submit" style="width:100%;box-sizing:border-box;padding:16px 12px;border:0;border-radius:6px;background:#ECB450;color:#2D3A64;font:700 16px/22px Arial;cursor:pointer">Confirmar esta dirección</button></form>${button(responseUrl(token, 'edit'), 'No, quiero corregirla', true)}`;
  }
  return shell(title, body, request.is_test);
}

function renderAddressReport(campaign, requests, now = new Date()) {
  const confirmed = requests.filter(r => r.status !== 'pending');
  const pending = requests.filter(r => r.status === 'pending');
  const complete = requests.length > 0 && pending.length === 0;
  const date = now.toLocaleDateString('es-ES', { timeZone: 'Europe/Madrid', dateStyle: 'long' });
  const subject = complete ? 'Direcciones Robin · Todos han confirmado' : `Direcciones Robin · ${confirmed.length} confirmados · ${pending.length} pendientes`;
  const list = rows => `<ul style="padding-left:20px">${rows.map(r => `<li style="margin:0 0 12px"><strong>${esc(r.name)}</strong> · ${r.portal === 'robinjr' ? 'Robin Jr' : 'Portal'}<br><span style="font-size:13px;color:#687088">${esc(r.email || 'Sin correo registrado')}${r.status === 'updated' ? ' · Dirección corregida' : r.status === 'confirmed' ? ' · Dirección confirmada' : !r.invited_at ? ' · Invitación pendiente de envío' : ''}</span></li>`).join('')}</ul>`;
  const body = `<p style="margin:0 0 20px;color:#687088">${esc(date)}</p><p style="margin:0 0 24px;font-size:20px"><strong>${confirmed.length} confirmados</strong> · ${pending.length} pendientes · ${requests.length} clientes</p>${complete ? '<p style="padding:16px;background:#F6F3E0">Todos los clientes de esta campaña han confirmado o actualizado su dirección. Este es el último resumen diario.</p>' : ''}<h2 style="font-size:19px">Han confirmado o actualizado</h2>${confirmed.length ? list(confirmed) : '<p>Todavía no hay respuestas.</p>'}<h2 style="font-size:19px">Faltan por responder</h2>${pending.length ? list(pending) : '<p>Todos han respondido.</p>'}`;
  const text = `${subject}\n${date}\n\nHan confirmado o actualizado:\n${confirmed.map(r => `${r.name} · ${r.email || ''} · ${r.status === 'updated' ? 'corregida' : 'confirmada'}`).join('\n') || 'Todavía no hay respuestas.'}\n\nFaltan por responder:\n${pending.map(r => `${r.name} · ${r.email || 'Sin correo'}`).join('\n') || 'Todos han respondido.'}`;
  return { subject, html: shell('Confirmación de direcciones', body), text, complete, confirmedCount: confirmed.length, pendingCount: pending.length };
}

function errorPage(title, message) {
  return shell(title, `<p>${esc(message)}</p>`);
}
module.exports = { ADDRESS_URL, esc, renderAddressEmail, renderAddressPage, renderAddressReport, errorPage };
