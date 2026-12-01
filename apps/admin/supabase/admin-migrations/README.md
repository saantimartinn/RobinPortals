# Migraciones de la base administrativa

Estas migraciones se aplican al proyecto Supabase configurado mediante
`ADMIN_SUPABASE_URL` y `ADMIN_SUPABASE_SERVICE_ROLE_KEY`, no al Supabase del
Portal del Alumno.

Las tablas de tesorería y del histórico comercial solo se utilizan desde
funciones de servidor con la clave de servicio. No conceden acceso directo al
navegador.

- `202609290001_create_finance_treasury_snapshots.sql`: histórico de caja.
- `202609300001_create_crm_performance_history.sql`: identidades CRM, eventos
  comerciales atómicos y sesiones activas del equipo.
- `202610010001_create_web_analytics.sql`: eventos anónimos de la web pública,
  agregados del panel, mapas de calor y retención de 14 meses.
- `202610060001_create_crm_email_workspace.sql`: borradores y plantillas de
  correo del CRM, accesibles únicamente a través de funciones autenticadas.
- `202610080001_create_crm_historical_metrics.sql`: cohortes históricas
  pseudonimizadas para alimentar las métricas anteriores al 23/09/2026 sin
  añadir registros a la bandeja, clientes ni eventos operativos.
- Las filas históricas del CRM no se distribuyen en Git. Para su carga, usa el importador autorizado con el archivo fuente custodiado fuera del repositorio y sigue la [nota sobre métricas](../../docs/crm-historical-metrics.md).
- `202610190003_add_crm_leads_display_id.sql`: añade IDs legibles `ID-N` a
  los leads; conserva sus UUID internos como claves y referencias.
- `202611040001_add_crm_lead_messages.sql`: permite registrar mensajes sin
  duración junto a las llamadas del historial comercial.
- `202611240001_create_lead_reactivation.sql`: secuencia de Holanda >30 días,
  historial, claims y bajas con acceso solo de servicio. Se instala desactivada;
  seguir [REACTIVATION_30D.md](../../docs/REACTIVATION_30D.md) antes de activarla.
- `202612010001_return_crm_leads_to_inbox.sql`: devolución desde Lost definitivo,
  >30 días o próximos cursos. Conserva la ficha y su atribución original; restaura
  llamadas y eventos archivados en una transacción. Requiere las migraciones de
  historial comercial, próximos cursos, IDs legibles y mensajes anteriores.
  Aplicarla antes de publicar la nueva acción «Devolver a bandeja».
- `202612010003_commercial_campaigns.sql`: webinar, calendario comercial,
  exclusiones entre campañas y cuota conjunta de 90 correos diarios.
- `202612010004_fix_commercial_lifecycle_enum.sql`: comprueba los estados del
  CRM convirtiendo el enum a texto; aplicar después de la migración comercial.
