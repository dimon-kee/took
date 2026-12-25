# Took — screenshots & screen recording

English · [简体中文](README.zh-CN.md)

A Windows screenshot-and-annotate plus region-recording tool, built on Electron.

## Running it

```bash
task install
task dev
```

`task` with no arguments lists everything. The ones you will use:

| Command | What it does |
| --- | --- |
| `task dev` / `task d` | Start the app |
| `task stop` / `task s` | Kill it (it lives in the tray, so closing a window will not) |
| `task restart` / `task r` | Stop, then start |
| `task preview` / `task p` | Render the overlay's states into `.preview/` |
| `task check` / `task c` | Run every self-check |
| `task dist` | Build the Windows installer into `dist/` |

Without go-task installed, `npm start` / `npm run dev` / `npm run dist` work too.

The dev build and an installed Took share their settings and count as one app: with either running, starting the other opens the first one's settings instead. `task stop` stops both.

## Start with Windows

Tick "Start with Windows" under Settings → General, or:

```bash
task autostart:on
```

This writes a value named `Took` under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` — current user only, no admin rights needed. `task autostart` reports the current state and `task autostart:off` removes it.

At boot the app goes straight to the tray without opening a window: the registered command carries `--autostart`, which keeps that start quiet.

> Unpackaged, the registered command is `electron.exe <project dir>`, which depends on `node_modules` still being there. After `task dist` and installing the packaged build, toggle the setting off and on once so the registry points at the installed exe — both share one registry value, so you never end up with two start-up entries.

## Hotkeys

| Key | Action |
| --- | --- |
| `Ctrl + Shift + S` | Screenshot |
| `Ctrl + Shift + R` | Screen recording |
| `Ctrl + Shift + X` | Extract text |

Those are the defaults; each can be changed in the settings window — see [Settings](#settings).

Took lives in the tray. A hotkey freezes the whole screen and a `⋮⋮ Capture │ Scrolling │ Record │ Text` mode bar floats in at the top; everything disappears once you finish. The bar can be dragged, and it steps out of the way as soon as you pick an annotation tool.

Starting Took yourself — from the Start menu, a shortcut or the installer's *Run Took* — opens its settings, whether or not it is already running, and so does clicking the tray icon. Only Start with Windows and the restart after an update leave it quietly in the tray.

## Screenshots

A pixel loupe follows the cursor across the frozen screen.

The moment it opens **the whole display is already selected** — no dim, a thin border, the size shown in the corner.

- **Click** to accept the full screen; `Ctrl + A` does the same
- **Drag** to replace that default with your own region; the corner shows `width x height` live

A one or two pixel shake during a click will not break the pre-selection — the pointer has to travel past a threshold before it counts as a drag.

- Once a region is set, eight handles adjust the edges and dragging inside moves the whole box
- Arrow keys nudge the position, `Shift + arrows` nudge the size

### Colour picking

Before a region is drawn, the loupe reports the coordinate and colour under the cursor:

- `Ctrl + C` copies the value
- `Shift` switches between `RGB:255,255,255` and `HEX:#FFFFFF`

The crosshair is blue in screenshot mode and pink in recording mode.

### Annotation

A toolbar appears below the region, aligned to its right edge.

Drawing: rectangle, ellipse, line, arrow, pen, text, highlighter
Processing: mosaic, blur, eraser (click a stroke to remove it)
Output: pin to screen, decode QR, extract text, undo, save, cancel, done

Picking any drawing tool opens a second row: three stroke widths and seven colours. The text tool's size follows the width setting.

| Key | Action |
| --- | --- |
| `Enter` | Done — copy to clipboard |
| `Ctrl + S` | Save as PNG (see *Save location* in Settings) |
| `Ctrl + Z` | Undo the last stroke |
| `Ctrl + C` | Copy to clipboard |
| `Esc` | Drop the current tool; again to cancel the capture |
| Right click | Step back: tool → region → exit |

QR decoding reads the untouched pixels, so annotations drawn on top do not interfere.

### Pinning

The pin in the toolbar turns the region into an always-on-top window that stays where it was. Drag to move, scroll to change opacity, hover for copy / save / close in the corner, double-click or `Esc` to dismiss.

## Scrolling screenshots

For anything taller than the screen: a long page, a chat history, a document.

1. Switch the mode bar to **Scrolling** and select the part that scrolls
2. Press the **Start** button that appears in the region
3. Scroll the content inside the frame with the mouse wheel — down, up, or both
4. Press **Stop**, then ✓ to copy, the arrow to save, or ✕ to throw it away

The image grows at whichever end you scroll past, so you can start anywhere: at the bottom of a chat and scroll up through the history, or mid-page and go both ways. Scrolling back over what is already captured does not add it twice.

While it runs, the region shows the live screen and the wheel — and clicks — go through to the app underneath; outside the region they do nothing. A panel beside the region shows the image growing and its size. Fixed bars such as a sticky header or a chat input box are recognised and kept once, not repeated down the image.

Scroll faster than it can follow and the panel says so: scroll back a little and carry on. The image stops growing at 20,000 pixels.

| Key | Action |
| --- | --- |
| `Enter` | Stop; once stopped, copy to clipboard |
| `Ctrl + S` | Save as PNG, once stopped |
| `Esc` | Cancel |

## Text extraction

Reads the text in a region — Chinese and English, digits, symbols — into a panel beside it, with its links ready to click. It runs on your own machine; nothing is uploaded.

- `Ctrl + Shift + X` opens straight into **Text** mode
- **Text** on the mode bar switches to it during any capture
- **Extract text** on the annotation toolbar reads the region already chosen; your annotations stay, and switching back to Capture brings them back

In Text mode, drag a region and let go: it is read at once, and again whenever the region is moved or resized. A click takes the whole display.

The text in the panel can be edited as it stands: click into it to fix a misread character. Links in it are underlined — web addresses with `http(s)://`, with `www.` or under a common ending such as `xtractify.ai/pricing`, and e-mail addresses — and found again as you type; file names like `settings.json`, version numbers and code stay plain text. Point at a link and an **Open** button floats above it. The ✕ in the corner cancels, like `Esc`.

| Key | Action |
| --- | --- |
| `Enter` | Copy all of it and finish |
| `Shift + Enter` | New line, while editing |
| `Ctrl + C` | Copy what is selected in the panel — all of it if nothing is — and finish |
| `Ctrl + A` | Select all of the text |
| `Esc` | Cancel the capture |
| Right click | Step back to choosing a region |

Opening a link finishes the capture too.

Like QR decoding, it reads the untouched pixels, so annotations do not get in the way. A few lines take a fraction of a second; a whole screen of text a second or two. Traditional Chinese is read, but a few characters can come out in their simplified form (裝 as 装).

The models load in a process of their own when Text mode opens, and that process is ended after a minute unused, giving back the 200-odd MB it holds — so the first reading after a break takes a moment longer.

### A QR code of the text

The QR button beside the ✕ turns the text into a QR code, there in the panel, for a phone to read off the screen: what is selected, or all of it if nothing is — edits included. Below it, **Copy image** puts it on the clipboard, **Save** saves it as a PNG the way the settings save screenshots, named `QR_…`; either finishes the capture. **Back to text** returns to the text.

| Key | Action |
| --- | --- |
| `Enter` / `Ctrl + C` | Copy the code as an image and finish |
| `Ctrl + S` | Save the code and finish |

A QR code holds at most 2,953 Latin letters or 984 Chinese characters; for more than that the panel says so — select part of the text and try again. A few lines make a code any phone reads off the screen. The more text, the denser the code: past a few hundred characters the panel says when its modules are too small to read reliably off the screen, and the copied or saved image — ten pixels a module — is the way to go. The text goes in as UTF-8, which current phones read, Chinese and emoji included.

## Screen recording

Switching to Record keeps the same region selection. Once a region is set, a setup card appears in the middle of it:

- **Start recording**
- **Format** — MP4 or GIF
- **System audio** — captured through desktop loopback
- **Microphone** — click the icon to toggle, the caret to pick a device
- **Camera** — same, and a picture-in-picture bubble appears in the bottom-left of the region
- **Cursor** — the caret holds *Highlight the cursor* and *Show click ripples*

Choosing GIF collapses the audio row entirely — a GIF carries no audio track.

### The webcam bubble

The bubble is a separate always-on-top window, not a layer composited into the frame. That is what lets you drag and resize it freely, and it keeps working during the recording because the screen grab picks it up on its own.

Hovering reveals a toolbar: rounded-rectangle or circle shape, and a gear holding *Mirror*, *Soften* and *Blur background*.

> *Blur background* uses Chromium's `backgroundBlur` track capability, which needs support from both the camera and the OS. When it cannot be detected the option is greyed out rather than faked in software — doing that properly would mean shipping a multi-megabyte segmentation model. *Mirror* and *Soften* always work.

### While recording

A control bar sits beside the region: `⋮⋮ ⏸ 00:00:05 / 01:00:00 [Stop] ✕`

Space pauses and resumes, `Enter` finishes, `Esc` discards. One hour is the cap, after which it stops on its own.

### The editor window

When you stop, an *Edit recording* window opens: player, scrubber, *Save* and *Copy to clipboard*. The file waits in a temp folder until you save it — straight into the save location, or wherever you choose (see *Save location* under Settings) — and is deleted once the next recording finishes or Took quits.

Copying puts the clip on the clipboard as a file reference, MP4 and GIF alike, so it pastes as the file itself into Explorer and chat apps.

> This version previews and exports only — there is no trim timeline.

## Output formats

| | Codec | Notes |
| --- | --- | --- |
| MP4 | H.264 + AAC | Native to MediaRecorder, no ffmpeg needed. Saved as a regular MP4 — length and index up front — so any player can skip through it |
| GIF | gifenc | 10fps, 640px wide at most, one 256-colour palette for the whole clip |

Screenshots are always PNG at **native resolution**. On a 1920×1080 screen at 125% scaling you get a real 1920×1080 image, not an upscaled 1536×864 one.

## Settings

Click the tray icon, or Tray menu → Settings…. Every change is saved as you make it; there is no Save button.

**General** — language and start-up.

- **Language**: English (the default) or 简体中文. It covers the tray menu, every window and the file dialogs. Windows already open keep their language until they are next opened; the settings window rebuilds itself straight away so you see the change.
- **Start with Windows**: only written when you actually change it here, so changing other settings never undoes a change made with `task autostart`.

**Modes** — which of Capture, Scrolling, Record and Text the mode bar offers, and in what order: tick or untick each, and move it with the arrows beside it. A mode switched off is gone everywhere — from the mode bar, its hotkey and its tray entry; with Text off, Capture's toolbar loses Extract text too. The tray lists the modes in the same order. One of Capture, Record and Text has to stay on — Scrolling has no hotkey of its own and could not be opened alone — so the last of them cannot be unticked. With a single mode on, the mode bar does not show at all.

**Hotkeys** — click the field and press the combination you want. At least one modifier is required, otherwise that key would be swallowed system-wide. If a combination is already taken by another program it is refused on the spot and **the old one stays** — you never end up with a hotkey that does nothing. Nor can two of Took's own hotkeys share a combination: the second is refused as you press it. One that another program takes later stops working, but never stops the rest of the settings from saving. Each row has a reset link. A hotkey whose mode is switched off is kept, greyed out, and does nothing until the mode is back on; it can still be changed, and a new combination is checked just the same. Should another program take it while the mode is off, switching the mode back on is refused, and the mode stays off until its hotkey gets a free combination.

**Save location** — where screenshots and recordings are saved; the Open button beside it jumps straight there. Defaults to `Pictures/Took/`. A new directory is probe-written before it is accepted, so an unwritable path is rejected on the spot rather than when you try to save a capture.

*When saving* picks how. **Save straight into this folder** (the default) writes the file there without a dialog, as `Screenshot_<date>_<time>.png` — or `… (2).png` if that name is taken, never over an existing file. A tray notice says where a screenshot went; click it to show the file in Explorer. A saved recording is shown in Explorer straight away. **Ask where to save each time** shows a save dialog instead, opening in the folder you last saved to (remembered across restarts), or in the save location if that folder is gone or you have just picked a new one. When saving straight finds the folder unwritable after all, the dialog opens instead, so the capture is not lost.

Settings live in `%APPDATA%\Took\settings.json`. A corrupt or missing file falls back to defaults instead of failing to start. If the directory later disappears — external drive unplugged, folder deleted — captures fall back to `Pictures/Took` rather than being lost.

**Updates** — the version you are running, and *Check for updates*. With *Download and install updates automatically* on (the default), Took checks shortly after it starts and every six hours and downloads in the background. A downloaded update installs itself once you step away — ten minutes without keyboard or mouse, or the computer locked — and Took comes back quietly in the tray. It waits while a capture, a recording, the recording editor or a pin is open, since the restart would close them. To install it straight away, click the tray notice or *Restart and install*. Installed for all users, an update needs an administrator's approval, so it waits for that click instead of installing itself — and so does a version whose install was started once and did not take. Turned off, it never goes online by itself: *Check for updates* asks, a new version downloads only when you press *Download and install*, and it installs when you press *Restart and install* or quit Took from the tray. The dev build (`task dev`) cannot update itself and says so.

## Uninstalling

Uninstall from Windows Settings → Apps as usual. It removes everything Took keeps on the machine: the program and its shortcuts, `%APPDATA%\Took` (settings and caches), the updater's cache in `%LOCALAPPDATA%\took-updater`, the Start with Windows entry, and any recording still waiting in the temp folder. `Pictures\Took` goes only if it is empty — your captures are never touched.

An update is not an uninstall: it replaces the program and keeps your settings and start-up choice.

## Layout

```
src/
├── main/                main process
│   ├── index.js           lifecycle, tray, global hotkeys, all IPC
│   ├── capture.js         describes displays and grabs them with GDI; PNG fallback
│   ├── screens.js         cached desktopCapturer source IDs
│   ├── settings.js        persisted preferences
│   ├── modes.js           what the modes switched on bring: hotkeys, tray entries, the opening mode
│   ├── cursor.js          global pointer position + click edges (koffi → user32)
│   ├── longcapture.js     scrolling screenshot: hide from capture, let the wheel through
│   ├── updater.js         checking for, downloading and installing updates
│   ├── clips.js           the temp folder recordings wait in
│   ├── mp4.js             lays MediaRecorder's fragmented MP4 out as a regular one
│   ├── clipboard.js       clipboard writes on Electron 44's async API
│   ├── autolaunch.js      start-with-Windows registration
│   ├── ocr.js             starts and ends the text-recognition process
│   ├── win32.js           Win32 bits Electron does not expose
│   └── windows.js         window construction
├── ocr/                 text recognition, in a process of its own
│   ├── pipeline.js        PP-OCRv6 detection and recognition, after RapidOCR
│   └── worker.js          the process's entry point
├── shared/              strings, translation, links and QR codes of recognised text
├── preload/             contextBridge for each window
└── renderer/
    ├── overlay/           the capture overlay (the core)
    │   ├── overlay.js       state machine, events, render scheduling, export
    │   ├── shapes.js        annotation primitives and hit testing
    │   ├── magnifier.js     pixel loupe
    │   ├── recordpanel.js   recording setup card
    │   ├── longshot.js      scrolling screenshot: card, panel, capture loop
    │   ├── stitch.js        works out where each scrolled frame goes
    │   ├── textpanel.js     recognised-text panel
    │   └── icons.js         toolbar icons
    ├── recorder/          hidden worker window that owns the capture
    ├── recordbar/         recording control bar
    ├── webcam/            webcam bubble
    ├── editor/            post-recording preview
    ├── settings/          settings window
    └── pin/               pinned screenshot window
```

### Design notes

**The overlay is four stacked canvases**: `base` for the frozen screenshot (drawn once), `mask` for the dim with a hole at the selection, `shapes` for committed annotations, and `live` for the stroke in progress plus the selection chrome. Each is marked dirty independently and flushed by a single rAF, so dragging never repaints the whole screen.

**Coordinates are kept in CSS pixels** while the canvases' backing stores stay at the display's native resolution, bridged by `ctx.setTransform(ratio, …)`. That is why exports on a high-DPI screen come out native.

**A screenshot does not wait on desktopCapturer.** `desktopCapturer.getSources` blocks main for one to three seconds on Windows, however small the thumbnail — the enumeration is expensive, not the pixels. Source IDs are resolved once just after launch, so only a press in those first seconds waits for it, and they are forgotten when the displays change or a PNG fallback runs; a recording, a scrolling screenshot or the stream fallback looks its own up again as it starts. The GDI grab below needs none.

**The frozen frame is grabbed with GDI the moment the hotkey fires**, before any window of ours can appear: main copies each display with `BitBlt` through koffi, in 30 to 90ms at 1080p, and hands the raw rows to an overlay loaded ahead of time — one hidden spare per display, replaced after every screenshot so no session inherits anything from the last. Nothing between the press and handing over the frame awaits: a global hotkey's callback runs outside Node's callback scope, so code after an await there resumed only once something else woke the event loop, half a second and more on battery. GDI also leaves the mouse pointer out. A desktop MediaStream has the pointer drawn into every frame, and while the overlay froze one of those, every screenshot showed the pointer where it was at the press. When GDI is unavailable or refuses — on the secure desktop, for one — the overlay grabs a stream frame after all, and failing that a desktopCapturer PNG.

Hotkey to visible is about 120ms, down from 1900ms at first. `task check:hotkey` times a real key press; `task check:latency` times the steps after it and checks the overlay matches the GDI frame exactly at 144 sample points; `task check:pointer` proves a screenshot leaves the pointer out.

**The overlay window is transparent, not black.** Windows paints a window's background brush before the renderer's surface reaches the screen, and on a fullscreen window that frame is very visible — `task check:flash` measured luminance dropping from 31 to 2. With no brush to paint, that frame shows the real desktop, which is indistinguishable from the screenshot about to replace it. Open and close animations are disabled via `DwmSetWindowAttribute`.

**Recording has no native cropping**: the whole screen comes in as a MediaStream, the selected region is redrawn frame by frame into a canvas, and that canvas is recorded. Cursor highlight and click ripples are painted in the same step.

**Click detection cannot come from Electron**, which exposes the pointer position but not button state. koffi polls `user32!GetAsyncKeyState` at 60Hz, main does the edge detection and pushes it to the recorder. If the FFI binding fails to load it degrades to highlight only, with no click effect.

**Recordings are saved as regular MP4s.** MediaRecorder writes MP4 in fragments, one a second, with no overall length and no index. Chromium reads every fragment and plays it fine; Windows' players take the length as unknown and treat it like a live stream — it plays, but cannot be skipped through, and Explorer shows no length. Before a recording is saved, `src/main/mp4.js` lays it out again: an index up front with every frame's duration, size and position, the keyframes and the real length, then the same media data byte for byte. Nothing is re-encoded and no ffmpeg ships; a file that is not what it expects is saved as recorded. `task check:mp4` records clips the way Took does, compares them frame for frame with ffprobe, and seeks in them in Chromium and in Windows' own player.

**Scrolling screenshots are stitched from a live stream.** The region is cropped out of a desktop MediaStream frame by frame. Each frame's rows are hashed and vote on how far the content moved since the last frame, up or down; rows that come into view past either end of the image are added there. Fixed bars show up as rows that stay put. A new position has to agree with the rows voting for it and with everything the image already holds there, and if more than one position would fit — a page that repeats a picture can line up on the repeat — the frame is skipped rather than guessed at. The pointer is part of every captured frame, so the rows it covers are marked and redone from a later frame once it has moved on. `task check:stitch` runs the matcher against synthetic pages with known answers — hundreds of random ones scrolled both ways, plus fixed bars, scrollbars, a resting pointer and a flick too fast to follow — and `task check:longshot` runs the whole thing end to end.

**Text recognition runs in a process of its own**, with PaddleOCR's PP-OCRv6 models — the tiny detector and the small recogniser, about 23 MB — through onnxruntime. They were picked against Windows' built-in OCR on real screenshots: on the same test card Windows misread a quarter of the characters, dropped whole lines of symbols and broke two links in five; it also spaces out Chinese characters and gives no confidence to filter junk by. The steps around the models are ported from RapidOCR, the Python pipeline they were chosen with, and `task check:ocr` holds each one to RapidOCR's own answers. Added on top: the region gets a margin of its own background first — text touching the edge reads badly — there is no direction classifier, since screen text is never upside down and it turned lines of symbols over, and pieces of one line that detection split, around an inline code chip say, are joined again.

The process is a utilityProcess, started when Text mode opens and ended after a minute unused: loaded, it holds 200-odd MB, and Took's own memory stays as it was. It runs on four threads with onnxruntime's memory arena off — the arena is about a quarter faster and two and a half times the memory. A crash, a hang past 30 seconds or models that will not load come back to the panel as a reason with *Try again*, never as a stuck overlay. `task check:ocr-process` kills it at the awkward moments.

`npm install` downloads the models from ModelScope into `assets/ocr/`, pinned by SHA-256, so the repository carries no binaries. The installer unpacks them and onnxruntime from the asar — onnxruntime opens its files itself — and carries the Visual C++ runtime onnxruntime.dll needs: Electron neither needs nor ships it, and a clean Windows lacks it. It sits beside onnxruntime.dll, not beside `Took.exe`: Node loads native modules with `LOAD_WITH_ALTERED_SEARCH_PATH`, under which Windows looks for their imports in their own folder and then System32, never in the application's. `task check:ocr-package` checks the built app — including, by loading the runtime in the packaged `Took.exe`, that those are the copies actually used — and CI runs it on every build.

**Updates come from GitHub Releases** through electron-updater. electron-builder writes `resources/app-update.yml` into the installed app from the `publish` block in `package.json`, and CI attaches `latest.yml` (version, file name, SHA-512) and the installer's blockmap to every release — so a download is verified before it runs, and later updates fetch only the blocks that changed. `task check:update` runs the updater against a local stand-in for GitHub; after publishing, `task check:update -- --live` downloads the newest real release and checks it against its `latest.yml`. A downloaded update does not wait for Took to quit: Took runs in the tray all day, and Windows shutting down closes it without the `quit` event electron-updater installs on. So it installs itself once `powerMonitor` reports the computer idle or locked on two looks a minute apart, and Took has nothing open that a restart would lose. Whether the install needs an administrator it reads where the installer does, `HKLM\Software\<GUID>`, with the GUID pinned in `package.json`. It notes the version it starts installing; still older at the next start, it knows that install did not take and leaves the version to a click. A recording parked for the editor survives the restart, since the clipboard may still point at it.

**Uninstalling leaves nothing behind.** electron-builder's uninstaller removes the program and, with `deleteAppDataOnUninstall`, `%APPDATA%\Took` — but not what an app keeps anywhere else. `build/installer.nsh` adds the rest: the updater's cache, the Run entry, parked recordings, an empty save folder. None of it runs during an update. `task check:install` installs, updates from an older release and uninstalls for real, then checks nothing is left; anything of yours it has to disturb is backed up and put back.

**The overlay is a tool window, and leaves the capture while it scrolls.** Chromium — every browser, every Electron app — stops painting a window it believes is fully covered, and a topmost screen-sized window counts unless it is a tool window; without that, the page being scrolled freezes. During a scrolling screenshot the overlay is also excluded from screen capture (`setContentProtection`), so its dimming and panel never reach the frames, and it lets the mouse through only inside the region.

## Development tools

Everything under `tools/` has a matching task:

| Script | Task | Purpose |
| --- | --- | --- |
| `preview-ui.js` | `task preview` | Renders every overlay state against a synthetic desktop as PNGs. The overlay is fullscreen and always-on-top, so DevTools is not an option — this is how UI changes get checked |
| `preview-settings.js` | `task preview` | Renders the settings window, including the key-capture and hotkey-clash states |
| `check-i18n.js` | `task check:i18n` | Both languages define the same keys, every referenced key exists, none are dead, and no user-facing Chinese is left hardcoded |
| `check-scripts.js` | `task check:scripts` | Several classic scripts share each page's global scope; a top-level redeclaration between them stops the later one loading, and `node --check` cannot see it |
| `check-settings.js` | `task check:settings` | Exercises the settings store, the save-path fallback and the hotkey conflict rollback — and saving a capture: straight into the folder under a name that never overwrites, falling back to the dialog when the folder is unwritable, or through a stand-in dialog that has to open where the last save went. Also the modes as stored: reordered and switched off, read from a file older than them, and anything malformed, unknown or leaving nothing to open a capture with turned away — and which hotkeys a save is refused over: a new combination, or a mode switched back on, whose hotkey will not register |
| `check-modes.js` | `task check:modes` | Switches modes off and moves them in the real settings window — the last that opens a capture cannot be unticked, a switched-off mode's hotkey row greys out, the focus stays on the arrows, Tab and Space work the tick boxes, two hotkeys on one combination are refused, and main's refusals are worded by what was refused. Then the rules main runs, from `src/main/modes.js` itself: which hotkeys it registers and in what order — with real hotkeys, on combinations nobody uses — which it only tries, the tray's entries and the mode a capture opens in. And what each overlay's mode bar and toolbar offer |
| `check-clicks.js` | `task check:clicks` | Clicks the screenshot ✓ and the recording card's dropdowns with real mouse input, and works the settings window with real mouse and keyboard input: each change has to be saved as it is made, and a hotkey that is taken has to fall back to the old one. The previews use `element.click()`, which has no press before it, so anything that reacts to mousedown goes untested there |
| `check-magnifier.js` | `task check:magnifier` | Every line of the loupe's readout has to fit inside it, in English and in Chinese, with the widest values it can show: five-digit coordinates far to the left of or above the primary display, and the colour at its widest, as RGB and as HEX. Uses the overlay's own loupe, stylesheet and fonts in a small window opened for a moment, and saves a picture of each case to `.preview/` |
| `check-displays.js` | `task check:displays` | Two displays simulated on one: two overlays side by side, each told it is a display of its own. The real pointer goes from one to the other and back, and the loupe and the keyboard have to follow it, the loupe reading the pixels of the display it is on. A mode picked on one display carries to the other; a selection stays put until a click on the other display takes it there; the recording card's format, cursor effects and camera carry across, and the camera bubble follows the selection (no camera is opened). Also checks main forwards only complete, well-typed recording options. Moves your pointer for a few seconds and puts it back; leave the mouse alone meanwhile, or its clicks land wherever you moved it |
| `check-launch.js` | `task check:launch` | Starts Took every way it gets started: by Start with Windows or after an update it stays in the tray; by hand it opens the settings — and while it already runs, the running copy opens them rather than a capture, while the new one quits without starting up (its start-up would sweep the temp folder, taking the recording the running copy holds with it). Also flips a switch in the real settings window and checks settings.json follows, with no Save button. Uses a data folder, temp folder and hotkeys of its own, so a real Took is untouched |
| `check-ocr.js` | `task check:ocr` | Each text-recognition step — resizing, finding the boxes, decoding, joining lines — against answers taken from RapidOCR itself; then every screenshot in `.ocr-samples/` against a `.txt` of what it says, with the error rate and time (`-- -v` prints what was read). The folder is not in git, as screenshots tend to show private things: drop in any that came out wrong. Plain Node, so CI runs the steps |
| `check-ocr-process.js` | `task check:ocr-process` | Runs recognition in its own process as Took does: started when warmed, reading a rendered line, gone once idle and back on the next request; killed while loading and while reading, timed out, and with no models, each must come back as a reason. Reports the process's memory |
| `check-ocr-panel.js` | `task check:ocr-panel` | Works the recognised-text panel in the real overlay, recording what it asks main to do: `Enter` copies all and finishes — but not the `Enter` that picks an input method's candidate, nor `Shift + Enter`; `Ctrl + C` copies the selection; `Esc` and ✕ cancel; typing finds the links again; the Open button over a link opens it. Its QR button codes the selection or all of the text, and the image `Enter` copies and `Ctrl + S` saves must scan back to it; text too long for one code is turned away |
| `check-qr.js` | `task check:qr` | Makes QR codes of links, Chinese, emoji, a mix, text that only fits at level L and text exactly at the limit, reads each back with jsQR — the decoder behind Decode QR — and compares; one character past the limit must be refused, not cut short, and a long document refused at once. Plain Node, so CI runs it too |
| `check-links.js` | `task check:links` | Which parts of recognised text become links — addresses with or without `http(s)://` or `www.`, e-mail, Chinese running straight into them, a full stop after — and which never may: file names, version numbers, code, `javascript:` and `file:`. Plain Node, so CI runs it too |
| `check-ocr-package.js` | `task check:ocr-package` | After `task dist`: the runtime and models are unpacked, nothing it does not need came along, every DLL the runtime imports beyond Windows' own sits beside it — and is the copy the packaged `Took.exe` actually loads, not one from System32 — and recognition runs from inside `app.asar`. CI runs it on every build |
| `fetch-ocr-models.js` | `npm install` | Downloads the text-recognition models into `assets/ocr/`, pinned by SHA-256, and writes out the recognition model's character list |
| `collect-vcruntime.js` | `task dist` | Copies the Visual C++ runtime DLLs onnxruntime needs, for the installer to put beside onnxruntime.dll |
| `check-stitch.js` | `task check:stitch` | Feeds the scrolling-screenshot stitcher synthetic pages with known answers, scrolled unevenly, and checks every offset and the result pixel for pixel. Plain Node, so CI runs it too |
| `check-longshot.js` | `task check:longshot` | A scrolling screenshot end to end through the real overlay and a live stream: a page numbering its own pixel rows is scrolled under the selection, and the result must read those numbers back unbroken. Puts an overlay on screen for a few seconds |
| `check-update.js` | `task check:update` | The updater against a local stand-in for GitHub: up to date, update found, verified download, tampered download, server down, automatic mode, clearing the cache after an update, and a downloaded update installing itself only while you are away and Took has nothing open — never one that needs an administrator or failed before. Then the settings window, saying which it will do. `-- --live` downloads the newest real release instead |
| `check-install.js` | `task check:install` | Installs, updates (`-- --from <older installer>`) and uninstalls for real, then checks nothing is left anywhere. Needs `task dist` first and the dev app closed; backs up and restores anything of yours it touches |
| `check-clipboard.js` | `task check:clipboard` | Copies an image, a file and text for real and reads them back from a separate process, the way a pasting app sees them; also fails on any call to the synchronous clipboard helpers Electron 44 removed. Puts your clipboard back afterwards |
| `check-latency.js` | `task check:latency` | Times each step after the hotkey — the GDI grab, handing the frame to an overlay already loaded, and an overlay built from scratch, which the spare pays for ahead of time — and checks the overlay matches the GDI frame exactly at 144 sample points |
| `check-pointer.js` | `task check:pointer` | Moves the pointer onto a plain grey window, freezes the screen through a real overlay and proves the screenshot leaves the pointer out: nothing around it may differ from the grey or from a GDI grab, and the whole window must match GDI pixel for pixel. The old stream grab runs as a control that has to show the pointer, or the run proves nothing. Moves your pointer for a few seconds and puts it back; leave the mouse and keyboard alone meanwhile |
| `check-hotkey.js` | `task check:hotkey` | Starts a Took on a data folder, temp folder and hotkey of its own, leaving a real Took untouched; presses that hotkey as real keyboard input, once and then five more times by default; and times the overlay appearing. `-- --trim` empties that Took's working set before each press, as Windows does to an app idling in the tray once memory runs short |
| `check-capture-speed.js` | `task check:capture-speed` | Breaks down where desktopCapturer spends its time versus a MediaStream frame grab — the evidence for not using it on the hot path |
| `check-flash.js` | `task check:flash` | Films the overlay appearing and measures per-frame luminance, turning "it flashes" into a number |
| `check-capture.js` | `task check:capture` | Reports each display's size, scale factor and the resolution actually captured |
| `check-media.js` | `task check:media` | Probes MediaRecorder codecs, desktop loopback audio and available devices |
| `check-mp4.js` | `task check:mp4` | Records short clips the way Took does and checks the regular MP4s they are saved as: ffprobe sees the same frames — timing, size, keyframes and an MD5 of each — Chromium shows the same picture wherever it seeks, and Windows' own player knows the length and seeks. Also 64-bit offsets, a track that starts late, and input it must refuse |
| `check-record.js` | `task check:record` | Records a few seconds end to end and verifies MP4 / GIF container structure and frame count; the MP4 has to come out regular, its index in front. Deletes the clips afterwards |
| `check-record-start.js` | `task check:record-start` | Three rounds by default, each on a Took started afresh with a data folder, temp folder and hotkeys of its own: starts a recording the way you do — the record hotkey, a click to take the whole screen, Enter — and times the recording bar. As a median it has to appear within a second, and main may never stop answering for more than 250 ms meanwhile. Enter on the bar then stops it, and the *Edit recording* window has to open on a real clip. Enter only goes out while a Took window has the focus. Really records the screen for a moment, system sound included but not the microphone; the clip is deleted with its temp folder |
| `make-icons.js` | `task icons` | Generates the icon PNGs in `assets/` from code, so the repository carries no binary art |
| `autostart.js` | `task autostart[:on\|:off]` | Start-with-Windows toggle and status |

## Licence

[MIT](LICENSE)
