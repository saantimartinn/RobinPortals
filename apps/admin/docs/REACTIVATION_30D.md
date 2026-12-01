# Campañas comerciales de Holanda

## Alcance y calendario

Por instrucción del propietario del 1 de diciembre de 2026, todos los leads
actuales y futuros se consideran de Holanda. Los correos salen de
`no-reply@project-robin.com` y reciben respuestas en `hello@project-robin.com`.
La única dirección permitida para pruebas es `manuel.ib.palencia@gmail.com`.

- `webinar-20261121-v1`: audiencia importada de «No attendees - email remarketing»,
  excluyendo asistentes, duplicados y contactos no elegibles. Ocho piezas por
  cohorte, con inicio repartido en tres días y cierre el 14 de enero de 2027.
  Las dos variantes de Bachillerato están en `lib/postwebinar-templates.json`.
- `holanda-inactive-30d-v1`: bandeja pendiente sin asignar con más de 30 días
  desde la captación o su última devolución a la bandeja. Días relativos
  0, 14, 30, 51, 75, 99, 124 y 150, hasta el 30 de abril de 2027. Las piezas
  que quedarían después del cierre no se programan.

El cron revisa cada cinco minutos; los envíos nuevos se permiten de **20:00 a
20:59 Europe/Madrid**. El máximo conjunto es 90 correos diarios: 60 del webinar
y 30 de reactivación, dejando margen respecto al límite gratuito de Resend de
100. Un rechazo explícito por cuota aplaza el correo. Las dos campañas nunca
comparten un destinatario, aunque existan varias fichas CRM con el mismo email.

## Salidas y persistencia

Se excluyen pruebas, direcciones inválidas, bajas, rebotes, clientes, fichas
cerradas, asignaciones, contactos humanos, reservas y otras secuencias. Una
respuesta del lead o un correo manual del equipo también detiene la serie.
Gmail consulta IDs de mensajes, sin descargar sus cuerpos. Si Gmail o Calendar
no están disponibles, el worker no envía.

Las migraciones `202611240001_create_lead_reactivation.sql` y
`202612010003_commercial_campaigns.sql` crean configuración, inscripciones,
mensajes y exclusiones en la base administrativa. Se instalan desactivadas,
con RLS y RPCs exclusivos del servicio.
`202612010004_fix_commercial_lifecycle_enum.sql` corrige la comprobación de
estados para el enum real de producción; aplicarla después de las anteriores.
Importar la audiencia del webinar no
crea fichas nuevas en el CRM. Una reserva actualiza la ficha existente y conserva
su captación; el historial y contador del webinar se sincronizan con la hoja.
Se conservan las fórmulas del contador (Y) y los controles manuales (Z):
`BAJA`, `RESPONDIO`, `RESERVO` y `PAUSA` impiden enviar. Una baja manual se
guarda también en las exclusiones permanentes. Si no se puede consultar la
hoja, el webinar se bloquea. El registro mantiene `SENT` en F para que funcionen
las fórmulas existentes y guarda el estado de entrega del proveedor en J.

Cada mensaje tiene un claim transaccional y una clave de idempotencia estable.
La siguiente pieza requiere entrega confirmada de la anterior. Los fallos
ambiguos pasan a revisión; los reintentos conservan contenido y clave durante
23 horas. Después no se reenvían automáticamente. Los retrasos no comprimen
los intervalos de la serie.

## Conexiones y operación

Google debe autorizar `gmail.readonly`, `gmail.send` y `spreadsheets` para hello,
con las credenciales existentes. El calendario conserva su conexión actual.
Registrar `http://127.0.0.1:9394/callback` como URI autorizada antes de utilizar
el asistente local de autorización.

Configurar en Resend el endpoint
`https://project-robin.com/api/admin/crm/reactivation-events` para
`email.delivered`, `email.bounced`, `email.complained`, `email.suppressed` y
`email.failed`. Si son webhooks separados, guardar sus cinco firmas en
`RESEND_WEBHOOK_SECRETS` como array JSON y mantener una firma en
`RESEND_WEBHOOK_SECRET` para el preflight. En Netlify llevan el prefijo `ADMIN__`.
Configurar además `ADMIN__CONTEXT=production` solo en el contexto de producción:
Netlify no proporciona `CONTEXT` a las funciones en ejecución. Sin esta variable,
el cron y el worker se detienen por su protección de entorno. Los previews
conservan el envío deshabilitado.
No versionar credenciales, audiencias ni datos de producción.

Desde `apps/admin/`, el operador es de solo lectura por defecto:

```sh
node scripts/commercial-campaigns.mjs --env /ruta/privada/admin.env
node scripts/commercial-campaigns.mjs --env /ruta/privada/admin.env --test
node scripts/commercial-campaigns.mjs --env /ruta/privada/admin.env --import-webinar /ruta/privada/audiencia.json
node scripts/commercial-campaigns.mjs --env /ruta/privada/admin.env --activate --approve-test
node scripts/commercial-campaigns.mjs --env /ruta/privada/production.env --run-now
```

La importación recibe `{ audience, attendees }`; cada destinatario incluye
`name`, `email`, `course`, `interests`, `source_row` y `batch` (0–2).
La activación exige conexiones, audiencia, migraciones y baja publicada. No
manda correos directamente. Publicar las funciones y comprobar los eventos
firmados antes de activar. Los previews no ejecutan envíos.

`--run-now` despacha una campaña activa fuera del horario habitual con la fecha
real, las mismas cuotas, exclusiones e idempotencia. Usar las credenciales de
producción, incluido `JWT_SECRET`, para que funcionen los enlaces de baja. No
cambia el horario del cron. Los errores se registran por campaña y una revisión
fuera de horario no borra un fallo de envío pendiente.

Validación: `npm test` en Admin y `npm run site:build` en la raíz. Los tests
usan PGlite e integraciones simuladas; nunca envían correos reales.
