(function () {
  'use strict';
  const C = window.Core;
  const main = document.getElementById('app');
  const flash = document.getElementById('flash');
  let mode, S; // 'pad' or 'pc', and that mode's saved data
  const ui = { tab: 'entries', filter: 'All', form: null, range: null, excluded: new Set(), openId: null, clientId: null, year: C.localDate().slice(0, 4), logClient: 'all' };

  /* ---------- helpers: text is always inserted as text, never as HTML ---------- */
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    const late = {};
    for (const [k, v] of Object.entries(props || {})) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked') late[k] = v;
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...kids.flat(Infinity).filter((x) => x !== false && x != null).map((x) => (x instanceof Node ? x : String(x))));
    Object.assign(el, late); // selects need their options first
    return el;
  }
  const btn = (text, onclick, cls) => h('button', { type: 'button', class: cls, onclick }, text);
  const field = (label, control) => h('label', {}, label, control);
  const input = (obj, key, type = 'text', extra = {}) => h('input', Object.assign({ type, value: obj[key] ?? '', name: key, oninput: (e) => { obj[key] = e.target.value; extra.after?.(); } }, type === 'number' ? { inputmode: 'decimal', min: '0', step: 'any' } : {}, extra.attrs || {}));
  const select = (value, options, onchange, name) => h('select', { value, name, onchange: (e) => onchange(e.target.value) }, options.map(([v, t]) => h('option', { value: v }, t)));
  const table = (heads, rows, empty) => rows.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map((x) => h('th', {}, x)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c))))))) : h('p', { class: 'muted' }, empty);
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const say = (text, bad) => { flash.textContent = text; flash.className = text ? (bad ? 'bad' : 'good') : ''; if (text) flash.scrollIntoView({ block: 'nearest' }); };

  /* Change a copy, save it, and only then show it as done. */
  let queue = Promise.resolve();
  function commit(change, message, keepScreen) {
    const job = queue.then(async () => {
      const next = structuredClone(S);
      const result = change(next);
      next.rev = (S.rev || 0) + 1;
      if (mode === 'pc') next.changedAt = Date.now();
      await window.Store.put(mode, next, S.rev || 0);
      S = next;
      if (!keepScreen) render();
      if (message) say(typeof message === 'function' ? message(result) : message);
      return true;
    }).catch((e) => { say(e.message, true); return false; });
    queue = job;
    return job;
  }

  function download(name, text, type = 'application/json') {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = h('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  /* Transfers always use the same two names, so old copies do not pile up. */
  const CLIENT_FILE = 'clients.json', ENTRY_FILE = 'entries.json';

  /* iPad: open the share sheet (Save to Files → PC folder → Replace). */
  async function shareOrDownload(name, text) {
    const f = new File([text], name, { type: 'application/json' });
    if (mode === 'pad' && navigator.canShare?.({ files: [f] })) {
      try { await navigator.share({ files: [f] }); return 'shared'; }
      catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
    }
    download(name, text);
    return 'downloaded';
  }

  /* PC (Edge or Chrome): remember the chosen file, then read or replace it with one click. */
  const links = { clients: null, entries: null };
  const canLink = () => !!(window.showSaveFilePicker && window.showOpenFilePicker);
  const types = [{ description: 'Job Invoices file', accept: { 'application/json': ['.json'] } }];
  async function remember(key, handle) {
    links[key] = handle;
    await window.Store.put('file-' + key, handle).catch(() => { /* still works until the app is closed */ });
  }
  async function allowed(handle, access) {
    if (!handle.requestPermission) return true;
    return (await handle.requestPermission({ mode: access })) === 'granted';
  }
  function checkName(handle, name) {
    if (handle.name !== name) throw new Error(`Choose the file named ${name}. You chose ${handle.name}.`);
  }
  async function writeClientFile(text, chooseNew) {
    let handle = chooseNew ? null : links.clients;
    try {
      if (!handle) {
        handle = await window.showSaveFilePicker({ suggestedName: CLIENT_FILE, types });
        checkName(handle, CLIENT_FILE);
      }
      if (!(await allowed(handle, 'readwrite'))) return say('The file was not saved because access was not allowed.', true);
      const out = await handle.createWritable();
      await out.write(text);
      await out.close();
      await remember('clients', handle);
      render();
      say(`${CLIENT_FILE} saved. On the iPad, tap “Load client list” and choose it.`);
    } catch (e) {
      if (e.name === 'AbortError') return say('Save cancelled. The file was not changed.', true);
      say(`Could not save ${CLIENT_FILE}: ${e.message} Try “Change client file location”.`, true);
    }
  }
  async function readEntryFile(onText, chooseNew) {
    let handle = chooseNew ? null : links.entries;
    try {
      if (!handle) {
        [handle] = await window.showOpenFilePicker({ types });
        checkName(handle, ENTRY_FILE);
      }
      if (!(await allowed(handle, 'read'))) return say('Nothing was imported because access was not allowed.', true);
      const text = await (await handle.getFile()).text();
      C.readFile(text, 'entries'); // only remember a file that really holds entries
      await remember('entries', handle);
      await onText(text);
    } catch (e) {
      if (e.name === 'AbortError') return;
      say(e.name === 'NotFoundError' ? `${ENTRY_FILE} was not found. Export it from the iPad again, or use “Change entry file location”.` : e.message, true);
    }
  }
  const picker = (text, onText, cls) => {
    const file = h('input', { type: 'file', accept: '.json,application/json', class: 'hidden', onchange: async () => { const f = file.files[0]; file.value = ''; if (f) { try { await onText(await f.text()); } catch (e) { say(e.message, true); } } } });
    return h('span', {}, btn(text, () => file.click(), cls), file);
  };
  const stamp = () => C.localDate() + '-' + new Date().toTimeString().slice(0, 8).replace(/:/g, '');

  /* ---------- entry form, shared by iPad and PC ---------- */
  const blankForm = (clientId) => ({ id: '', clientId: clientId || S.clients[0]?.id || '', date: C.localDate(), type: 'hourly', hours: '', fee: '', location: '', desc: '', miles: '0', trip: null, fees: [], prior: null });
  const draftKey = 'invoice-tool-draft';
  const keepDraft = () => { if (mode === 'pad') try { localStorage.setItem(draftKey, JSON.stringify(ui.form)); } catch { /* optional */ } };

  function entryForm(onDone) {
    const f = ui.form;
    const client = S.clients.find((c) => c.id === f.clientId);
    const original = S.entries.find((e) => e.id === f.id);
    const sites = client?.locations || [];
    const places = sites.map((l) => l.name);
    if (original && original.clientId === f.clientId && !places.includes(original.location)) places.push(original.location);
    /* Miles come from the job site. An edited entry keeps its saved miles unless its site changes. */
    const keptSite = original && original.clientId === f.clientId && original.location === f.location;
    const keptMiles = keptSite && C.milesTenths(original) > 0 ? original.miles : null;
    const siteMiles = keptMiles ?? sites.find((l) => l.name === f.location)?.miles ?? '0';
    const counted = () => S.entries.some((x) => C.sameTrip(f, x));
    const addTrip = () => f.trip ?? (keptSite && f.date === original.date ? C.milesTenths(original) > 0 : !counted());
    const tripBox = h('div', {});
    /* Redraws only this section, so typing in the date box is never interrupted. */
    const drawTrip = () => tripBox.replaceChildren(...[
      f.location && !(C.scaled(siteMiles, 1) > 0) && h('p', { class: 'muted' }, 'This job site is set to 0 miles.'),
      f.location && C.scaled(siteMiles, 1) > 0 && h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'trip', checked: addTrip(), onchange: (ev) => { f.trip = ev.target.checked; keepDraft(); } }), `Add trip miles (${C.showMiles(C.scaled(siteMiles, 1))})`),
      f.location && C.scaled(siteMiles, 1) > 0 && counted() && h('p', { class: 'note' }, 'Another entry for this site and date already has trip miles. Check the box only if you made another trip.')
    ].filter(Boolean));
    drawTrip();
    const inp = (obj, key, type, attrs) => input(obj, key, type, { after: keepDraft, attrs });
    const redo = () => { keepDraft(); render(); };
    const save = async () => {
      const e = C.cleanEntry(Object.assign({}, f, { id: f.id || uid(), updatedAt: Math.max(Date.now(), (original?.updatedAt || 0) + 1) }));
      if (e.type === 'co') e.hours = ''; else e.fee = '';
      for (const k of ['hours', 'fee']) e[k] = e[k].trim();
      e.miles = addTrip() ? siteMiles : '0';
      if (e.prior && e.prior.status !== 'Paid') e.prior.paidDate = '';
      const why = C.entryError(e) || (!places.includes(e.location) ? 'Choose a location from this client’s list.' : '');
      if (why) return say(why, true);
      const ok = await commit((s) => {
        if (mode === 'pad') e.exported = false;
        const i = s.entries.findIndex((x) => x.id === e.id);
        if (i < 0) s.entries.push(e); else s.entries[i] = e;
      }, 'Entry saved.', true);
      if (ok) { onDone(e); keepDraft(); render(); }
    };
    return h('section', { class: 'card' },
      h('h2', {}, f.id ? 'Edit entry' : 'New entry'),
      h('div', { class: 'grid' },
        field('Date', h('input', { type: 'date', name: 'date', value: f.date, oninput: (ev) => { f.date = ev.target.value; f.trip = null; drawTrip(); keepDraft(); } })),
        field('Client', select(f.clientId, S.clients.map((c) => [c.id, c.name]), (v) => { f.clientId = v; f.location = ''; f.trip = null; redo(); }, 'clientId')),
        field('Entry type', select(f.type, [['hourly', 'All else'], ['co', 'Change order']], (v) => { f.type = v; redo(); }, 'type')),
        f.type === 'co' ? field('Flat fee ($)', inp(f, 'fee', 'number')) : field('Hours', inp(f, 'hours', 'number'))),
      field('Job location', select(f.location, [['', 'Select a location'], ...places.map((p) => [p, p])], (v) => { f.location = v; f.trip = null; redo(); }, 'location')),
      client && !places.length && h('p', { class: 'note' }, mode === 'pad' ? 'No locations for this client. Add them on the PC, then load a new client list.' : 'No locations for this client. Add them under Clients.'),
      field('Work description', inp(f, 'desc')),
      tripBox,
      h('h3', {}, 'Tolls and fees'),
      f.fees.map((line, i) => h('div', { class: 'row' },
        h('div', { class: 'grow' }, inp(line, 'label', 'text', { placeholder: 'Description', 'aria-label': 'Toll or fee description' })),
        h('div', { class: 'amt' }, inp(line, 'amt', 'number', { placeholder: '$', 'aria-label': 'Amount in dollars' })),
        btn('Remove', () => { f.fees.splice(i, 1); redo(); }))),
      h('div', {}, btn('+ Add line', () => { f.fees.push({ label: '', amt: '' }); redo(); })),
      mode === 'pc' && h('div', { class: 'grid' },
        field('Billing status', select(f.prior?.status || '', [['', 'Not billed yet'], ['Sent', 'Already billed outside this app: sent'], ['Paid', 'Already billed outside this app: paid']], (v) => { f.prior = v ? Object.assign({ ref: '', paidDate: '' }, f.prior, { status: v }) : null; render(); }, 'priorStatus')),
        f.prior && field('Old invoice number (optional)', inp(f.prior, 'ref')),
        f.prior?.status === 'Paid' && field('Date received', inp(f.prior, 'paidDate', 'date'))),
      f.prior && h('p', { class: 'note' }, 'This entry will never be added to a new invoice. Hours or fee are optional. Miles still count in the mileage log.'),
      h('div', { class: 'row' }, btn('Save entry', save, 'primary grow'), btn(mode === 'pc' ? 'Cancel' : 'Clear', () => { ui.form = mode === 'pc' ? null : blankForm(f.clientId); say(''); redo(); })));
  }

  const workText = (e) => (e.type === 'co' ? 'Change order' + (e.fee ? ' $' + e.fee : '') : e.hours ? e.hours + ' hr' : '—');
  const milesText = (e) => (C.milesTenths(e) ? C.showMiles(C.milesTenths(e)) : '—');
  const feesText = (e) => C.money(e.fees.reduce((s, f) => s + C.scaled(f.amt, 2), 0));
  const newestFirst = (a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt;

  /* ---------- iPad ---------- */
  function padView() {
    const loadClients = picker(S.clients.length ? 'Load new client list' : 'Load client list', (text) => {
      if (S.clientsAt && C.readFile(text, 'clients').createdAt === S.clientsAt) return say('No changes. This client list is already loaded.');
      return commit((s) => { const r = C.importClientList(s, text); ui.form = null; return r; }, (r) => `Loaded ${r.total} client(s). New: ${r.newClients} client(s), ${r.newSites} job site(s). Changed: ${r.changed}. Removed: ${r.removed}.`);
    }, S.clients.length ? '' : 'primary');
    if (!S.clients.length) return [h('section', { class: 'card' }, h('h2', {}, 'Set up this iPad'), h('p', {}, 'On the PC, open Clients and choose “Save client list for iPad”. Save clients.json in the shared folder, then load it here.'), loadClients)];
    if (!ui.form) {
      try { ui.form = JSON.parse(localStorage.getItem(draftKey)); } catch { /* optional */ }
      if (!ui.form || !S.clients.some((c) => c.id === ui.form.clientId)) ui.form = blankForm();
    }
    const pending = S.entries.filter((e) => !e.exported);
    /* Every export holds ALL entries still on the iPad, so replacing the file never drops one. */
    const send = async () => {
      if (!S.entries.length) return say('There are no entries to export. The file was not changed.');
      const sent = S.entries.map((e) => [e.id, e.updatedAt]);
      const added = pending.length;
      const how = await shareOrDownload(ENTRY_FILE, C.makeFile('entries', { createdAt: Date.now(), entries: S.entries.map(({ exported, ...e }) => e) }));
      if (how === 'cancelled') return say('Export cancelled. Nothing was marked as exported.', true);
      await commit((s) => { for (const e of s.entries) if (sent.some(([id, at]) => id === e.id && at === e.updatedAt)) e.exported = true; }, `${ENTRY_FILE} created with ${sent.length} entry(ies), ${added} not exported before. Choose Replace if asked, then check the file in the PC folder before importing.`);
    };
    const nameOf = (id) => S.clients.find((c) => c.id === id)?.name || '';
    return [
      entryForm(() => { ui.form = blankForm(ui.form.clientId); }),
      h('section', { class: 'card' },
        h('h2', {}, `On this iPad: ${pending.length} not exported`),
        h('div', { class: 'row wrap' }, btn('Export entries', send, 'primary'), loadClients),
        h('p', { class: 'muted' }, 'Always saves entries.json with every entry listed here. If asked, choose Replace, not Keep Both. The PC adds only new or changed entries.'),
        table(['Date', 'Client and location', 'Work', 'Miles', 'Export', ''], [...S.entries].sort(newestFirst).map((e) => [
          C.showDate(e.date), [nameOf(e.clientId), h('br'), e.location], workText(e), milesText(e), e.exported ? 'Exported' : h('strong', {}, 'Not yet'),
          h('div', { class: 'row' }, btn('Edit', () => { ui.form = structuredClone(e); keepDraft(); render(); scrollTo(0, 0); }),
            !e.exported && btn('Delete', () => { if (confirm('Delete this entry? If it was exported before, it also needs to be deleted on the PC.')) commit((s) => { s.entries = s.entries.filter((x) => x.id !== e.id); if (ui.form.id === e.id) ui.form = null; }, 'Entry deleted.'); }))
        ]), 'No entries yet.'),
        S.entries.some((e) => e.exported) && btn('Remove exported entries from iPad', () => { if (confirm('Only do this after you have imported these entries on the PC AND saved a PC backup. Remove them from the iPad?')) commit((s) => { s.entries = s.entries.filter((e) => !e.exported); ui.form = null; }, 'Exported entries removed.'); }))
    ];
  }

  /* ---------- PC ---------- */
  const clientName = (id) => S.clients.find((c) => c.id === id)?.name || '';
  const go = (tab) => { ui.tab = tab; ui.form = null; say(''); render(); };

  function entriesTab() {
    const runImport = (text) => commit((s) => C.importEntries(s, text), (r) =>
      (r.exportedAt ? `File exported ${new Date(r.exportedAt).toLocaleString()}. ` : '') + `Import: ${r.added} new, ${r.updated} updated, ${r.unchanged} unchanged.` +
      (r.older ? ` ${r.older} skipped because the PC copy is newer.` : '') +
      (r.deleted ? ` ${r.deleted} skipped because you deleted them on the PC.` : '') +
      (r.invoiced.length ? ` NOT applied (already billed): ${r.invoiced.join(', ')}. To change one, delete or void its invoice, then import again.` : '') +
      (r.invalid.length ? ` NOT imported: ${r.invalid.join(' | ')}` : ''));
    const doImport = canLink()
      ? [btn('Import iPad entries', () => readEntryFile(runImport), 'primary'), links.entries && btn('Change entry file location', () => readEntryFile(runImport, true))]
      : picker('Import iPad entries', runImport, 'primary');
    const rows = [...S.entries].sort(newestFirst).filter((e) => ui.filter === 'All' || C.entryStatus(S, e) === ui.filter).map((e) => {
      const inv = C.invoiceFor(S, e.id);
      return [C.showDate(e.date), clientName(e.clientId), [e.location, h('br'), e.desc], workText(e), milesText(e), feesText(e), h('strong', {}, C.entryStatus(S, e)),
        inv ? btn(inv.number, () => { ui.openId = inv.id; go('invoices'); }) : e.prior ? 'Outside app ' + e.prior.ref : '—',
        !inv && h('div', { class: 'row' }, btn('Edit', () => { ui.form = structuredClone(e); render(); scrollTo(0, 0); }),
          btn('Delete', () => { if (confirm('Delete this entry from the PC?')) commit((s) => { s.deleted[e.id] = e.updatedAt; s.entries = s.entries.filter((x) => x.id !== e.id); }, 'Entry deleted.'); }))];
    });
    return [
      ui.form && entryForm(() => { ui.form = null; }),
      h('div', { class: 'row wrap' }, doImport, btn('Add entry or past work', () => { if (!S.clients.length) return say('Add a client first.', true); ui.form = blankForm(); render(); }),
        field('Show status', select(ui.filter, ['All', 'Unbilled', 'On draft', 'Sent', 'Paid'].map((x) => [x, x]), (v) => { ui.filter = v; render(); }, 'filter'))),
      table(['Date', 'Client', 'Location and work', 'Hours / fee', 'Miles', 'Tolls, fees', 'Status', 'Invoice', ''], rows, 'No entries to show.')
    ];
  }

  function createTab() {
    if (!S.clients.length) return h('p', {}, 'Add a client first.');
    if (!ui.range || !S.clients.some((c) => c.id === ui.range.client)) {
      const today = C.localDate();
      ui.range = { client: S.clients[0].id, from: today.slice(0, 8) + '01', to: today };
    }
    const r = ui.range, c = S.clients.find((x) => x.id === r.client);
    const bad = C.rateError(c);
    const change = (k) => (v) => { r[k] = v; ui.excluded.clear(); say(''); render(); };
    const dateBox = (k) => h('input', { type: 'date', name: k, value: r[k], onchange: (e) => change(k)(e.target.value) });
    const open = C.unbilled(S, c.id);
    const inRange = open.filter((e) => e.date >= r.from && e.date <= r.to);
    const older = open.filter((e) => e.date < r.from);
    const chosen = inRange.filter((e) => !ui.excluded.has(e.id));
    const total = bad ? 0 : chosen.reduce((s, e) => s + C.priceEntry(e, c).total, 0);
    return [
      h('div', { class: 'grid' }, field('Client', select(r.client, S.clients.map((x) => [x.id, x.name]), change('client'), 'rangeClient')), field('From', dateBox('from')), field('To', dateBox('to'))),
      bad && h('p', { class: 'note' }, bad),
      !bad && C.scaled(c.mileRate, 3) === 0 && h('p', { class: 'note' }, 'Mileage rate is $0. Miles stay in the mileage log and are left off the invoice.'),
      older.length > 0 && h('div', { class: 'note row wrap' }, `${older.length} older unbilled entry(ies) fall before this range.`, btn('Extend date range', () => change('from')(older[0].date))),
      table(['Include', 'Date', 'Location', 'Calculation', 'Amount'], inRange.map((e) => {
        const p = bad ? null : C.priceEntry(e, c);
        return [h('input', { type: 'checkbox', 'aria-label': 'Include entry', checked: !ui.excluded.has(e.id), onchange: (ev) => { ev.target.checked ? ui.excluded.delete(e.id) : ui.excluded.add(e.id); render(); } }),
          C.showDate(e.date), e.location, p ? p.lines.map((l) => h('div', {}, `${l.detail} = ${C.money(l.cents)}`)) : '—', p ? C.money(p.total) : '—'];
      }), 'No unbilled entries for this client and range.'),
      h('div', { class: 'row wrap end' }, h('strong', { class: 'total' }, 'Total ' + C.money(total)), btn('Create draft invoice', () => {
        if (!S.business.name.trim()) return say('Enter your business name under Settings first. It appears on the invoice.', true);
        const id = uid();
        commit((s) => { const inv = C.createInvoice(s, r.client, r.from, r.to, chosen.map((e) => e.id), C.localDate(), id); ui.openId = id; ui.tab = 'invoices'; ui.excluded.clear(); return inv; }, (inv) => `Draft ${inv.number} created.`);
      }, 'primary'))
    ];
  }

  function invoicesTab() {
    const cur = S.invoices.find((i) => i.id === ui.openId);
    const list = table(['Invoice', 'Client', 'Total', 'Status', 'Sent', 'Paid', ''], [...S.invoices].reverse().map((i) => [i.number, i.clientName, C.money(i.total), h('strong', {}, i.status), C.showDate(i.sent), C.showDate(i.paid), btn('Open', () => { ui.openId = i.id; say(''); render(); })]), 'No invoices yet.');
    if (!cur) return list;
    const set = (changes, msg) => commit((s) => Object.assign(s.invoices.find((i) => i.id === cur.id), changes), msg);
    const dateSet = (key, label) => field(label, h('input', { type: 'date', name: key, value: cur[key], onchange: (e) => { if (C.isDate(e.target.value)) set({ [key]: e.target.value }, 'Date updated.'); else render(); } }));
    const actions = h('div', { class: 'row wrap noprint actions' },
      cur.status === 'Draft' && btn('Mark as sent', () => set({ status: 'Sent', sent: C.localDate() }, 'Marked sent. Its entries now show Sent.'), 'primary'),
      cur.status === 'Draft' && btn('Delete draft', () => { if (confirm('Delete this draft? Its entries go back to Unbilled.')) commit((s) => {
        s.invoices = s.invoices.filter((i) => i.id !== cur.id);
        const c = s.clients.find((x) => x.id === cur.clientId); // reuse the number if this was the latest
        if (c && c.prefix + (Number(c.next) - 1) === cur.number) c.next = String(Number(c.next) - 1);
        ui.openId = null;
      }, 'Draft deleted.'); }),
      (cur.status === 'Sent' || cur.status === 'Paid') && dateSet('sent', 'Date sent'),
      (cur.status === 'Sent' || cur.status === 'Paid') && h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'paidBox', checked: cur.status === 'Paid', onchange: (e) => set(e.target.checked ? { status: 'Paid', paid: C.localDate() } : { status: 'Sent', paid: '' }, e.target.checked ? 'Marked paid. Its entries now show Paid.' : 'Payment cleared.') }), 'Paid'),
      cur.status === 'Paid' && dateSet('paid', 'Date received'),
      cur.status === 'Sent' && btn('Void and release entries', () => { if (confirm(`Void ${cur.number}? It stays on record, and its entries can be billed again.`)) set({ status: 'Void' }, 'Invoice voided.'); }),
      btn('Print / Save as PDF', () => { const t = document.title; document.title = `Invoice ${cur.number}`; window.print(); document.title = t; }));
    const b = cur.business;
    const lines = (...x) => h('div', { class: 'pre' }, x.filter(Boolean).join('\n'));
    const doc = h('article', { class: 'invoice' },
      (cur.status === 'Draft' || cur.status === 'Void') && h('div', { class: 'stamp' }, cur.status.toUpperCase()),
      h('header', {}, h('div', {}, h('strong', { class: 'total' }, b.name), lines(b.address, b.phone, b.email)),
        h('div', { class: 'right' }, h('strong', { class: 'total' }, 'INVOICE ' + cur.number), lines('Invoice date: ' + C.showDate(cur.created), 'Terms: Net ' + cur.terms, 'Due: ' + C.showDate(cur.due)))),
      h('div', {}, h('strong', {}, 'Bill to'), lines(cur.clientName, cur.address, cur.email)),
      h('div', {}, `Service period: ${C.showDate(cur.from)} – ${C.showDate(cur.to)}`),
      table(['Date', 'Description', 'Detail', 'Amount'], cur.lines.map((l) => [C.showDate(l.date), l.text, l.detail, C.money(l.cents)]), ''),
      h('strong', { class: 'total right' }, 'Total due ' + C.money(cur.total)),
      b.note && h('div', { class: 'pre' }, b.note));
    return [h('div', { class: 'noprint' }, list), actions, doc];
  }

  function milesTab() {
    const years = [...new Set([...S.entries.map((e) => e.date.slice(0, 4)), C.localDate().slice(0, 4), ui.year])].sort().reverse();
    const rows = C.mileageRows(S, ui.year, ui.logClient);
    const sum = (list) => C.showMiles(list.reduce((s, r) => s + r.tenths, 0));
    const head = ['Date', 'Client', 'Job location', 'Work description', 'Miles', 'Charged to client?'];
    const cells = (r) => [r.date, r.client, r.location, r.desc, C.showMiles(r.tenths), r.charged];
    return [
      h('div', { class: 'row wrap' }, field('Year', select(ui.year, years.map((y) => [y, y]), (v) => { ui.year = v; render(); }, 'year')),
        field('Client', select(ui.logClient, [['all', 'All clients'], ...S.clients.map((c) => [c.id, c.name])], (v) => { ui.logClient = v; render(); }, 'logClient')),
        btn('Download CSV', () => download(`mileage-${ui.year}.csv`, '﻿' + C.csv([head, ...rows.map(cells)]), 'text/csv'))),
      h('h2', {}, 'Totals by client'),
      table(['Client', 'Trips', 'Miles'], S.clients.map((c) => { const mine = rows.filter((r) => r.clientId === c.id); return mine.length ? [c.name, mine.length, sum(mine)] : null; }).filter(Boolean), 'No miles for this year.'),
      h('p', {}, h('strong', { class: 'total' }, 'Total miles: ' + sum(rows))),
      h('h2', {}, 'Trip detail'),
      table(head, rows.map((r) => [C.showDate(r.date), ...cells(r).slice(1)]), 'No trips.')
    ];
  }

  function clientsTab() {
    const c = S.clients.find((x) => x.id === ui.clientId) || S.clients[0];
    const saveList = async (chooseNew) => {
      await queue; // include a field that was still saving when the button was clicked
      const text = C.makeFile('clients', { createdAt: Date.now(), clients: S.clients.map(({ id, name, locations }) => ({ id, name, locations })) });
      if (canLink()) return writeClientFile(text, chooseNew);
      download(CLIENT_FILE, text);
      say('clients.json downloaded. Move it to the shared folder and replace the old one.');
    };
    const top = h('div', { class: 'row wrap' }, S.clients.map((x) => btn(x.name, () => { ui.clientId = x.id; say(''); render(); }, x === c ? 'on' : '')),
      btn('+ Add client', () => { const id = uid(); commit((s) => { s.clients.push({ id, name: 'New client', address: '', email: '', rate: '', mileRate: '', terms: '30', prefix: 'INV-', next: '1', locations: [] }); ui.clientId = id; }, 'Client added. Enter the details below.'); }),
      S.clients.length > 0 && btn('Save client list for iPad', () => saveList(), 'primary'),
      S.clients.length > 0 && canLink() && links.clients && btn('Change client file location', () => saveList(true)));
    if (!c) return top;
    const edit = (key, label, type = 'text') => field(label, h('input', { type: 'text', inputmode: type === 'number' ? 'decimal' : null, name: key, value: c[key], onchange: (e) => {
      const v = e.target.value.trim();
      if (key === 'name' && !v) { say('The client needs a name.', true); e.target.value = c.name; return; }
      // keepScreen: redrawing here would take focus away while tabbing between fields
      commit((s) => { s.clients.find((x) => x.id === c.id)[key] = v; c[key] = v; }, 'Saved.', key !== 'name');
    } }));
    const draft = { name: '', miles: '' };
    const milesOk = (v) => C.scaled(v, 1) !== null;
    const addLoc = () => {
      const name = draft.name.trim(), miles = draft.miles.trim();
      if (!name) return say('Type a location name.', true);
      if (!milesOk(miles)) return say('Enter the miles for this site (0 or more, at most 1 decimal).', true);
      commit((s) => { const t = s.clients.find((x) => x.id === c.id); if (t.locations.some((l) => l.name.toLowerCase() === name.toLowerCase())) throw new Error('This client already has that location.'); t.locations.push({ name, miles }); t.locations.sort((a, b) => a.name.localeCompare(b.name)); }, 'Location added.');
    };
    const siteBox = (l) => h('input', { type: 'text', inputmode: 'decimal', value: l.miles, name: 'siteMiles', 'aria-label': 'Miles for ' + l.name, onchange: (ev) => {
      const v = ev.target.value.trim();
      if (!milesOk(v)) { say('Miles must be 0 or more, with at most 1 decimal.', true); ev.target.value = l.miles; return; }
      commit((s) => { s.clients.find((x) => x.id === c.id).locations.find((x) => x.name === l.name).miles = v; l.miles = v; }, 'Miles saved. This applies to new entries. Save a new client list for the iPad.', true);
    } });
    return [top, h('section', { class: 'card' },
      h('div', { class: 'grid' }, edit('name', 'Client name'), edit('address', 'Billing address'), edit('email', 'Billing email'), edit('rate', 'Hourly rate ($)', 'number'), edit('mileRate', 'Mileage rate ($ per mile; 0 = don’t charge)', 'number'), edit('terms', 'Payment terms (days)', 'number'), edit('prefix', 'Invoice number prefix'), edit('next', 'Next invoice number', 'number')),
      h('p', { class: 'muted' }, 'Rates apply when you create an invoice. Before changing a rate, invoice any work done at the old rate.'),
      h('h2', {}, 'Job locations and miles'),
      h('p', { class: 'muted' }, 'Enter the total miles to count for one trip to each site (for example, round trip).'),
      h('form', { class: 'row wrap', onsubmit: (e) => { e.preventDefault(); addLoc(); } },
        h('div', { class: 'grow' }, field('New location', input(draft, 'name', 'text', { attrs: { name: 'newLocation' } }))),
        h('div', { class: 'amt' }, field('Miles per trip', input(draft, 'miles', 'text', { attrs: { name: 'newMiles', inputmode: 'decimal' } }))),
        h('button', { type: 'submit' }, 'Add location')),
      table(['Location', 'Miles per trip', ''], c.locations.map((l) => [l.name, h('div', { class: 'amt' }, siteBox(l)), btn('Remove', () => commit((s) => { const t = s.clients.find((x) => x.id === c.id); t.locations = t.locations.filter((x) => x.name !== l.name); }, 'Location removed. Saved entries keep it.'))]), 'No locations yet.'))];
  }

  function settingsTab() {
    const b = Object.assign({}, S.business);
    const box = (k, label, tag = 'input') => field(label, h(tag, { value: b[k], name: 'biz-' + k, rows: tag === 'textarea' ? 3 : null, oninput: (e) => { b[k] = e.target.value; } }));
    return [
      h('section', { class: 'card' }, h('h2', {}, 'Your business (shown on invoices)'),
        box('name', 'Business name'), box('address', 'Address', 'textarea'), box('phone', 'Phone'), box('email', 'Email'), box('note', 'Footer note, such as payment instructions', 'textarea'),
        btn('Save business details', () => commit((s) => { s.business = b; }, 'Business details saved.'), 'primary')),
      h('section', { class: 'card' }, h('h2', {}, 'Backup'),
        h('p', {}, 'The PC copy is your official record. It lives in this browser, so save a backup after each invoicing or import session and keep it somewhere other than this PC.'),
        h('p', {}, S.backupAt ? 'Last backup saved: ' + new Date(S.backupAt).toLocaleString() : 'No backup saved yet.'),
        h('div', { class: 'row wrap' },
          btn('Save backup', async () => { download(`invoice-backup-${stamp()}.json`, C.makeFile('backup', { pc: S })); await commit((s) => { s.backupAt = Date.now() + 1000; }, 'Backup downloaded. Confirm the file is there.'); }, 'primary'),
          picker('Restore from backup', async (text) => { const data = C.restoreBackup(text); if (confirm('Replace ALL data on this PC with this backup?')) await commit((s) => { const rev = s.rev; for (const k of Object.keys(s)) delete s[k]; Object.assign(s, data, { rev }); ui.openId = ui.clientId = ui.range = null; }, 'Backup restored.'); })))
    ];
  }

  const TABS = [['entries', 'Entries', entriesTab], ['create', 'Create invoice', createTab], ['invoices', 'Invoices', invoicesTab], ['miles', 'Mileage log', milesTab], ['clients', 'Clients', clientsTab], ['settings', 'Settings and backup', settingsTab]];

  function render() {
    document.body.dataset.mode = mode || '';
    let view;
    if (!mode) view = [h('section', { class: 'card' }, h('h1', {}, 'Which device is this?'), h('p', {}, 'Choose once. Each device keeps its own data.'),
      h('div', { class: 'row wrap' }, btn('iPad (enter work)', () => choose('pad'), 'primary'), btn('PC (invoicing)', () => choose('pc'), 'primary')))];
    else if (mode === 'pad') view = padView();
    else {
      const stale = (S.entries.length || S.invoices.length) && S.changedAt > S.backupAt;
      view = [h('nav', { class: 'row wrap noprint' }, TABS.map(([k, t]) => btn(t, () => go(k), ui.tab === k ? 'on' : ''))),
        stale && ui.tab !== 'settings' && h('div', { class: 'note noprint row wrap' }, 'You have changes that are not backed up.', btn('Go to backup', () => go('settings'))),
        TABS.find((t) => t[0] === ui.tab)[2]()];
    }
    main.replaceChildren(...[view].flat(Infinity).filter(Boolean));
  }

  async function choose(m) {
    const data = (await window.Store.get(m)) || (m === 'pad' ? C.newPad() : C.newPc());
    await window.Store.put('mode', m);
    mode = m; S = data;
    navigator.storage?.persist?.();
    render();
  }

  (async () => {
    const slow = setTimeout(() => { if (!main.childElementCount) say('Still opening your saved data. Close the app fully and open it again. Do not clear website data, which would erase your entries.', true); }, 4000);
    try {
      for (const key of Object.keys(links)) links[key] = (await window.Store.get('file-' + key).catch(() => null)) || null;
      const saved = await window.Store.get('mode');
      if (saved) await choose(saved); else render();
      clearTimeout(slow);
      if (flash.textContent.startsWith('Still opening')) say('');
    } catch (e) { say('This browser could not open local storage. Do not use a private window. ' + e.message, true); }
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => { document.getElementById('offline').textContent = 'Ready for offline use'; }).catch(() => { document.getElementById('offline').textContent = 'Offline mode not available'; });
  })();
})();
