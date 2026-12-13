# Descripciones de documentos

Portal y Robin Jr usan `document_catalogue` en su propia base de datos. Cada tipo
tiene `name_key`, nombre y descripción común; las solicitudes consultan ese
catálogo al listar documentos. Actualizar una descripción la muestra también en
las solicitudes antiguas, sin modificar archivos, fechas, estados o instrucciones.
Los nombres se normalizan con `documentTypeKey` del catálogo compartido, incluidas
las variantes oficiales como «Currículum» → «CV».

## Instalación

1. Aplicar `202612130001_document_descriptions.sql` a Portal y Robin Jr.
2. Desde la raíz, ejecutar `node dev/seed-document-catalogue.mjs portal` y
   `node dev/seed-document-catalogue.mjs robinjr`. Se utilizan las credenciales
   locales de servidor de Admin, sin imprimirlas.
3. Publicar las funciones y las interfaces juntas.

La inicialización incluye los tipos oficiales y los documentos ya existentes,
con descripción vacía y `legacy=true`. Repetirla no sobrescribe descripciones.
Las tablas tienen RLS; solo el servidor puede leer o escribir directamente.

## Uso

- La «i» naranja encima del estado abre la descripción en un diálogo accesible.
- Al seleccionar un tipo existente, su descripción se muestra bajo el nombre y
  antes del deadline. Si está vacía, aparece «Descripción pendiente».
- Un nombre nuevo exige entre 1 y 4000 caracteres de descripción. Se comprueba
  en la interfaz, la API y el catálogo de la base de datos.
- Añadir una solicitud nunca sobrescribe la descripción de un tipo existente.
  Los tipos nuevos quedan disponibles en las siguientes selecciones.
- `GET /api/admin/documents?catalogue=1` devuelve el catálogo solo a un asesor
  autenticado. Las respuestas de documentos incluyen `description`.

Los textos definitivos se pueden cargar posteriormente actualizando `description`
y `updated_at` por `name_key` en ambas bases. Las instrucciones particulares de
firma o certificación siguen en `documents.instructions`.

Validación: `node --test test/document-descriptions.test.cjs` desde `apps/portal/`.
