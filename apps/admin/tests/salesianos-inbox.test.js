const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { buildSync, transformSync } = require('esbuild');

const importCode = code => import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const dataClient = importCode(buildSync({ entryPoints: [resolve(__dirname, '../src/services/admin-data.ts')], alias: { '@': resolve(__dirname, '../src') }, bundle: true, write: false, platform: 'node', format: 'esm' }).outputFiles[0].text);
const shared = importCode(transformSync(readFileSync(resolve(__dirname, '../src/features/admin/lead-shared.tsx'), 'utf8'), { loader: 'tsx', format: 'esm' }).code);

test('Salesianos Utrera has its own event and preserves entry dates, advisors and notes', async t => {
  const leads = ['event', 'website', 'meta'].map((source, index) => ({ id: String(index), name: `Alumno ${index}`, source_created_at: '2026-12-04T10:00:00Z',
    owner_names: index === 1 ? ['María'] : [], comment: 'Nota original', crm_stage: 'Por contactar',
    campaign_notion_urls: ['Salesianos Utrera'], source_payload: { source, campaign_name: 'Salesianos Utrera', page_url: '/contacto/', form_name: 'contacto', lang: 'es', created_via: 'website_form' } }));
  t.mock.method(globalThis, 'fetch', async () => Response.json({ leads }));
  const { adminDataClient } = await dataClient;
  const { matchesInboxView, inboxCampaignLabel, campaignOrOrigin } = await shared;
  for (const [index, contact] of (await adminDataClient.listLeads()).entries()) {
    assert.equal(contact.source, 'Eventos');
    assert.equal(contact.campaign, 'Salesianos Utrera');
    assert.equal(contact.createdAt, leads[index].source_created_at);
    assert.equal(contact.owner, leads[index].owner_names[0] || '');
    assert.equal(contact.comment, 'Nota original');
    assert.equal(inboxCampaignLabel(contact), 'Salesianos Utrera');
    assert.equal(campaignOrOrigin(contact), 'Salesianos Utrera');
    assert(matchesInboxView(contact, 'eventos', 'salesianos-utrera'));
    for (const view of ['all', 'España', 'Portugal', 'recomendador', 'reservas']) assert.equal(matchesInboxView(contact, view), false);
    for (const section of ['lisboa', 'canarias', 'valencia', 'webinar-21-11', 'webinar-19-12']) assert.equal(matchesInboxView(contact, 'eventos', section), false);
  }
});

test('the event uses an exact campaign name and takes priority over an old reservation marker', async () => {
  const { matchesInboxView } = await shared;
  const contact = Object.freeze({ source: 'Eventos', campaign: ' SALESIANOS UTRERA ', retargetingReservationAt: '2026-11-24T12:00:00Z' });
  assert(matchesInboxView(contact, 'eventos', 'salesianos-utrera'));
  assert.equal(matchesInboxView(contact, 'reservas', undefined, 'retargeting'), false);
  assert.equal(matchesInboxView({ ...contact, campaign: 'Salesianos Utrera recordatorio' }, 'eventos', 'salesianos-utrera'), false);
  assert.equal(matchesInboxView({ source: 'Página web', campaign: 'Recomendador' }, 'eventos', 'salesianos-utrera'), false);
});
