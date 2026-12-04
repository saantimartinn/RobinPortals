import { createRequire } from 'node:module';
import { mkdir, writeFile, chmod } from 'node:fs/promises';
import { resolve } from 'node:path';
const require = createRequire(import.meta.url);
const { collectStudentMessages, renderDigest, renderDigestParts, RECIPIENTS } = require('../lib/student-documents-digest');
const output = resolve(process.argv[2] || '.netlify/student-documents-digest-preview');
await mkdir(output, { recursive: true, mode: 0o700 });
await chmod(output, 0o700);
const students = await collectStudentMessages();
const reports = [];
for (const recipient of RECIPIENTS) {
  const directory = resolve(output, recipient.split('@')[0]);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const assignedStudents = students.filter(student => student.assignedTo === recipient);
  const digest = renderDigest(assignedStudents);
  const parts = renderDigestParts(assignedStudents);
  const partFiles = [];
  for (const part of parts) {
    const file = `correo-prueba-parte-${part.part}.html`;
    const attachment = `mensajes-para-copiar-parte-${part.part}.html`;
    await writeFile(resolve(directory, file), part.html, { mode: 0o600 });
    await writeFile(resolve(directory, attachment), part.copyHtml, { mode: 0o600 });
    partFiles.push({ part: part.part, totalParts: part.totalParts, file, attachment, subject: part.subject, studentCount: part.studentCount, documentCount: part.documentCount, emailBytes: Buffer.byteLength(part.html) });
  }
  const report = { recipient, directory, studentCount: digest.studentCount, documentCount: digest.documentCount, parts: partFiles };
  for (const [file, contents] of [['correo-prueba.html', digest.html], ['mensajes-para-copiar.html', digest.copyHtml], ['resumen.json', JSON.stringify(report, null, 2)]]) {
    await writeFile(resolve(directory, file), contents, { mode: 0o600 });
  }
  reports.push(report);
}
const summary = { output, reports, excludedStudents: students.filter(student => !RECIPIENTS.includes(student.assignedTo)).length, generatedAt: new Date().toISOString(), sent: false };
await writeFile(resolve(output, 'resumen.json'), JSON.stringify(summary, null, 2), { mode: 0o600 });
console.log(JSON.stringify(summary));
