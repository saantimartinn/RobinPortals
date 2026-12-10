const { confirmationState, respondToAddress } = require('../../lib/address-confirmation');
const { renderAddressPage, errorPage, ADDRESS_URL } = require('../../lib/address-confirmation-content');
const { verifyOrigin } = require('../../lib/http');

const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow', 'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" };
const page = (html, statusCode = 200) => ({ statusCode, headers, body: html });

exports.handler = async event => {
  if (!['GET', 'POST'].includes(event.httpMethod)) return page(errorPage('Método no permitido', 'Utiliza el enlace de tu correo.'), 405);
  let input = {};
  if (event.httpMethod === 'POST') {
    if (!verifyOrigin(event)) return page(errorPage('No se pudo guardar', 'Vuelve a abrir el enlace desde tu correo.'), 403);
    const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body || '';
    if (Buffer.byteLength(raw) > 8192) return page(errorPage('Dirección demasiado larga', 'Introduce una dirección de hasta 500 caracteres.'), 413);
    input = Object.fromEntries(new URLSearchParams(raw));
  }
  const token = String(input.token || event.queryStringParameters?.token || '');
  if (!token || token.length > 2048) return page(errorPage('Enlace no válido', 'Abre el enlace que recibiste por correo o contacta con tu asesor.'), 400);
  try {
    const state = await confirmationState(token);
    if (!state.request.is_test && process.env.CONTEXT !== 'production') return page(errorPage('Servicio no disponible', 'Abre el enlace de tu correo en el portal de Robin.'), 503);
    // GET is read-only: mail scanners must never confirm a customer's address.
    if (event.httpMethod === 'GET') return page(renderAddressPage(state, { choice: event.queryStringParameters?.choice }));
    await respondToAddress(token, input);
    return { statusCode: 303, headers: { ...headers, location: `${ADDRESS_URL}?${new URLSearchParams({ token })}` }, body: '' };
  } catch (error) {
    if (['address_changed', 'invalid_address', 'invalid_action'].includes(error.message)) {
      try {
        const state = await confirmationState(token);
        return page(renderAddressPage(state, { choice: input.action === 'update' ? 'edit' : 'confirm', submittedAddress: input.address,
          error: error.message === 'address_changed' ? 'La dirección cambió mientras la revisabas. Comprueba los datos y vuelve a confirmarlos.' : 'Introduce tu dirección completa: calle, número, código postal, ciudad y país.' }), error.message === 'address_changed' ? 409 : 400);
      } catch (_) {}
    }
    if (['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name) || error.message === 'invalid_confirmation_link') {
      return page(errorPage('Enlace no válido o caducado', 'Abre el enlace de tu correo o contacta con tu asesor para recibir uno nuevo.'), 400);
    }
    console.error('[address_confirmation.response] unavailable');
    return page(errorPage('No se pudo guardar la respuesta', 'Vuelve a intentarlo en unos minutos o contacta con tu asesor.'), 503);
  }
};
