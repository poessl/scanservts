# User guide

[Back to the README](../README.md)

[Scan or import](#scan-or-import) · [Edit pages](#edit-pages) ·
[Export a document](#export-a-document) · [Library and workbench](#library-and-workbench) ·
[Processing workflows](#processing-workflows) · [Continuous feed](#continuous-feed) ·
[Deep links and NFC tags](#deep-links-and-nfc-tags)

The **Scan** tab is your workbench. Capture or import pages there, edit them,
then export a finished document. Use **Library** to reopen a saved project
or find a previous export. See the [Compose quick start](../README.md#quick-start)
if the app is not running yet.

## Scan or import

1. Open **Scan** and choose the scanner and source. On a phone, expand **Scanner setup**.
2. On a flatbed, choose **Preview** to check the area, then select **Scan**. On a feeder, use **Scan one sheet** or **Scan batch**.
3. For an existing file, choose **Import** and select a PDF, PNG, JPEG, TIFF, or ZIP of images. You can mix imports and scans in the same workbench.

[Phone layout with stacked scan and page controls](scan-workbench-mobile.png)

### Set the scan area

For sources that support geometry, open **Advanced scanner controls → Scan area**.
**Preview** uses the configured area. **Preview full** captures the source's
full area and preserves your settings. Pick a DIN or US paper preset that fits
the source, or set a custom size in millimeters or pixels. The aspect lock
keeps the width-to-height ratio while you resize.

Use **Crop during scan** to apply an editable crop as pages arrive. You can
select one, two, or three passes. Multiple passes compare detections at
different resolutions and apply a crop when a majority agree. The original
scans remain available.

### Import limits

Imports are limited to 32 MiB per file and 100 pages or frames per PDF,
TIFF, or image ZIP. ZIP entries are loaded in natural filename order. PDF pages are rendered for editing at up to 2,400 pixels on the longest
side. See [PDF export](#pdf-export) for when the original PDF content can be
preserved.

## Edit pages

After a capture or import, select a thumbnail to edit that page. Reorder pages
with the thumbnail grip. With a keyboard, focus the grip and press Space,
an arrow key, then Space again.

- In **Transform**, drag the circular handle on the preview to rotate the page.
- Use **Crop** for a rectangular selection, or **Perspective crop** to straighten an angled page. Move its four corner handles to the page edges and apply the crop.
- Use **Automatic crop** to detect the sheet against a contrasting scanner bed. If the boundary is unclear or reaches the image edge, adjust the crop manually.
- Choose an **Image filter** for auto contrast, auto levels, threshold, blur, or more contrast. The filter applies after crop.

Choose **Save edits** before exporting. Use **Show preview** to
revisit the last scanner preview, **Refresh preview** to capture a new one,
and **Show pages** to return to the editor.

## Export a document

Open **Export** in the workbench, choose a format and a destination, and
run the export. **Download** saves a local copy. **Saved files** keeps the
result on the server under **Library → Saved files**.

| Output format | Result |
| --- | --- |
| PDF | One document containing the workbench pages in order. Enable **Searchable PDF** to add an OCR layer. |
| PNG, JPEG, or TIFF | One image per page. **Download** and **Saved files** package multiple images as a ZIP in page order. |
| OCR text | One plain text file with the recognized text from all pages. |

### PDF export

Choose **Original** to use the physical page sizes in the source files, or
choose a DIN or US paper preset. Presets fit each page without clipping and
keep the orientation of the selected preset. When an image lacks physical
density metadata, regular PDF export uses one PDF point per pixel.

Original-size export can preserve text and vectors from an imported PDF when
you only reorder pages or rotate them in right angles. The copied pages omit
annotations and page actions. Scans, forms, and other visual edits use
rendered images, as do paper presets, JPEG compression, and OCR.

### Compression and OCR

Choose **High**, **Medium**, or **Low** JPEG quality for JPEG or PDF export,
including searchable PDF. With Automatic quality, **Compact encoding** uses
medium JPEG quality. For TIFF, Compact encoding uses lossless LZW. PNG
keeps its original encoding. OCR uses the server's installed language data.
[OCR and export defaults](configuration.md#ocr-and-export-defaults)

## Library and workbench

| What you want to keep | Where to save and find it |
| --- | --- |
| Editable pages, page order, and edits | Use **Document actions → Save as project**. Reopen from **Library → Scan projects**. |
| A finished PDF, image, ZIP, or text file | Export to **Saved files**. Find the result in **Library → Saved files**. |

Projects and exports are shared on the instance. Saving a project again
creates a separate project. Opening a project replaces the current pages in
the workbench and can be undone.

In **Saved files**, search and select a file to view or download it. The PDF
viewer supports scrolling, zooming, fitting to width, and jumping to a page.
**Open in browser** opens a PDF in another tab. Use **Rename**, **Send**, or
**Delete** in the file toolbar, or select an item's title to rename it.
Supported PDF and image files can also be added back to the workbench.

The browser remembers your current page order and saved edits for this site
address. Originals and scan status live on the server, and undo/redo history
lasts for the browser session. The same tab can reconnect to a scan after a
refresh or temporary network loss. From another browser or tab, use
**Advanced scanner controls → Active scans → Reconnect to scan** while capture
is still running. Interrupted captures keep pages already written to disk.

## Processing workflows

Save a workflow when you want to repeat an export with the same format,
steps, and destination. Build or load one in **Scan → Export**, or manage
saved workflows in **Processing → Workflows**. You can set it up before
scanning.

1. Choose an **Output format** to render the edited pages.
2. Add any **Processing** steps in the order they should run. For example, choose **PNG** and add **OCR to PDF** to produce one searchable PDF. To supply an OCR language for this workflow, set it on that step. **Create ZIP** packages its inputs as a single ZIP file.
3. Choose an **Export destination**. For **Save to server folder**, select a configured **Export root** and optionally enter a **Subfolder**, such as `invoices/2026`.

Use **Save workflow…** in Scan to make the setup reusable by anyone on the
instance. A failed export keeps the workbench pages available. Retrying runs
the whole workflow again, including delivery.

[Configure server destinations](configuration.md#processing-administration) ·
[Write a custom processor or destination](custom-steps.md)

## Continuous feed

With a supported paper sensor, select **Scan feed** next to **Scan batch**
to feed sheets one at a time. The Brother DS-940DW is the only model tested
with this feature so far.

Scan feed uses the selected feeder source and driver options, including duplex when selected. Pages appear as soon as they are ready. Use **Clear** to start a new document while the feed keeps running, or use the export action ending in **and Clear** to remove the exported pages after success. Both actions ask you to confirm.

Scan feed keeps waiting for paper while a tab checks its progress. By default, it stops after five minutes without a progress request, for example when you close the tab or the browser suspends it. Reload or use **Active scans → Reconnect to scan** within that window to keep the session running. **Cancel scan feed** stops it immediately.

Captured pages stay available by default. If your administrator sets a retention period, reopen, view, export, or save the pages during that period to keep the originals. [Feeder timeout and retention settings](configuration.md#feeder-sensors-and-timeouts)

## Deep links and NFC tags

Set up **Scan** and **Export** in the browser, then bookmark the address or
write it to an NFC tag as a URL. Use an instance address your phone can reach.
When you open a link, the app restores the linked settings. Tap a scan action
to start capture.

```text
https://scanner.example/#/scan?device=airscan%3Ae0%3AOffice%20scanner&source=Flatbed&option.--resolution=600&crop=2
```

### Start a scan from a link

Add `autostart=true` to capture as soon as the scanner is ready. Add
`autostartexport=true` with a configured workflow to capture and export in
one operation. The second example sends a PDF to **Saved files**.

```text
/#/scan?autostart=true
/#/scan?format=pdf&destination=library&autostartexport=true
```

The app removes the automatic-action parameters from the address before
requesting capture. Reload that address to reconnect to an active scan,
or open the original tag URL again to request a new capture.

For manual capture and export, choose **Scan & Export**. It sends only the
newly captured pages to the workflow configured at the start of the scan.
**Scan & Export & Clear** also removes those pages from the workbench after
successful delivery. For unattended delivery, choose **Saved files** or a
server destination.

Set `scanOnFeed=true` to start continuous feed when the selected feeder and
its options are ready. Feed takes precedence over one-shot actions and
clears the parameter when the session ends.

### Link to an export workflow

For a **saved workflow**, pass `workflow=<workflow-id>`. To override one setting, add `step.<position>.<setting>=<JSON>`. Positions start at 1 and follow the saved step order. Use `destination.<setting>` for destination settings, `format` for the output format, and `format.<setting>` for format options. Each JSON value replaces that setting's value, including any nested object or array. For example, `%22deu%22` is the JSON string `"deu"`.

```text
/#/scan?workflow=12345678-1234-4234-8234-123456789abc&step.1.language=%22deu%22
```

For a **custom workflow**, omit `workflow` and repeat `step=<step-id>` in execution order. Use the same positional settings, and set `destination=<destination-id>` if needed. The default destination is `download`. Changing the step structure or destination in a saved workflow's Scan export turns the link into a custom workflow. Edits in Scan apply to that export. Use **Save workflow…** to save a new server workflow.

```text
/#/scan?format=png&step=ocr-pdf&step.1.language=%22deu%22&step=zip&destination=library
```

Saved-workflow links are shorter when the tag has limited capacity. Keep the saved workflow's step order stable if tags override settings by position. Share links only with people who can see the settings they contain.

### URL parameter reference

Page options go after the `?` in the hash route. The example uses illustrative SANE identifiers. Copy the address from your instance for its device, source, and option IDs. Use URL encoding for values with spaces or reserved characters. The UI writes parameters as you change settings. Back and Forward restore the parameters of the page you return to.

| Scan parameter | Value |
| --- | --- |
| `device`, `source` | Exact scanner and source IDs, such as `airscan:e0:Office scanner` and `Flatbed`. With a device supplied, the app uses that device's defaults for omitted driver options. A bare Scan link starts from browser preferences when available. |
| `option.<id>` | Driver value, such as `option.--resolution=600`. The app uses the field type from the scanner. Geometry options `-l`, `-t`, `-x`, and `-y` use millimeters. Unsupported values show a warning and use the driver defaults. |
| `crop`, `angle`, `mirror`, `flip` | Automatic crop passes (1–3), rotation in 90° increments, and horizontal or vertical flip (`true` or `false`). |
| `pane`, `page` | `preview` or `pages`, and the selected page ID in the browser's workbench. |
| `advanced`, `setup`, `unit`, `ratio` | Open scanner controls with `true`, display the scan area in `px` or `mm`, and lock its width-to-height ratio with a positive number. |
| `autostart`, `autostartexport` | Add `autostart=true` to scan as soon as the scanner is ready. Add `autostartexport=true` with a valid workflow to scan and export in one operation. When both are true, Scan & Export takes precedence. |
| `scanOnFeed` | `true` starts a continuous feed session after the scanner and its source options are loaded. Requires a feeder with a paper sensor. Takes precedence over the one-shot autostart flags and clears when the session ends. |
| `filename` | The export's base filename. |

Other routes can open a specific item.

| Route | Opens |
| --- | --- |
| `/#/library/files?q=receipts&file=<file-id>` | A library search and file. `/#/library` also opens Saved files. |
| `/#/library/projects?project=<project-id>` | A saved scan project. |
| `/#/processing/workflows?workflow=<workflow-id>` | A saved workflow. |
| `/#/processing/steps?step=ocr-pdf` | A processing step. |

Set app-wide display preferences before the hash, for example
`/?lang=de&theme=dark#/scan`.

## Install the web app and set preferences

Use **Settings → Install app** when your browser offers it. In iPhone Safari,
use **Share → Add to Home Screen**. Use HTTPS for phone installation.
Scan and export require a server connection. When the server is unreachable,
the installed app shows a reconnect page.
[Browser installation details](https://web.dev/learn/pwa/installation-prompt)

Choose a language from **Settings**. The browser remembers your choice. The language picker offers English and German. Controls without a translation use English.

Enable **Scan on Tab clicks** in **Settings** to start a capture when you
click the already active **Scan** tab. This preference stays in the browser.
