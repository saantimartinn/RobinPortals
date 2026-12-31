# Prueba local de documentos

Desde la raíz del monorepo:

```bash
VITE_ENABLE_LOCAL_PREVIEW=1 npm --prefix apps/portal/portal-source run build -- --outDir "$PWD/.netlify/document-preview-dist"
npm --prefix apps/portal/portal-source run preview -- --host 127.0.0.1 --port 8898 --strictPort --outDir "$PWD/.netlify/document-preview-dist"
```

Abre http://127.0.0.1:8898/portal/?preview=client y entra en **Documentos**.

- **Subir** permite seleccionar varios archivos. **+** añade archivos conservando los anteriores.
- **Descargar plantilla** destaca en dorado y pulsa suavemente; respeta movimiento reducido.
- Una entrega con plantilla muestra la pregunta sobre el formato. Tanto **Sí** como **No** cierran el aviso sin retirar la entrega.
- El certificado académico permite probar la plantilla y el documento de identidad permite probar una entrega sin ella.

Se usan datos ficticios y archivos temporales en el navegador; recargar reinicia la demostración. Las demás escrituras del preview siguen bloqueadas. No se envían correos ni se accede a Storage.

La migración `20261231091703_document_multiple_files.sql` está preparada para guardar adjuntos en el mismo requisito. No se ha aplicado a ninguna base remota.

Validación del flujo y de la migración con PostgreSQL en memoria:

```bash
node --test apps/portal/test/student-document-files.test.cjs apps/portal/test/student-document-upload-client.test.cjs
```
