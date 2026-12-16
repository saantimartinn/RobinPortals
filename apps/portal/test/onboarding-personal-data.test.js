const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

const user = { id: 'existing-student', nombre: 'Student', tipo: 'general', requires_onboarding: true,
  dni_completed: false, contract_signed: false, pago_completed: true, profile_completed: false,
  contract_data: { onboarding_mode: 'personal_and_academic' } };

test('existing students complete personal details and the academic form without a contract, payment or origin step', async () => {
  const { onboardingOrder, nextOnboardingStep, hasCompletedOnboarding } = await import('../../../packages/onboarding/flow.mjs');
  assert.deepEqual(onboardingOrder(user), ['dni', 'profile']);
  assert.deepEqual(onboardingOrder({ ...user, contract_data: null, onboarding_mode: 'personal_and_academic' }), ['dni', 'profile']);
  assert.equal(nextOnboardingStep(user), 'dni');
  assert.equal(nextOnboardingStep({ ...user, dni_completed: true }), 'profile');
  assert.equal(hasCompletedOnboarding({ ...user, dni_completed: true }), false);
  assert.equal(hasCompletedOnboarding({ ...user, dni_completed: true, profile_completed: true }), true);
  assert.equal(user.contract_signed, false);
  assert.deepEqual(onboardingOrder({ ...user, contract_data: null }), ['origin', 'dni', 'contract', 'payment', 'profile']);
});

async function saveDetails(actualUser, input) {
  const patches = [];
  const sb = { from() { return {
    select() { return this; }, eq() { return this; },
    single: async () => ({ data: actualUser, error: null }),
    update(patch) { patches.push(patch); return this; },
    then(resolve) { return Promise.resolve({ error: null }).then(resolve); },
  }; } };
  const filename = require.resolve('../netlify/functions/onboarding-dni-save');
  const original = Module._load;
  const mocks = {
    '../../lib/supabase': { getSupabase: () => sb },
    '../../lib/auth': { readSessionFromEvent: () => ({ uid: user.id }) },
    '../../lib/sandbox-mode': { isIsolatedSandbox: () => true },
  };
  Module._load = function (request, parent, isMain) {
    return parent?.filename === filename && mocks[request] ? mocks[request] : original.call(this, request, parent, isMain);
  };
  delete require.cache[filename];
  try {
    const response = await require(filename).handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify(input) });
    return { response, patches };
  } finally { Module._load = original; delete require.cache[filename]; }
}

const details = { nombre: 'Student', apellidos: 'Surname', direccion: 'Address', fecha_nacimiento: '2008-05-10', telefono_alumno: '+34 600000000' };

test('the configured student can save personal details without a document number or upload', async () => {
  const { response, patches } = await saveDetails(user, details);
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(patches.length, 1);
  assert.deepEqual(patches[0], { ...details, dni_completed: true });
  assert.equal(Object.hasOwn(patches[0], 'dni_numero'), false);
  assert.equal(Object.hasOwn(patches[0], 'contract_signed'), false);
});

test('ordinary students cannot opt out of the document requirement in the request body', async () => {
  const { response, patches } = await saveDetails({ ...user, contract_data: null }, { ...details, onboarding_mode: 'personal_and_academic' });
  assert.equal(response.statusCode, 400);
  assert.equal(JSON.parse(response.body).error, 'missing_fields');
  assert.equal(patches.length, 0);
});

test('personal details remain mandatory for the exception', async () => {
  for (const field of ['nombre', 'apellidos', 'direccion', 'fecha_nacimiento', 'telefono_alumno']) {
    const { response, patches } = await saveDetails(user, { ...details, [field]: '' });
    assert.equal(response.statusCode, 400, field);
    assert.equal(patches.length, 0);
  }
});

test('the real personal-details view has two steps, no document field, uploads, contract or payment', () => {
  const { createRequire } = require('node:module');
  const frontend = path.resolve(__dirname, '../portal-source');
  const localRequire = createRequire(path.join(frontend, 'package.json'));
  const React = localRequire('react');
  const { renderToStaticMarkup } = localRequire('react-dom/server');
  const bundle = localRequire('esbuild').buildSync({
    entryPoints: [path.join(frontend, 'src/application/onboarding/dni.jsx')],
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
    external: ['react', 'react-dom', 'framer-motion'],
    loader: { '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
    define: { 'import.meta.env': '{}' }, logLevel: 'silent',
  });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(localRequire, mod, mod.exports);
  const html = renderToStaticMarkup(React.createElement(mod.exports.OnboardingDNI, {
    user: { ...user, onboarding_mode: 'personal_and_academic' }, onLogout() {}, onDone() {},
  }));
  assert.ok(html.includes('Datos personales'));
  assert.ok(html.includes('Perfil académico'));
  assert.ok(html.includes('value="Student"'));
  assert.ok(html.includes('Teléfono del alumno'));
  assert.ok(html.includes('Fecha de nacimiento'));
  assert.ok(!html.includes('type="file"'));
  assert.ok(!html.includes('Número de DNI'));
  assert.ok(!html.includes('Contrato'));
  assert.ok(!html.includes('Primer pago'));
});
