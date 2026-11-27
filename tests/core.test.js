const test = require('node:test');
const assert = require('node:assert');
const C = require('../docs/core.js');

const client = (o = {}) => Object.assign({ id: 'c1', name: 'A', address: '', email: '', rate: '75', mileRate: '0.70', terms: '30', prefix: 'INV-', next: '1001', locations: [{ name: 'Site A', miles: '38.5' }] }, o);
const entry = (o = {}) => C.cleanEntry(Object.assign({ id: 'e1', clientId: 'c1', date: '2026-11-10', type: 'hourly', hours: '4.5', fee: '', location: 'Site A', desc: '', miles: '38.5', fees: [{ label: 'Toll', amt: '6.50' }], updatedAt: 10 }, o));
const pcWith = (entries, c = client()) => Object.assign(C.newPc(), { clients: [c], entries });
const make = (pc, ids = ['e1'], id = 'i1') => C.createInvoice(pc, 'c1', '2026-11-01', '2026-11-30', ids, '2026-11-26', id);
const file = (entries) => C.makeFile('entries', { entries });

test('hourly pricing with mileage and tolls', () => {
  const p = C.priceEntry(entry(), client());
  assert.deepStrictEqual(p.lines.map((l) => l.cents), [33750, 2695, 650]);
  assert.strictEqual(p.total, 37095);
});
test('rounds half cents up exactly', () => {
  assert.strictEqual(C.priceEntry(entry({ hours: '0.5', miles: '0', fees: [] }), client({ rate: '0.01' })).total, 1);
  assert.strictEqual(C.priceEntry(entry({ type: 'co', fee: '1.00', miles: '0.5', fees: [] }), client({ mileRate: '0.01' })).total, 101);
});
test('change order uses flat fee; $0 mileage rate shows no mileage', () => {
  const p = C.priceEntry(entry({ type: 'co', fee: '450', hours: '', fees: [] }), client({ mileRate: '0' }));
  assert.strictEqual(p.total, 45000);
  assert.doesNotMatch(JSON.stringify(p.lines), /mile/i);
});
test('validation', () => {
  assert.strictEqual(C.entryError(entry()), '');
  for (const bad of [{ hours: '' }, { hours: '-1' }, { hours: '1.005' }, { miles: '' }, { miles: '-1' }, { miles: '1.25' }, { date: '2026-02-30' }, { location: ' ' }, { fees: [{ label: 'x', amt: '' }] }, { type: 'co', fee: '0' }])
    assert.notStrictEqual(C.entryError(entry(bad)), '', JSON.stringify(bad));
});
test('same site and day is flagged as an already counted trip', () => {
  assert.ok(C.sameTrip(entry({ id: 'e2' }), entry()));
  for (const o of [{ date: '2026-11-11' }, { location: 'Other' }, { miles: '0' }, { id: 'e2' }]) assert.ok(!C.sameTrip(entry({ id: 'e2' }), entry(o)), JSON.stringify(o));
});
test('client list carries site miles and refuses a site without them', () => {
  const p = C.newPad();
  C.importClientList(p, C.makeFile('clients', { createdAt: 1, clients: [client()] }));
  assert.deepStrictEqual(p.clients[0].locations, [{ name: 'Site A', miles: '38.5' }]);
  assert.throws(() => C.importClientList(p, C.makeFile('clients', { createdAt: 2, clients: [client({ locations: ['Site A'] })] })), /missing/);
});
test('blank rates block invoicing, zero mileage is allowed', () => {
  assert.throws(() => make(pcWith([entry()], client({ mileRate: '' }))), /mileage rate/);
  assert.throws(() => make(pcWith([entry()], client({ rate: '' }))), /hourly rate/);
  assert.ok(make(pcWith([entry()], client({ mileRate: '0' }))));
});
test('invoice lifecycle, no double billing, locked amounts', () => {
  const pc = pcWith([entry()]);
  const inv = make(pc);
  assert.strictEqual(inv.number, 'INV-1001');
  assert.strictEqual(inv.due, '2026-12-26');
  assert.strictEqual(C.entryStatus(pc, pc.entries[0]), 'On draft');
  assert.throws(() => make(pc, ['e1'], 'i2'), /unbilled/);
  pc.clients[0].rate = '100';
  assert.strictEqual(inv.total, 37095);
  inv.status = 'Paid';
  assert.strictEqual(C.entryStatus(pc, pc.entries[0]), 'Paid');
  inv.status = 'Void';
  assert.strictEqual(C.entryStatus(pc, pc.entries[0]), 'Unbilled');
});
test('duplicate invoice numbers are refused', () => {
  const pc = pcWith([entry(), entry({ id: 'e2' })]);
  make(pc);
  pc.clients[0].next = '1001';
  assert.throws(() => make(pc, ['e2'], 'i2'), /already exists/);
});
test('import is repeatable, applies newer edits and ignores older files', () => {
  const pc = pcWith([]);
  assert.strictEqual(C.importEntries(pc, file([entry()])).added, 1);
  assert.strictEqual(C.importEntries(pc, file([entry()])).unchanged, 1);
  assert.strictEqual(C.importEntries(pc, file([entry({ hours: '5', updatedAt: 20 })])).updated, 1);
  assert.strictEqual(C.importEntries(pc, file([entry()])).older, 1);
  assert.strictEqual(pc.entries[0].hours, '5');
  assert.strictEqual(pc.entries.length, 1);
});
test('import never changes invoiced entries or revives deleted ones', () => {
  const pc = pcWith([entry()]);
  make(pc);
  assert.strictEqual(C.importEntries(pc, file([entry({ hours: '9', updatedAt: 20 })])).invoiced.length, 1);
  assert.strictEqual(pc.entries[0].hours, '4.5');
  const other = pcWith([]); other.deleted.e1 = 10;
  assert.strictEqual(C.importEntries(other, file([entry()])).deleted, 1);
});
test('import rejects bad rows, unknown clients and wrong files', () => {
  const r = C.importEntries(pcWith([]), file([entry({ clientId: 'zz' }), entry({ hours: 'abc' })]));
  assert.strictEqual(r.invalid.length, 2);
  assert.throws(() => C.importEntries(pcWith([]), 'nope'), /could not be read/);
  assert.throws(() => C.importEntries(pcWith([]), C.makeFile('clients', {})), /Wrong file/);
});
test('client list reports only what changed', () => {
  const p = C.newPad(), load = (at, clients) => C.importClientList(p, C.makeFile('clients', { createdAt: at, clients }));
  assert.deepStrictEqual(load(1, [client()]), { total: 1, newClients: 1, newSites: 1, changed: 0, removed: 0 });
  assert.deepStrictEqual(load(2, [client()]), { total: 1, newClients: 0, newSites: 0, changed: 0, removed: 0 });
  assert.deepStrictEqual(load(3, [client({ locations: [{ name: 'Site A', miles: '40' }, { name: 'B', miles: '1' }] }), client({ id: 'c2' })]), { total: 2, newClients: 1, newSites: 2, changed: 1, removed: 0 });
  assert.deepStrictEqual(load(4, [client({ id: 'c2' })]), { total: 1, newClients: 0, newSites: 0, changed: 0, removed: 1 });
});
test('a full snapshot adds only the entries the PC does not have', () => {
  const pc = pcWith([]);
  C.importEntries(pc, file([entry()]));
  const r = C.importEntries(pc, file([entry(), entry({ id: 'e2' })]));
  assert.deepStrictEqual([r.added, r.unchanged, pc.entries.length], [1, 1, 2]);
});
test('older client list is refused', () => {
  const p = C.newPad();
  C.importClientList(p, C.makeFile('clients', { createdAt: 20, clients: [client()] }));
  assert.deepStrictEqual(Object.keys(p.clients[0]), ['id', 'name', 'locations']); // rates stay on the PC
  assert.throws(() => C.importClientList(p, C.makeFile('clients', { createdAt: 10, clients: [] })), /older/);
});
test('past billed work is never invoiced but counts in mileage', () => {
  const pc = pcWith([entry({ hours: '', prior: { status: 'Paid', ref: '17', paidDate: '2026-10-01' } })]);
  assert.strictEqual(C.entryError(pc.entries[0]), '');
  assert.strictEqual(C.unbilled(pc, 'c1').length, 0);
  assert.strictEqual(C.mileageRows(pc, '2026', 'all')[0].tenths, 385);
});
test('backup round trip and CSV safety', () => {
  const pc = pcWith([entry()]); make(pc);
  assert.deepStrictEqual(C.restoreBackup(C.makeFile('backup', { pc })), pc);
  assert.strictEqual(C.csv([['=1+1', 'a"b']]), '"\'=1+1","a""b"\r\n');
});
