"""End-to-end browser check.  Run:  python3 tests/e2e.py   (needs Playwright and Chromium)"""
import functools, http.server, pathlib, tempfile, threading
from playwright.sync_api import sync_playwright, expect

ROOT = pathlib.Path(__file__).resolve().parent.parent / 'docs'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_port}/'
tmp = pathlib.Path(tempfile.mkdtemp())
errors = []

def device(browser, button, size):
    ctx = browser.new_context(accept_downloads=True, viewport=size)
    # the main flow covers browsers without direct file access; linked files are tested separately below
    ctx.add_init_script("if (!sessionStorage.getItem('linked')) { delete window.showSaveFilePicker; delete window.showOpenFilePicker; }")
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
    page.on('dialog', lambda d: d.accept())
    page.goto(URL)
    page.get_by_role('button', name=button).click()
    return ctx, page
def btn(p, name): return p.get_by_role('button', name=name, exact=True)
def flash(p, text): expect(p.locator('#flash')).to_contain_text(text)
def box(p, name): return p.locator(f'[name="{name}"]')
def save_file(p, name, to):
    with p.expect_download() as d: btn(p, name).click()
    path = tmp / to; d.value.save_as(path); return str(path)
def load_file(p, name, path):
    with p.expect_file_chooser() as f: btn(p, name).click()
    f.value.set_files(path)

with sync_playwright() as pw:
    b = pw.chromium.launch()
    pcx, pc = device(b, 'PC (invoicing)', {'width': 1300, 'height': 900})
    padx, pad = device(b, 'iPad (enter work)', {'width': 810, 'height': 1080})

    # PC setup: business, two clients with locations
    btn(pc, 'Settings and backup').click(); box(pc, 'biz-name').fill('Test Business'); btn(pc, 'Save business details').click(); flash(pc, 'Business details saved')
    btn(pc, 'Clients').click()
    for name, rate, miles, places in [('Alpha', '75', '0.70', [('North Yard', '20'), ('Plant 2', '38.5')]), ('Beta', '80', '0', [('Depot', '46')])]:
        btn(pc, '+ Add client').click(); flash(pc, 'Client added')
        for key, val in [('name', name), ('rate', rate), ('mileRate', miles), ('prefix', name[0] + '-'), ('next', '101')]:
            box(pc, key).fill(val); box(pc, key).press('Tab'); flash(pc, 'Saved')
            expect(box(pc, key)).to_have_value(val)
        btn(pc, name).wait_for()
        for place, dist in places:
            box(pc, 'newLocation').fill(place); box(pc, 'newMiles').fill(dist); btn(pc, 'Add location').click()
            expect(pc.get_by_role('cell', name=place, exact=True)).to_be_visible()
    clients = save_file(pc, 'Save client list for iPad', 'clients.json')
    assert 'rate' not in open(clients).read().lower()

    # iPad: wait for offline cache, load clients, go offline, reload
    expect(pad.locator('#offline')).to_have_text('Ready for offline use', timeout=15000)
    load_file(pad, 'Load client list', clients); flash(pad, 'Loaded 2 client')
    pad.reload(); expect(pad.locator('#offline')).to_have_text('Ready for offline use')
    padx.set_offline(True); pad.reload(); expect(pad.get_by_text('New entry')).to_be_visible()
    def options(): return box(pad, 'location').locator('option').all_inner_texts()
    box(pad, 'clientId').select_option(label='Alpha'); assert options() == ['Select a location', 'North Yard', 'Plant 2'], options()
    box(pad, 'clientId').select_option(label='Beta'); assert options() == ['Select a location', 'Depot']
    box(pad, 'clientId').select_option(label='Alpha')
    box(pad, 'location').select_option('Plant 2'); box(pad, 'hours').fill('4.5')
    expect(pad.get_by_text('Add trip miles (38.5)')).to_be_visible(); expect(box(pad, 'trip')).to_be_checked()
    btn(pad, '+ Add line').click(); box(pad, 'label').fill('Toll'); box(pad, 'amt').fill('6.50')
    pad.reload(); expect(box(pad, 'hours')).to_have_value('4.5')   # unsaved draft survives a restart
    btn(pad, 'Save entry').click(); flash(pad, 'Entry saved')
    box(pad, 'type').select_option('co'); expect(box(pad, 'hours')).to_have_count(0)
    box(pad, 'clientId').select_option(label='Beta'); box(pad, 'location').select_option('Depot'); box(pad, 'fee').fill('450')
    expect(box(pad, 'trip')).to_be_checked(); btn(pad, 'Save entry').click()
    expect(pad.get_by_text('2 not exported')).to_be_visible()
    # second visit entry, same site and day: miles start unchecked
    box(pad, 'location').select_option('Depot'); expect(box(pad, 'trip')).not_to_be_checked()
    expect(pad.get_by_text('already has trip miles')).to_be_visible()
    today = box(pad, 'date').input_value()
    box(pad, 'date').fill('2026-03-01'); expect(box(pad, 'trip')).to_be_checked()
    box(pad, 'date').fill(today); expect(box(pad, 'trip')).not_to_be_checked()
    btn(pad, 'Clear').click()
    # editing a saved entry keeps its miles
    pad.get_by_role('row').filter(has_text='Plant 2').get_by_role('button', name='Edit').click()
    expect(box(pad, 'trip')).to_be_checked(); btn(pad, 'Clear').click()
    pad.reload(); expect(pad.get_by_text('2 not exported')).to_be_visible()
    pad.screenshot(path=str(tmp / 'ipad.png'), full_page=True)
    entries = save_file(pad, 'Export entries', 'entries.json'); flash(pad, 'entries.json created with 2 entry(ies)')
    expect(pad.get_by_text('0 not exported')).to_be_visible()

    # PC: import twice, invoice, send, pay
    btn(pc, 'Entries').click(); load_file(pc, 'Import iPad entries', entries); flash(pc, '2 new')
    load_file(pc, 'Import iPad entries', entries); flash(pc, '0 new, 0 updated, 2 unchanged')
    btn(pc, 'Create invoice').click(); box(pc, 'rangeClient').select_option(label='Alpha')
    expect(pc.locator('.total')).to_have_text('Total $370.95')
    btn(pc, 'Create draft invoice').click(); flash(pc, 'Draft A-101 created')
    expect(pc.locator('.invoice')).to_contain_text('DRAFT'); expect(pc.locator('.invoice')).to_contain_text('Mileage: Plant 2')
    pc.screenshot(path=str(tmp / 'pc-invoice.png'), full_page=True)
    btn(pc, 'Mark as sent').click(); flash(pc, 'Marked sent')
    box(pc, 'paidBox').check(); flash(pc, 'Marked paid')
    pc.emulate_media(media='print'); expect(pc.locator('nav')).to_be_hidden(); expect(pc.locator('.invoice')).to_be_visible()
    pc.pdf(path=str(tmp / 'invoice.pdf'), format='Letter'); pc.emulate_media(media='screen')
    btn(pc, 'Entries').click(); expect(pc.get_by_role('cell', name='Paid', exact=True)).to_be_visible()
    # $0 mileage client
    btn(pc, 'Create invoice').click(); box(pc, 'rangeClient').select_option(label='Beta'); btn(pc, 'Create draft invoice').click(); flash(pc, 'Draft B-101')
    expect(pc.locator('.invoice')).to_contain_text('Total due $450.00'); expect(pc.locator('.invoice')).not_to_contain_text('Mileage')
    # past paid work
    btn(pc, 'Entries').click(); btn(pc, 'Add entry or past work').click()
    box(pc, 'clientId').select_option(label='Alpha'); box(pc, 'location').select_option('North Yard'); box(pc, 'date').fill('2026-01-15')
    box(pc, 'priorStatus').select_option('Paid'); box(pc, 'paidDate').fill('2026-02-10')
    btn(pc, 'Save entry').click(); flash(pc, 'Entry saved')
    btn(pc, 'Mileage log').click(); box(pc, 'year').select_option('2026') if box(pc, 'year').locator('option[value="2026"]').count() else None
    expect(pc.get_by_text('Total miles: 104.5')).to_be_visible()
    assert 'Billed outside app' in open(save_file(pc, 'Download CSV', 'miles.csv'), encoding='utf-8-sig').read()
    # changing a site's miles leaves saved entries alone
    btn(pc, 'Clients').click(); btn(pc, 'Alpha').click()
    pc.get_by_label('Miles for Plant 2').fill('99'); pc.get_by_label('Miles for Plant 2').press('Tab'); flash(pc, 'Miles saved')
    btn(pc, 'Mileage log').click(); expect(pc.get_by_text('Total miles: 104.5')).to_be_visible()
    # backup, wipe by using a fresh PC, restore
    btn(pc, 'Settings and backup').click(); backup = save_file(pc, 'Save backup', 'backup.json'); flash(pc, 'Backup downloaded')
    pc2x, pc2 = device(b, 'PC (invoicing)', {'width': 1300, 'height': 900})
    btn(pc2, 'Settings and backup').click(); load_file(pc2, 'Restore from backup', backup); flash(pc2, 'Backup restored')
    pc2.reload(); btn(pc2, 'Invoices').click(); expect(pc2.get_by_role('cell', name='A-101', exact=True)).to_be_visible()
    # fixed names
    for path, expected in [(clients, 'clients.json'), (entries, 'entries.json')]:
        assert path.endswith(expected)
    # linked files: pick once, then one click re-reads / replaces the same file (real file handles)
    lx, lp = device(b, 'PC (invoicing)', {'width': 1300, 'height': 900})
    btn(lp, 'Settings and backup').click(); load_file(lp, 'Restore from backup', backup); flash(lp, 'Backup restored')
    lp.evaluate("""() => sessionStorage.setItem('linked', '1')""")
    lx.add_init_script("""
      window.picks = 0;
      const get = async (n) => (await navigator.storage.getDirectory()).getFileHandle(n, { create: true });
      window.showSaveFilePicker = async (o) => { window.picks++; return get(o.suggestedName); };
      window.showOpenFilePicker = async () => { window.picks++; return [await get('entries.json')]; };
    """)
    lp.reload()
    put = """async (t) => { const h = await (await navigator.storage.getDirectory()).getFileHandle('entries.json', { create: true }); const w = await h.createWritable(); await w.write(t); await w.close(); }"""
    read = """async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('clients.json')).getFile()).text()"""
    first = open(entries).read()
    lp.evaluate(put, first); btn(lp, 'Import iPad entries').click(); flash(lp, '0 new, 0 updated, 2 unchanged'); assert lp.evaluate('window.picks') == 1
    import json
    d = json.loads(first); extra = dict(d['entries'][0], id='extra', date='2026-11-20'); d['entries'].append(extra); d['createdAt'] += 1000
    lp.evaluate(put, json.dumps(d)); lp.reload(); btn(lp, 'Import iPad entries').click(); flash(lp, '1 new, 0 updated, 2 unchanged'); assert lp.evaluate('window.picks') == 0
    btn(lp, 'Clients').click(); btn(lp, 'Save client list for iPad').click(); flash(lp, 'clients.json saved'); one = lp.evaluate(read)
    btn(lp, 'Alpha').click(); box(lp, 'newLocation').fill('Added Site'); box(lp, 'newMiles').fill('5'); btn(lp, 'Add location').click(); flash(lp, 'Location added')
    btn(lp, 'Save client list for iPad').click(); flash(lp, 'clients.json saved'); two = lp.evaluate(read)
    assert 'Added Site' in two and 'Added Site' not in one and lp.evaluate('window.picks') == 1
    # the iPad reports only what is new
    padx.set_offline(False); pad.reload()
    newer = tmp / 'clients.json'; newer.write_text(two)
    load_file(pad, 'Load new client list', str(newer)); flash(pad, 'New: 0 client(s), 1 job site(s)')
    load_file(pad, 'Load new client list', str(newer)); flash(pad, 'No changes')
    # a second export is a complete copy under the same name
    again = save_file(pad, 'Export entries', 'entries.json')
    assert len(json.loads(open(again).read())['entries']) == 2
    # two windows must not silently overwrite each other
    other = pcx.new_page(); other.goto(URL); btn(other, 'Settings and backup').click(); btn(other, 'Save business details').click(); flash(other, 'saved')
    btn(pc, 'Save business details').click(); flash(pc, 'another window')
    errors[:] = [e for e in errors if 'favicon' not in e]
    assert not errors, errors
    b.close()
srv.shutdown()
print('E2E PASSED. Screenshots in', tmp)
