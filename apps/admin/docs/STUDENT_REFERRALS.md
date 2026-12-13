# Referidos de alumnos

Al crear un lead con origen **Referidos**, el CRM exige seleccionar un alumno
del Portal del Alumno o **NO VIENE DE UN ALUMNO**. El selector permite buscar
por nombre, apellidos o email. Se admite tanto en alta individual como en grupo.
La ficha del lead muestra quién lo refiere.

- Un alumno seleccionado obtiene 150 € por cada nuevo lead referido, desde
  el alta del lead. No se espera a la contratación del referido.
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
leads ni descuentos cuando falla una de las conexiones.

Antes de publicar, aplicar en la base de Portal
`apps/portal/supabase/migrations/202612130004_student_referral_credits.sql`.
Sus triggers conservan el descuento al recalcular precios, preservan pagos
cobrados y bloquean crear checkouts con un importe obsoleto. Las tablas y RPCs
financieras solo permiten acceso de servicio. No se generan descuentos para
referidos antiguos sin alumno identificado.

Pruebas: `node --test tests/crm-student-referrals.test.js tests/student-referral-credits.test.js`
en `apps/admin`; validación completa con `npm run site:build` en la raíz.
