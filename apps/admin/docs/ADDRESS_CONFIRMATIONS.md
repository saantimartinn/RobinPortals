# Confirmación de direcciones

Cada campaña fija una lista de clientes de Portal y Robin Jr. Excluye
administradores, cuentas simuladas y leads de prueba. Se usa `users.direccion`;
quien no tenga dirección recibe el enlace para añadirla. Los envíos reales y el
resumen diario salen de `Project Robin <no-reply@project-robin.com>`.

## Despliegue

Aplicar `202612100001_address_confirmation_campaigns.sql` al CRM y
`202612100001_address_confirmation_requests.sql` a las bases de Portal y Robin
Jr. Las tablas tienen RLS y solo el servidor puede leerlas o escribirlas. La
instalación no inicia envíos.

Aplicar también `202612100002_address_confirmation_reminders.sql` a Portal y
Robin Jr antes de desplegar los recordatorios.

`GET /portal/confirmar-direccion/?token=...` muestra una página pública con
estilo Robin, sin iniciar sesión. «No» abre el formulario. «Sí» lleva a una
confirmación mediante POST: las vistas previas y los analizadores de correo no
pueden responder por el cliente. Los tokens firmados tienen un ámbito propio,
caducan a los 90 días y se pueden revocar cambiando `token_nonce`. No contienen
direcciones ni correos. La respuesta y cualquier actualización de
`users.direccion` se guardan en una única transacción de su portal. Se comprueba
que la dirección no haya cambiado mientras el cliente la revisaba. Las
direcciones originales, respuestas y fechas quedan registradas; los contratos
firmados se conservan.

## Operación

La API `/api/admin/address-confirmation-campaign` requiere sesión de administrador
Pro y origen válido para POST:

- `{"action":"demo"}`: devuelve un ejemplo para Manuel con dirección `xxx` y
  enlaces funcionales. Las respuestas son de prueba y no modifican usuarios.
- `{"action":"prepare"}`: prepara o completa una campaña en borrador, sin
  enviar. Devuelve identificador y recuentos, sin datos personales ni enlaces.
- `{"action":"launch","campaign_id":"UUID"}`: activa el envío y encola el
  trabajador autenticado. Puede repetirse para reintentar invitaciones fallidas;
  conserva las ya enviadas. Nunca se lanzan campañas de prueba.
- `GET ?id=UUID`: recuentos de una campaña.

El trabajador dispone de 15 minutos, envía individualmente y espacia peticiones.
Cada invitación usa una clave de idempotencia por campaña, portal y cliente.

## Recordatorios a clientes

Activar `ADMIN__ADDRESS_CONFIRMATION_REMINDERS_ENABLED=true`. El cron
`*/15 * * * *` encola el mismo trabajador cuando hay envíos pendientes o han
pasado **48 horas desde el último envío correcto de cada cliente**. Sale desde
no-reply con el mismo estilo y enlaces para confirmar o corregir. Nunca adelanta
un recordatorio ni envía a quien ya confirmó o actualizó, aunque responda mientras
se procesa el lote. Una reclamación atómica por correo evita trabajadores
simultáneos; cada entrega tiene una clave estable para reintentos. Un fallo no
cuenta como envío. Los nuevos enlaces se renuevan si la campaña dura más de 90 días.

## Resumen diario

Activar `ADMIN__ADDRESS_CONFIRMATION_REPORT_ENABLED=true` en producción y
desplegar. El cron `0 6,7 * * *` comprueba la hora local y envía a Manuel a las
**08:00 Europe/Madrid**, también durante CET/CEST. Solo informa de campañas
reales que se hayan lanzado. Incluye nombres, portales y estados, con confirmados,
corregidos y pendientes; no vuelve a distribuir sus direcciones. El último
resumen marca la campaña completada y detiene los siguientes correos. Los
recordatorios a clientes siguen su intervalo individual de 48 horas.

Pruebas: `node --test tests/address-confirmation.test.js` desde `apps/admin/`.
Las vistas previas y evidencias operativas se guardan bajo `.netlify/`, fuera de
Git. La prueba solicitada se manda solo a Manuel desde Gmail. El lanzamiento
explícito activa tanto el primer envío como los recordatorios de pendientes.
