// Admin screens: Dashboard, Supply Inventory, Distribute, Reports, Accounts, Settings.
import { sb } from './supa.js';
import { state, go, currentMonth } from './store.js';
import { loadRefs } from './refs.js';
import {
  esc, num, fmtNum, fmtDate, MONTHS, todayISO, expiryInfo, chip, statusChip,
  toast, errMsg, confirmBox, promptBox, monthPicker, bindMonthPicker, must,
} from './util.js';
import {
  loadReport, reportTableHTML, printForm, notedBy, commodityLabel,
} from './report.js';

const header = (crumb, title, right = '') => `
  <header class="page-head">
    <div><div class="crumb">Admin · ${esc(crumb)}</div><h1>${esc(title)}</h1></div>
    <div class="row gap wrap">${right}</div>
  </header>`;

const commodityOptions = (sel, all = false) =>
  (all ? state.allCommodities : state.commodities)
    .map((c) => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(commodityLabel(c))}</option>`).join('');
const barangayOptions = (sel) =>
  state.barangays.map((b) => `<option value="${b.id}" ${b.id === sel ? 'selected' : ''}>${esc(b.name)}</option>`).join('');

/* ---------------- Dashboard ---------------- */

export async function dashboard(view) {
  const { y, m } = currentMonth();
  const [stockRes, repRes, pendRes] = await Promise.all([
    sb.from('batch_stock').select('*'),
    sb.from('monthly_reports').select('id, barangay_id, year, month, status, submitted_at')
      .in('status', ['submitted']).order('submitted_at'),
    sb.from('distributions').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
  ]);
  const stock = must(stockRes);
  const awaiting = must(repRes);
  if (pendRes.error) throw pendRes.error;
  const thisMonth = must(await sb.from('monthly_reports').select('barangay_id, status')
    .eq('year', y).eq('month', m));

  const live = stock.filter((b) => b.remaining > 0);
  const expired = live.filter((b) => expiryInfo(b.expiry_date).key === 'expired');
  const soon = live.filter((b) => expiryInfo(b.expiry_date).key === 'soon');
  const done = thisMonth.filter((r) => ['submitted', 'approved'].includes(r.status)).length;

  const byCom = {};
  for (const b of live) {
    if (expiryInfo(b.expiry_date).key === 'expired') continue;
    byCom[b.commodity_id] = (byCom[b.commodity_id] || 0) + b.remaining;
  }
  const bName = (id) => state.barangays.find((b) => b.id === id)?.name || '—';

  view.innerHTML = `
    ${header('Dashboard', 'Dashboard', '<a class="btn btn-primary" href="#inventory">+ Encode New Batch</a>')}
    <section class="grid-4">
      <div class="card stat"><div class="stat-label">Batches with stock</div><div class="stat-value">${live.length - expired.length}</div></div>
      <div class="card stat"><div class="stat-label">Expiring within 3 months</div><div class="stat-value warn">${soon.length}</div></div>
      <div class="card stat"><div class="stat-label">Expired, still on hand</div><div class="stat-value bad">${expired.length}</div></div>
      <div class="card stat"><div class="stat-label">${MONTHS[m - 1]} reports in</div><div class="stat-value">${done} <span class="stat-of">of ${state.barangays.length} barangays</span></div></div>
    </section>

    <section class="stack">
      <h2>Stock at RHU / SHC <span class="muted small">(not expired, not yet distributed)</span></h2>
      <div class="grid-4">
        ${state.commodities.map((c) => `<div class="card mini">
          <div class="mini-name">${esc(c.name)}</div>
          <div class="mini-val">${fmtNum(byCom[c.id] || 0)} <span>${esc(c.unit)}</span></div>
        </div>`).join('')}
      </div>
    </section>

    <section class="grid-2">
      <div class="card stack">
        <h2>Reports waiting for review</h2>
        ${awaiting.length ? `<table class="t plain"><tbody>${awaiting.map((r) => `<tr>
          <th scope="row">${esc(bName(r.barangay_id))}</th><td>${MONTHS[r.month - 1]} ${r.year}</td>
          <td><a href="#reports?y=${r.year}&m=${r.month}&b=${r.barangay_id}">Review</a></td></tr>`).join('')}</tbody></table>`
          : '<p class="muted">Nothing waiting.</p>'}
      </div>
      <div class="card stack">
        <h2>Alerts</h2>
        <p>${chip(`${pendRes.count || 0} deliveries not yet confirmed by barangays`, pendRes.count ? 'warn' : 'muted')}</p>
        ${expired.map((b) => `<div class="notice notice-bad"><div><b>${esc(b.commodity_name)}</b> ${esc(b.brand_name)} (LOT ${esc(b.lot_no)}) expired ${fmtDate(b.expiry_date)} · ${fmtNum(b.remaining)} ${esc(b.unit)} left. Pull out.</div></div>`).join('')}
        ${soon.map((b) => `<div class="notice notice-warn"><div><b>${esc(b.commodity_name)}</b> ${esc(b.brand_name)} (LOT ${esc(b.lot_no)}) expires ${fmtDate(b.expiry_date)} · ${fmtNum(b.remaining)} ${esc(b.unit)} left. Distribute first.</div></div>`).join('')}
        ${!expired.length && !soon.length ? '<p class="muted">No expiry alerts.</p>' : ''}
      </div>
    </section>`;
}

/* ---------------- Supply Inventory ---------------- */

export async function inventory(view, params) {
  const batches = must(await sb.from('batch_stock').select('*')
    .order('sort_order').order('expiry_date'));
  const editing = params.edit ? batches.find((b) => b.id === num(params.edit)) : null;
  const f = editing || { commodity_id: state.commodities[0]?.id, source: 'DOH Central', date_received: todayISO() };

  view.innerHTML = `
    ${header('Family Planning Supplies', 'Supply Inventory', '<button class="btn" id="csv">Export CSV</button>')}
    <div class="split">
      <section class="split-main stack">
        <div class="row gap wrap">
          <input class="input grow" id="q" placeholder="Search brand, batch # or LOT #" aria-label="Search">
          <select class="input" id="fc" aria-label="Commodity"><option value="">All commodities</option>${commodityOptions(null, true)}</select>
          <select class="input" id="fs" aria-label="Status">
            <option value="">All status</option><option value="good">Good</option><option value="soon">Expiring soon</option>
            <option value="expired">Expired</option><option value="empty">Used up</option>
          </select>
        </div>
        <div class="table-scroll"><table class="t">
          <thead><tr>
            <th scope="col" style="width:14%">Commodity</th><th scope="col" style="width:12%">Brand Name</th>
            <th scope="col" style="width:9%">Batch #</th><th scope="col" style="width:9%">LOT #</th>
            <th scope="col" style="width:11%">Expiry Date</th><th scope="col" style="width:8%" class="num">Quantity</th>
            <th scope="col" style="width:9%" class="num">Distributed</th><th scope="col" style="width:9%" class="num">Remaining</th>
            <th scope="col" style="width:11%">Status</th><th scope="col" style="width:8%"><span class="sr">Actions</span></th>
          </tr></thead>
          <tbody id="rows"></tbody>
        </table></div>
      </section>

      <aside class="card split-side stack">
        <h2>${editing ? 'Edit Batch' : 'Encode New Batch'}</h2>
        <form id="bf" class="stack">
          <label class="field">Commodity<select class="input" name="commodity_id" required>${commodityOptions(f.commodity_id, !!editing)}</select></label>
          <label class="field">Brand Name<input class="input" name="brand_name" required value="${esc(f.brand_name || '')}"></label>
          <div class="grid-2 tight">
            <label class="field">Batch #<input class="input" name="batch_no" value="${esc(f.batch_no || '')}"></label>
            <label class="field">LOT #<input class="input" name="lot_no" value="${esc(f.lot_no || '')}"></label>
            <label class="field">Expiry Date<input class="input" type="date" name="expiry_date" required value="${esc(f.expiry_date || '')}"></label>
            <label class="field">Quantity<input class="input" type="number" min="1" name="quantity" required value="${esc(f.quantity || '')}"></label>
          </div>
          <fieldset class="field seg"><legend>Source</legend>
            <label><input type="radio" name="source" value="DOH Central" ${f.source === 'DOH Central' ? 'checked' : ''}><span>DOH</span></label>
            <label><input type="radio" name="source" value="Others" ${f.source === 'Others' ? 'checked' : ''}><span>Others</span></label>
          </fieldset>
          <label class="field">Date Received<input class="input" type="date" name="date_received" required value="${esc(f.date_received || '')}"></label>
          <label class="field">Notes<input class="input" name="notes" value="${esc(f.notes || '')}"></label>
          ${editing ? `<div class="note">Distributed: <b>${fmtNum(editing.distributed)}</b> · Remaining: <b>${fmtNum(editing.remaining)}</b></div>`
            : '<div class="note">Remaining is automatic: Quantity − Distributed.</div>'}
          <button class="btn btn-primary btn-block" type="submit">${editing ? 'Save Changes' : 'Save Batch'}</button>
          ${editing ? '<a class="btn btn-block" href="#inventory">Cancel</a>' : ''}
        </form>
      </aside>
    </div>`;

  const statusOf = (b) => (b.remaining <= 0 ? { key: 'empty', label: 'Used up', kind: 'muted' } : expiryInfo(b.expiry_date));

  const draw = () => {
    const q = view.querySelector('#q').value.trim().toLowerCase();
    const fc = num(view.querySelector('#fc').value);
    const fs = view.querySelector('#fs').value;
    const list = batches.filter((b) => (!fc || b.commodity_id === fc)
      && (!fs || statusOf(b).key === fs)
      && (!q || [b.brand_name, b.batch_no, b.lot_no].some((v) => (v || '').toLowerCase().includes(q))));
    view.querySelector('#rows').innerHTML = list.map((b) => {
      const st = statusOf(b);
      const expCls = st.key === 'expired' ? 'bad' : st.key === 'soon' ? 'warn' : '';
      return `<tr>
        <th scope="row">${esc(b.commodity_name)}<div class="sub">${esc(b.unit)}</div></th>
        <td>${esc(b.brand_name)}</td><td>${esc(b.batch_no)}</td><td>${esc(b.lot_no)}</td>
        <td class="${expCls}">${fmtDate(b.expiry_date)}</td>
        <td class="num">${fmtNum(b.quantity)}</td><td class="num">${fmtNum(b.distributed)}</td>
        <td class="num strong">${fmtNum(b.remaining)}</td>
        <td>${chip(st.label, st.kind)}</td>
        <td><div class="row gap-sm">
          <a class="icon-btn" href="#inventory?edit=${b.id}" aria-label="Edit batch">${ICON_EDIT}</a>
          ${b.distributed === 0 ? `<button class="icon-btn" data-del="${b.id}" aria-label="Delete batch">${ICON_DEL}</button>` : ''}
        </div></td>
      </tr>`;
    }).join('') || '<tr><td colspan="10" class="muted">No batches found.</td></tr>';
    view.querySelectorAll('[data-del]').forEach((btn) => {
      btn.onclick = async () => {
        if (!await confirmBox('Delete this batch? This cannot be undone.', 'Delete', true)) return;
        const { error } = await sb.from('supply_batches').delete().eq('id', num(btn.dataset.del));
        if (error) return toast(errMsg(error), 'bad');
        toast('Batch deleted.');
        inventory(view, {});
      };
    });
  };
  ['#q', '#fc', '#fs'].forEach((s) => view.querySelector(s).addEventListener('input', draw));
  draw();

  view.querySelector('#csv').onclick = () => {
    const head = ['Commodity', 'Unit', 'Brand Name', 'Batch #', 'LOT #', 'Expiry Date', 'Quantity', 'Distributed', 'Remaining', 'Source', 'Date Received'];
    const lines = batches.map((b) => [b.commodity_name, b.unit, b.brand_name, b.batch_no, b.lot_no, b.expiry_date,
      b.quantity, b.distributed, b.remaining, b.source, b.date_received]);
    downloadCSV(`fp-inventory-${todayISO()}.csv`, [head, ...lines]);
  };

  view.querySelector('#bf').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    const row = {
      commodity_id: num(fd.commodity_id), brand_name: fd.brand_name.trim(), batch_no: fd.batch_no.trim(),
      lot_no: fd.lot_no.trim(), expiry_date: fd.expiry_date, quantity: num(fd.quantity),
      source: fd.source, date_received: fd.date_received, notes: fd.notes.trim(),
    };
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    const res = editing
      ? await sb.from('supply_batches').update(row).eq('id', editing.id)
      : await sb.from('supply_batches').insert(row);
    if (res.error) { btn.disabled = false; return toast(errMsg(res.error), 'bad'); }
    toast(editing ? 'Batch updated.' : 'Batch saved.');
    if (editing) go('inventory'); else inventory(view, {});
  };
}

/* ---------------- Distribute ---------------- */

export async function distribute(view) {
  const [stockRes, distRes] = await Promise.all([
    sb.from('batch_stock').select('*').gt('remaining', 0).gte('expiry_date', todayISO()).order('expiry_date'),
    sb.from('distributions')
      .select('id, quantity, date_sent, status, received_at, barangay_id, batch:supply_batches(brand_name, lot_no, commodity_id)')
      .order('created_at', { ascending: false }).limit(100),
  ]);
  const stock = must(stockRes);
  const dists = must(distRes);
  const bName = (id) => state.barangays.find((b) => b.id === id)?.name || '—';
  const cName = (id) => state.allCommodities.find((c) => c.id === id)?.name || '—';

  view.innerHTML = `
    ${header('Distribute', 'Distribute to Barangay')}
    ${!state.barangays.length ? '<div class="alert alert-info">Add barangays first in <a href="#accounts">Barangays &amp; Accounts</a>.</div>' : ''}
    <div class="split">
      <aside class="card split-side stack">
        <h2>New Distribution</h2>
        <form id="df" class="stack">
          <label class="field">Barangay<select class="input" name="barangay_id" required><option value="">Choose barangay…</option>${barangayOptions()}</select></label>
          <label class="field">Commodity<select class="input" name="commodity_id" id="dc">${commodityOptions()}</select></label>
          <div class="field"><span>Batch <span class="muted small">(nearest expiry first)</span></span><div id="batches" class="stack-sm"></div></div>
          <div class="grid-2 tight">
            <label class="field">Quantity<input class="input" type="number" min="1" name="quantity" id="dq" required></label>
            <label class="field">Date Sent<input class="input" type="date" name="date_sent" required value="${todayISO()}"></label>
          </div>
          <label class="field">Notes<input class="input" name="notes"></label>
          <button class="btn btn-primary btn-block" type="submit">Send to Barangay</button>
        </form>
      </aside>
      <section class="split-main stack">
        <h2>Recent distributions</h2>
        <div class="table-scroll"><table class="t">
          <thead><tr>
            <th scope="col" style="width:12%">Date Sent</th><th scope="col" style="width:18%">Barangay</th>
            <th scope="col" style="width:16%">Commodity</th><th scope="col" style="width:16%">Brand / LOT</th>
            <th scope="col" style="width:10%" class="num">Qty</th><th scope="col" style="width:20%">Status</th>
            <th scope="col" style="width:8%"><span class="sr">Actions</span></th>
          </tr></thead>
          <tbody>${dists.map((d) => `<tr>
            <td>${fmtDate(d.date_sent)}</td><th scope="row">${esc(bName(d.barangay_id))}</th>
            <td>${esc(cName(d.batch?.commodity_id))}</td><td>${esc(d.batch?.brand_name)}<div class="sub">LOT ${esc(d.batch?.lot_no)}</div></td>
            <td class="num strong">${fmtNum(d.quantity)}</td>
            <td>${d.status === 'pending' ? statusChip('pending') : chip('Received ' + fmtDate(d.received_at), 'ok')}</td>
            <td>${d.status === 'pending' ? `<button class="icon-btn" data-del="${d.id}" aria-label="Cancel distribution">${ICON_DEL}</button>` : ''}</td>
          </tr>`).join('') || '<tr><td colspan="7" class="muted">No distributions yet.</td></tr>'}</tbody>
        </table></div>
      </section>
    </div>`;

  const drawBatches = () => {
    const cid = num(view.querySelector('#dc').value);
    const list = stock.filter((b) => b.commodity_id === cid);
    view.querySelector('#batches').innerHTML = list.length ? list.map((b, i) => {
      const st = expiryInfo(b.expiry_date);
      return `<label class="pick"><input type="radio" name="batch_id" value="${b.id}" data-max="${b.remaining}" ${i === 0 ? 'checked' : ''} required>
        <span><b>${esc(b.brand_name)}</b> · LOT ${esc(b.lot_no)} · Batch ${esc(b.batch_no)}<br>
        <span class="small">Exp ${fmtDate(b.expiry_date)} ${st.key === 'soon' ? chip('soon', 'warn') : ''} · <b>${fmtNum(b.remaining)}</b> ${esc(b.unit)} left · ${esc(b.source === 'DOH Central' ? 'DOH' : b.source)}</span></span></label>`;
    }).join('') : '<p class="muted small">No usable stock for this commodity. Encode a batch in Supply Inventory.</p>';
    setMax();
    view.querySelectorAll('[name=batch_id]').forEach((r) => { r.onchange = setMax; });
  };
  const setMax = () => {
    const r = view.querySelector('[name=batch_id]:checked');
    const q = view.querySelector('#dq');
    if (r) q.max = r.dataset.max; else q.removeAttribute('max');
  };
  view.querySelector('#dc').onchange = drawBatches;
  drawBatches();

  view.querySelector('#df').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    if (!fd.batch_id) return toast('Choose a batch.', 'bad');
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    const { error } = await sb.from('distributions').insert({
      batch_id: num(fd.batch_id), barangay_id: num(fd.barangay_id), quantity: num(fd.quantity),
      date_sent: fd.date_sent, notes: fd.notes.trim(),
    });
    if (error) { btn.disabled = false; return toast(errMsg(error), 'bad'); }
    toast(`Sent to ${bName(num(fd.barangay_id))}. They'll confirm when it arrives.`);
    distribute(view);
  };

  view.querySelectorAll('[data-del]').forEach((btn) => {
    btn.onclick = async () => {
      if (!await confirmBox('Cancel this distribution? The stock goes back to the batch.', 'Cancel distribution', true)) return;
      const { error } = await sb.from('distributions').delete().eq('id', num(btn.dataset.del));
      if (error) return toast(errMsg(error), 'bad');
      toast('Distribution cancelled.');
      distribute(view);
    };
  });
}

/* ---------------- Barangay Reports ---------------- */

export async function reports(view, params) {
  const now = currentMonth();
  const y = num(params.y) || now.y;
  const m = num(params.m) || now.m;
  if (params.b) return reportDetail(view, y, m, num(params.b));
  if (params.consolidated) return consolidated(view, y, m);

  const reps = must(await sb.from('monthly_reports').select('id, barangay_id, status, submitted_at, prepared_by_name')
    .eq('year', y).eq('month', m));
  const byB = Object.fromEntries(reps.map((r) => [r.barangay_id, r]));
  const inCount = reps.filter((r) => ['submitted', 'approved'].includes(r.status)).length;

  view.innerHTML = `
    ${header('Barangay Reports', 'Barangay Reports', `
      ${monthPicker(y, m, 'ar')}
      <a class="btn btn-primary" href="#reports?y=${y}&m=${m}&consolidated=1">Consolidated Report</a>`)}
    <p class="muted">${inCount} of ${state.barangays.length} barangays submitted for ${MONTHS[m - 1]} ${y}.</p>
    <div class="table-scroll"><table class="t">
      <thead><tr>
        <th scope="col" style="width:26%">Barangay</th><th scope="col" style="width:20%">Status</th>
        <th scope="col" style="width:18%">Submitted</th><th scope="col" style="width:24%">Prepared By</th>
        <th scope="col" style="width:12%"><span class="sr">Actions</span></th>
      </tr></thead>
      <tbody>${state.barangays.map((b) => {
        const r = byB[b.id];
        return `<tr>
          <th scope="row">${esc(b.name)}<div class="sub">${esc(b.facility_name)}</div></th>
          <td>${statusChip(r ? r.status : 'none')}</td>
          <td>${fmtDate(r?.submitted_at)}</td><td>${esc(r?.prepared_by_name || '')}</td>
          <td><a class="btn btn-sm" href="#reports?y=${y}&m=${m}&b=${b.id}">${r?.status === 'submitted' ? 'Review' : 'View'}</a></td>
        </tr>`;
      }).join('') || '<tr><td colspan="5" class="muted">No barangays yet.</td></tr>'}</tbody>
    </table></div>`;
  bindMonthPicker(view, 'ar', (yy, mm) => go('reports', { y: yy, m: mm }));
}

async function reportDetail(view, y, m, barangayId) {
  const brgy = state.barangays.find((b) => b.id === barangayId);
  const data = await loadReport(barangayId, y, m);
  const rep = data.report;

  view.innerHTML = `
    ${header('Barangay Reports', `${brgy?.name || 'Barangay'} · ${MONTHS[m - 1]} ${y}`, `
      <a class="btn" href="#reports?y=${y}&m=${m}">← Back</a>
      ${rep ? '<button class="btn" id="print">Print / PDF</button>' : ''}
      ${rep && ['submitted', 'approved'].includes(rep.status) ? '<button class="btn btn-danger-outline" id="ret">Return to Barangay</button>' : ''}
      ${rep?.status === 'submitted' ? '<button class="btn btn-primary" id="appr">Approve</button>' : ''}`)}
    ${!rep ? `<div class="alert alert-info">${esc(brgy?.name || 'This barangay')} has not started its ${MONTHS[m - 1]} report yet.</div>` : `
      <div class="row gap wrap">${statusChip(rep.status)}
        <span class="muted small">Date accomplished: ${fmtDate(rep.date_accomplished)} · Submitted: ${fmtDate(rep.submitted_at)}</span></div>
      ${rep.admin_note ? `<div class="alert alert-info">Your note: “${esc(rep.admin_note)}”</div>` : ''}
      ${['draft', 'returned'].includes(rep.status) ? '<div class="alert alert-info">This report is still being worked on by the barangay. Figures below are live.</div>' : ''}
      ${reportTableHTML(data.rows, { editable: false })}
      <section class="grid-2">
        <div class="card stack"><div class="label">Prepared by</div><div class="val big">${esc(rep.prepared_by_name || '—')}</div>
          <div class="muted small">Contact: ${esc(rep.prepared_by_contact || '—')} · Email: ${esc(rep.prepared_by_email || '—')}</div></div>
        <div class="card stack"><div class="label">Noted by</div><div class="val big">${esc(state.settings.noted_by_name || '—')}</div></div>
      </section>`}`;

  if (!rep) return;
  view.querySelector('#print').onclick = () => printForm({
    facility: brgy?.facility_name || '', y, m, dateAccomplished: rep.date_accomplished, rows: data.rows,
    prepared: { name: rep.prepared_by_name, contact: rep.prepared_by_contact, email: rep.prepared_by_email },
    noted: notedBy(),
  });
  const setStatus = async (status, note) => {
    const patch = { status, reviewed_at: new Date().toISOString() };
    if (note !== undefined) patch.admin_note = note;
    const { error } = await sb.from('monthly_reports').update(patch).eq('id', rep.id);
    if (error) return toast(errMsg(error), 'bad');
    toast(status === 'approved' ? 'Report approved.' : 'Report returned to the barangay.');
    reportDetail(view, y, m, barangayId);
  };
  const appr = view.querySelector('#appr');
  if (appr) appr.onclick = () => setStatus('approved', '');
  const ret = view.querySelector('#ret');
  if (ret) {
    ret.onclick = async () => {
      const note = await promptBox('Return report', 'What should the barangay fix?', 'Return');
      if (note === null) return;
      setStatus('returned', note);
    };
  }
}

async function consolidated(view, y, m) {
  const reps = must(await sb.from('monthly_reports').select('barangay_id, status, report_lines(*)')
    .eq('year', y).eq('month', m).in('status', ['submitted', 'approved']));
  const sum = {};
  for (const r of reps) {
    for (const l of r.report_lines) {
      const s = sum[l.commodity_id] || (sum[l.commodity_id] = {
        commodity_id: l.commodity_id, beginning: 0, received_doh: 0, received_others: 0,
        adj_plus: 0, adj_minus: 0, issuance: 0, remarks: '',
      });
      for (const k of ['beginning', 'received_doh', 'received_others', 'adj_plus', 'adj_minus', 'issuance']) s[k] += num(l[k]);
    }
  }
  const rows = state.allCommodities.filter((c) => c.active || sum[c.id])
    .map((c) => ({ c, line: sum[c.id] || { beginning: 0, received_doh: 0, received_others: 0, adj_plus: 0, adj_minus: 0, issuance: 0, remarks: '' } }));
  const missing = state.barangays.filter((b) => !reps.some((r) => r.barangay_id === b.id));

  view.innerHTML = `
    ${header('Barangay Reports', `Consolidated · ${MONTHS[m - 1]} ${y}`, `
      <a class="btn" href="#reports?y=${y}&m=${m}">← Back</a>
      <button class="btn btn-primary" id="print">Print / PDF</button>`)}
    <p class="muted">Totals of ${reps.length} submitted or approved barangay report${reps.length === 1 ? '' : 's'}.</p>
    ${missing.length ? `<div class="alert alert-info">Not included yet: ${missing.map((b) => esc(b.name)).join(', ')}.</div>` : ''}
    ${reportTableHTML(rows, { editable: false })}`;

  view.querySelector('#print').onclick = () => printForm({
    facility: state.settings.facility_name, y, m, dateAccomplished: todayISO(), rows,
    prepared: { name: state.profile.full_name, contact: '', email: state.profile.email },
    noted: notedBy(),
  });
}

/* ---------------- Barangays & Accounts ---------------- */

export async function accounts(view) {
  const users = must(await sb.from('profiles').select('*').order('created_at', { ascending: false }));
  const pendingCount = users.filter((u) => u.role === 'pending').length;

  view.innerHTML = `
    ${header('Barangays & Accounts', 'Barangays & Accounts')}
    <div class="split">
      <section class="split-main stack">
        <h2>User accounts ${pendingCount ? chip(`${pendingCount} waiting for approval`, 'warn') : ''}</h2>
        <p class="muted small">Barangay staff create their own account on the sign-in page. Set their role and barangay here to let them in.</p>
        <div class="table-scroll"><table class="t">
          <thead><tr>
            <th scope="col" style="width:28%">Name</th><th scope="col" style="width:18%">Role</th>
            <th scope="col" style="width:32%">Barangay</th><th scope="col" style="width:22%"><span class="sr">Actions</span></th>
          </tr></thead>
          <tbody>${users.map((u) => {
            const me = u.id === state.profile.id;
            return `<tr data-user="${u.id}">
              <th scope="row">${esc(u.full_name || '—')}<div class="sub">${esc(u.email)}</div></th>
              <td><select class="input" data-f="role" aria-label="Role" ${me ? 'disabled' : ''}>
                ${['pending', 'barangay', 'admin'].map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${r === 'pending' ? 'Pending' : r === 'barangay' ? 'Barangay Level' : 'Admin'}</option>`).join('')}
              </select></td>
              <td><select class="input" data-f="barangay_id" aria-label="Barangay"><option value="">—</option>${barangayOptions(u.barangay_id)}</select></td>
              <td>${me ? '<span class="muted small">This is you</span>' : '<button class="btn btn-sm" data-save>Save</button>'}</td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>
      </section>

      <aside class="card split-side stack">
        <h2>Barangays</h2>
        <form id="bf" class="stack">
          <label class="field">Barangay name<input class="input" name="name" required placeholder="e.g. San Antonio"></label>
          <label class="field">Facility name (on the form)<input class="input" name="facility_name" required placeholder="e.g. BHS San Antonio"></label>
          <button class="btn btn-primary btn-block" type="submit">Add Barangay</button>
        </form>
        <div class="stack-sm">${state.barangays.map((b) => `
          <div class="list-row"><div><b>${esc(b.name)}</b><div class="sub">${esc(b.facility_name)}</div></div>
          <button class="btn btn-sm" data-edit-b="${b.id}">Edit</button></div>`).join('') || '<p class="muted small">No barangays yet.</p>'}</div>
      </aside>
    </div>`;

  view.querySelectorAll('[data-save]').forEach((btn) => {
    btn.onclick = async () => {
      const tr = btn.closest('tr');
      const role = tr.querySelector('[data-f=role]').value;
      const bidv = tr.querySelector('[data-f=barangay_id]').value;
      if (role === 'barangay' && !bidv) return toast('Choose a barangay for this account.', 'bad');
      const { error } = await sb.from('profiles')
        .update({ role, barangay_id: bidv ? num(bidv) : null }).eq('id', tr.dataset.user);
      if (error) return toast(errMsg(error), 'bad');
      toast('Account updated.');
    };
  });

  view.querySelector('#bf').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    const { error } = await sb.from('barangays').insert({ name: fd.name.trim(), facility_name: fd.facility_name.trim() });
    if (error) return toast(errMsg(error), 'bad');
    await loadRefs();
    toast('Barangay added.');
    accounts(view);
  };

  view.querySelectorAll('[data-edit-b]').forEach((btn) => {
    btn.onclick = () => {
      const b = state.barangays.find((x) => x.id === num(btn.dataset.editB));
      const m = modalForm('Edit Barangay', `
        <label class="field">Barangay name<input class="input" name="name" required value="${esc(b.name)}"></label>
        <label class="field">Facility name<input class="input" name="facility_name" required value="${esc(b.facility_name)}"></label>`,
      async (fd) => {
        const { error } = await sb.from('barangays').update({ name: fd.name.trim(), facility_name: fd.facility_name.trim() }).eq('id', b.id);
        if (error) { toast(errMsg(error), 'bad'); return false; }
        await loadRefs();
        toast('Barangay updated.');
        accounts(view);
        return true;
      });
      return m;
    };
  });
}

/* ---------------- Settings ---------------- */

export async function settings(view) {
  const s = state.settings;
  view.innerHTML = `
    ${header('Settings', 'Settings')}
    <div class="split">
      <section class="split-main stack">
        <div class="card stack">
          <h2>Report header &amp; signatory</h2>
          <form id="sf" class="stack">
            <div class="grid-3 tight">
              <label class="field">Region<input class="input" name="region" value="${esc(s.region)}" required></label>
              <label class="field">Province<input class="input" name="province" value="${esc(s.province)}" required></label>
              <label class="field">RHU / SHC name<input class="input" name="facility_name" value="${esc(s.facility_name)}" required></label>
            </div>
            <div class="label">Noted by (shown on every barangay report)</div>
            <div class="grid-3 tight">
              <label class="field">Name / Designation<input class="input" name="noted_by_name" value="${esc(s.noted_by_name)}" placeholder="e.g. Juan Dela Cruz, MD"></label>
              <label class="field">Contact Number<input class="input" name="noted_by_contact" value="${esc(s.noted_by_contact)}"></label>
              <label class="field">Email Address<input class="input" name="noted_by_email" value="${esc(s.noted_by_email)}"></label>
            </div>
            <div><button class="btn btn-primary" type="submit">Save Settings</button></div>
          </form>
        </div>
      </section>
      <aside class="card split-side stack">
        <h2>Commodities</h2>
        <p class="muted small">Reorder level: barangays get a low-stock warning at or below this. Leave blank for none.</p>
        <form id="cf" class="stack-sm">
          ${state.allCommodities.map((c) => `<div class="com-row" data-c="${c.id}">
            <div class="grow"><b>${esc(c.name)}</b><div class="sub">${esc(c.unit)}</div></div>
            <input class="input w-80" type="number" min="0" data-f="reorder_level" value="${c.reorder_level ?? ''}" aria-label="Reorder level for ${esc(c.name)}" placeholder="—">
            <label class="small row gap-sm"><input type="checkbox" data-f="active" ${c.active ? 'checked' : ''}>Active</label>
          </div>`).join('')}
          <button class="btn btn-primary btn-block" type="submit">Save Commodities</button>
        </form>
        <form id="nc" class="stack-sm">
          <div class="label">Add commodity</div>
          <div class="grid-2 tight">
            <input class="input" name="name" placeholder="Name" required aria-label="Commodity name">
            <input class="input" name="unit" placeholder="Unit (pc, vial…)" required aria-label="Unit">
          </div>
          <button class="btn btn-block" type="submit">Add</button>
        </form>
      </aside>
    </div>`;

  view.querySelector('#sf').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    for (const k in fd) fd[k] = fd[k].trim();
    const { error } = await sb.from('settings').update({ ...fd, updated_at: new Date().toISOString() }).eq('id', 1);
    if (error) return toast(errMsg(error), 'bad');
    await loadRefs();
    toast('Settings saved.');
  };

  view.querySelector('#cf').onsubmit = async (e) => {
    e.preventDefault();
    const rows = [...view.querySelectorAll('.com-row')];
    for (const r of rows) {
      const lvl = r.querySelector('[data-f=reorder_level]').value;
      const { error } = await sb.from('commodities').update({
        reorder_level: lvl === '' ? null : num(lvl),
        active: r.querySelector('[data-f=active]').checked,
      }).eq('id', num(r.dataset.c));
      if (error) return toast(errMsg(error), 'bad');
    }
    await loadRefs();
    toast('Commodities saved.');
  };

  view.querySelector('#nc').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    const maxSort = Math.max(0, ...state.allCommodities.map((c) => c.sort_order));
    const { error } = await sb.from('commodities').insert({ name: fd.name.trim(), unit: fd.unit.trim(), sort_order: maxSort + 1 });
    if (error) return toast(errMsg(error), 'bad');
    await loadRefs();
    toast('Commodity added.');
    settings(view);
  };
}

/* ---------------- helpers ---------------- */

const ICON_EDIT = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>';
const ICON_DEL = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>';

function downloadCSV(name, rows) {
  const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

function modalForm(title, fieldsHTML, onSubmit) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<form class="modal stack" role="dialog" aria-modal="true">
    <h2 class="modal-title">${esc(title)}</h2>${fieldsHTML}
    <div class="modal-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn btn-primary" type="submit">Save</button></div>
  </form>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
  wrap.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    if (await onSubmit(Object.fromEntries(new FormData(e.target)))) close();
  };
  return { close };
}
