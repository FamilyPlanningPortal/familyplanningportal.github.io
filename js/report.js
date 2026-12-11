// Shared logic for the Family Planning Inventory and Order Form.
import { sb } from './supa.js';
import { state } from './store.js';
import { esc, num, fmtNum, monthBounds, MONTHS, fmtLongDate, must } from './util.js';

export const commodityLabel = (c) => `${c.name} (${c.unit})`;

/** G = (B+C+D+E)−F, L = G−K */
export function totals(l) {
  const G = num(l.beginning) + num(l.received_doh) + num(l.received_others) + num(l.adj_plus) - num(l.adj_minus);
  return { G, L: G - num(l.issuance) };
}
const ending = (l) => totals(l).L;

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
    if (d.batch.source === 'DOH Central') recv[k].doh += d.quantity;
    else recv[k].oth += d.quantity;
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
        beginning: prevRep ? (prevL[c.id] ? ending(prevL[c.id]) : 0) : num(s.beginning),
        received_doh: recv[c.id]?.doh || 0,
        received_others: recv[c.id]?.oth || 0,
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
    if (G < 0) problems.push(`${c.name}: Adjustment (−) is more than the stock available.`);
    else if (L < 0) problems.push(`${c.name}: Issuance (${num(line.issuance)}) is more than Total Available (${G}).`);
  }
  return problems;
}

/* ---------- On-screen table ---------- */

const cellIn = (i, f, v, type = 'number') =>
  `<input class="cell-in" data-i="${i}" data-f="${f}" type="${type}" ${type === 'number' ? 'min="0" inputmode="numeric"' : ''} value="${esc(v)}" aria-label="${f}">`;

export function reportTableHTML(rows, { editable, firstReport }) {
  const body = rows.map(({ c, line }, i) => {
    const { G, L } = totals(line);
    const lowCls = c.reorder_level != null && L <= c.reorder_level ? ' low' : '';
    const auto = (v) => `<td class="auto">${fmtNum(v)}</td>`;
    const inp = (f, type) => editable
      ? `<td class="fill">${cellIn(i, f, line[f] ?? (type === 'text' ? '' : 0), type)}</td>`
      : `<td>${type === 'text' ? esc(line[f]) : fmtNum(line[f])}</td>`;
    return `<tr>
      <th scope="row">${esc(commodityLabel(c))}</th>
      ${editable && firstReport ? inp('beginning') : auto(line.beginning)}
      ${auto(line.received_doh)}${auto(line.received_others)}
      ${inp('adj_plus')}${inp('adj_minus')}
      <td class="auto strong" id="g-${i}">${fmtNum(G)}</td>
      ${inp('issuance')}
      <td class="auto strong end${L < 0 ? ' neg' : lowCls}" id="l-${i}">${L}</td>
      ${inp('remarks', 'text')}
    </tr>`;
  }).join('');

  return `<div class="table-scroll"><table class="rt">
    <thead><tr>
      <th scope="col" style="width:16%;text-align:left">A<br>Commodity</th>
      <th scope="col" style="width:9%">B<br>Beginning Balance</th>
      <th scope="col" style="width:8%">C<br>Received · DOH Central</th>
      <th scope="col" style="width:8%">D<br>Received · Others</th>
      <th scope="col" style="width:8%">E<br>Adjustment (+)</th>
      <th scope="col" style="width:8%">F<br>Adjustment (−)</th>
      <th scope="col" style="width:9%">G<br>Total Available (B+C+D+E)−F</th>
      <th scope="col" style="width:9%">K<br>Total Issuance to BHS / Clinics</th>
      <th scope="col" style="width:9%">L<br>Ending Balance (G−K)</th>
      <th scope="col" style="width:16%">Q<br>Remarks</th>
    </tr></thead>
    <tbody>${body || '<tr><td colspan="10" class="muted">No commodities.</td></tr>'}</tbody>
  </table></div>`;
}

export function bindReportTable(root, rows) {
  root.querySelectorAll('.cell-in').forEach((el) => {
    el.addEventListener('input', () => {
      const i = num(el.dataset.i);
      const f = el.dataset.f;
      if (f === 'remarks') { rows[i].line.remarks = el.value; return; }
      if (num(el.value) < 0) el.value = 0;
      rows[i].line[f] = num(el.value);
      const { G, L } = totals(rows[i].line);
      root.querySelector('#g-' + i).textContent = fmtNum(G);
      const lc = root.querySelector('#l-' + i);
      lc.textContent = L;
      const c = rows[i].c;
      lc.classList.toggle('neg', L < 0);
      lc.classList.toggle('low', L >= 0 && c.reorder_level != null && L <= c.reorder_level);
    });
  });
}

/* ---------- Printable paper form ---------- */

export function printForm({ facility, y, m, dateAccomplished, rows, prepared, noted }) {
  const s = state.settings;
  const up = (v) => esc(String(v || '').toUpperCase());
  const body = rows.map(({ c, line }) => {
    const { G, L } = totals(line);
    return `<tr>
      <td class="pf-com">${esc(commodityLabel(c))}</td>
      <td class="red">${num(line.beginning)}</td>
      <td>${num(line.received_doh)}</td><td>${num(line.received_others)}</td>
      <td>${num(line.adj_plus)}</td><td>${num(line.adj_minus)}</td>
      <td class="red">${G}</td><td>${num(line.issuance)}</td>
      <td class="red">${L}</td><td class="pf-rem">${esc(line.remarks || '')}</td>
    </tr>`;
  }).join('');

  const sign = (title, p) => `
    <div class="pf-sign">
      <div class="pf-sign-title">${title}</div>
      <table>
        <tr><td>Name / Designation</td><td class="pf-name">${up(p.name)}</td></tr>
        <tr><td>Contact Number</td><td>${esc(p.contact || '')}</td></tr>
        <tr><td>Email Address</td><td>${esc(p.email || '')}</td></tr>
      </table>
    </div>`;

  document.getElementById('print-area').innerHTML = `
    <div class="pf">
      <h1>FAMILY PLANNING INVENTORY AND ORDER FORM</h1>
      <table class="pf-head">
        <tr><td>${up(s.region)}</td><td></td></tr>
        <tr><td>PROVINCE</td><td>${up(s.province)}</td></tr>
        <tr><td>NAME OF FACILITY (RHU/MHC/CHO)</td><td>${up(facility)}</td></tr>
        <tr><td>MONTH &amp; YEAR COVERED</td><td>${up(MONTHS[m - 1])} ${y}</td></tr>
        <tr><td>DATE ACCOMPLISHED:</td><td>${up(fmtLongDate(dateAccomplished))}</td></tr>
      </table>
      <table class="pf-table">
        <thead>
          <tr class="letters"><th>A</th><th>B</th><th>C</th><th>D</th><th>E</th><th>F</th><th>G</th><th>K</th><th>L</th><th>Q</th></tr>
          <tr>
            <th rowspan="2">Commodity</th>
            <th rowspan="2" class="red">Stock Available/ Beginning Balance</th>
            <th colspan="2">Quantity Received</th>
            <th colspan="2">Adjustments</th>
            <th rowspan="2" class="red">Total Available (B+C+D+E)-F</th>
            <th rowspan="2">TOTAL ISSUANCE to BHS/ Clinics</th>
            <th rowspan="2" class="red">Stocks on Hand/ Ending Balance (G-K)</th>
            <th rowspan="2">REMARKS</th>
          </tr>
          <tr><th>DOH Central</th><th>Others</th><th>Addition (+)</th><th>Subtraction (-)</th></tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
      <div class="pf-signs">
        ${sign('PREPARED BY:', prepared)}
        ${sign('NOTED BY:', noted)}
      </div>
    </div>`;
  window.print();
}

export function notedBy() {
  const s = state.settings;
  return { name: s.noted_by_name, contact: s.noted_by_contact, email: s.noted_by_email };
}
