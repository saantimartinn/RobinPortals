const test = require('node:test');
const assert = require('node:assert/strict');
const { readWebinarControls } = require('../lib/webinar-email-log');

test('manual webinar controls normalize emails and a duplicate blank row cannot erase an opt-out', async () => {
  const controls = await readWebinarControls('fake', async () => ({ ok: true, json: async () => ({ valueRanges: [
    { values: [['USER@example.org'], [' user@example.org '], ['pause@example.org'], ['user@example.org']] },
    { values: [[], ['BAJA'], ['pausa'], []] },
  ] }) }));
  assert.deepEqual([...controls], [['user@example.org', 'BAJA'], ['pause@example.org', 'PAUSA']]);
  await assert.rejects(readWebinarControls('fake', async () => ({ ok: false, status: 403 })), /webinar_sheet_controls_403/);
});
