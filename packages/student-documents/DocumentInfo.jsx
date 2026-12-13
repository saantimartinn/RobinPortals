import React, { useState } from 'react';
import { DocumentDescriptionDialog } from './DocumentDialogs.jsx';
import { t } from '../i18n/react.jsx';
import './document-descriptions.css';

export function DocumentInfo({ name, description = '' }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="document-info" aria-haspopup="dialog" onClick={() => setOpen(true)}
      aria-label={t('Información sobre {0}', [name])} title={t('Información sobre {0}', [name])}>
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7h.01" />
      </svg>
    </button>
    {open && <DocumentDescriptionDialog name={name} description={description} onClose={() => setOpen(false)} />}
  </>;
}
