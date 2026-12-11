// Shared app state, filled in after login.
export const state = {
  session: null,
  profile: null,       // { id, email, full_name, role, barangay_id, barangay }
  settings: null,      // region, province, facility_name, noted_by_*
  commodities: [],     // active commodities, in form order
  allCommodities: [],
  barangays: [],
};

export function go(name, params) {
  const q = params ? '?' + new URLSearchParams(params).toString() : '';
  const next = '#' + name + q;
  if (location.hash === next) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = next;
}

export function currentMonth() {
  const d = new Date();
  return { y: d.getFullYear(), m: d.getMonth() + 1 };
}
