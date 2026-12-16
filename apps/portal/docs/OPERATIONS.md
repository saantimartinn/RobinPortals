# Operaciones

GitHub versiona el monorepo y Netlify publica las cuatro apps en un único sitio.
El `netlify.toml` de raíz se genera desde las configuraciones de cada app con
`npm run site:config`; el build de producción usa `site/build.mjs --install`.

## Preparación y gates

Requisitos del sitio unificado: Node.js 22 (véase `netlify.toml` de raíz).
Para comprobar esta app de forma aislada, instalar con sus lockfiles:

```bash
npm ci
npm --prefix portal-source ci --include=dev
```

Antes de publicar, ejecutar:

```bash
node scripts/generate-api-inventory.js
node scripts/generate-component-map.js
node scripts/generate-file-map.js
node scripts/check-syntax.js
node scripts/check-function-boundaries.js
node scripts/lint.js
node scripts/check-frontend-bindings.js
node scripts/check-empty-catches.js
node scripts/check-env-example.js
node scripts/check-pii-logs.js
node scripts/check-platform-scope.js
node --test test/*.test.js test/*.test.mjs test/*.test.cjs
npm --prefix portal-source run build
```

Las pruebas usan fakes y no deben contactar Supabase ni ningún proveedor de producción.
Desde la raíz, `npm test` cubre las cuatro apps y `npm run site:build` comprueba
el build que se publica. No hay actualmente un workflow de CI versionado.

## Despliegue

1. Revisar el diff, especialmente rutas, autorización, variables y migraciones.
2. Hacer commit y push de la rama; abrir/actualizar el pull request.
3. Ejecutar las comprobaciones locales y revisar sus resultados antes de integrar en `main`.
4. Netlify ejecuta el build unificado y publica `site/.output/public`, con las
   Functions bajo `site/.output/functions`.
5. Revisar el deploy log; después ejecutar los checks de producción siguientes.

Checklist posterior:

- `/` redirige a `/portal/` y el frontend carga sin errores de consola;
- login/logout y `/api/me` funcionan para un usuario de prueba autorizado;
- respuestas `/api/*` incluyen `Cache-Control: no-store` y los headers globales esperados;
- una ráfaga controlada confirma que las dos Edge Functions limitan los grupos definidos;
- webhooks y schedules aparecen activos en Netlify;
- un recurso de imagen externo permitido, checkout y enlace firmado funcionan cuando el
  cambio afecta a CSP, Revolut o Storage;
- logs no muestran secretos, contraseñas, documentos ni payloads personales completos.

## Base de datos

[DATABASE_CURRENT.md](DATABASE_CURRENT.md) es un snapshot estructural histórico, no una
migración. Ningún cambio de código autoriza modificar producción. Toda evolución de schema
necesita SQL versionado, revisión independiente, backup/plan de rollback y validación de
RLS/consumidores. No ejecutar `db push`, migraciones o comandos destructivos como parte de
los gates normales.

El límite de una llamada futura confirmada por alumno requiere
[`202611180001_booking_student_pending.sql`](../supabase/migrations/202611180001_booking_student_pending.sql).
La API comprueba la reserva antes de contactar Calendar; el trigger serializa las
inserciones del mismo alumno para impedir dos reservas simultáneas, incluso con
asesores distintos. Las solicitudes de cancelación mantienen el bloqueo hasta
su aprobación. Las llamadas pasadas y canceladas no bloquean; las reservas ya
existentes se conservan. El trigger no cambia RLS ni permisos y protege también
las escrituras con `service_role` sobre `bookings`. Validar en staging dos reservas
concurrentes, una cancelación aprobada y el acceso del alumno a sus propias reservas.
Rollback del límite: eliminar el trigger `bookings_student_pending` de
`public.bookings` y la función `public.enforce_booking_student_pending()`; no se
eliminan reservas. Revertir también el código si se quiere retirar la regla de la API.

La conversión de Mentoría requiere
[`202611050003_convert_paid_mentoria_client.sql`](../supabase/migrations/202611050003_convert_paid_mentoria_client.sql)
en la base de cada entorno antes de publicar la Function. La migración solo crea
el RPC y concede ejecución a `service_role`; no convierte cuentas al aplicarse.
Después del despliegue, comprobar una conversión controlada de un expediente de
prueba pagado, la nueva firma, el historial del pago original y la primera cuota
cubierta de General. Véase [Mentoría y conversión](MENTORIA_CONVERSION.md).

Los cupos independientes de dos llamadas en «Elección de carreras» (fase 2)
y una en «Entrega de documentos» (fase 3) requieren
[`202612160001_booking_phase_allowance.sql`](../supabase/migrations/202612160001_booking_phase_allowance.sql)
antes de desplegar el código. Las reservas guardan la fase en que se crearon;
las llamadas pasadas y futuras consumen cupo y las canceladas lo liberan.
Una cancelación solicitada sigue consumiendo cupo hasta su aprobación.
La última llamada exige confirmación explícita. Agotado el cupo, el cliente
puede solicitar una llamada más y su asesor (o un administrador con acceso
compartido al cliente) puede aprobarla o rechazarla desde «Llamadas».
Cada aprobación suma una llamada; solicitarla no habilita reservas.
No se muestran contadores al cliente: el aviso de última llamada aparece solo
al confirmar su reserva. Todas las fases salvo la primera exigen un motivo
en texto libre (máximo 2000 caracteres). En fase 3 debe seleccionar al menos
un documento de su expediente. La API valida pertenencia y guarda su ID y
nombre como snapshot, junto con el motivo. El asesor los consulta en la ficha,
en Calendar y en su confirmación por correo. Los cambios de fase invalidan un
formulario o aprobación abiertos para una fase anterior.

La migración conserva las reservas existentes. Como no existía historial de
fases por reserva, solo clasifica retrospectivamente las de clientes que siguen
en fase 2 o 3 y que se crearon desde `phase_changed_at` (o desde el alta si falta).
Las llamadas antiguas de otras fases no pueden reconstruirse con certeza.
El trigger y el RPC comparten el bloqueo por alumno con la regla de una reserva
futura. La tabla tiene RLS sin acceso para `anon`/`authenticated`; solo el servidor
usa el RPC, después de comprobar identidad y permisos sobre el cliente.

Validar en staging reservas concurrentes al agotar el cupo, solicitudes
duplicadas, doble aprobación, rechazo, cancelación aprobada y acceso de otro
asesor. Para retirar la regla, revertir el código y eliminar el trigger
`bookings_phase_allowance` y las funciones `enforce_booking_call_allowance()` y
`change_booking_call_allowance(uuid,text,uuid,smallint)`. Conservar la tabla y las columnas
para mantener los datos registrados.

Preview local aislado: compilar `portal-source` y ejecutar desde la raíz
`node dev/preview-career-calls.mjs`. Abre `http://localhost:8896/`; los
escenarios usan datos en memoria y no llaman a Calendar, correo ni Supabase.

## Rollback

- **Solo código/configuración:** revertir el commit causante en GitHub y redesplegar el
  commit anterior en Netlify. Confirmar luego el checklist mínimo.
- **Variable/secret:** restaurar el valor anterior en Netlify, redesplegar y revocar solo
  cuando el nuevo valor se haya validado.
- **Proveedor/webhook:** desactivar la nueva entrega en el proveedor y volver a la URL o
  secreto anterior; reconciliar eventos no procesados por ID.
- **Base de datos:** seguir el rollback escrito para esa migración. Un rollback de Netlify
  no revierte datos ni schema.

## Diagnóstico

1. Localizar `request_id`, operación y código estable en los logs de Netlify.
2. Separar errores de entrada/autorización, datos, proveedor y despliegue.
3. Para Sheets/Holded revisar pendientes/fallidos de `integration_retry`; no reenviar email
   a ciegas.
4. Para Revolut comparar order/payment IDs y estado persistido antes de repetir.
5. Para Meet/Drive usar los health endpoints administrativos y comprobar scopes/tokens.
6. Si el frontend falla tras deploy, revisar primero assets, base `/portal/`, CSP y build log.

Referencias: [ENVIRONMENT.md](ENVIRONMENT.md), [INTEGRATIONS.md](INTEGRATIONS.md),
[OBSERVABILITY.md](OBSERVABILITY.md), [BROWSER_SECURITY.md](BROWSER_SECURITY.md),
[ABUSE_PROTECTION.md](ABUSE_PROTECTION.md) y [TESTING.md](TESTING.md).
