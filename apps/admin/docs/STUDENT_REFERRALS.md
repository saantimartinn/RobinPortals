# Referidos de alumnos

Al crear un lead con origen **Referidos**, el CRM exige seleccionar un alumno
del Portal del Alumno o **NO VIENE DE UN ALUMNO**. El selector permite buscar
por nombre, apellidos o email. Se admite tanto en alta individual como en grupo.
La ficha del lead muestra quién lo refiere.

- El alta del lead solo guarda el alumno que lo refiere, sin descuento.
  El alumno obtiene 150 € cuando el referido pasa a **IN** (`crm_stage: Cliente`),
  mediante la conversión a cliente o el cambio de estado en el CRM.
- La opción sin alumno guarda el origen Referidos y no genera crédito.
- Se acumulan créditos en el tercer pago en EUR, con saldo mínimo de cero.
  Una cuota totalmente cubierta queda saldada por descuento, sin cobrar al alumno.
- Un tercer pago ya cobrado queda intacto. Si no existe o tiene un checkout
  abierto, el crédito se registra pendiente; se aplica cuando se crea la cuota
  o se cancela/falla ese checkout. Un crédito pendiente tras un cobro requiere revisión.

La relación se guarda en `crm_leads.source_payload.referral`. El registro
financiero vive en la base de Portal, en `student_referral_credits`, con una
clave única por UUID del lead. Los créditos concedidos no se reasignan a otro
alumno. Los reintentos del formulario conservan `requestId` para no duplicar
leads. Reintentar la conversión, abrir otro portal o volver a pasar a IN no
duplica el descuento. Si falla el crédito tras pasar a IN, se informa del
pendiente y se completa al reintentar la misma conversión o cambio de estado.

Antes de publicar, aplicar en la base de Portal
`apps/portal/supabase/migrations/202612130004_student_referral_credits.sql`.
Sus triggers conservan el descuento al recalcular precios, preservan pagos
cobrados y bloquean crear checkouts con un importe obsoleto. Las tablas y RPCs
financieras solo permiten acceso de servicio. No se generan descuentos para
referidos antiguos sin alumno identificado.

Pruebas: `node --test tests/crm-student-referrals.test.js tests/student-referral-credits.test.js`
en `apps/admin`; validación completa con `npm run site:build` en la raíz.
