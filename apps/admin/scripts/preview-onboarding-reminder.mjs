import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const require = createRequire(import.meta.url);
const { renderOnboardingReminder, reminderDateKey, FROM } = require('../lib/onboarding-reminders');
const { sendEmail } = require('../lib/email');

const output = resolve('.netlify/onboarding-reminder-preview');
await mkdir(output, { recursive: true, mode: 0o700 });
const reminder = renderOnboardingReminder({ name: 'Manuel', portal: 'portal', nextStep: 'Perfil académico' }, { demo: true });
await writeFile(resolve(output, 'correo-prueba.html'), reminder.html, { mode: 0o600 });
await writeFile(resolve(output, 'correo-prueba.txt'), reminder.text, { mode: 0o600 });
const summary = { output, subject: reminder.subject, sent: false };
if (process.argv.includes('--send-test')) {
  const hash = createHash('sha256').update(reminder.html).digest('hex').slice(0, 20);
  const result = await sendEmail({ to: ['manuel@project-robin.com'], from: FROM, ...reminder,
    tag: 'onboarding_reminder_test', idempotencyKey: `onboarding-reminder-test/${reminderDateKey()}/${hash}`, timeoutMs: 12000 });
  if (!result.sent) throw new Error(`Test email failed: ${result.reason}:${result.provider_status || ''}`);
  Object.assign(summary, { sent: true, to: 'manuel@project-robin.com', id: result.id });
  await writeFile(resolve(output, 'test-delivery.json'), JSON.stringify(summary, null, 2), { mode: 0o600 });
}
console.log(JSON.stringify(summary));
