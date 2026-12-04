# Recordatorio diario de onboarding

`onboarding-daily-reminders` se ejecuta cada día a las **19:00 Europe/Madrid**,
incluidos fines de semana. El cron `0 17,18 * * *` cubre el horario de verano e
invierno; el handler descarta la hora UTC que no corresponde.

Consulta los usuarios de Portal y Robin Jr antes de cada envío. Solo incluye
clientes con correo válido y un paso realmente pendiente según
`packages/onboarding/flow.mjs`. Respeta `requires_onboarding=false`, excluye a
administradores y cuentas de prueba, y no recuerda perfiles académicos al Pack
Llegada. Un indicador antiguo de onboarding no basta si todos los pasos están
completos. No modifica expedientes ni pagos.

Cada cliente recibe un correo individual desde
`Project Robin <no-reply@project-robin.com>`, con su nombre, el siguiente paso y
un botón para continuar en su portal. La clave de idempotencia incluye fecha de
Madrid, portal y usuario para evitar duplicados en los reintentos del día.
Los fallos de un destinatario no bloquean al resto; el resultado cuenta envíos
y fallos sin registrar nombres ni correos de clientes.

Requiere `CONTEXT=production` y `ADMIN__ONBOARDING_REMINDERS_ENABLED=true` en el
sitio unificado de Netlify. Cambiar la variable requiere un nuevo despliegue.
Para desactivarlo, establecerla en `false` y desplegar de nuevo.

## Prueba para Manuel

Desde la raíz, con Node 22:

```sh
node --test apps/admin/tests/onboarding-reminders.test.js
node --env-file=apps/admin/.env apps/admin/scripts/preview-onboarding-reminder.mjs
node --env-file=apps/admin/.env apps/admin/scripts/preview-onboarding-reminder.mjs --send-test
```

La vista previa se guarda de forma privada en
`.netlify/onboarding-reminder-preview/`. Por defecto no envía nada.
`--send-test` envía exclusivamente a `manuel@project-robin.com` un ejemplo
marcado como prueba y no consulta ni modifica clientes reales.
