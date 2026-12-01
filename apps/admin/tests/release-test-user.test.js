const test = require('node:test');
const assert = require('node:assert/strict');
const { isReleaseTestUser, isTestRecord } = require('../../../packages/auth/release-test.cjs');

test('solo dos marcadores técnicos identifican una cuenta de las pruebas', () => {
  assert.equal(isReleaseTestUser({ nombre: 'TEST Robin', lead_id: '1234', email: 'cliente@example.com' }), false);
  assert.equal(isReleaseTestUser({ lead_id: 'ROBIN_RELEASE_TEST_1234', email: 'cliente@example.com' }), false);
  assert.equal(isReleaseTestUser({ lead_id: '1234', email: 'test-1234@release-test.invalid' }), false);
  assert.equal(isReleaseTestUser({ lead_id: 'ROBIN_RELEASE_TEST_1234', email: 'test-1234@release-test.invalid' }), true);
});

test('oculta solo registros con marcadores técnicos, conservando clientes reales con nombres parecidos', () => {
  for (const row of [
    { nombre: 'TEST Robin', email: 'test@cliente.example', lead_id: '1234' },
    { lead_id: 'ROBIN_RELEASE_TEST_1234', email: 'cliente@example.com' },
    { lead_id: '1234', email: 'test-1234@release-test.invalid' },
    { contract_data: { simulated: false }, payment_data: { simulated: false } },
  ]) assert.equal(isTestRecord(row), false);
  for (const row of [
    { lead_id: 'ROBIN_RELEASE_TEST_1234', email: 'test-1234@release-test.invalid' },
    { is_test: true }, { contract_data: { simulated: true, test_run: 'sample' } },
    { source_payload: { source: 'release_test' } }, { source_payload: { is_test: true } },
    { source_payload: { simulated: true } }, { payment_data: { simulated: true } },
  ]) assert.equal(isTestRecord(row), true);
});
