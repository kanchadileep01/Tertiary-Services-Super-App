/** Wrap user text for a LIKE '%...%' match, escaping wildcard characters. Always pass as a bound parameter. */
const likeContains = (s) => `%${String(s).replace(/[\\%_]/g, '\\$&')}%`;
module.exports = { likeContains };
