// Browser API client for documents; keeps endpoint and fetch details out of the screens.
import { api } from "./core.js";

import { cancelDirectUpload, uploadFileDirect } from "./uploads.js";
import { getLocalPreviewResponse } from '../preview-api.js';

// ----- DOCUMENTOS -----
export async function documentsList() { return api.get("/api/documents"); }
export async function adminDocumentCatalogue() { return api.get('/api/admin/documents?catalogue=1'); }
export async function documentsGet(id) { return api.get("/api/documents/get?id=" + encodeURIComponent(id)); }
export async function documentsRemoveFile(id, uploadedAt) {
  return api.post('/api/documents/remove-file', { id, uploaded_at: uploadedAt || null });
}
export async function documentsUpload(documentId, file, comment = '', { append = false } = {}) {
  const files = Array.isArray(file) ? file : [file];
  if (!files.length || files.length > 10) throw new Error('Puedes entregar un máximo de 10 archivos por requisito.');
  for (const item of files) {
    if (!item || !item.size) throw new Error('Archivo vacío o inválido.');
    if (item.size > 20 * 1024 * 1024) throw new Error('El archivo supera el máximo de 20 MB.');
  }
  const preview = await getLocalPreviewResponse('POST', '/api/documents/upload', { id: documentId, files, student_comment: comment, append });
  if (preview?.active) return preview.data;
  const uploads = [];
  try {
    for (const item of files) uploads.push(await uploadFileDirect(item, { purpose: 'document', document_id: documentId }));
  } catch (error) {
    await Promise.all(uploads.map(cancelDirectUpload));
    throw error;
  }
  // The confirmation endpoint owns cleanup once all files have been uploaded.
  return api.post('/api/documents/upload', { id: documentId, append, student_comment: comment,
    files: uploads.map(upload => ({ file_path: upload.path, file_filename: upload.filename, file_mime: upload.mime, file_size: upload.size })) });
}
export async function adminDocumentsList(userId) { return api.get("/api/admin/documents?user_id=" + encodeURIComponent(userId)); }
export async function adminDocumentsReview(id, decision, reason) {
  return api.post("/api/admin/documents/review", { id, decision, rejection_reason: reason });
}
export async function adminDocumentsAdd(payload, templateFile) {
  if (!templateFile) return api.post("/api/admin/documents/add", payload);
  const upload = await uploadFileDirect(templateFile, {
    purpose: payload.scope === 'university' ? 'career_template' : "document_template",
    user_id: payload.user_id,
  });
  return api.post("/api/admin/documents/add", {
    ...payload,
    template_path: upload.path,
    template_filename: upload.filename,
    template_mime: upload.mime,
    template_size: upload.size,
  });
}
export async function adminDocumentsDelete(id, type = 'document') { return api.post("/api/admin/documents/delete", { id, type }); }

