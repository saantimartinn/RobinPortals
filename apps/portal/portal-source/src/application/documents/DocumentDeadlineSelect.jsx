import { documentDeadlineOptions } from './document-deadlines.js';

export function DocumentDeadlineSelect({ value = '', onChange, ...props }) {
  const options = documentDeadlineOptions();
  const legacy = value && !options.some(option => option.value === value);
  const date = new Date(`${value}T00:00:00Z`);
  const currentLabel = Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return <select {...props} value={value || ''} onChange={event => onChange(event.target.value)}>
    <option value="">Selecciona un deadline</option>
    {legacy && <option value={value} disabled>Fecha actual: {currentLabel}</option>}
    {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select>;
}
