// Universities already present in the career library and recommendation catalogue.
const UNIVERSITIES = [
  ['Avans'],
  ['Delft University of Technology', 'Delft Univeristy', 'Delft University', 'TU Delft'],
  ['Eindhoven University of Technology', 'TU/e', 'TUE'],
  ['Erasmus University Rotterdam', 'Erasmus Rotterdam', 'Erasmus University'],
  ['Fontys'],
  ['Leiden University'],
  ['Maastricht University', 'UM'],
  ['Radboud University'],
  ['THUAS', 'The Hague University of Applied Sciences'],
  ['Tilburg University'],
  ['University of Amsterdam', 'UvA'],
  ['University of Groningen', 'Groningen University', 'RUG'],
  ['University of Twente', 'Twente University'],
  ['Utrecht University'],
  ['Vrije Universiteit Amsterdam', 'Vrije University', 'VU Amsterdam'],
  ['Wageningen University & Research'],
  ['Zuyd'],
];
const nameKey = (value) => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const aliases = new Map(UNIVERSITIES.flatMap(([name, ...variants]) => [name, ...variants].map((value) => [nameKey(value), name])));

function universityName(value) {
  const name = String(value || '').trim().replace(/\s+/g, ' ');
  return aliases.get(nameKey(name)) || name;
}

module.exports = { UNIVERSITIES, nameKey, universityName };
