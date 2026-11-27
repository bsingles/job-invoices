/* Pure business logic. No DOM or storage, so it can be tested with Node. */
(function (root) {
  'use strict';
  const APP = 'invoice-tool';

  const pad2 = (n) => String(n).padStart(2, '0');
  const localDate = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const isDate = (s) => {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const d = new Date(s + 'T00:00:00Z');
    return !isNaN(d) && d.toISOString().slice(0, 10) === s;
  };
  const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + Number(n)); return d.toISOString().slice(0, 10); };
  const showDate = (s) => (s ? `${s.slice(5, 7)}/${s.slice(8, 10)}/${s.slice(0, 4)}` : '—');

  /* Decimal strings become scaled integers, so money never depends on binary fractions. */
  function scaled(v, places) {
    const m = /^(\d*)(?:\.(\d*))?$/.exec(String(v ?? '').trim());
    if (!m || (m[1] === '' && !m[2])) return null;
    const frac = m[2] || '';
    if (/[1-9]/.test(frac.slice(places))) return null; // more precision than supported
    const n = Number((m[1] || '0') + frac.slice(0, places).padEnd(places, '0'));
    return Number.isSafeInteger(n) && n <= 1e11 ? n : null;
  }
  const divRound = (n, d) => Math.floor((n + d / 2) / d);
  const money = (c) => '$' + Math.floor(c / 100).toLocaleString('en-US') + '.' + pad2(c % 100);

  /* Miles are set per job site and copied onto each entry, so later site changes leave history alone. */
  const milesTenths = (e) => scaled(e.miles, 1) || 0;
  const sameTrip = (a, b) => a.id !== b.id && a.date === b.date && a.clientId === b.clientId && a.location === b.location && milesTenths(b) > 0;
  const showMiles = (t) => (t / 10).toFixed(1);

  /* Returns an error message, or '' when valid. */
  function entryError(e) {
    if (!isDate(e.date)) return 'Enter a valid date.';
    if (!e.clientId) return 'Choose a client.';
    if (!String(e.location || '').trim()) return 'Choose a job location.';
    if (e.type !== 'hourly' && e.type !== 'co') return 'Choose an entry type.';
    const key = e.type === 'co' ? 'fee' : 'hours';
    const val = scaled(e[key], 2);
    const optional = !!e.prior && e[key] === '';
    if (!optional && !(val > 0)) return e.type === 'co' ? 'Enter the flat fee (up to 2 decimals).' : 'Enter the hours (up to 2 decimals).';
    if (scaled(e.miles, 1) === null) return 'Miles must be 0 or more, with at most 1 decimal.';
    if (!Array.isArray(e.fees)) return 'Tolls and fees are invalid.';
    for (const f of e.fees) if (!f || !(scaled(f.amt, 2) >= 0) || scaled(f.amt, 2) === null) return 'Each toll or fee line needs an amount (up to 2 decimals).';
    if (e.prior) {
      if (!['Sent', 'Paid'].includes(e.prior.status)) return 'Choose the earlier billing status.';
      if (e.prior.status === 'Paid' && !isDate(e.prior.paidDate)) return 'Enter the date payment was received.';
    }
    return '';
  }

  function rateError(c) {
    if (!(scaled(c.rate, 2) > 0)) return 'Enter this client’s hourly rate (above 0, up to 2 decimals).';
    if (scaled(c.mileRate, 3) === null) return 'Enter this client’s mileage rate. Use 0 for no mileage charge (up to 3 decimals).';
    if (!/^\d+$/.test(String(c.terms))) return 'Payment terms must be a whole number of days.';
    if (!/^\d+$/.test(String(c.next))) return 'Next invoice number must be a whole number.';
    return '';
  }

  function priceEntry(e, c) {
    const lines = [];
    const label = e.location + (e.desc ? ' · ' + e.desc : '');
    const add = (text, detail, cents) => lines.push({ date: e.date, text, detail, cents });
    if (e.type === 'co') add('Change order: ' + label, 'Flat fee', scaled(e.fee, 2));
    else add(label, `${Number(e.hours)} hr × ${money(scaled(c.rate, 2))}`, divRound(scaled(e.hours, 2) * scaled(c.rate, 2), 100));
    const miles = milesTenths(e);
    const rate = scaled(c.mileRate, 3); // thousandths of a dollar
    if (miles > 0 && rate > 0) add(`Mileage: ${e.location}`, `${showMiles(miles)} mi × $${(rate / 1000).toFixed(3)}`, divRound(miles * rate, 100));
    for (const f of e.fees) if (scaled(f.amt, 2) > 0) add(f.label || 'Toll / fee', 'Toll / fee', scaled(f.amt, 2));
    return { lines, total: lines.reduce((s, l) => s + l.cents, 0) };
  }

  const invoiceFor = (pc, id) => pc.invoices.find((i) => i.status !== 'Void' && i.entryIds.includes(id));
  function entryStatus(pc, e) {
    const i = invoiceFor(pc, e.id);
    if (i) return i.status === 'Draft' ? 'On draft' : i.status;
    return e.prior ? e.prior.status : 'Unbilled';
  }
  const unbilled = (pc, clientId) => pc.entries.filter((e) => e.clientId === clientId && entryStatus(pc, e) === 'Unbilled').sort((a, b) => a.date.localeCompare(b.date));

  function createInvoice(pc, clientId, from, to, entryIds, today, id) {
    const c = pc.clients.find((x) => x.id === clientId);
    if (!c) throw new Error('Choose a client.');
    const bad = rateError(c);
    if (bad) throw new Error(bad);
    if (!isDate(from) || !isDate(to) || from > to) throw new Error('Check the date range.');
    const chosen = unbilled(pc, clientId).filter((e) => entryIds.includes(e.id) && e.date >= from && e.date <= to);
    if (!chosen.length) throw new Error('Select at least one unbilled entry.');
    const number = String(c.prefix) + String(c.next);
    if (pc.invoices.some((i) => i.number === number)) throw new Error(`Invoice number ${number} already exists. Change the next number for this client.`);
    const lines = chosen.flatMap((e) => priceEntry(e, c).lines);
    const inv = {
      id, number, clientId, clientName: c.name, address: c.address, email: c.email, terms: String(c.terms),
      business: Object.assign({}, pc.business), created: today, due: addDays(today, c.terms), from, to,
      entryIds: chosen.map((e) => e.id), lines, total: lines.reduce((s, l) => s + l.cents, 0),
      mileCharged: scaled(c.mileRate, 3) > 0, status: 'Draft', sent: '', paid: ''
    };
    pc.invoices.push(inv);
    c.next = String(Number(c.next) + 1);
    return inv;
  }

  /* Only what describes the work. Used to tell a real change from a re-import. */
  const ENTRY_KEYS = ['id', 'clientId', 'date', 'type', 'hours', 'fee', 'location', 'desc', 'miles'];
  function cleanEntry(raw) {
    const e = {};
    for (const k of ENTRY_KEYS) e[k] = String(raw[k] ?? '').slice(0, 500);
    e.fees = (Array.isArray(raw.fees) ? raw.fees : []).map((f) => ({ label: String(f?.label ?? '').slice(0, 200), amt: String(f?.amt ?? '') }));
    e.updatedAt = Number(raw.updatedAt) || 0;
    e.prior = raw.prior ? { status: String(raw.prior.status), ref: String(raw.prior.ref ?? ''), paidDate: String(raw.prior.paidDate ?? '') } : null;
    return e;
  }
  const sameWork = (a, b) => JSON.stringify([ENTRY_KEYS.map((k) => a[k]), a.fees]) === JSON.stringify([ENTRY_KEYS.map((k) => b[k]), b.fees]);

  function readFile(text, kind) {
    let d;
    try { d = JSON.parse(text); } catch { throw new Error('That file could not be read. Choose a file saved by this app.'); }
    if (!d || d.app !== APP || d.version !== 1) throw new Error('That is not a file from this app.');
    if (d.kind !== kind) throw new Error(`Wrong file type. Expected a ${kind} file, but this is a ${d.kind} file.`);
    return d;
  }
  const makeFile = (kind, data) => JSON.stringify(Object.assign({ app: APP, version: 1, kind }, data), null, 1);

  /* Entries only move iPad → PC. An older file never overwrites newer data. */
  function importEntries(pc, text) {
    const d = readFile(text, 'entries');
    if (!Array.isArray(d.entries)) throw new Error('The file has no entries.');
    const r = { exportedAt: Number(d.createdAt) || 0, added: 0, updated: 0, unchanged: 0, older: 0, invoiced: [], deleted: 0, invalid: [] };
    for (const raw of d.entries) {
      const e = cleanEntry(raw || {});
      e.prior = null;
      const why = !e.id ? 'Missing ID.' : !pc.clients.some((c) => c.id === e.clientId) ? 'Unknown client.' : entryError(e);
      if (why) { r.invalid.push(`${e.date || '?'} ${e.location}: ${why}`); continue; }
      const i = pc.entries.findIndex((x) => x.id === e.id);
      if (i < 0) {
        if (pc.deleted[e.id] !== undefined && e.updatedAt <= pc.deleted[e.id]) { r.deleted++; continue; }
        delete pc.deleted[e.id];
        pc.entries.push(e); r.added++;
      } else if (sameWork(pc.entries[i], e)) r.unchanged++;
      else if (e.updatedAt <= pc.entries[i].updatedAt) r.older++;
      else if (invoiceFor(pc, e.id) || pc.entries[i].prior) r.invoiced.push(`${showDate(e.date)} ${e.location}`);
      else { pc.entries[i] = e; r.updated++; }
    }
    return r;
  }

  function importClientList(padState, text) {
    const d = readFile(text, 'clients');
    if (!Array.isArray(d.clients)) throw new Error('The file has no clients.');
    if (padState.clientsAt && Number(d.createdAt) < padState.clientsAt) throw new Error('This client list is older than the one on this iPad. Save a new one on the PC.');
    const clients = d.clients.map((c) => ({ id: String(c.id), name: String(c.name), locations: (c.locations || []).map((l) => ({ name: String(l?.name ?? ''), miles: String(l?.miles ?? '') })) }));
    if (clients.some((c) => c.locations.some((l) => !l.name || scaled(l.miles, 1) === null))) throw new Error('A job site in this file is missing its name or miles.');
    /* The iPad is brought in line with the newest list. The counts describe only what changed. */
    const r = { total: clients.length, newClients: 0, newSites: 0, changed: 0, removed: 0 };
    for (const c of clients) {
      const old = padState.clients.find((x) => x.id === c.id);
      if (!old) r.newClients++; else if (old.name !== c.name) r.changed++;
      for (const l of c.locations) {
        const was = old?.locations.find((x) => x.name === l.name);
        if (!was) r.newSites++; else if (was.miles !== l.miles) r.changed++;
      }
      if (old) r.removed += old.locations.filter((x) => !c.locations.some((l) => l.name === x.name)).length;
    }
    r.removed += padState.clients.filter((x) => !clients.some((c) => c.id === x.id)).length;
    padState.clients = clients;
    padState.clientsAt = Number(d.createdAt) || 0;
    return r;
  }

  function mileageRows(pc, year, clientId) {
    return pc.entries
      .filter((e) => e.date.slice(0, 4) === year && milesTenths(e) > 0 && (clientId === 'all' || e.clientId === clientId))
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((e) => {
        const i = invoiceFor(pc, e.id);
        const charged = i ? (!i.mileCharged ? 'No ($0 rate)' : i.status === 'Draft' ? 'On draft' : 'Yes') : e.prior ? 'Billed outside app' : 'Not yet invoiced';
        return { date: e.date, clientId: e.clientId, client: pc.clients.find((c) => c.id === e.clientId)?.name || '', location: e.location, desc: e.desc, tenths: milesTenths(e), charged };
      });
  }

  function csv(rows) {
    const cell = (v) => {
      let s = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheets running text as a formula
      return '"' + s.replace(/"/g, '""') + '"';
    };
    return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  const newPad = () => ({ clients: [], clientsAt: 0, entries: [] });
  const newPc = () => ({ business: { name: '', address: '', phone: '', email: '', note: '' }, clients: [], entries: [], invoices: [], deleted: {}, changedAt: 0, backupAt: 0 });

  function restoreBackup(text) {
    const d = readFile(text, 'backup').pc;
    if (!d || !Array.isArray(d.clients) || !Array.isArray(d.entries) || !Array.isArray(d.invoices)) throw new Error('The backup is incomplete.');
    return Object.assign(newPc(), d);
  }

  const api = { sameTrip, localDate, isDate, addDays, showDate, scaled, money, milesTenths, showMiles, entryError, rateError, priceEntry, invoiceFor, entryStatus, unbilled, createInvoice, cleanEntry, sameWork, readFile, makeFile, importEntries, importClientList, mileageRows, csv, newPad, newPc, restoreBackup };
  if (typeof module !== 'undefined') module.exports = api; else root.Core = api;
})(this);
