const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');

const clause = 'En caso de DESISTIMIENTO UNILATERAL del CLIENTE porque decida cancelar o posponer el proceso, sea cual fuere el motivo, deberá notificarlo mediante correo electrónico. Si los servicios de gestión documental y preparación de las matrículas se han iniciado ya, se deberá abonar el 100% del segundo pago. Si sólo se han realizado los servicios de orientación personalizada para la elección del plan de matrículas del estudiante, se deberán abonar el 75% de los honorarios correspondientes al segundo pago, devengados por los servicios prestados de asesoramiento personalizado y orientación, aunque aún no haya sido tramitada la matrícula en la universidad.';
const excluded = new Set(['llegada', 'robin_junior']);

for (const app of ['portal', 'admin', 'robinjr']) {
  test(`${app}: todas las variantes aplicables incluyen la cláusula literal una sola vez; Llegada y Junior quedan excluidos`, () => {
    const content = require(`../../apps/${app}/shared/contract-content.cjs`);
    const variants = [...Object.values(content.VARIANTS)];
    if (content.contractVariant) variants.push(content.contractVariant('general', false, 'general-1700-2000-2100-v1'));
    for (const variant of variants) {
      const paragraphs = variant.blocks.filter(block => block.type === 'p').map(block => block.text);
      assert.equal(paragraphs.filter(text => text === clause).length, excluded.has(variant.key) ? 0 : 1, variant.key);
      assert.equal(paragraphs.filter(text => text?.includes('DESISTIMIENTO UNILATERAL')).length, excluded.has(variant.key) ? 0 : 1, variant.key);
    }
    const arrival = content.VARIANTS.llegada.blocks.flatMap(block => [block.text, ...(block.items || [])]).join('\n');
    assert.ok(arrival.includes('se reembolsará el 70 % del importe abonado'));
    assert.ok(arrival.includes('Excepción por recepción tardía de las calificaciones'));
  });
}

for (const app of ['portal', 'robinjr']) {
  test(`${app}: la vista previa real del contrato muestra la cláusula solo en las modalidades correspondientes`, () => {
    const frontend = path.resolve(__dirname, '../../apps', app, 'portal-source');
    const localRequire = createRequire(path.join(frontend, 'package.json'));
    const { buildSync } = localRequire('esbuild');
    const React = localRequire('react');
    const { renderToStaticMarkup } = localRequire('react-dom/server');
    const result = buildSync({
      entryPoints: [path.join(frontend, 'src/application/onboarding/contract.jsx')],
      bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
      external: ['react', 'react-dom', 'framer-motion'],
      loader: { '.css': 'empty', '.png': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl', '.svg': 'dataurl' },
      define: { 'import.meta.env': '{}' }, logLevel: 'silent',
    });
    const module = { exports: {} };
    new Function('require', 'module', 'exports', result.outputFiles[0].text)(localRequire, module, module.exports);
    const financial = require(`../../apps/${app}/shared/financial-config.cjs`);
    const cases = [
      { tipo: 'general' }, { tipo: 'delft' }, { tipo: 'mentoria' },
      { tipo: 'general', origin: 'otros', pais: 'México', has_eu_id: false },
      { tipo: 'general', contract_signed: true, pricing_version: 'general-1700-2000-2100-v1' },
      { tipo: 'llegada' },
      ...(app === 'robinjr' ? [{ tipo: 'general', pricing_version: financial.ROBIN_JR_PRICE_VERSION }] : []),
    ];
    for (const variant of cases) {
      const html = renderToStaticMarkup(React.createElement(module.exports.OnboardingContract, {
        user: { id: 'preview', nombre: 'Alumno', apellidos: 'de prueba', origin: 'espana',
          pricing_version: financial.GENERAL_PRICE_VERSION, ...variant },
        onLogout() {}, onDone() {},
      }));
      const shouldInclude = variant.tipo !== 'llegada' && !(app === 'robinjr' && variant.pricing_version === financial.ROBIN_JR_PRICE_VERSION);
      assert.equal(html.includes(clause), shouldInclude, JSON.stringify(variant));
    }
  });
}
