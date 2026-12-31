# scanservts

![Scan workbench with SANE flatbed controls, page thumbnails, and a synthetic document in the editor](docs/scan-workbench.png)

- Preview and scan from SANE flatbeds and duplex feeders. Capture pages continuously with a supported paper sensor.
- Import PDFs and images. Reorder pages and adjust rotation, crop, perspective, and image filters.
- Export PDF, PNG, JPEG, or TIFF. Create searchable PDFs or extract plain text with OCR.
- Save editable scan projects and browse saved exports with the built-in PDF viewer.
- Reuse processing workflows and open scan settings from a bookmark or NFC tag.
- Use the workbench on desktop or phone in English or German and install it from a supported browser.

## Quick start

Run scanservts on a Linux AMD64 or ARM64 Docker host. The image uses SANE.
Check [scanner drivers](#scanner-drivers) before starting if your device
needs USB access, network configuration, or an optional driver.

```sh
docker volume create scanservts-data
docker run -d --name scanservts --restart unless-stopped \
  -p 127.0.0.1:3010:3000 \
  -v scanservts-data:/app/data/jobs \
  "${SCANSERVTS_IMAGE:-ghcr.io/poessl/scanservts:v0.0.1}"
```

Check connected scanners with `docker exec -u node scanservts scanimage -L`.
Open [http://127.0.0.1:3010/](http://127.0.0.1:3010/), choose a scanner and
source, then select **Scan** or **Scan batch**. See [Compose](#compose) for
a deployment file.

The named volume retains originals, projects, saved files, and workflows.
Run one app process per data directory. Use `docker stop scanservts` and
`docker start scanservts` to stop and resume the same container. To recreate
it with new flags, remove the stopped container and reuse the volume.

Keep the loopback binding for local use. The app has no general user
authentication. Anyone who can reach the app can operate the scanner and see
shared documents. For remote access, put it behind an authenticated HTTPS
reverse proxy on a trusted network.

[User guide](#user-guide) · [Configuration](#configuration) · [Releaser](#releaser) · [Contributor](#contributor) · [About](#about)

## User guide

### Scan and edit

[Phone layout with stacked scan and page controls](docs/scan-workbench-mobile.png)

[Phone layout with stacked scan and page controls](docs/scan-workbench-mobile.png)

Under **Advanced scanner controls**, open **Scan area** for sources that expose geometry. **Preview** uses the configured scan area. **Preview full** captures the source’s full area and preserves your scan area settings. For a feeder source, **Scan batch** is the primary action and **Scan one sheet** captures a single sheet. Choose a DIN or US paper preset as a starting size, and switch between millimeters and pixels at the selected scan resolution. The aspect lock preserves the current width-to-height ratio while you resize. The selector offers only presets that fit the selected source at full size. The selector shows the preset that matches the current dimensions, or Custom size if none matches.

After capture or import, the Scan preview pane becomes the page editor. Use **Show preview** in the capture controls to revisit the last scanner preview and **Show pages** to return to the editor. Choose **Refresh preview** to capture a new one. Select a thumbnail to switch pages. Reorder pages by dragging the grip on a thumbnail, or focus the grip and press Space, an arrow key, then Space again. The **Library** tab holds saved exports and scan projects. To trigger a capture by reselecting the already active **Scan** tab, enable **Scan on Tab clicks**. Switching from Library to Scan only changes views. On phones, **Scanner setup** expands the scanner and source fields while you review pages.

Bookmark the frontend panes at `/#/scan`, `/#/library/files`, and `/#/library/projects`. The Library shortcut `/#/library` opens Saved files. These links support browser Back and Forward and use the same server entry point.

In **Transform**, drag the circular handle on the preview to rotate. **Crop** starts at the full visible page. For an angled page, choose **Perspective crop**, move the four corner handles to the page edges, then apply and save the edit. In **Export**, choose Download, Saved files, or a configured workflow in **Export destination**.

Set **Crop during scan** to one, two, or three passes to apply an editable crop as pages arrive from a single scan or batch. Multiple passes compare detections at different resolutions and only apply a crop when a majority agree. The unmodified scans remain available.

Use **Automatic crop** in the editor to detect a sheet against a contrasting scanner bed. If the boundary is unclear or touches the image edge, the editor keeps the current crop and offers manual adjustment.

Use **Image filter** in the page editor to apply auto contrast, auto levels, threshold, blur, or more contrast. The filter applies after crop, is saved with the page edits, and is used in previews and exports.

### Continuous feed

For a feeder with a paper sensor, select **Scan feed** next to **Scan batch** to feed sheets one at a time. Open a scan link with `scanOnFeed=true` to start the same session automatically. Scan feed uses the selected feeder source and driver options, including duplex when selected. Pages appear as soon as they are ready. Use **Clear** to start a new document while the feed keeps running, or use the export action ending in **and Clear** to remove the exported pages after success. Both actions ask you to confirm.

Scan feed keeps waiting for paper while a tab checks its progress. It stops after five minutes without a progress request, for example when you close the tab or the browser suspends it. Reload or use **Active scans → Reconnect to scan** within that window to keep the session running. **Cancel scan feed** stops it immediately. Captured pages are kept when the feed stops.

By default, disconnected feeds keep their pages. An administrator can configure an optional [retention period](#feeder-sensors-and-timeouts). Reopening, using, or saving the pages during that period preserves the originals.

### Import documents

Choose **Import** in the Scan pane to add PDF, PNG, JPEG, TIFF, or a ZIP of images alongside scanned pages. Imports are limited to 32 MiB per file and 100 pages per PDF. PDF pages are rendered to editable images with Poppler at up to 2,400 pixels on the longest side. Original-size PDF export preserves text and vector content on pages from ordinary PDFs when the only changes are reordering or right-angle rotation. Scanned pages, forms, and other visual edits use rendered images. Paper presets, JPEG compression, and OCR also use rendered images. PDF annotations and page actions are omitted when copying original pages. The Docker image includes Poppler and ImageMagick.

### Export formats

Export PDF, PNG, JPEG, or TIFF. Multiple images download as an ordered ZIP. Choose Original to use the physical page size recorded in the source image, or choose a DIN or US paper preset for PDF. Images without physical density metadata use one PDF point per pixel in regular PDF exports. Presets fit each page without clipping. Landscape presets stay landscape. Choose High, Medium, or Low JPEG quality for JPEG and PDF exports, including searchable PDF. With Automatic quality, Compact encoding selects medium JPEG quality for JPEG and PDF. For TIFF, Compact encoding selects lossless LZW. PNG retains its original encoding. Enable **Searchable PDF** to add an OCR layer, or choose **Download OCR text** for plain text.

### Library and workbench

Use **Save as project** in the Scan document menu to save the current pages, their order, and edits. **Library → Scan projects** lets you reopen them later, including from another browser on the same server. Saving again creates a separate project. Opening a project replaces the current pages and can be undone. Projects share the scan data directory with their original pages.

In the captured pages pane, open **Export** and choose **Saved files** as the destination to store a PDF, image, ZIP, or OCR text export. Open **Library → Saved files** to search and select an export. Use the built-in PDF viewer to scroll, zoom, fit to width, or jump to a page. Choose **Open in browser** to read the PDF in another tab or **Download** to save a local copy. Use Rename, Send, and Delete in the file toolbar. Select the title of a selected item in the explorer or details pane to rename it. The explorer also provides a delete button on each mutable row. PDFs, PNGs, JPEGs, TIFFs, and image ZIPs can also be added back to the workbench. ZIP pages are loaded in natural filename order. TIFF import includes every frame, up to 100 pages. The library lives under the scan data directory and is shared by browsers connected to the same instance.

The browser remembers the current workbench's page order and saved edits for this origin. Originals and scan status live on the server. Use the same browser and site address to return to the current workbench. The same browser tab reconnects to an active scan after a refresh or temporary network loss. From another browser or tab, expand **Active scans** under **Advanced scanner controls** and select **Reconnect to scan** while the capture is running. An interrupted scan keeps pages already written to disk. Undo/redo history is held in the current browser session.

### Processing workflows

Open **Processing → Workflows** to build, save, rename, duplicate, or delete reusable export workflows. Scan projects, workflows, and steps use the same explorer layout as saved files. Use the **Export** pane below the Scan workbench to load or assemble a workflow. You can prepare it before scanning, and the export action becomes available when pages are present. Choose a format, add processing steps in execution order, and choose a destination. PNG, JPEG, and TIFF produce one image per page for the pipeline. Download and Saved files package multiple final files as a ZIP. The built-in steps include **OCR to PDF** and **Create ZIP**. OCR uses the server's Tesseract language unless the workflow specifies one.

Saved workflows are shared by browsers connected to this instance. To use **Save to server folder**, choose a configured **Export root** and enter an optional **Subfolder** such as `invoices/2026`. A failed run leaves the workbench pages available. Running export again starts a new pipeline, including any external delivery step.

### Deep links and NFC tags

Configure **Scan** and **Export** in the app, then copy the address from the browser and write it to the tag as a URL. Use the instance address your phone can reach. After opening a standard link, tap **Scan** or **Scan batch** to capture. Choose **Scan & Export** to capture and export in one action once a saved or custom workflow is configured.

```text
https://scanner.example/#/scan?device=airscan%3Ae0%3AOffice%20scanner&source=Flatbed&option.--resolution=600&crop=2
```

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

**Scan on Tab clicks** is a browser preference under **Settings**. It applies when you click the already active Scan tab, and stays local to the browser.

For a **saved workflow**, pass `workflow=<workflow-id>`. To override one setting, add `step.<position>.<setting>=<JSON>`. Positions start at 1 and follow the saved step order. Use `destination.<setting>` for destination settings, `format` for the output format, and `format.<setting>` for format options. Each JSON value replaces that setting's value, including any nested object or array. For example, `%22deu%22` is the JSON string `"deu"`.

```text
/#/scan?workflow=12345678-1234-4234-8234-123456789abc&step.1.language=%22deu%22
```

For a **custom workflow**, omit `workflow` and repeat `step=<step-id>` in execution order. Use the same positional settings, and set `destination=<destination-id>` if needed. The default destination is `download`. Changing the step structure or destination in a saved workflow's Scan export turns the link into a custom workflow. Edits in Scan apply to that export. Use **Save workflow…** to save a new server workflow.

```text
/#/scan?format=png&step=ocr-pdf&step.1.language=%22deu%22&step=zip&destination=library
```

The app removes the automatic-action parameters from the address before sending the scan request. Reloading that address can reconnect to the active scan. Opening the original tag URL again requests a new capture. Scan & Export sends the pages from the successful capture to the workflow configured at the start of the scan. Use **Scan & Export & Clear** to remove those newly scanned pages from the workbench after a successful export. Use a saved-files or server destination for unattended delivery. A download destination uses the browser's download behavior.

```text
/#/scan?autostart=true
/#/scan?format=pdf&destination=library&autostartexport=true
```

Saved-workflow links are shorter when the tag has limited capacity. Keep the saved workflow's step order stable if tags override settings by position. Share links only with people who can see the settings they contain.

Other routes accept their own selections. Use `/#/library/files?q=receipts&file=<file-id>` for a library search and file, `/#/library/projects?project=<project-id>` for a scan project, `/#/processing/workflows?workflow=<workflow-id>` for a saved workflow, and `/#/processing/steps?step=ocr-pdf` for a step. Set app-wide display preferences before the hash, for example `/?lang=de&theme=dark#/scan`. Scans, saved projects, and workbench pages live in the app's existing storage.

### Install the web app and choose a language

The production app exposes a web manifest and home-screen icons. Serve the app over HTTPS for phone installation and service-worker registration. Browsers also allow service workers on localhost. When the server is unreachable, the installed app shows a reconnect page. Scan and export requests still require the server, and the service worker does not cache scanned files.

Use **Settings → Install app** when your browser offers it. In iPhone Safari, use **Share → Add to Home Screen**. [Browser installation details](https://web.dev/learn/pwa/installation-prompt)

Choose a language from **Settings**. The browser remembers your choice. The language picker offers English and German. Controls without a translation use English.

### API documentation

The running server publishes the integration contract at `/openapi.json`. The built-in web client continues to infer its route types from Hono.

## Configuration

### Compose

Save this as `compose.yaml` in your deployment directory.

```yaml
services:
  scanservts:
    image: ${SCANSERVTS_IMAGE:-ghcr.io/poessl/scanservts:v0.0.1}
    restart: unless-stopped
    ports:
      - "127.0.0.1:3010:3000"
    volumes:
      - scanservts-data:/app/data/jobs
volumes:
  scanservts-data:
    external: true
    name: scanservts-data
```

Run `docker volume create scanservts-data` if you have not created that volume.
Stop the direct Docker container before running `docker compose up -d --wait`.
Both examples use the same port and volume. Run `docker compose down` to stop
Compose while keeping the volume.

### Runtime and storage

The server listens on container port 3000. If you set `PORT`, update the
container side of the port mapping. Docker health follows that port and checks
`GET /health` for HTTP 200. Verify scanner discovery and capture separately.

`SCANSERVTS_DATA_DIR` defaults to `./data/jobs` and resolves to `/app/data/jobs`
in the container. Mount persistent storage at the path you configure.

Set `SCANSERVTS_APP_NAME` to change the installed web app name.

### Scanner drivers

The Docker image uses SANE by default. Choose USB or configure a network driver when starting the container. Apply the corresponding flags when creating it.

For USB, identify the scanner's bus and device numbers on the Linux host and map its device into the container with `--device=/dev/bus/usb/BBB/DDD`, substituting the actual numbers. In Compose, add the same path under `devices`. Give the runtime `node` user read and write access to the device on the host. The entrypoint initializes that user's supplementary groups inside the container.

For a network scanner, make sure the container can reach the device or its scan server. Set `SCANSERVTS_DRIVERS` to a space-separated list of optional startup drivers. Use `airscan` for eSCL or WSD and `hplip` for HP's SANE backend. These install the Debian `sane-airscan` and `libsane-hpaio` packages and need access to APT repositories on first install. For example, add `-e SCANSERVTS_DRIVERS=airscan` to the Docker run command or put `SCANSERVTS_DRIVERS: airscan` under `environment` in Compose. If AirScan discovery cannot reach the scanner across the container network, configure its URL and bind mount the configuration read-only at `/etc/sane.d/airscan.conf`. [AirScan configuration](https://manpages.debian.org/bookworm/sane-airscan/sane-airscan.5.en.html)

For Brother, review the driver license before enabling `brscan4` or `brscan5`. The startup installer downloads and verifies the SHA-256 of the pinned Brother package before installation. Use an AMD64 image, including when running under emulation on ARM64. [brscan4 0.4.11-1](https://download.brother.com/welcome/dlf105200/brscan4-0.4.11-1.amd64.deb), [brscan5 1.7.0-0](https://download.brother.com/welcome/dlf104033/brscan5-1.7.0-0.amd64.deb)

```sh
docker run --rm --name scanservts-brother --platform linux/amd64 \
  -p 127.0.0.1:3010:3000 -v scanservts-data:/app/data/jobs \
  -e SCANSERVTS_DRIVERS=brscan5 \
  -e BRSCAN5_MODEL="$BRSCAN5_MODEL" -e BRSCAN5_IP="$BRSCAN5_IP" \
  "${SCANSERVTS_IMAGE:-ghcr.io/poessl/scanservts:v0.0.1}"
```

Set `BRSCAN5_MODEL` and `BRSCAN5_IP` in your shell before running the example. For multiple devices, use `-e 'BRSCAN5_DEVICES=Office,MFC-L2800DW,192.168.1.60;Warehouse,model,192.168.1.61'` instead of the model and address flags. Use `BRSCAN4_*` with `brscan4`. When building locally for either Brother driver, add `--platform linux/amd64` to `docker build`.

To use a local package instead of the download, add `--mount "type=bind,src=$PWD/brscan5.deb,dst=/drivers/brscan5.deb,readonly"` and `-e BRSCAN5_SHA256="$BRSCAN5_SHA256"` to the run command. For brscan4, mount at `/drivers/brscan4.deb` and pass `BRSCAN4_SHA256`. Any missing package dependencies still come from Debian.

For other drivers, mount a trusted shell script with `--mount "type=bind,src=$PWD/install-driver.sh,dst=/init.sh,readonly"` and set `-e SCANSERVTS_INIT_SCRIPT=/init.sh`. Startup runs it after any selected installers. Installation needs a writable container filesystem. The installer and custom script run as container root, then the entrypoint launches scanservts as `node`. If you run with a non-root `--user` override, omit the startup installs and hook. A restart of the same container reuses installed packages, while replacing the container runs setup again. Custom scripts run on each start and should be safe to repeat.

For a scanner shared by a remote `saned` server, pass SANE's `SANE_NET_HOSTS` setting. Use a colon-separated list for several IPv4 addresses or hostnames, for example `-e SANE_NET_HOSTS=192.168.1.20:scan-host.local`. Each server must allow connections from the container. [SANE network backend](https://manpages.debian.org/bookworm/libsane-common/sane-net.5.en.html)

To supply devices explicitly, set `SCANSERVTS_SANE_DEVICES` to a JSON list such as `[{"id":"airscan:e0:Office scanner","label":"Office scanner"}]`. Use the full ID understood by `scanimage -d` on your instance.

Check discovery with `docker exec -u node scanservts scanimage -L`. To verify an explicitly configured ID, run `docker exec -u node scanservts scanimage -d '<device-id>' --help` with that ID. Verify the source and options in the browser and capture a page.

### Scanner profiles

Set `SCANSERVTS_PREVIEW_DPI` to change the preview target from 100 dpi. The app uses a supported resolution and caps it at the selected scan resolution.

Set `SCANSERVTS_SCANNER_PROFILES` to a JSON array with optional exact `scannerId` and `sourceId` selectors. Omit a selector to apply the profile more broadly. Option keys are those reported by the capabilities endpoint. Matching profiles use the tightest maximum dimensions in millimeters, and later matching entries override earlier option defaults. Dimensions never exceed the driver’s own limits.

```json
[
  { "scannerId": "airscan:e0:Office scanner", "defaults": { "--resolution": "150" } },
  { "scannerId": "airscan:e0:Office scanner", "sourceId": "ADF Duplex", "maxWidth": 200, "maxHeight": 280, "defaults": { "--resolution": "600" } }
]
```

### Feeder sensors and timeouts

Set `SCANSERVTS_FEED_DISCONNECT_TIMEOUT_SECONDS` to change the 300-second timeout for browser progress requests.

To clean up disconnected Scan feeds, set `SCANSERVTS_ABANDONED_FEED_RETENTION_SECONDS=86400` for a 24-hour grace period, or set a different duration in seconds. Leave it unset or set it to `0` to keep pages indefinitely. Only feeds that end after losing their browser connection are eligible. The deadline is stored on disk and persists across server restarts. Reopening the workbench, viewing or exporting its pages during the grace period, or saving them as a scan project preserves the originals. If you reopen a workbench after its pages were cleaned up, the app removes the expired pages and records a message in the Activity log.

During capture, the app stops a feed after two minutes without progress from SANE. While waiting for paper, the included `brother5` sensor script reports that it is responsive. The server stops the feed if it misses those reports for 30 seconds. The `brscan5` startup installer adds Python for the sensor script.

To supply sensor scripts, set `SCANSERVTS_SENSOR_DIR` to a directory of trusted executables. Each script is named after the SANE backend, such as `brother5` for `brother5:net1;dev0`. scanservts passes the full device ID as the only argument. The script waits for paper without starting capture, sleeps between checks, and exits with status 0 once it detects paper. Other exit statuses report a sensor error. scanservts terminates the script when the job is cancelled and starts the next capture only after the script closes its device connection.

To opt into the sensor timeout, write a line containing `scanservts:heartbeat` to stdout and flush it before opening the device and after each successful paper check. The timer starts with the first heartbeat.

### OCR and export defaults

OCR needs Tesseract and the selected language pack. The Docker image includes English. To install extra packs in the Docker image, pass a space-separated list of Debian package suffixes, for example `--build-arg SCANSERVTS_OCR_LANGUAGES="deu fra chi-sim"`. Set `SCANSERVTS_OCR_LANGUAGE` at runtime to an installed Tesseract language code such as `deu` or `chi_sim`. Use `tesseract --list-langs` inside the container to list available codes.

Set `SCANSERVTS_EXPORT_DEFAULTS` to a JSON object to choose the instance’s initial export settings. For example, `{"imageFormat":"jpeg","paper":"letter","jpegQuality":"high","searchable":false,"compact":false}`. The browser starts with these selections, and the export API applies defaults for omitted options. Send `jpegQuality: null` to use Automatic quality for a specific request.

### Processing administration

Saved workflows are stored under `SCANSERVTS_DATA_DIR/processing/workflows`.

#### Save to a server folder

Set `SCANSERVTS_SERVER_EXPORT_ROOTS` to a JSON array of absolute paths, for example `["/exports", "/srv/scans"]`, to enable the built-in **Save to server folder** destination. The server verifies that the resolved destination stays inside the selected root. Create the folders and grant the scanservts service account write access. In Docker, use paths inside the container.

The destination saves a single artifact. Multiple final files are packaged as a ZIP. Each saved filename gets a unique prefix so repeat exports can coexist.

#### Step definitions

Put JSON, YAML, or YML files under `SCANSERVTS_DATA_DIR/processing/steps`. Use the step ID as the filename stem. The server reads this directory on demand. **Processing → Steps** shows available steps and previews their settings. Set `SCANSERVTS_PROCESSING_ADMIN_TOKEN` to enable editing, publishing, renaming, and deleting custom steps from the browser. Renaming a custom step updates its display label and preserves its ID. The token grants the ability to publish JavaScript that runs with the scanservts service account's permissions. Keep it with server administrators and use HTTPS when editing over a network.

Each step declares its input file types and counts in `accepts`. A processor also declares outputs in `produces`. A destination omits `produces` or leaves it empty. Each alternative describes files of one media type. Set `max: 1` for exactly one file, or omit `max` for up to the pipeline limit of 500 files. Use `type: "*"` to accept any media type. Settings use JSON Schema draft-07.

Set an optional `shortLabel` of up to 40 characters for the Export heading’s workflow summary. Steps without one use their regular label.

```yaml
id: copy-png
label: Copy PNGs
shortLabel: Copy
kind: processor
accepts:
  - { type: image/png, min: 1 }
produces:
  - { type: image/png, min: 1 }
settingsSchema:
  type: object
  properties: {}
  additionalProperties: false
source: |
  import { copyFile } from "node:fs/promises";
  import { join } from "node:path";

  export default async function ({ files, settings, outputDirectory }) {
    const output = [];
    for (const { name, type, path } of files) {
      await copyFile(path, join(outputDirectory, name));
      output.push({ name, type });
    }
    return output;
  }
```

JavaScript steps export one default function from an ES module. The function receives an ordered `files` array with `name`, `type`, and `path`, validated `settings`, and an `outputDirectory`. A processor writes files directly into that directory and returns their ordered `{ name, type }` entries. A destination can return `{ message }` or complete without a return value. Destinations also receive the optional `baseName` from Export. The server terminates a step process after 30 seconds and cleans up its temporary files. File count and declared MIME type are validated for every handoff. The server also checks recognizable contents for PDF, ZIP, PNG, JPEG, TIFF, and plain text.

#### Existing export destinations

Set `SCANSERVTS_WORKFLOWS` to a JSON object keyed by workflow ID. Each entry has a label and either a writable absolute directory or an absolute executable and argument array. Use the complete argument `{file}` for the generated export file. The temporary file exists until the command exits. Mount writable destinations into the container and grant the runtime user access. The browser only sees workflow IDs and labels.

```json
{
  "archive": { "kind": "directory", "label": "Archive", "directory": "/exports" },
  "process": { "kind": "command", "label": "Process scan", "executable": "/usr/local/bin/process-scan", "args": ["{file}"] }
}
```

See [hardware verification](PARITY.md) for prior checks and physical scanner test coverage.

### Build locally

Build from the checkout to try local changes or use the commands before the
image is published. Run Docker or Compose from the same shell to pick up the
image override.

```sh
docker build -t scanservts:release-local .
export SCANSERVTS_IMAGE=scanservts:release-local
```

## Releaser

The first release used [curated v0.0.1 notes](CHANGELOG.md). Later releases
start with a draft from Conventional Commits after the last tag. In a clean
checkout of up-to-date `main`, choose the version and run git-cliff.

```sh
version=v0.0.2
git fetch origin main --tags
git cliff --unreleased --tag "$version"
```

Review the draft for user-visible changes and known limitations. Insert the
final section under the `CHANGELOG.md` title and preserve earlier sections.
Open a PR to `main` with a title such as
`chore(release): prepare v0.0.2`, wait for the required checks, and squash
merge. Wait for CI on the resulting `main` commit. Annotate that exact
verified commit, then push the tag.

```sh
git fetch origin main
revision=$(git rev-parse origin/main)
gh run list --workflow ci.yml --branch main --commit "$revision"
# Proceed after the CI run for this revision concludes successfully.
git tag -a "$version" "$revision" -m "Release $version"
git push origin "refs/tags/$version"
gh run list --workflow release.yml --commit "$revision"
```

The workflow validates the tag and changelog, builds and tests both Linux
architectures, and publishes the versioned image, the applicable `latest`
alias, and a GitHub Release. The version-specific corresponding-source
archive includes the exact application revision, component sources, and
build and installation files. Download it from the
[GitHub Releases page](https://github.com/poessl/scanservts/releases). See
[third-party software](THIRD-PARTY.md) for what ships in the image.

Inspect the versioned manifest and compare it with `latest`. Pull the image
using an unauthenticated Docker client configuration. To smoke-test the exact
image without relying on attached hardware, start an isolated test container.

```sh
image="ghcr.io/poessl/scanservts:$version"
docker run --rm -d --name scanservts-smoke \
  -p 127.0.0.1::3000 -e SCANSERVTS_SCANNER=fake "$image"
address=$(docker port scanservts-smoke 3000/tcp)
node scripts/smoke-container.mjs "http://$address"
docker exec scanservts-smoke cat /usr/share/doc/scanservts/RELEASE.txt
docker stop scanservts-smoke
```

This checks health, scan and PDF export without using the production data volume.
Confirm the image revision, GPL and third-party notices, and the download URL
in `/usr/share/doc/scanservts/RELEASE.txt`. Verify that the source archive names
the release commit.

If publishing fails, read the failed job's logs and resolve the cause. Rerun
the failed job while its verified image artifact is available. If a fix
requires a new commit, use a new version after CI. Keep published release
tags and artifacts immutable.

## Contributor

Use Node.js 24 and the pnpm version pinned in `package.json`. Install
ImageMagick, Poppler, and Tesseract with English data locally. On a system
with ImageMagick 6, make `convert` available as `magick` on your `PATH`.

```sh
pnpm install --frozen-lockfile
```

Run `SCANSERVTS_SCANNER=fake pnpm dev:api` in one terminal and `pnpm dev`
in another. Open the URL printed by Rsbuild. The demo flatbed captures one
page and the duplex source can capture a batch.

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium webkit
pnpm test:e2e
```

On Linux add `--with-deps` to the Playwright install command to install its
system dependencies. Run `pnpm test:coverage` for an Istanbul report.
To review the production build, run
`SCANSERVTS_SCANNER=fake SCANSERVTS_HOST=127.0.0.1 PORT=3010 SCANSERVTS_DATA_DIR=./data/review pnpm dev:api`
after `pnpm build`, then open [the local app](http://127.0.0.1:3010/).

Open PRs against `main`. Use a Conventional Commit PR title such as
`fix: preserve edited page order` because GitHub uses the title when
squash merging. CI runs application checks and reports dependency vulnerabilities and licenses.

## About

scanservts was developed with substantial assistance from AI coding tools and
is provided as is. Verify compatibility and output on your equipment before
relying on it for important documents. [Hardware verification](PARITY.md)

The project was inspired by Sam Strachan and the contributors to
[scanservjs](https://github.com/sbs20/scanservjs) and Markus Gutschke’s
[community fork](https://github.com/gutschke/scanservjs).

The project is licensed under [GNU GPL v3 only](LICENSE).
[Third-party software and notices](THIRD-PARTY.md)
