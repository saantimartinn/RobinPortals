export function documentDeadlineOptions(reference = new Date()) {
  const startYear = reference.getMonth() >= 4 ? reference.getFullYear() : reference.getFullYear() - 1;
  const formatter = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return [10, 11, 0, 1, 2, 3].map(month => {
    const date = new Date(Date.UTC(month >= 10 ? startYear : startYear + 1, month, 15));
    return { value: date.toISOString().slice(0, 10), label: formatter.format(date) };
  });
}
