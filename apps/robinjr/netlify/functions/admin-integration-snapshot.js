const { isTestRecord } = require('../../../../packages/auth/release-test.cjs');
/**
 * GET /api/admin/integration-snapshot
 * Read model compacto para el gestor Robin: clientes y pagos existentes.
 */
const { getSupabase } = require('../../lib/supabase');
const { readSessionFromEvent } = require('../../lib/auth');
const { getSessionUser } = require('../../lib/session-user');
const { isApplicationAdmin, normalizeEmail } = require('../../lib/authorization');
const { json, methodNotAllowed, serverError } = require('../../lib/http');
const revolut = require('../../lib/revolut');
const paymentProvider = require('../../lib/payment-provider');
const holded = require('../../lib/holded');

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return methodNotAllowed(['GET']);
  const session = readSessionFromEvent(event);
  if (!session) return json({ error: 'unauthorized' }, { statusCode: 401 });
  try {
    const sb = getSupabase();
    const { data: admin, error: adminError } = await getSessionUser(sb, session, 'id, email, username, role, nombre, apellidos');
    if (adminError || !admin) return json({ error: 'unauthorized' }, { statusCode: 401 });
    if (!isApplicationAdmin(admin)) return json({ error: 'forbidden' }, { statusCode: 403 });

    const { data: clients, error: clientsError } = await sb
      .from('users')
      .select('id, lead_id, username, email, role, contract_data, requires_onboarding, dni_completed, profile_completed, nombre, apellidos, tipo, origin, assigned_to, application_phase, pago_completed, created_at, updated_at')
      .order('created_at', { ascending: false });
    if (clientsError) throw clientsError;
    const clientRows = (clients || []).filter((row) => !isApplicationAdmin(row) && !isTestRecord(row));
    const clientIds = clientRows.map((row) => row.id);
    let payments = [];
    if (clientIds.length) {
      const { data, error } = await sb
        .from('payments')
        .select('id, user_id, installment, amount, currency, status, unlocked_at, paid_at, invoice_number, concept, due_date, payment_data, created_at')
        .in('user_id', clientIds)
        .order('created_at', { ascending: false });
      if (error) throw error;
      payments = (data || []).filter(payment => !isTestRecord(payment));
    }
    return json({
      admin: { id: admin.id, email: normalizeEmail(admin), username: admin.username, nombre: admin.nombre, apellidos: admin.apellidos },
      clients: clientRows,
      payments,
      connections: {
        payment_provider: paymentProvider.name(),
        revolut: revolut.isConfigured(),
        holded: holded.isConfigured(),
        email: Boolean(process.env.RESEND_API_KEY),
      },
    });
  } catch (error) {
    return serverError(error, 'admin.integration_snapshot');
  }
};
