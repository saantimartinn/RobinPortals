# Robin Jr — portal de alumnos y administración

Portal de Robin Jr para alumnos y equipo administrativo, basado en la plataforma de
Project Robin. El frontend React/Vite se publica en `/robinjr/` dentro del sitio
Netlify unificado; su API se ejecuta en Functions y accede a proveedores externos desde backend.
La experiencia incluye perfil y progreso del alumno, carreras asignadas como tarjetas,
documentos con fechas límite, reservas, pagos y herramientas de gestión para admins.

Las reglas principales del programa son nueve fases (Diagnóstico, Tus resultados, tres
mentorías con exalumnos, dos sesiones grupales, diagnóstico final con la profesora y Wrap
up), reservas de una hora sobre eventos `RobinJr` del calendario del advisor y tres pagos
de 500 €, 500 € y 499 €. Las carreras no contienen documentos: el admin crea una ficha
con imagen, asignaturas y requisitos, y la asigna al alumno; los documentos y sus deadlines
se gestionan aparte.

## Producción

Acceso: [https://project-robin.com/robinjr/](https://project-robin.com/robinjr/), con una cuenta autorizada desde el [login común](https://project-robin.com/login).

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
- [Autorización](docs/AUTHORIZATION.md): principales, roles y ownership.
- [Integraciones](docs/INTEGRATIONS.md): proveedores, efectos laterales y reintentos.
- [Operación](docs/OPERATIONS.md): despliegue, rollback y diagnóstico.
- [Inventario API](docs/API_INVENTORY.md): inventario generado de Functions.
- [Entorno](docs/ENVIRONMENT.md): variables de entorno sin valores.
- [Funciones de frontend/backend](docs/userguide/): recorridos detallados por capa funcional.

## Comentarios en entregas de documentos

Al pulsar «Subir», el alumno elige archivo y puede añadir un comentario opcional
(de hasta 2.000 caracteres). El comentario se guarda con esa entrega. El asesor
lo abre desde «Comentario», abajo a la izquierda de cada documento: gris si
está vacío y rojo si contiene texto. Una entrega nueva sustituye el comentario
anterior; retirar el archivo en Portal del Alumno también lo elimina.

Antes de publicar, aplicar `supabase/migrations/202612130003_student_document_comments.sql`
en la base de este portal. El endpoint de Admin que usa la base de Portal del
Alumno reutiliza esa misma columna.

## Apps relacionadas

- [Robin Admin](../admin/README.md): panel interno, CRM administrativo y finanzas.
- [Robin Community](../community/README.md): The Robin Plan y su dominio de datos de suscripción.

Las descripciones principales están en `README.md`, `READMELONG.md` y `USERGUIDE.md`;
las guías técnicas y los mapas navegables viven bajo `docs/`.

## Repositorio público y licencia

El código es público, pero no tiene una licencia de código abierto. Consulta la [guía de publicación](../../docs/PUBLIC_REPOSITORY.md), [`LICENSE`](../../LICENSE) y [`SECURITY.md`](../../SECURITY.md). No publiques credenciales, datos personales ni exports.
