# Robin Platform

Portal del Alumno dentro del sitio Netlify unificado de Project Robin. El frontend
React/Vite se publica en `/portal/`; su API se ejecuta en Functions del mismo sitio
y accede a los proveedores externos desde backend.

## Producción

Acceso: [https://project-robin.com/portal/](https://project-robin.com/portal/), con una cuenta autorizada desde el [login común](https://project-robin.com/login).

Esta aplicación se publica junto con las otras tres desde la raíz del monorepo. La compilación del sitio y sus Functions se describen en el [README principal](../../README.md). Las claves privadas se configuran en Netlify y nunca en variables de navegador `VITE_`.

Las pruebas se describen en [docs/TESTING.md](docs/TESTING.md). No subir secretos, datos personales ni exports de producción a Git.

## Documentación principal

- [READMELONG](READMELONG.md): guía técnica extensa de la plataforma y sus runtimes.
- [USERGUIDE](USERGUIDE.md): árbol de lectura por flujo, archivo y repositorio conectado.
- [Cloudflare y enrutamiento](docs/CLOUDFLARE_ROUTING.md): referencia principal del Worker público y sus destinos.
- [Árbol navegable del código](docs/codebase/README.md): recorrido de todas las carpetas y archivos del repositorio.
- [Arquitectura](docs/ARCHITECTURE.md): límites y flujo del sistema.
- [Mapa técnico mantenido](docs/FILE_MAP.md), [índice generado](docs/FILE_INDEX.generated.md), [mapa de componentes](docs/COMPONENT_MAP.md) e [inventario API](docs/API_INVENTORY.md).
- [Datos actuales](docs/DATABASE_CURRENT.md): snapshot estructural conocido.
- [Mentoría y conversión](docs/MENTORIA_CONVERSION.md): cuota única, crédito y cambio a General, Delft o Llegada.
- [Autorización](docs/AUTHORIZATION.md): principales, roles y ownership.
- [Integraciones](docs/INTEGRATIONS.md): proveedores, efectos laterales y reintentos.
- [Operación](docs/OPERATIONS.md): despliegue, rollback y diagnóstico.
- [Inventario API](docs/API_INVENTORY.md): inventario generado de Functions.
- [Entorno](docs/ENVIRONMENT.md): variables de entorno sin valores.
- [Funciones de frontend/backend](docs/userguide/): recorridos detallados por capa funcional.

## Documentos y carreras

El catálogo compartido está en `packages/student-documents/document-catalogue.cjs`.
Las nuevas carreras de grado cargan 14 documentos comunes y los requisitos de
la universidad elegida; máster mantiene su lista independiente. Las plantillas
son archivos adjuntos al requisito. Solo se reutilizan automáticamente cuando
hay un único archivo registrado que corresponda a ese nombre y universidad.

La pestaña Documentos del administrador agrupa por carrera y permite añadir
solicitudes independientes o asociadas a una universidad.

El alumno puede borrar una entrega o sustituir directamente el archivo, incluso
si estaba validado. Se conservan el requisito, la carrera, la fecha y la plantilla;
el archivo nuevo queda pendiente de revisión. El borrado usa
`POST /api/documents/remove-file` y no requiere una migración adicional.

Para revisar la normalización de registros existentes, desde la raíz:

```bash
node apps/portal/scripts/normalize-document-catalogue.mjs
```

El comando es de lectura por defecto y guarda el plan y sus valores anteriores
en `.netlify/document-catalogue-audit/`, fuera de Git. Para publicar: aplicar
primero `202612030001_document_instructions.sql`, desplegar el código y ejecutar
el comando con `--apply --expect-url=https://<proyecto-portal>.supabase.co`.
La actualización es transaccional, rechaza cambios concurrentes y conserva IDs,
archivos, estados y fechas. Los nombres ambiguos se conservan para revisión.

## Universidades y requisitos propios

El selector permite guardar universidades con sus documentos y eventos en
`university_templates`, incluso antes de crear una carrera. Aplicar
`supabase/migrations/202612040002_create_university_templates.sql` en la base
de Portal antes de desplegar esta función.

Los requisitos se incorporan a las carreras nuevas al elegir universidad.
Editar una universidad no actualiza carreras existentes ni documentos de
alumnos. Cada carrera mantiene su editor y puede incorporar requisitos de
universidad manualmente, conservando los particulares y evitando duplicados.

Desde **Documentos → Añadir documento o evento**, «Independiente» lo guarda
solo para el alumno abierto. Al desmarcarlo y seleccionar universidad, se
añade a su plantilla y a todas sus carreras existentes. Los nuevos documentos
se solicitan a los alumnos con esas carreras, sin duplicar solicitudes ni
modificar archivos, estados o requisitos existentes. Los eventos aparecen en
Documentos tanto para el asesor como para el alumno.

Antes de desplegar este formulario, aplicar también
`supabase/migrations/202612040003_add_scoped_requirements.sql` en Portal.
Incluye `student_events` y la operación transaccional de propagación; ambas
se usan desde el servidor con el rol de servicio.

Los documentos ofrecen el día 15 de noviembre, diciembre, enero, febrero,
marzo y abril del ciclo correspondiente, además de «Sin deadline». Las fechas
antiguas se conservan al editar y los eventos mantienen su calendario libre.

## Carreras y pagos

El número de carreras del paquete se sincroniza con las asignaciones del asesor:
1 carrera, 2 carreras o un máximo de 3. Se actualiza al asignar o quitar carreras y
al consultar o calcular los pagos, también para alumnos ya existentes. Antes de
la primera asignación se conserva el paquete inicial. Las cuotas pagadas y los
importes personalizados mantienen las reglas de protección existentes.
Cada asignación o retirada recalcula las cuotas antes de actualizar las dos
pestañas de CASH; los fallos de Google Sheets usan la cola de reintentos existente.

## Comentarios en entregas de documentos

Al pulsar «Subir», el alumno elige archivo y puede añadir un comentario opcional
(de hasta 2.000 caracteres). El comentario se guarda con esa entrega. El asesor
lo abre desde «Comentario», abajo a la izquierda de cada documento: gris si
está vacío y rojo si contiene texto. Una entrega nueva sustituye el comentario
anterior; retirar el archivo en Portal del Alumno también lo elimina.

Antes de publicar, aplicar `supabase/migrations/202612130003_student_document_comments.sql`
en la base de este portal. El endpoint de Admin que usa la base de Portal del
Alumno reutiliza esa misma columna.

## Estado de aplicación de carreras

En la vista del asesor, el botón de cada carrera asignada indica «No aplicada»
(rojo con cruz) o «Aplicada» (verde con tick). Al pulsarlo se guarda
`client_careers.is_applied` para ese alumno y carrera. Solo los asesores con
permiso sobre el alumno pueden cambiarlo. Aplicar
`supabase/migrations/202612130002_client_career_application_status.sql` en la
base de Portal antes de publicar; las asignaciones existentes y nuevas
empiezan en `false`.

## Apps relacionadas

- [Robin Admin](../admin/README.md): panel interno, CRM y finanzas.
- [Robin Community](../community/README.md): comunidad y suscripción.
- [Robin Jr](../robinjr/README.md): programa Junior.

Las descripciones principales están en `README.md`, `READMELONG.md` y `USERGUIDE.md`;
las guías técnicas y los mapas navegables viven bajo `docs/`.

## Repositorio público y licencia

El código es público, pero no tiene una licencia de código abierto. Consulta la [guía de publicación](../../docs/PUBLIC_REPOSITORY.md), [`LICENSE`](../../LICENSE) y [`SECURITY.md`](../../SECURITY.md). No publiques credenciales, datos personales ni exports.
