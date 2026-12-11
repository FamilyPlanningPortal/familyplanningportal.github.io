// Barangay Level screens: Home, Monthly Report, Stock Received, Report History.
import { sb } from './supa.js';
import { state, go, currentMonth } from './store.js';
import {
  esc, num, fmtNum, fmtDate, MONTHS, todayISO, lastDayOfMonth, statusChip, chip,
  toast, errMsg, confirmBox, monthPicker, bindMonthPicker, must,
} from './util.js';
import {
  loadReport, saveReport, validateRows, reportTableHTML, bindReportTable,
  printForm, notedBy, totals,
} from './report.js';

const bid = () => state.profile.barangay_id;
const facility = () => state.profile.barangay?.facility_name || '';

const header = (crumb, title, right = '') => `
  <header class="page-head">
    <div><div class="crumb">Barangay Level · ${esc(crumb)}</div><h1>${esc(title)}</h1></div>
    <div class="row gap wrap">${right}</div>
  </header>`;

/* ---------------- Home ---------------- */

export async function home(view) {
  const { y, m } = currentMonth();
  const [data, pendRes, retRes, lastRes] = await Promise.all([
    loadReport(bid(), y, m),
    sb.from('distributions')
      .select('id, quantity, date_sent, batch:supply_batches(brand_name, commodity:commodities(name, unit))')
      .eq('barangay_id', bid()).eq('status', 'pending').order('date_sent'),
    sb.from('monthly_reports').select('year, month, admin_note')
      .eq('barangay_id', bid()).eq('status', 'returned'),
    sb.from('monthly_reports').select('year, month, status, submitted_at')
      .eq('barangay_id', bid())
      .or(`year.lt.${y},and(year.eq.${y},month.lt.${m})`)
      .order('year', { ascending: false }).order('month', { ascending: false }).limit(1),
  ]);
  const pending = must(pendRes);
  const returned = must(retRes);
  const last = must(lastRes)[0];
  const cur = data.report;

  const due = lastDayOfMonth(y, m);
  const daysLeft = Math.max(0, Math.ceil((due - new Date()) / 86400000));
  const curDone = cur && ['submitted', 'approved'].includes(cur.status);

  const lows = data.rows.filter(({ c, line }) => c.reorder_level != null && totals(line).L <= c.reorder_level);

  view.innerHTML = `
    ${header('Home', 'Good day, ' + facility(),
      `<a class="btn btn-primary" href="#report">${curDone ? 'View' : 'Open'} ${MONTHS[m - 1]} Report</a>`)}
    <section class="grid-3">
      <div class="card stat">
        <div class="stat-label">${MONTHS[m - 1]} ${y} report</div>
        <div class="stat-big">${statusChip(cur ? cur.status : 'none')}</div>
        <div class="stat-sub">${curDone ? 'Submitted ' + fmtDate(cur.submitted_at) : `Due ${fmtDate(due.toISOString())} · ${daysLeft} days left`}</div>
      </div>
      <div class="card stat">
        <div class="stat-label">Stock to confirm</div>
        <div class="stat-value">${pending.length} ${pending.length === 1 ? 'delivery' : 'deliveries'}</div>
        <div class="stat-sub">Sent by Admin, waiting for your receipt</div>
      </div>
      <div class="card stat">
        <div class="stat-label">Last report</div>
        <div class="stat-big">${last ? statusChip(last.status) : chip('None yet')}</div>
        <div class="stat-sub">${last ? `${MONTHS[last.month - 1]} ${last.year}` : 'Your first report starts the balances'}</div>
      </div>
    </section>

    ${returned.map((r) => `<div class="alert alert-bad">
      Admin returned your <b>${MONTHS[r.month - 1]} ${r.year}</b> report${r.admin_note ? ': “' + esc(r.admin_note) + '”' : ''}.
      <a href="#report?y=${r.year}&m=${r.month}">Fix and resubmit</a></div>`).join('')}

    <section class="stack">
      <h2>Stocks on hand <span class="muted small">(this month so far)</span></h2>
      <div class="grid-4">
        ${data.rows.map(({ c, line }) => {
          const L = totals(line).L;
          const low = c.reorder_level != null && L <= c.reorder_level;
          return `<div class="card mini ${low ? 'mini-low' : ''}">
            <div class="mini-name">${esc(c.name)}</div>
            <div class="mini-val">${fmtNum(L)} <span>${esc(c.unit)}${low ? ' · low' : ''}</span></div>
          </div>`;
        }).join('')}
      </div>
    </section>

    ${(pending.length || lows.length) ? `<section class="card stack">
      <h2>Notices</h2>
      ${pending.map((d) => `<div class="notice notice-info">
        <div>Admin sent <b>${fmtNum(d.quantity)} ${esc(d.batch?.commodity?.unit || '')} ${esc(d.batch?.commodity?.name || '')}</b> (${esc(d.batch?.brand_name || '')}) on ${fmtDate(d.date_sent)}.</div>
        <a href="#stock">Confirm receipt</a></div>`).join('')}
      ${lows.map(({ c }) => `<div class="notice notice-warn"><div><b>${esc(c.name)}</b> is at or below the reorder level (${c.reorder_level} ${esc(c.unit)}). Note it in Remarks.</div></div>`).join('')}
    </section>` : ''}
  `;
}

/* ---------------- Monthly Report ---------------- */

export async function report(view, params) {
  const now = currentMonth();
  const y = num(params.y) || now.y;
  const m = num(params.m) || now.m;
  const data = await loadReport(bid(), y, m);
  const rep = data.report;
  const editable = data.editable;
  const src = rep || data.prevRep || {};
  const hdr = {
    date_accomplished: rep?.date_accomplished || todayISO(),
    prepared_by_name: src.prepared_by_name || state.profile.full_name || '',
    prepared_by_contact: src.prepared_by_contact || '',
    prepared_by_email: src.prepared_by_email || state.profile.email || '',
  };
  const status = rep ? rep.status : 'none';

  view.innerHTML = `
    ${header('Monthly Report', 'Family Planning Inventory and Order Form', `
      ${statusChip(status)}
      ${editable ? '<button class="btn" id="save">Save Draft</button>' : ''}
      <button class="btn" id="print">Print / PDF</button>
      ${editable ? '<button class="btn btn-primary" id="submit">Submit to Admin</button>' : ''}`)}

    ${rep?.status === 'returned' ? `<div class="alert alert-bad">Returned by Admin${rep.admin_note ? ': “' + esc(rep.admin_note) + '”' : ''}. Fix it and submit again.</div>` : ''}
    ${!editable ? `<div class="alert alert-info">This report is ${esc(rep.status)} and locked. Ask the Admin to return it if you need to change something.</div>` : ''}

    <section class="card info-grid">
      <div><div class="label">Region</div><div class="val">${esc(state.settings.region)}</div></div>
      <div><div class="label">Province</div><div class="val">${esc(state.settings.province)}</div></div>
      <div><div class="label">Facility</div><div class="val">${esc(facility())}</div></div>
      <div><div class="label">Month &amp; Year</div><div class="row gap">${monthPicker(y, m, 'rp')}</div></div>
      <label><span class="label">Date Accomplished</span>
        <input class="input ${editable ? 'fill-in' : ''}" type="date" id="dateAcc" value="${esc(hdr.date_accomplished)}" ${editable ? '' : 'disabled'}></label>
    </section>

    ${editable ? `<div class="legend">
      <span><i class="sw sw-fill"></i>You fill in</span>
      <span><i class="sw sw-auto"></i>Auto-computed</span>
      <span class="muted">${data.firstReport
        ? 'First report: enter your current stock as Beginning Balance (B).'
        : `B = ending balance of your ${MONTHS[data.prevRep.month - 1]} ${data.prevRep.year} report.`}
        C and D come from deliveries you confirmed this month.</span>
    </div>` : ''}

    <div id="tbl">${reportTableHTML(data.rows, data)}</div>

    <section class="grid-2">
      <div class="card stack">
        <div class="label">Prepared by</div>
        <label class="field">Name / Designation<input class="input" id="pName" value="${esc(hdr.prepared_by_name)}" placeholder="e.g. Juana Dela Cruz, RM" ${editable ? '' : 'disabled'}></label>
        <div class="grid-2 tight">
          <label class="field">Contact Number<input class="input" id="pContact" value="${esc(hdr.prepared_by_contact)}" ${editable ? '' : 'disabled'}></label>
          <label class="field">Email Address<input class="input" id="pEmail" value="${esc(hdr.prepared_by_email)}" ${editable ? '' : 'disabled'}></label>
        </div>
      </div>
      <div class="card stack">
        <div class="label">Noted by</div>
        <div class="val big">${esc(state.settings.noted_by_name || '— set by Admin in Settings —')}</div>
        <div class="muted small">Contact: ${esc(state.settings.noted_by_contact || '—')} · Email: ${esc(state.settings.noted_by_email || '—')}</div>
      </div>
    </section>`;

  bindMonthPicker(view, 'rp', (yy, mm) => go('report', { y: yy, m: mm }));
  if (editable) bindReportTable(view.querySelector('#tbl'), data.rows);

  const readHeader = () => ({
    date_accomplished: view.querySelector('#dateAcc').value,
    prepared_by_name: view.querySelector('#pName').value.trim(),
    prepared_by_contact: view.querySelector('#pContact').value.trim(),
    prepared_by_email: view.querySelector('#pEmail').value.trim(),
  });

  view.querySelector('#print').onclick = () => {
    const h = readHeader();
    printForm({
      facility: facility(), y, m, dateAccomplished: h.date_accomplished, rows: data.rows,
      prepared: { name: h.prepared_by_name, contact: h.prepared_by_contact, email: h.prepared_by_email },
      noted: notedBy(),
    });
  };

  if (!editable) return;

  const doSave = async (submit) => {
    const h = readHeader();
    if (submit) {
      const problems = validateRows(data.rows);
      if (!h.date_accomplished) problems.push('Enter the Date Accomplished.');
      if (!h.prepared_by_name) problems.push('Enter the Prepared by name.');
      if (problems.length) { toast(problems.join(' '), 'bad'); return; }
      const ok = await confirmBox(`Submit the ${MONTHS[m - 1]} ${y} report to Admin? You can't edit it after this unless Admin returns it.`, 'Submit');
      if (!ok) return;
    }
    view.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      await saveReport(bid(), y, m, h, data.rows, submit);
      toast(submit ? 'Report submitted to Admin.' : 'Draft saved.');
      go('report', { y, m });
    } catch (e) {
      toast(errMsg(e), 'bad');
      view.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    }
  };
  view.querySelector('#save').onclick = () => doSave(false);
  view.querySelector('#submit').onclick = () => doSave(true);
}

/* ---------------- Stock Received ---------------- */

export async function stock(view) {
  const rows = must(await sb.from('distributions')
    .select('id, quantity, date_sent, status, received_at, notes, batch:supply_batches(brand_name, batch_no, lot_no, expiry_date, source, commodity:commodities(name, unit))')
    .eq('barangay_id', bid())
    .order('status', { ascending: true })   // 'pending' sorts before 'received'
    .order('date_sent', { ascending: false })
    .limit(200));
  const pendingCount = rows.filter((r) => r.status === 'pending').length;

  view.innerHTML = `
    ${header('Stock Received', 'Stock Received from Admin',
      pendingCount ? chip(`${pendingCount} waiting for confirmation`, 'warn') : '')}
    <div class="notice notice-info"><div>Confirm a delivery when it arrives. Confirmed stock goes into that month's report: DOH Central → column C, Others → column D.</div></div>
    <div class="table-scroll"><table class="t">
      <thead><tr>
        <th scope="col" style="width:11%">Date Sent</th><th scope="col" style="width:14%">Commodity</th>
        <th scope="col" style="width:12%">Brand</th><th scope="col" style="width:9%">Batch #</th>
        <th scope="col" style="width:9%">LOT #</th><th scope="col" style="width:11%">Expiry</th>
        <th scope="col" style="width:9%">Quantity</th><th scope="col" style="width:10%">Source</th>
        <th scope="col" style="width:15%">Status</th>
      </tr></thead>
      <tbody>
        ${rows.map((r) => `<tr>
          <td>${fmtDate(r.date_sent)}</td>
          <th scope="row">${esc(r.batch?.commodity?.name)}</th>
          <td>${esc(r.batch?.brand_name)}</td><td>${esc(r.batch?.batch_no)}</td><td>${esc(r.batch?.lot_no)}</td>
          <td>${fmtDate(r.batch?.expiry_date)}</td>
          <td class="strong">${fmtNum(r.quantity)} ${esc(r.batch?.commodity?.unit)}</td>
          <td>${esc(r.batch?.source)}</td>
          <td>${r.status === 'pending'
            ? `<button class="btn btn-primary btn-sm" data-confirm="${r.id}">Confirm</button>`
            : chip('Received ' + fmtDate(r.received_at), 'ok')}</td>
        </tr>`).join('') || '<tr><td colspan="9" class="muted">No deliveries yet.</td></tr>'}
      </tbody>
    </table></div>`;

  view.querySelectorAll('[data-confirm]').forEach((b) => {
    b.onclick = async () => {
      const ok = await confirmBox('Confirm that this stock has arrived at your BHS?', 'Confirm receipt');
      if (!ok) return;
      b.disabled = true;
      const { error } = await sb.rpc('confirm_distribution', { p_id: num(b.dataset.confirm) });
      if (error) { toast(errMsg(error), 'bad'); b.disabled = false; return; }
      toast('Delivery confirmed.');
      stock(view);
    };
  });
}

/* ---------------- Report History ---------------- */

export async function history(view) {
  const reps = must(await sb.from('monthly_reports')
    .select('id, year, month, status, submitted_at, prepared_by_name, admin_note')
    .eq('barangay_id', bid())
    .order('year', { ascending: false }).order('month', { ascending: false }));

  view.innerHTML = `
    ${header('Report History', 'Report History')}
    <div class="table-scroll"><table class="t">
      <thead><tr>
        <th scope="col" style="width:18%">Month</th><th scope="col" style="width:15%">Date Submitted</th>
        <th scope="col" style="width:30%">Status</th><th scope="col" style="width:22%">Prepared By</th>
        <th scope="col" style="width:15%">Actions</th>
      </tr></thead>
      <tbody>
        ${reps.map((r) => `<tr>
          <th scope="row">${MONTHS[r.month - 1]} ${r.year}</th>
          <td>${fmtDate(r.submitted_at)}</td>
          <td>${statusChip(r.status)}${r.status === 'returned' && r.admin_note ? `<div class="small muted">“${esc(r.admin_note)}”</div>` : ''}</td>
          <td>${esc(r.prepared_by_name)}</td>
          <td><a class="btn btn-sm" href="#report?y=${r.year}&m=${r.month}">${['draft', 'returned'].includes(r.status) ? 'Continue' : 'View / Print'}</a></td>
        </tr>`).join('') || '<tr><td colspan="5" class="muted">No reports yet. Open Monthly Report to start one.</td></tr>'}
      </tbody>
    </table></div>`;
}
