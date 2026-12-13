import { useEffect, useId, useState } from 'react';
import { adminDataClient, type ReferralStudent } from '@/services/admin-data';

const normalized = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');

export function ReferralStudentPicker({ value, onChange, disabled = false }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const id = useId();
  const [students, setStudents] = useState<ReferralStudent[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true; setLoading(true); setError('');
    adminDataClient.listReferralStudents().then(rows => { if (active) setStudents(rows); })
      .catch(() => { if (active) setError('No se pudieron cargar los alumnos.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [retry]);
  const term = normalized(query.trim());
  const visible = students.filter(student => student.id === value || normalized(`${student.name} ${student.email}`).includes(term));
  return <div className="referral-student-picker">
    <label htmlFor={`${id}-search`}>Buscar alumno que refiere<input id={`${id}-search`} type="search" value={query} disabled={disabled || loading}
      onChange={event => setQuery(event.target.value)} placeholder="Nombre, apellidos o correo…" /></label>
    <label htmlFor={`${id}-student`}>¿De quién viene referido?<select id={`${id}-student`} required value={value} disabled={disabled || loading} onChange={event => onChange(event.target.value)}>
      <option value="" disabled>{loading ? 'Cargando alumnos…' : 'Selecciona una opción'}</option>
      <option value="none">NO VIENE DE UN ALUMNO</option>
      {visible.map(student => <option key={student.id} value={student.id}>{student.name}{student.email ? ` · ${student.email}` : ''}</option>)}
    </select></label>
    {!loading && !error && !visible.length && <p role="status">No hay alumnos que coincidan con la búsqueda.</p>}
    {error && <p role="alert">{error} <button type="button" disabled={disabled} onClick={() => setRetry(value => value + 1)}>Reintentar</button></p>}
    <p>{value === 'none' ? 'Esta opción no aplica ningún descuento.' : 'Cuando este lead pase a IN, el alumno acumulará 150 € de descuento en su tercer pago. Si no está disponible, el crédito quedará registrado pendiente.'}</p>
  </div>;
}
