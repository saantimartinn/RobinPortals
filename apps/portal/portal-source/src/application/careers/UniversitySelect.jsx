import { useState, useEffect, useId, useRef } from "react";
import { CheckCircle2, ChevronDown, Plus } from "lucide-react";

export function UniversitySelect({ buttonRef, value, options, disabled, onChange, onAdd }) {
  const fallbackRef = useRef(null);
  const triggerRef = buttonRef || fallbackRef;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrapperRef = useRef(null);
  const listRef = useRef(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    wrapperRef.current?.querySelector('.admin-university-menu')?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    const closeOutside = (event) => { if (!wrapperRef.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);
  useEffect(() => {
    const list = listRef.current;
    const option = list?.children[active];
    if (!open || !option) return;
    const row = option.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    if (row.top < bounds.top) list.scrollTop -= bounds.top - row.top;
    else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom;
  }, [open, active]);
  function show() { setActive(Math.max(0, options.indexOf(value))); setOpen(true); }
  function choose(index) { if (options[index]) { onChange(options[index]); setOpen(false); triggerRef.current?.focus(); } }
  function keyboard(event) {
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      if (!open) show();
      else setActive((index) => (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
    } else if (['Enter', ' '].includes(event.key)) {
      event.preventDefault();
      if (open) choose(active); else show();
    } else if (open && ['Home', 'End'].includes(event.key)) {
      event.preventDefault(); setActive(event.key === 'Home' ? 0 : options.length - 1);
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const index = options.findIndex((option) => option.toLocaleLowerCase('es').startsWith(event.key.toLocaleLowerCase('es')));
      if (index >= 0) { event.preventDefault(); setActive(index); setOpen(true); }
    }
  }
  return <div ref={wrapperRef} className="admin-university-select" onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }} onKeyDown={(event) => { if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); triggerRef.current?.focus(); } }}>
    <span id={`${id}-label`} className="text-sm text-slate-600">Universidad</span>
    <button ref={triggerRef} type="button" role="combobox" className="admin-university-trigger" disabled={disabled} aria-labelledby={`${id}-label`} aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-options`} aria-activedescendant={open ? `${id}-option-${active}` : undefined} onClick={() => open ? setOpen(false) : show()} onKeyDown={keyboard}>
      <span>{value || 'Selecciona una universidad'}</span><ChevronDown size={16} aria-hidden="true" />
    </button>
    {open && <div className="admin-university-menu">
      <ul ref={listRef} id={`${id}-options`} role="listbox" aria-labelledby={`${id}-label`} className="admin-university-options">
        {options.map((option, index) => <li key={option} id={`${id}-option-${index}`} role="option" aria-selected={value === option} data-active={active === index || undefined} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(index)}>
          <span>{option}</span>{value === option && <CheckCircle2 size={16} aria-hidden="true" />}
        </li>)}
      </ul>
      {onAdd && <button type="button" className="admin-university-add" onClick={() => { setOpen(false); onAdd(); }}><Plus size={16} aria-hidden="true" />Añadir universidad</button>}
    </div>}
  </div>;
}
