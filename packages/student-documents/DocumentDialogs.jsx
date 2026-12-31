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

export function DocumentUploadDialog({ document, onUpload, onClose, multiple = false, append = false, confirmTemplate = false }) {
  useLocale();
  const [files, setFiles] = useState([]);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [delivered, setDelivered] = useState(false);
  async function submit(event) {
    event.preventDefault();
    if (!files.length || busy) return;
    if (files.length + (append ? document.files?.length || (document.has_file ? 1 : 0) : 0) > 10) {
      setError(t('Puedes entregar un máximo de 10 archivos por requisito.')); return;
    }
    setBusy(true); setError('');
    try {
      await onUpload(multiple ? files : files[0], comment);
      if (confirmTemplate && document.has_template) setDelivered(true);
      else onClose();
    }
    catch (error) { setError(error.message || t('No se pudo subir el documento. Vuelve a intentarlo.')); }
    finally { setBusy(false); }
  }
  if (delivered) return <DocumentDialog title={t('¿Has usado la plantilla?')} name={document.name} onClose={onClose}>
    <p className="document-template-reminder">{t('Este documento tenía una plantilla. ¿Has usado el formato correcto?')}</p>
    <footer className="document-dialog-actions">
      <button type="button" onClick={onClose}>{t('No')}</button>
      <button type="button" className="document-dialog-primary" onClick={onClose} autoFocus>{t('Sí')}</button>
    </footer>
  </DocumentDialog>;
  const title = append ? 'Añadir archivos' : document.has_file ? (multiple ? 'Sustituir archivos' : 'Sustituir archivo') : 'Subir documento';
  return <DocumentDialog title={t(title)} name={document.name} onClose={onClose} busy={busy}>
    <form onSubmit={submit} className="document-upload-form">
      <label>{t(multiple ? 'Archivos del documento' : 'Archivo del documento')}<input type="file" multiple={multiple} required disabled={busy} onChange={event => { setFiles(Array.from(event.target.files || [])); setError(''); }} /></label>
      {multiple && <p className="document-dialog-hint">{t('Puedes seleccionar varios archivos. Máximo 10 por requisito y 20 MB por archivo.')}</p>}
      {files.length > 1 && <ul className="document-selected-files">{files.map((file, index) => <li key={index}>{file.name}</li>)}</ul>}
      {append && document.has_file && <p className="document-dialog-hint">{t('Se conservarán los archivos que ya has entregado.')}</p>}
      <label>{t('Comentario para tu asesor (opcional)')}
        <textarea value={comment} onChange={event => setComment(event.target.value)} maxLength={2000} rows={4} disabled={busy} placeholder={t('Añade cualquier aclaración sobre este documento…')} />
      </label>
      <p className="document-dialog-hint">{t('Puedes subir el documento sin añadir un comentario.')} <span>{comment.length}/2000</span></p>
      {error && <p role="alert" className="document-dialog-error">{error}</p>}
      <footer className="document-dialog-actions">
        <button type="button" onClick={onClose} disabled={busy}>{t('Cancelar')}</button>
        <button type="submit" className="document-dialog-primary" disabled={busy || !files.length}>{t(busy ? 'Subiendo…' : append ? 'Añadir archivos' : 'Subir documento')}</button>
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
