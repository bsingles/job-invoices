# Job Invoices

Offline work and mileage entry on an iPad; invoicing, payment tracking and mileage log on a Windows PC.
There is no server or account in the app. Each device stores its own data in its browser.
Files move through a shared folder on the PC.

## One-time setup

### 1. Put the app online (needed to install it)
1. On GitHub, create a new repository, for example `invoice-tool`.
2. Upload the contents of this folder, keeping the `docs` and `tests` folders. `docs/.nojekyll` is a hidden file and is optional.
3. Repository **Settings → Pages**. Source: **Deploy from a branch**, branch `main`, folder `/docs`. Save.
4. Open the `https://<user>.github.io/invoice-tool/` address that GitHub shows.

Notes:
- On GitHub Free, Pages needs a **public** repository. The published site is reachable by anyone with the address.
  They get the code and an empty app, not your data.
- **Never upload** client lists, exports, backups, or a real invoice to the repository.
- All Pages sites under one `<user>.github.io` address share browser storage access. Only publish code you trust there.
- Keep the address the same. A new domain or account name starts with empty data (use a backup to move the PC).

### 2. Share a folder on the PC
1. Create a folder such as `C:\InvoiceTransfer`.
2. Set your home network to **Private** in Windows, and turn on file sharing.
3. Right-click the folder → **Properties → Sharing → Share**. Share it only with your own Windows user, with Read/Write. Do not share with Everyone.
4. Note the PC name (**Settings → System → About**).

On the iPad: **Files** app → **…** → **Connect to Server** → `smb://PC-NAME` (or `smb://` plus the PC's IP address).
Sign in with the Windows user name and password. A PIN will not work.

### 3. PC
1. Open the address in Edge or Chrome (not a private window). Choose **PC**.
2. Optional: install it as an app from the browser menu. Always use the same browser and profile.
3. Do not set the browser to clear site data on exit. Clearing site data **erases your records**.
4. **Settings and backup:** enter your business details.
5. **Clients:** add each client, rates, invoice numbering, and job locations with miles per trip.
6. **Clients → Save client list for iPad.** The first time, save it as `clients.json` in the shared folder.
   Edge and Chrome remember that file and replace it on later clicks (they may ask you to allow it).

### 4. iPad
1. While online, open the address in Safari.
2. **Share → Add to Home Screen.**
3. Open it **from the new icon**, then choose **iPad**. Always use the icon; Safari can keep separate data.
4. Wait for **Ready for offline use** at the bottom.
5. **Load client list** and pick `clients.json` from the shared folder.

## Trial run (do this before relying on it)
1. Turn on Airplane Mode, close the app fully, reopen it, and save a test entry.
2. Close and reopen again. The entry should still be there.
3. Back home: **Export entries → Save to Files →** the shared folder. Check that `entries.json` arrived.
   If no share sheet appears, the file goes to the iPad's Downloads; move it to the shared folder in Files.
4. PC: **Entries → Import iPad entries.** Choose `entries.json` the first time. Import it a second time;
   nothing should duplicate.
   Then export again from the iPad and choose **Replace**. Check there is still only one `entries.json`.
5. Create a draft, use **Print / Save as PDF** (choose "Save as PDF" as the printer), then delete the draft.
6. Delete the test entry on the PC. On the iPad, after a PC backup, use **Remove exported entries from iPad**.
7. Save a backup, and check the file is where you expect.

## The two transfer files
- `clients.json` (PC → iPad) and `entries.json` (iPad → PC) are replaced each time.
- Each `entries.json` holds **every entry still on the iPad**. The PC adds only new or changed ones, so
  replacing the file before importing does not lose entries that are still on the iPad.
- On the iPad choose **Replace**, not **Keep Both**. The PC shows the file's export time after import;
  if it is old, check the folder for a second copy such as `entries 2.json`.
- The iPad cannot read the folder by itself: tap **Load new client list** and choose `clients.json`.
- Backups keep dated names on purpose, so one bad save cannot replace your only good copy.

## Routine
- **Job site:** enter work.
- **Home (once or twice a week):** export → import → check the entries → **save a PC backup**.
- **Client or location changes:** save a new client list on the PC, load it on the iPad.
- **Billing:** create invoice → save PDF → send it yourself → **Mark as sent** → tick **Paid** when funds arrive.
- Keep backups somewhere other than the PC (external drive or cloud folder).
- Keep exported entries on the iPad until they are imported and backed up.

## Mileage
- Each job site has set **miles per trip** under its client. Enter the total you want counted, such as round trip.
- A new entry copies the site's miles. Changing the site later does not change saved entries.
- A second entry for the same site and date starts with **Add trip miles** unchecked. Check it only for another trip.
  The iPad can only check entries still stored on it.
- Miles are not recalculated if you delete the entry that carried them. Edit the remaining entry and check the box.
- The mileage log has no odometer readings. Ask your tax preparer whether set site distances are enough.

## Past work
**PC → Entries → Add entry or past work.** Add the client and its locations first.
- Not yet billed: leave **Not billed yet**.
- Already billed elsewhere: choose sent or paid. It is never invoiced again, but its miles are counted.
  To mark a sent one paid later, edit it.

## Limits
- Rates apply when the invoice is created. There are no effective-dated rates.
- No taxes, discounts, or partial payments. The app does not send email.
- Deleting on one device does not delete on the other.
- New job locations are added on the PC only.
- After changing site miles, load a new client list on the iPad.

## For changes
Run `node --test tests/*.test.js` and `python3 tests/e2e.py`.
After any change in `docs/`, raise `VERSION` in `docs/sw.js`. To update a device, open the app online,
then close it fully and reopen it.
