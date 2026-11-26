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
    entries = save_file(pad, 'Export new entries', 'entries.json'); flash(pad, '2 entry(ies) exported')
    expect(pad.get_by_text('0 not exported')).to_be_visible()

    # PC: import twice, invoice, send, pay
    btn(pc, 'Entries').click(); load_file(pc, 'Import iPad file', entries); flash(pc, '2 new')
    load_file(pc, 'Import iPad file', entries); flash(pc, '0 new, 0 updated, 2 unchanged')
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
    # two windows must not silently overwrite each other
    other = pcx.new_page(); other.goto(URL); btn(other, 'Settings and backup').click(); btn(other, 'Save business details').click(); flash(other, 'saved')
    btn(pc, 'Save business details').click(); flash(pc, 'another window')
    errors[:] = [e for e in errors if 'favicon' not in e]
    assert not errors, errors
    b.close()
srv.shutdown()
print('E2E PASSED. Screenshots in', tmp)
