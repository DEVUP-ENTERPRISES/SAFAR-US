const NAMES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE',
  'district of columbia': 'DC', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA',
  kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN',
  mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ',
  'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR',
  pennsylvania: 'PA', 'puerto rico': 'PR', 'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN',
  texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY',
};
const CODES = new Set(Object.values(NAMES));

/** The car's state: the saved one, else read from its address ("…, Dallas, Texas, United States" or "…, Irving, TX 75038"). */
export function stateOf(loc?: { state?: string; address?: string }): string | undefined {
  if (loc?.state?.trim()) return loc.state.trim().toUpperCase();
  const parts = (loc?.address ?? '').split(',').map((p) => p.trim()).reverse();
  for (const p of parts) {
    const name = NAMES[p.toLowerCase()];
    if (name) return name;
    const code = /^([A-Z]{2})(\s+\d{5}(-\d{4})?)?$/.exec(p)?.[1];
    if (code && CODES.has(code)) return code;
  }
  return undefined;
}
