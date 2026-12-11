// Shared logic for the Family Planning Inventory and Order Form.
import { sb } from './supa.js';
import { state } from './store.js';
import { esc, num, fmtNum, monthBounds, MONTHS, fmtLongDate, must } from './util.js';

export const commodityLabel = (c) => `${c.name} (${c.unit})`;

/** Total Available = Beginning + Received + Additional − Pullout; Ending = Total Available − Issuance */
export function totals(l) {
  const G = num(l.beginning) + num(l.received_doh) + num(l.received_others) + num(l.adj_plus) - num(l.adj_minus);
  return { G, L: G - num(l.issuance) };
}
const ending = (l) => totals(l).L;
/** Older reports may have stock split in two columns; show it as one. */
export const received = (l) => num(l.received_doh) + num(l.received_others);

/**
 * Loads (or prepares) a barangay's report for a month.
 * For editable reports, B comes from the latest earlier report's ending balance
 * and C/D from deliveries the barangay confirmed during the month.
 */
export async function loadReport(barangayId, y, m) {
  const { start, end } = monthBounds(y, m);
  const [cur, prev, rec] = await Promise.all([
    sb.from('monthly_reports').select('*, report_lines(*)')
      .eq('barangay_id', barangayId).eq('year', y).eq('month', m).maybeSingle(),
    sb.from('monthly_reports').select('year, month, prepared_by_name, prepared_by_contact, prepared_by_email, report_lines(*)')
      .eq('barangay_id', barangayId)
      .or(`year.lt.${y},and(year.eq.${y},month.lt.${m})`)
      .order('year', { ascending: false }).order('month', { ascending: false }).limit(1),
    sb.from('distributions').select('quantity, batch:supply_batches!inner(commodity_id, source)')
      .eq('barangay_id', barangayId).eq('status', 'received')
      .gte('received_at', start).lt('received_at', end),
  ]);
  const report = must(cur);
  const prevRep = must(prev)[0] || null;
  const received = must(rec);

  const editable = !report || ['draft', 'returned'].includes(report.status);

  const recv = {};
  for (const d of received) {
    const k = d.batch.commodity_id;
    recv[k] = recv[k] || { doh: 0, oth: 0 };
    recv[k].doh += d.quantity; // all stock received from the RHU/SHC
  }
  const saved = Object.fromEntries((report?.report_lines || []).map((l) => [l.commodity_id, l]));
  const prevL = Object.fromEntries((prevRep?.report_lines || []).map((l) => [l.commodity_id, l]));

  const list = editable
    ? state.commodities
    : state.allCommodities.filter((c) => saved[c.id]);

  const rows = list.map((c) => {
    const s = saved[c.id] || {};
    const line = editable
      ? {
        commodity_id: c.id,
        // A saved value wins (the BHS typed it); otherwise carry over last report's ending.
        beginning: s.id ? num(s.beginning) : (prevL[c.id] ? ending(prevL[c.id]) : 0),
        carried: prevL[c.id] ? ending(prevL[c.id]) : null,
        received_doh: recv[c.id]?.doh || 0,
        received_others: 0,
        adj_plus: num(s.adj_plus),
        adj_minus: num(s.adj_minus),
        issuance: num(s.issuance),
        remarks: s.remarks || '',
      }
      : { ...s };
    return { c, line };
  });

  return { report, prevRep, editable, firstReport: !prevRep, rows };
}

/** Saves header + lines; when submit is true, marks the report submitted. */
export async function saveReport(barangayId, y, m, header, rows, submit) {
  const rep = must(await sb.from('monthly_reports').upsert({
    barangay_id: barangayId, year: y, month: m,
    date_accomplished: header.date_accomplished || null,
    prepared_by_name: header.prepared_by_name || '',
    prepared_by_contact: header.prepared_by_contact || '',
    prepared_by_email: header.prepared_by_email || '',
    status: 'draft',
  }, { onConflict: 'barangay_id,year,month' }).select().single());

  const lines = rows.map(({ c, line }) => ({
    report_id: rep.id,
    commodity_id: c.id,
    beginning: num(line.beginning),
    received_doh: num(line.received_doh),
    received_others: num(line.received_others),
    adj_plus: num(line.adj_plus),
    adj_minus: num(line.adj_minus),
    issuance: num(line.issuance),
    remarks: line.remarks || '',
  }));
  must(await sb.from('report_lines').upsert(lines, { onConflict: 'report_id,commodity_id' }));

  if (submit) {
    must(await sb.from('monthly_reports')
      .update({ status: 'submitted', submitted_at: new Date().toISOString() })
      .eq('id', rep.id));
  }
  return rep;
}

/** Returns a list of problems that block submitting. */
export function validateRows(rows) {
  const problems = [];
  for (const { c, line } of rows) {
    const { G, L } = totals(line);
    if (G < 0) problems.push(`${c.name}: Pullout is more than the stock available.`);
    else if (L < 0) problems.push(`${c.name}: Issuance (${num(line.issuance)}) is more than Total Available (${G}).`);
  }
  return problems;
}

/* ---------- SHC report (what the SHC itself received from DOH) ---------- */

const ymd = (y, m) => `${y}-${String(m).padStart(2, '0')}-01`;

/**
 * Builds the SHC's own monthly inventory from Admin data:
 * Beginning = stock received before the month − distributed before the month,
 * Received = batches received this month (DOH Central / Others),
 * Issuance = stock distributed to barangays this month.
 */
export async function loadShcReport(y, m) {
  const start = ymd(y, m);
  const end = m === 12 ? ymd(y + 1, 1) : ymd(y, m + 1);
  const [bRes, dRes] = await Promise.all([
    sb.from('supply_batches').select('id, commodity_id, quantity, source, date_received'),
    sb.from('distributions').select('batch_id, quantity, date_sent'),
  ]);
  const batches = must(bRes);
  const dists = must(dRes);
  const comOf = Object.fromEntries(batches.map((b) => [b.id, b.commodity_id]));
  const z = () => ({ beginning: 0, received_doh: 0, received_others: 0, adj_plus: 0, adj_minus: 0, issuance: 0, remarks: '' });
  const L = {};
  const get = (c) => (L[c] ||= z());
  for (const b of batches) {
    const l = get(b.commodity_id);
    if (b.date_received < start) l.beginning += b.quantity;
    else if (b.date_received < end) {
      if (b.source === 'DOH Central') l.received_doh += b.quantity;
      else l.received_others += b.quantity;
    }
  }
  for (const d of dists) {
    const l = get(comOf[d.batch_id]);
    if (d.date_sent < start) l.beginning -= d.quantity;
    else if (d.date_sent < end) l.issuance += d.quantity;
  }
  return state.allCommodities.filter((c) => c.active || L[c.id])
    .map((c) => ({ c, line: { commodity_id: c.id, ...(L[c.id] || z()) } }));
}

/* ---------- The form: same layout on screen and in the PDF ---------- */

/**
 * o = { mode: 'brgy'|'shc', facility, y, m, dateAccomplished, rows,
 *       fields: editable line fields, editHeader: date + prepared-by inputs,
 *       prepared: {name, contact, email}, noted: {name, contact, email} }
 */
export function paperHTML(o) {
  const s = state.settings;
  const up = (v) => esc(String(v || '').toUpperCase());
  const shc = o.mode === 'shc';
  const fields = new Set(o.fields || []);
  const cell = (i, f, v, cls = '') => {
    if (!fields.has(f)) return `<td class="${cls}">${f === 'remarks' ? esc(v) : num(v)}</td>`;
    const t = f === 'remarks' ? 'text' : 'number';
    return `<td class="in ${cls}"><input class="pf-in" data-i="${i}" data-f="${f}" type="${t}" ${t === 'number' ? 'min="0" inputmode="numeric"' : ''} value="${esc(f === 'remarks' ? v || '' : num(v))}" aria-label="${f}"></td>`;
  };
  const body = o.rows.map((row, i) => {
    const { c, line } = row;
    const label = o.rowLabel ? o.rowLabel(row) : commodityLabel(c);
    if (row.missing) {
      return `<tr class="pf-missing"><td class="pf-com">${esc(label)}</td>
        ${'<td>—</td>'.repeat(shc ? 8 : 7)}<td class="pf-rem">No report yet</td></tr>`;
    }
    const { G, L } = totals(line);
    const low = c && c.reorder_level != null && L <= c.reorder_level;
    return `<tr>
      <td class="pf-com">${esc(label)}</td>
      ${cell(i, 'beginning', line.beginning, 'red')}
      ${shc ? `<td class="rcv">${num(line.received_doh)}</td><td class="rcv">${num(line.received_others)}</td>` : `<td class="rcv">${received(line)}</td>`}
      ${cell(i, 'adj_plus', line.adj_plus)}${cell(i, 'adj_minus', line.adj_minus)}
      <td class="red tot" id="g-${i}">${G}</td>
      ${cell(i, 'issuance', line.issuance)}
      <td class="red end${L < 0 ? ' neg' : low ? ' low' : ''}" id="l-${i}">${L}</td>
      ${cell(i, 'remarks', line.remarks, 'pf-rem')}
    </tr>`;
  }).join('');

  let foot = '';
  if (o.total) {
    const t = o.total;
    const { G, L } = totals(t);
    foot = `<tfoot><tr>
      <td class="pf-com">TOTAL</td><td class="red">${num(t.beginning)}</td>
      ${shc ? `<td>${num(t.received_doh)}</td><td>${num(t.received_others)}</td>` : `<td>${received(t)}</td>`}
      <td>${num(t.adj_plus)}</td><td>${num(t.adj_minus)}</td><td class="red">${G}</td>
      <td>${num(t.issuance)}</td><td class="red">${L}</td><td class="pf-rem">${esc(t.remarks || '')}</td>
    </tr></tfoot>`;
  }

  const inp = (id, v, ph = '') => `<input class="pf-line" id="${id}" value="${esc(v || '')}" placeholder="${esc(ph)}">`;
  const sign = (title, p, edit) => `
    <div class="pf-sign">
      <div class="pf-sign-title">${title}</div>
      <table>
        <tr><td>Name / Designation</td><td class="pf-name">${edit ? inp('pName', p.name, 'e.g. Juana Dela Cruz, RM') : up(p.name)}</td></tr>
        <tr><td>Contact Number</td><td>${edit ? inp('pContact', p.contact) : esc(p.contact || '')}</td></tr>
        <tr><td>Email Address</td><td>${edit ? inp('pEmail', p.email) : esc(p.email || '')}</td></tr>
      </table>
    </div>`;

  return `
    <div class="pf">
      <h1>FAMILY PLANNING INVENTORY AND ORDER FORM</h1>
      <table class="pf-head">
        <tr><td>${up(s.region)}</td><td></td></tr>
        <tr><td>PROVINCE</td><td>${up(s.province)}</td></tr>
        <tr><td>NAME OF FACILITY (RHU/MHC/CHO)</td><td>${up(o.facility)}</td></tr>
        <tr><td>MONTH &amp; YEAR COVERED</td><td>${up(MONTHS[o.m - 1])} ${o.y}</td></tr>
        ${o.commodity ? `<tr><td>COMMODITY</td><td>${up(o.commodity)}</td></tr>` : ''}
        <tr><td>DATE ACCOMPLISHED:</td><td>${o.editHeader
          ? `<input class="pf-line" type="date" id="dateAcc" value="${esc(o.dateAccomplished || '')}">`
          : up(fmtLongDate(o.dateAccomplished))}</td></tr>
      </table>
      <table class="pf-table">
        <thead>
          <tr>
            <th rowspan="2" style="width:15%">${esc(o.firstCol || 'Commodity')}</th>
            <th rowspan="2" class="red" style="width:10%">Stock Available/ Beginning Balance</th>
            ${shc ? '<th colspan="2">Quantity Received</th>'
              : `<th rowspan="2" style="width:13%">Quantity Received from ${esc(s.facility_name)}</th>`}
            <th colspan="2">Adjustments</th>
            <th rowspan="2" class="red" style="width:9%">Total Available</th>
            <th rowspan="2" style="width:9%">${shc ? 'Total Issuance to BHS/ Clinics' : 'Total Issuance'}</th>
            <th rowspan="2" class="red" style="width:10%">Stocks on Hand/ Ending Balance</th>
            <th rowspan="2">Remarks</th>
          </tr>
          <tr>${shc ? '<th style="width:8%">DOH Central</th><th style="width:7%">Others</th>' : ''}<th style="width:8%">Additional</th><th style="width:7%">Pullout</th></tr>
        </thead>
        <tbody>${body}</tbody>${foot}
      </table>
      <div class="pf-signs">
        ${sign('PREPARED BY:', o.prepared || {}, o.editHeader)}
        ${sign('NOTED BY:', o.noted || {}, false)}
      </div>
    </div>`;
}

export function bindPaper(root, rows) {
  root.querySelectorAll('.pf-in').forEach((el) => {
    el.addEventListener('input', () => {
      const i = num(el.dataset.i);
      const f = el.dataset.f;
      if (f === 'remarks') { rows[i].line.remarks = el.value; return; }
      if (num(el.value) < 0) el.value = 0;
      rows[i].line[f] = num(el.value);
      const { G, L } = totals(rows[i].line);
      root.querySelector('#g-' + i).textContent = G;
      const lc = root.querySelector('#l-' + i);
      lc.textContent = L;
      const c = rows[i].c;
      lc.classList.toggle('neg', L < 0);
      lc.classList.toggle('low', L >= 0 && c.reorder_level != null && L <= c.reorder_level);
    });
  });
}

/** Prints exactly the same styled form that is shown on screen. */
export function printForm(o) {
  document.getElementById('print-area').innerHTML =
    `<div class="paper">${paperHTML({ ...o, fields: [], editHeader: false })}</div>`;
  window.print();
}

export function notedBy() {
  const s = state.settings;
  return { name: s.noted_by_name, contact: s.noted_by_contact, email: s.noted_by_email };
}
