import { sb } from './supa.js';
import { state } from './store.js';
import { must } from './util.js';

// Reloads settings, commodities and barangays into state.
export async function loadRefs() {
  const [s, c, b] = await Promise.all([
    sb.from('settings').select('*').eq('id', 1).single(),
    sb.from('commodities').select('*').order('sort_order').order('id'),
    sb.from('barangays').select('*').order('name'),
  ]);
  state.settings = must(s);
  state.allCommodities = must(c);
  state.commodities = state.allCommodities.filter((x) => x.active);
  state.barangays = must(b);
}
