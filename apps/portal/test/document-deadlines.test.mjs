import test from 'node:test';
import assert from 'node:assert/strict';
import { documentDeadlineOptions } from '../portal-source/src/application/documents/document-deadlines.js';

test('ofrece los seis días 15 de noviembre a abril, cruzando el año natural', () => {
  const expected = ['2026-11-15', '2026-12-15', '2027-01-15', '2027-02-15', '2027-03-15', '2027-04-15'];
  for (const date of [new Date(2026, 10, 1), new Date(2026, 11, 4), new Date(2027, 0, 15), new Date(2027, 3, 30)]) {
    const options = documentDeadlineOptions(date);
    assert.deepEqual(options.map(option => option.value), expected);
    assert.equal(options[0].label, '15 de noviembre de 2026');
    assert.equal(options[5].label, '15 de abril de 2027');
  }
});

test('al terminar abril ofrece el siguiente ciclo, sin añadir días fuera del día 15', () => {
  const options = documentDeadlineOptions(new Date(2027, 4, 1));
  assert.equal(options.length, 6);
  assert.equal(options[0].value, '2027-11-15');
  assert.equal(options[5].value, '2028-04-15');
  assert.ok(options.every(option => option.value.endsWith('-15')));
});
