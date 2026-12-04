# Correo semanal de documentos pendientes

Función `student-documents-weekly-digest`: viernes a las **08:00 Europe/Madrid**.
El cron `0 6,7 * * 5` cubre CET/CEST; el handler descarta la hora UTC que no corresponde.

- Envíos separados a `maria@project-robin.com` y `manuel@project-robin.com`.
- Cada asesor recibe solo los alumnos cuyo `users.assigned_to` coincide con su
  correo en Portal o Robin Jr. Se normalizan mayúsculas y espacios. La asignación
  se consulta de nuevo en cada envío; no se usa el acceso compartido al expediente.
  Los alumnos sin asesor o asignados a otra persona no se incluyen en estos correos.
- Remitente de producción: `Project Robin <no-reply@project-robin.com>`.
- Consulta Portal y Robin Jr, con los mismos grupos por carrera del portal.
- Solo pide documentos obligatorios sin subir o rechazados. Omite los subidos,
  validados, en revisión, opcionales, eventos y cuentas/CRM de prueba.
- Un documento compartido aparece en cada carrera pertinente, pero se cuenta
  una vez por alumno. Las peticiones generales aparecen al final de su mensaje.
- Respeta las fechas de los requisitos; el objetivo del domingo es seguimiento
  del equipo, no una fecha de admisión inventada.

El correo muestra un alumno por bloque y los documentos que se mencionan,
agrupados por carrera, con fecha y aviso de nueva subida cuando corresponda.
Después aparece **Abrir en WhatsApp**, con el mensaje completo codificado.
La introducción y el cierre no se repiten en el correo. Así se puede revisar
la lista antes de abrir el borrador y borrar en WhatsApp lo que no se quiera
mencionar. Funciona sin ejecutar JavaScript ni abrir adjuntos desde Gmail de
iPhone; se elige el contacto y se confirma el envío en WhatsApp. No se envían
mensajes automáticamente a los alumnos.

Se adjunta también un HTML con todos los textos y los botones **Copiar mensaje**
y **Abrir en WhatsApp** al principio de cada alumno, antes de los documentos.
Gmail y su vista previa de adjuntos no ejecutan la copia al portapapeles. El
adjunto está pensado para abrirlo en el navegador del ordenador; en iPhone se
utiliza el enlace de WhatsApp del correo. Si la copia está bloqueada al abrir
la vista interactiva en un navegador, se selecciona el texto y se indican los
pasos para copiarlo manualmente, también con pulsación larga en pantallas táctiles.
Las fechas del portal se indican entre corchetes en los mensajes.

El cuerpo del correo evita duplicar cada mensaje completo junto con su enlace
de WhatsApp. Si la lista con los documentos visibles ocupa demasiado, se divide
en partes numeradas de hasta 90 KB para que Gmail no recorte alumnos ni botones.
Cada alumno permanece íntegro en una parte; el encabezado indica el total y la
parte que se está viendo. Cada parte adjunta solo los mensajes de ese asesor
y usa una clave de idempotencia por fecha, asesor y parte. La vista previa
comprueba el tamaño y que cada
enlace conserve íntegro su mensaje, incluidos acentos, saltos de línea,
porcentajes y emojis.

## Activación en producción

Requiere `CONTEXT=production` y `STUDENT_DOCUMENTS_DIGEST_ENABLED=true` en el
entorno de **Admin** (`ADMIN__STUDENT_DOCUMENTS_DIGEST_ENABLED` en el sitio
unificado de Netlify). El export `scheduleEnabledEnv` usa el control de tareas
del monorepo. La activación está autorizada; al cambiar la variable hay que
desplegar de nuevo. Para detener el envío, establecerla en `false` y desplegar.
La clave de idempotencia de Resend por fecha de Madrid, asesor y parte evita
duplicados durante los reintentos. Activar la tarea no envía un correo inmediato.

## Vista previa sin enviar

Desde la raíz, con Node 22:

```sh
node --env-file=apps/admin/.env apps/admin/scripts/preview-student-documents-digest.mjs
node --test apps/admin/tests/student-documents-digest.test.js
node site/generate-config.mjs --check
```

La vista previa solo lee datos y guarda `correo-prueba.html` y
`mensajes-para-copiar.html` en las carpetas `maria/` y `manuel/` de
`.netlify/student-documents-digest-preview/`, junto con los correos y adjuntos
`*-parte-N.html` que recibiría cada uno. `resumen.json` recoge el reparto. Los archivos
completos sin numerar son para inspección local, no para el envío si exceden el
límite. Se guardan con permisos privados y fuera de Git. La prueba se envía solo
a Manuel desde Gmail, sin llamar al remitente de producción ni activar el cron.
