import { useEffect, useId, useRef, useState } from 'react';
import { t, useLocale } from '../i18n/react.jsx';
import './documents.css';

function DocumentDialog({ title, name, onClose, busy = false, children }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="document-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onClick={event => {
      if (event.target !== event.currentTarget || busy) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
    }}>
    <header className="document-dialog-heading"><div><h2 id={titleId}>{title}</h2><p>{name}</p></div>
      <button type="button" className="document-dialog-close" onClick={onClose} disabled={busy} aria-label={t('Cerrar')}><span aria-hidden="true">×</span></button>
    </header>
    {children}
  </dialog>;
}

export function DocumentDescriptionDialog({ name, description, onClose }) {
  useLocale();
  return <DocumentDialog title={t('Descripción del documento')} name={name} onClose={onClose}>
    <p className="document-comment-text">{description || t('Descripción pendiente.')}</p>
    <footer className="document-dialog-actions"><button type="button" onClick={onClose}>{t('Cerrar')}</button></footer>
  </DocumentDialog>;
}

export function DocumentUploadDialog({ document, onUpload, onClose }) {
  useLocale();
  const [file, setFile] = useState(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    if (!file || busy) return;
    setBusy(true); setError('');
    try { await onUpload(file, comment); onClose(); }
    catch (error) { setError(error.message || t('No se pudo subir el documento. Vuelve a intentarlo.')); }
    finally { setBusy(false); }
  }
  return <DocumentDialog title={t(document.has_file ? 'Sustituir archivo' : 'Subir documento')} name={document.name} onClose={onClose} busy={busy}>
    <form onSubmit={submit} className="document-upload-form">
      <label>{t('Archivo del documento')}<input type="file" required disabled={busy} onChange={event => { setFile(event.target.files?.[0] || null); setError(''); }} /></label>
      <label>{t('Comentario para tu asesor (opcional)')}
        <textarea value={comment} onChange={event => setComment(event.target.value)} maxLength={2000} rows={4} disabled={busy} placeholder={t('Añade cualquier aclaración sobre este documento…')} />
      </label>
      <p className="document-dialog-hint">{t('Puedes subir el documento sin añadir un comentario.')} <span>{comment.length}/2000</span></p>
      {error && <p role="alert" className="document-dialog-error">{error}</p>}
      <footer className="document-dialog-actions">
        <button type="button" onClick={onClose} disabled={busy}>{t('Cancelar')}</button>
        <button type="submit" className="document-dialog-primary" disabled={busy || !file}>{t(busy ? 'Subiendo…' : 'Subir documento')}</button>
      </footer>
    </form>
  </DocumentDialog>;
}

export function DocumentCommentButton({ document }) {
  useLocale();
  const [open, setOpen] = useState(false);
  const comment = document.student_comment?.trim() || '';
  return <>
    <button type="button" className={`document-comment-button${comment ? ' has-comment' : ''}`} aria-haspopup="dialog"
      aria-label={t('Ver comentario del alumno sobre {0}', [document.name])} onClick={() => setOpen(true)}>
      {t('Comentario')}
    </button>
    {open && <DocumentDialog title={t('Comentario del alumno')} name={document.name} onClose={() => setOpen(false)}>
      <p className="document-comment-text">{comment || t('El alumno no ha añadido ningún comentario.')}</p>
      <footer className="document-dialog-actions"><button type="button" onClick={() => setOpen(false)}>{t('Cerrar')}</button></footer>
    </DocumentDialog>}
  </>;
}
