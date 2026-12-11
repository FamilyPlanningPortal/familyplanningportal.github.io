export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const num = (v) => {
  const x = parseInt(v, 10);
  return Number.isFinite(x) ? x : 0;
};
export const fmtNum = (v) => num(v).toLocaleString('en-US');

const pad = (x) => String(x).padStart(2, '0');

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function toDate(v) {
  return v.length === 10 ? new Date(v + 'T00:00:00') : new Date(v);
}
export function fmtDate(v) {
  if (!v) return '—';
  return toDate(v).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
export function fmtLongDate(v) {
  if (!v) return '';
  return toDate(v).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

/** Local-time start/end of a month as ISO strings (for timestamptz filters). */
export function monthBounds(y, m) {
  return { start: new Date(y, m - 1, 1).toISOString(), end: new Date(y, m, 1).toISOString() };
}
export function lastDayOfMonth(y, m) {
  return new Date(y, m, 0);
}

export function expiryInfo(dateStr) {
  const today = new Date(todayISO() + 'T00:00:00');
  const d = new Date(dateStr + 'T00:00:00');
  const soon = new Date(today);
  soon.setMonth(soon.getMonth() + 3);
  if (d < today) return { key: 'expired', label: 'Expired', kind: 'bad' };
  if (d <= soon) return { key: 'soon', label: 'Expiring soon', kind: 'warn' };
  return { key: 'good', label: 'Good', kind: 'ok' };
}

export const chip = (label, kind = 'muted') => `<span class="chip chip-${kind}">${esc(label)}</span>`;

const STATUS = {
  none: ['Not started', 'muted'],
  draft: ['Draft', 'warn'],
  submitted: ['Submitted', 'info'],
  approved: ['Approved', 'ok'],
  returned: ['Returned', 'bad'],
  pending: ['Waiting for confirmation', 'warn'],
  received: ['Received', 'ok'],
};
export function statusChip(s) {
  const [label, kind] = STATUS[s] || [s, 'muted'];
  return chip(label, kind);
}

export function toast(msg, kind = 'ok') {
  const box = document.getElementById('toast');
  const el = document.createElement('div');
  el.className = 'toast toast-' + kind;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), kind === 'bad' ? 7000 : 3500);
}

export const errMsg = (e) => e?.message || String(e);

export function modal(html) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.closest('[data-close]')) close();
  });
  const first = wrap.querySelector('input,textarea,select,button');
  if (first) first.focus();
  return { el: wrap.querySelector('.modal'), close };
}

export function confirmBox(message, okLabel = 'OK', danger = false) {
  return new Promise((resolve) => {
    const m = modal(`
      <p class="modal-text">${esc(message)}</p>
      <div class="modal-actions">
        <button class="btn" data-close>Cancel</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="mOk">${esc(okLabel)}</button>
      </div>`);
    m.el.querySelector('#mOk').onclick = () => { m.close(); resolve(true); };
    m.el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => resolve(false)));
  });
}

export function promptBox(title, label, okLabel = 'OK') {
  return new Promise((resolve) => {
    const m = modal(`
      <h2 class="modal-title">${esc(title)}</h2>
      <label class="field">${esc(label)}<textarea id="mIn" rows="3"></textarea></label>
      <div class="modal-actions">
        <button class="btn" data-close>Cancel</button>
        <button class="btn btn-primary" id="mOk">${esc(okLabel)}</button>
      </div>`);
    m.el.querySelector('#mOk').onclick = () => {
      const v = m.el.querySelector('#mIn').value.trim();
      m.close();
      resolve(v);
    };
    m.el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => resolve(null)));
  });
}

/** Year + month <select> pair. */
export function monthPicker(y, m, idPrefix = 'mp') {
  const thisYear = new Date().getFullYear();
  const years = [];
  for (let yy = thisYear + 1; yy >= thisYear - 4; yy--) years.push(yy);
  return `
    <select id="${idPrefix}M" aria-label="Month" class="input">
      ${MONTHS.map((n, i) => `<option value="${i + 1}" ${i + 1 === m ? 'selected' : ''}>${n}</option>`).join('')}
    </select>
    <select id="${idPrefix}Y" aria-label="Year" class="input">
      ${years.map((yy) => `<option ${yy === y ? 'selected' : ''}>${yy}</option>`).join('')}
    </select>`;
}

export function bindMonthPicker(root, idPrefix, onChange) {
  const ms = root.querySelector('#' + idPrefix + 'M');
  const ys = root.querySelector('#' + idPrefix + 'Y');
  const fire = () => onChange(num(ys.value), num(ms.value));
  ms.onchange = fire;
  ys.onchange = fire;
}

/** Throws the Supabase error if present, returns data. */
export function must(res) {
  if (res.error) throw res.error;
  return res.data;
}
