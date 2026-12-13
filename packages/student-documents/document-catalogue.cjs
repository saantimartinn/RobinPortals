// Official request titles. File names belong to attachments, not new requests.
const COMMON_DOCUMENT_NAMES = [
  'DNI (parte frontal)',
  'DNI (parte trasera)',
  'Notas de 4º de la ESO o equivalentes',
  'Notas de 4º de la ESO o equivalentes - Traducción inglés',
  'Notas de 1º de bachillerato o equivalentes',
  'Notas de 1º de bachillerato o equivalentes - Traducción inglés',
  'Notas de 2º de bachillerato o equivalentes - 1er Trimestre',
  'Notas de 2º de bachillerato o equivalentes - 1er Trimestre - Traducción inglés',
  'Notas de 2º de bachillerato finales o equivalentes',
  'Notas de 2º de bachillerato finales o equivalentes - Traducción inglés',
  'Diploma ESO',
  'Diploma ESO - Traducción inglés',
  'CV',
  'Foto tipo retrato',
];

const UNIVERSITY_DOCUMENT_NAMES = {
  groningen: [
    'Statement of Graduation - Firmado y Sellado por el colegio - Groningen University',
    'Transferencia bancaria application fee - Groningen',
    'Comprobante de Transferencia bancaria application fee - Groningen',
  ],
  uva: ['Certificado PAU del colegio', 'UvA Requisitos - Informativo'],
  maastricht: [
    'Motivation Bullets', 'International Classroom Essay', 'Certified Statement of Grades', 'CV - UM',
    'Certificados y comprobantes de actividades mencionadas en CV', 'Permission for document verification',
    'UM Requisitos - Informativo',
  ],
  thuas: [
    'Statement of Graduation - Firmado y Sellado por el colegio - THUAS',
    'C1 - Título menos de 2 años en 09/27', 'Study Choice Check - Comprobante Screenshot',
  ],
  tilburg: [
    ...[1, 2, 3].flatMap(year => [`Notas de ${year}º de la ESO o equivalentes`, `Notas de ${year}º de la ESO o equivalentes - Traducción inglés`]),
    'Transferencia bancaria application fee - Tilburg', 'Comprobante de Transferencia bancaria application fee - Tilburg',
    'Statement of Graduation - Firmado y Sellado por el colegio - Tilburg University - PDF',
    'Motivation Bullets', 'Tilburg Requisitos - Informativo',
  ],
  eindhoven: [
    'Transferencia bancaria application fee - TUE', 'Comprobante de Transferencia bancaria application fee - TUE',
    'Graduation Statement - Firmado y Sellado por el colegio', 'TUE Requisitos - Informativo',
  ],
  radboud: [
    'Motivation Bullets', 'Transferencia bancaria application fee - Radboud University',
    'Comprobante de Transferencia bancaria application fee - Radboud University',
  ],
  twente: ['Planned University Entrance Exams', 'Final Year Subjects', 'Twente Requisitos - Informativo', 'Graduation Statement - Firmado y Sellado por el colegio'],
};

const ADDITIONAL_DOCUMENT_NAMES = [
  'C1', 'Cambridge C1 175 overall (each section 170) - o - IELTS 6.5 overall (each section 6.0)',
  'Lista de asignaturas cursándose en 2º de bachillerato - Firmado y Sellado por el colegio',
  'Examen de Matemáticas', 'Asignaturas Summary',
  'Statement of Graduation - Firmado y Sellado por el colegio - UNI',
  'Transferencia bancaria application fee - UNI', 'Comprobante de Transferencia bancaria application fee - UNI',
  'UNI Requisitos - Informativo', 'Motivation Bullets - NOMBRE CARRERA',
];

function nameKey(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/(\d)\s*[oº°ª](?=\s|$)/g, '$1').replace(/[^a-z0-9]+/g, ' ').trim();
}

function universityKey(value) {
  const key = nameKey(value);
  if (key.includes('groningen') || key === 'rug') return 'groningen';
  if (key.includes('maastricht') || key === 'um') return 'maastricht';
  if (key.includes('vrije') || key === 'vu' || key.startsWith('vu ')) return 'vrije';
  if (key.includes('amsterdam') || key === 'uva') return 'uva';
  if (key.includes('thuas') || key.includes('hague')) return 'thuas';
  if (key.includes('tilburg')) return 'tilburg';
  if (key.includes('eindhoven') || ['tu e', 'tue'].includes(key)) return 'eindhoven';
  if (key.includes('radboud') || key.includes('nijmegen')) return 'radboud';
  if (key.includes('twente')) return 'twente';
  if (key.includes('erasmus')) return 'erasmus';
  if (key.includes('delft')) return 'delft';
  return key || null;
}

const aliases = new Map();
for (const name of [...COMMON_DOCUMENT_NAMES, ...Object.values(UNIVERSITY_DOCUMENT_NAMES).flat(), ...ADDITIONAL_DOCUMENT_NAMES]) aliases.set(nameKey(name), name);
function alias(official, names) { for (const name of names) aliases.set(nameKey(name), official); }
alias('DNI (parte frontal)', ['DNI parte frontal', 'DNI anverso', 'DNI (anverso)']);
alias('DNI (parte trasera)', ['DNI parte de atrás', 'DNI (parte de atrás)', 'DNI reverso', 'DNI (reverso)']);
alias('Foto tipo retrato', ['Foto Retrato', 'Foto de Perfil', 'Foto tipo carnet']);
alias('CV', ['C.V.', 'Curriculum Vitae', 'Currículum']);
alias('C1', ['Certificado de Inglés (C1)']);
alias('Final Year Subjects', ['Final Year Subject Statement']);
alias('Graduation Statement - Firmado y Sellado por el colegio', ['gradutaion statement']);
alias('Asignaturas Summary', ['Asiganturas Summary']);

for (const year of [1, 2, 3, 4]) {
  for (const translation of ['', ' - Traducción inglés']) {
    const official = `Notas de ${year}º de la ESO o equivalentes${translation}`;
    alias(official, [`Notas de ${year}º de la ESO${translation}`, `Notas de ${year}º de la ESO o equivalente${translation}`]);
  }
}
for (const translation of ['', ' - Traducción inglés']) {
  alias(`Notas de 1º de bachillerato o equivalentes${translation}`, [`Notas de 1º de bachillerato${translation}`, `Notas de 1º de bachillerato o equivalente${translation}`]);
  alias(`Notas de 2º de bachillerato o equivalentes - 1er Trimestre${translation}`, [
    `Notas de 2º de bachillerato - 1er Trimestre${translation}`,
    `Notas de 2º de bachillerato o equivalente - 1er Trimestre${translation}`,
    `Notas de 2º de bachillerato - 1er Trimestre o equivalente${translation}`,
  ]);
  alias(`Notas de 2º de bachillerato finales o equivalentes${translation}`, [
    `Notas de 2º de bachillerato finales${translation}`, `Notas de 2º de bachillerato - Finales${translation}`,
    `Notas de 2º de bachillerato finales o equivalente${translation}`,
  ]);
}
alias('Comprobante de Transferencia bancaria application fee - Groningen', ['Comprobante de Transferencia bancaria application fee - Groningen University']);
alias('Graduation Statement - Firmado y Sellado por el colegio', ['Statement of Graduation - Firmado y Sellado por el colegio - TUE']);
alias('Comprobante de Transferencia bancaria application fee - TUE', [
  'Pago de la tasa de TUE - Subir el comprobante',
  'Comprobante de Transferencia bancaria application fee - Eindhoven (Industrial Engineering)',
  'Comprobante de Transferencia bancaria application fee - Eindhoven (Computer Science)',
]);
alias('CV', ['Guia CV Robin.pdf']);
alias('International Classroom Essay', ['International Classroom Essay.PDF']);
alias('Certified Statement of Grades', ['SBE-IB-Certified Statement of Grades 2027-2028']);
alias('CV - UM', ['SBE-IB-CV 2026-2027', 'Plantilla: SBE-IB-CV 2026-2027']);
alias('Certificados y comprobantes de actividades mencionadas en CV', ['SBE-IB-Supporting Documents.docx']);
alias('Permission for document verification', ['Permission for document verification.pdf (1).pdf']);
alias('Statement of Graduation - Firmado y Sellado por el colegio - THUAS', ['preliminary-graduation-statement2019_0']);
alias('Statement of Graduation - Firmado y Sellado por el colegio - Tilburg University - PDF', ['Statement-of-Educational-Institution-Highschool 2027.pages']);
alias('Planned University Entrance Exams', ['Planned University Entrance Exams PDF']);
alias('UM Requisitos - Informativo', ['Robin_Maastricht_University_Requisitos_Generales_Espana_2027.pdf - FINDER']);
alias('UvA Requisitos - Informativo', ['Robin_PPLE_UvA_Requisitos_Espana_2027 - FINDER']);
alias('Twente Requisitos - Informativo', ['General: Twente Requisitos Generales Bachillerato Espanol 2027']);

function officialDocumentName(value, { university, careerName } = {}) {
  const name = String(value || '').trim().replace(/\s+/g, ' ');
  const key = nameKey(name);
  const profile = universityKey(university);
  if (['application fee comprobante de pago', 'application fee comprobante del pago'].includes(key) && profile) {
    const receipt = UNIVERSITY_DOCUMENT_NAMES[profile]?.find(item => item.startsWith('Comprobante de Transferencia'));
    if (receipt) return receipt;
  }
  if (key === nameKey('Statement of Graduation - Firmado y Sellado por el colegio - UNI') && university) {
    return UNIVERSITY_DOCUMENT_NAMES[profile]?.find(item => /^(Statement of Graduation|Graduation Statement)/.test(item))
      || `Statement of Graduation - Firmado y Sellado por el colegio - ${String(university).trim()}`;
  }
  for (const prefix of ['Transferencia bancaria application fee', 'Comprobante de Transferencia bancaria application fee']) {
    if (key === nameKey(`${prefix} - UNI`) && university) {
      return UNIVERSITY_DOCUMENT_NAMES[profile]?.find(item => item.startsWith(`${prefix} -`)) || `${prefix} - ${String(university).trim()}`;
    }
  }
  if (key === nameKey('UNI Requisitos - Informativo') && university) {
    return UNIVERSITY_DOCUMENT_NAMES[profile]?.find(item => item.endsWith(' Requisitos - Informativo')) || `${String(university).trim()} Requisitos - Informativo`;
  }
  if (key === nameKey('Motivation Bullets - NOMBRE CARRERA') || key === nameKey('Motivation Bullets - NOMNRE CARRERA')) {
    return careerName ? `Motivation Bullets - ${String(careerName).trim()}` : 'Motivation Bullets';
  }
  const motivation = name.match(/^Motivation Bullets(?:\s*-\s*(.+))?$/i);
  if (motivation && profile && careerName && !['maastricht', 'tilburg', 'radboud'].includes(profile)
    && (!motivation[1] || universityKey(motivation[1]) === profile)) return `Motivation Bullets - ${String(careerName).trim()}`;
  return aliases.get(key) || name;
}

function canonicalDocument(value, context = {}) {
  const name = String(value.name || '');
  const signed = name.match(/\s*-\s*(Firmado y sellado en cada p[áa]gina)\s*$/i);
  const instructions = [String(value.instructions || '').trim(), signed?.[1]].filter(Boolean).join('\n');
  return { ...value, name: officialDocumentName(signed ? name.slice(0, signed.index) : name, context),
    ...(instructions ? { instructions } : {}) };
}

function defaultDocumentNames(level = 'grado', university = '', library = []) {
  if (level === 'maestria') return ['CV', 'Grado universitario', 'Transcript del grado universitario', 'Examen (si aplica)', 'Carta de motivación'];
  const key = universityKey(university);
  const common = key === 'maastricht' ? COMMON_DOCUMENT_NAMES.filter(name => name !== 'CV') : COMMON_DOCUMENT_NAMES;
  const careers = key ? library.filter(career => universityKey(career.university) === key) : [];
  const namesByCareer = careers.map(career => new Set((career.required_docs || []).filter(item => item.type !== 'event')
    .map(item => officialDocumentName(item.name, { university, careerName: career.name }))));
  const combinedLegacyNames = new Set(['DNI/Pasaporte', 'Notas de 2º de bachillerato', 'Notas de 2º de bachillerato o Equivalente'].map(nameKey));
  const inherited = namesByCareer.length ? [...namesByCareer[0]].filter(name => !combinedLegacyNames.has(nameKey(name)) && namesByCareer.every(names => names.has(name))) : [];
  return [...new Set([...common, ...(UNIVERSITY_DOCUMENT_NAMES[key] || []), ...inherited])];
}

function defaultCareerRequirements(level = 'grado', university = '', library = []) {
  const key = universityKey(university);
  return defaultDocumentNames(level, university, library).map(name => {
    const matches = library.filter(career => key && universityKey(career.university) === key)
      .flatMap(career => (career.required_docs || []).filter(item => item.type !== 'event'
        && officialDocumentName(item.name, { university }) === name && item.template_path));
    const paths = new Set(matches.map(item => item.template_path));
    const attachment = paths.size === 1 ? matches[0] : null;
    const requestName = name.startsWith('Motivation Bullets - ') && !['maastricht', 'tilburg', 'radboud'].includes(key)
      ? 'Motivation Bullets - NOMBRE CARRERA' : name;
    return { id: '', type: 'document', name: requestName, required: name !== 'Examen (si aplica)' && !name.endsWith(' - Informativo'),
      deadline: '', no_deadline: true,
      template_path: attachment?.template_path || null, template_filename: attachment?.template_filename || null,
      template_mime: attachment?.template_mime || null };
  });
}

function documentNameSuggestions(university = '') {
  const profile = universityKey(university);
  return [...new Set([...COMMON_DOCUMENT_NAMES, ...ADDITIONAL_DOCUMENT_NAMES,
    ...(profile ? UNIVERSITY_DOCUMENT_NAMES[profile] || [] : Object.values(UNIVERSITY_DOCUMENT_NAMES).flat())])];
}

function documentTypeKey(name, context = {}) {
  return nameKey(canonicalDocument({ name }, context).name);
}

function findDocumentType(catalogue, name, context = {}) {
  const key = documentTypeKey(name, context);
  return key ? (catalogue || []).find(item => item.name_key === key) || null : null;
}

module.exports = { COMMON_DOCUMENT_NAMES, UNIVERSITY_DOCUMENT_NAMES, ADDITIONAL_DOCUMENT_NAMES,
  nameKey, universityKey, officialDocumentName, canonicalDocument, defaultDocumentNames, defaultCareerRequirements, documentNameSuggestions, documentTypeKey, findDocumentType };
