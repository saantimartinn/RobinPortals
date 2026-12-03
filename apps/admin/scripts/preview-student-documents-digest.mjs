import { createRequire } from 'node:module';
import { mkdir, writeFile, chmod } from 'node:fs/promises';
import { resolve } from 'node:path';
const require = createRequire(import.meta.url);
const { collectStudentMessages, renderDigest, renderDigestParts } = require('../lib/student-documents-digest');
const output = resolve(process.argv[2] || '.netlify/student-documents-digest-preview');
await mkdir(output, { recursive: true, mode: 0o700 });
await chmod(output, 0o700);
const students = await collectStudentMessages();
const digest = renderDigest(students, { demo: true });
const parts = renderDigestParts(students, { demo: true });
const partFiles = [];
for (const part of parts) {
  const file = `correo-prueba-parte-${part.part}.html`;
  const attachment = `mensajes-para-copiar-parte-${part.part}.html`;
  await writeFile(resolve(output, file), part.html, { mode: 0o600 });
  await writeFile(resolve(output, attachment), part.copyHtml, { mode: 0o600 });
  partFiles.push({ part: part.part, totalParts: part.totalParts, file, attachment, subject: part.subject, studentCount: part.studentCount, documentCount: part.documentCount, emailBytes: Buffer.byteLength(part.html) });
}
for (const [file, contents] of [['correo-prueba.html', digest.html], ['mensajes-para-copiar.html', digest.copyHtml], ['resumen.json', JSON.stringify({ subject: digest.subject, studentCount: digest.studentCount, documentCount: digest.documentCount, emailBytes: Buffer.byteLength(digest.html), parts: partFiles, generatedAt: new Date().toISOString() }, null, 2)]]) {
  await writeFile(resolve(output, file), contents, { mode: 0o600 });
}
console.log(JSON.stringify({ output, students: digest.studentCount, pendingDocuments: digest.documentCount, emailBytes: Buffer.byteLength(digest.html), parts: partFiles.map(p => ({ part: p.part, students: p.studentCount, bytes: p.emailBytes })), sent: false }));
