# Web Server Tizen TV Navigation

Open your web server on a Samsung TV and navigate **any page
on it** with the remote: arrows jump to the nearest tile/button/link/input,
OK clicks it. No mouse cursor needed (there is a cursor mode anyway).

Two ways to install. Pick one.

---

## Option A (recommended): TizenBrew module

TizenBrew injects `inject.js` into your web server's site, so **nothing on the server
changes** and navigation works on the menu and every sub-app page.

1. Edit **one line** in `tizenbrew-mod/package.json`:

   ```json
   "websiteURL": "http://192.168.1.100/"
   ```

   Change it to your Pi's address. Use the IP, not `raspberrypi.local`
   (mDNS is flaky on TVs), and give the Pi a fixed IP / DHCP reservation
   in your router so it never changes. If your menu lives in a subfolder,
   include it: `http://192.168.1.100/pi-menu/`

2. Put the **contents** of `tizenbrew-mod/` in a new **public** GitHub repo
   (`package.json` and `inject.js` at the repo root, not in a subfolder).

3. On the TV: **TizenBrew -> Module Manager -> Add GitHub module** ->
   `your-username/your-repo`

4. Launch **Pi Dashboard** from TizenBrew.

Updating later: edit, push, and bump `version` in `package.json`.
TizenBrew loads modules through jsDelivr, which caches, so if an update
does not show up, remove and re-add the module and restart the TV.

> Your Pi's LAN IP ends up in a public repo. That is just a
> `192.168.x.x` address, it is not reachable from the internet, but if
> that bothers you use Option B instead.

## Option B (no publishing): standalone app + one script on the Pi

1. Install `PiTVNav-standalone.wgt` with the TizenBrew Installer (or
   Apps2Samsung). It is unsigned, so on Tizen 7+ TVs the installer may
   need to resign it, the same as other sideloaded apps.
2. Copy `pi-side/tv-nav.js` to your Pi web root, then either:
   - add `<script src="/tv-nav.js"></script>` before `</body>` in your
     dashboard (and each sub-app), **or**
   - use `pi-side/nginx-snippet.conf` to add it to every page at once.
3. Launch **Pi Dashboard** on the TV, type the Pi address once
   (or set `DEFAULT_URL` at the top of `standalone-wgt/main.js` and
   re-zip the `.wgt`). It is saved and auto-opens next time.
   Press Back during the auto-open countdown to change it,
   Red on the setup screen to forget it.

Why the script has to live on the Pi in Option B: once a TV app
navigates to your Pi, it cannot inject code into that page. TizenBrew
modules can, which is why Option A needs no Pi changes.

---

## Remote

| Button | Action |
|---|---|
| Arrows | Move to the nearest tile / button / link / input |
| OK | Click, open, or type |
| Back | Previous page. At the home page, press twice to leave |
| Red | Reload |
| Green | Home (the first page the app opened) |
| Yellow | Cursor mode on/off (arrows move a pointer, OK clicks) |
| Blue / Info | Help menu, including turning navigation off |
| CH + / - | Scroll the page |
| Play / Pause | Play/pause video or audio on the page |

Typing: OK on a text box opens the TV keyboard. Left/Right move the
text cursor until you hit the edge, then they move focus. Up/Down
always move focus out of the box.

## How it finds things to navigate to

Automatically, on every page, including pages that render late:

- links, buttons, inputs, selects, textareas
- `role="button"` and friends, anything with `onclick`
- **divs that act like buttons** (outermost `cursor: pointer` elements),
  which is what dashboard tiles usually are
- repeated tile/card/app/item siblings

If something is missed, add `data-tv-focus` to it in your HTML.
`data-tv-autofocus` picks the starting item, and
`data-tv-passthrough` lets an element keep the arrow keys for itself
(a slider, a game, a video player).

Test it on your computer first: open `pi-side/demo.html` and use the
arrow keys.

## Troubleshooting

- **App opens but arrows do nothing (Option A):** `websiteURL` must match
  the address the TV actually loads. If the dashboard redirects to a
  different IP/hostname, injection stops at the redirect.
- **A tile is skipped:** it probably is not `cursor: pointer` and is not
  a link/button. Add `data-tv-focus` to it, or `cursor:pointer` in CSS.
- **Focus ring is on the wrong thing after the page changes:** it
  rescans automatically when the page changes; Blue -> turn off/on
  forces a reset.
- **Module update not showing:** jsDelivr caching. Bump `version`,
  remove/re-add the module, restart the TV.
- **Page needs the arrows itself:** Blue -> turn navigation off
  (remembered), Blue again to turn it back on.
