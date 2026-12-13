import React from 'react';
import catalogueHelpers from './document-catalogue.cjs';
import './document-descriptions.css';

export function DocumentDescriptionField({ name, catalogue, value, onChange, context = {} }) {
  if (!name.trim()) return null;
  const known = catalogueHelpers.findDocumentType(catalogue, name, context);
  if (known) return <div className="document-description-field">
    <span>Descripción</span><p>{known.description || 'Descripción pendiente.'}</p>
  </div>;
  return <label className="document-description-field">Descripción (obligatoria para un documento nuevo)
    <textarea aria-label="Descripción del documento" value={value || ''} onChange={event => onChange(event.target.value)}
      required maxLength={4000} rows={3} placeholder="Explica qué documento es y para qué se necesita." />
  </label>;
}
