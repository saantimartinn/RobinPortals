/** Keep billing in sync with assigned careers; more than three use the three-career plan. */
async function syncAssignedCareerCount(sb, user) {
  const { data: assignments, error } = await sb.from('client_careers')
    .select('career_template_id').eq('user_id', user.id);
  if (error) throw error;
  const count = new Set((assignments || []).map(row => row.career_template_id)).size;
  // Before the advisor assigns careers, preserve the initial package chosen at signup.
  const num = Math.min(3, Math.max(1, count || Number(user.num_carreras) || 1));
  if (Number(user.num_carreras) !== num) {
    const { error: updateError } = await sb.from('users').update({ num_carreras: num }).eq('id', user.id);
    if (updateError) throw updateError;
  }
  return num;
}

module.exports = { syncAssignedCareerCount };
