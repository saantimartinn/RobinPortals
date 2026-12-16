// CRM snapshots use these IDs; comments added to a client use portal:<uuid>.
export function isLeadNote(note) {
  return /^(comment|event|contact):/.test(String(note?.id || ''));
}
