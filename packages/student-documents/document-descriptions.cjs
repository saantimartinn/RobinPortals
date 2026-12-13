const { documentTypeKey, canonicalDocument, findDocumentType } = require('./document-catalogue.cjs');

async function listDocumentCatalogue(db) {
  const { data, error } = await db.from('document_catalogue').select('name_key,name,description').order('name');
  if (error) throw error;
  return data || [];
}

function describeDocuments(documents, catalogue) {
  return (documents || []).map(document => ({ ...document,
    description: findDocumentType(catalogue, document.name)?.description || '',
  }));
}

async function registerDocumentType(db, document, description, catalogue) {
  const name = canonicalDocument(document).name.trim();
  const name_key = documentTypeKey(name);
  if (!name_key || name.length > 500) throw Object.assign(new Error('invalid_document_name'), { statusCode: 400 });
  const known = findDocumentType(catalogue || await listDocumentCatalogue(db), name);
  if (known) return known;
  if (typeof description !== 'string' || !description.trim() || description.trim().length > 4000) {
    throw Object.assign(new Error('document_description_required'), { statusCode: 400 });
  }
  const { error } = await db.from('document_catalogue').upsert({ name_key, name, description: description.trim() }, { onConflict: 'name_key', ignoreDuplicates: true });
  if (error) throw error;
  const result = await db.from('document_catalogue').select('name_key,name,description').eq('name_key', name_key).single();
  if (result.error) throw result.error;
  return result.data;
}

module.exports = { listDocumentCatalogue, describeDocuments, registerDocumentType };
