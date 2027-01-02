# Configuration

[Back to the README](../README.md)

[Runtime and storage](#runtime-and-storage) · [Scanner drivers](#scanner-drivers) ·
[Scanner profiles](#scanner-profiles) · [Feeder sensors and timeouts](#feeder-sensors-and-timeouts) ·
[OCR and export defaults](#ocr-and-export-defaults) · [Processing administration](#processing-administration)

## Runtime and storage

Start with the [Compose quick start](../README.md#quick-start). Set runtime
environment variables under the service's `environment` key, then run
`docker compose up -d` to apply the updated configuration.

- **Data directory.** `SCAPE_DATA_DIR` defaults to `./data/jobs`, which resolves to `/app/data/jobs` in the container. Mount persistent storage at the configured path and run one app process per data directory.
- **Port.** The server listens on container port 3000 by default. If you set `PORT`, update the container side of the port mapping. The Docker health check follows that port.
- **Access.** Anyone with app access can operate the scanner and see shared documents. Keep the loopback binding for local use, or use an authenticated HTTPS reverse proxy for remote access.
- **App name.** Set `SCAPE_APP_NAME` to change the installed web app name.

### Upgrade from scanservts

Change the container image to `ghcr.io/poessl/scape:latest` and replace the
`SCANSERVTS_` prefix with `SCAPE_` in your Compose file, `.env` file, and
any deployment scripts. Apply the same change to the
`SCAPE_OCR_LANGUAGES` build argument if you build your own image.

Keep the existing volume mounted at `/app/data/jobs` to retain scans,
projects, and workflows. You can keep your current Compose service and
volume names while updating the image and settings.

## Scanner drivers

The Docker image uses SANE by default. Add the snippet for your setup to the
`scape` service in `compose.yaml`. Combine entries under a single
`environment` or `volumes` key when you use several settings.

### USB

Find the scanner's bus and device numbers on the Linux host, for example
with `lsusb`. Replace `001/002` with that bus and device number.

```yaml
devices:
  - /dev/bus/usb/001/002:/dev/bus/usb/001/002
```

The service user needs read and write access to the mapped device. The
entrypoint sets up supplementary groups for the container's `node` user.

### eSCL, WSD, and HP

Use `airscan` for eSCL or WSD, or `hplip` for HP's `hpaio` backend.

```yaml
environment:
  SCAPE_DRIVERS: airscan
```

These drivers install the Debian `sane-airscan` and `libsane-hpaio` packages,
respectively. Startup needs access to APT repositories on first install.
If AirScan discovery cannot reach the scanner across the container network,
configure the scanner's URL and bind mount the configuration read-only at
`/etc/sane.d/airscan.conf`. [AirScan configuration](https://manpages.debian.org/bookworm/sane-airscan/sane-airscan.5.en.html)

### Brother

If your device uses `brscan4` or `brscan5`, review the driver license and use
the AMD64 image, including when running under emulation on ARM64. The installer
downloads and checks the pinned package before installing it.
[brscan4 0.4.11-1](https://download.brother.com/welcome/dlf105200/brscan4-0.4.11-1.amd64.deb) ·
[brscan5 1.7.0-0](https://download.brother.com/welcome/dlf104033/brscan5-1.7.0-0.amd64.deb)

For example, replace the model and IP in this snippet with those of your
`brscan5` device. Use `brscan4` and the corresponding `BRSCAN4_*` keys for
that driver.

```yaml
platform: linux/amd64
environment:
  SCAPE_DRIVERS: brscan5
  BRSCAN5_MODEL: MFC-L2800DW
  BRSCAN5_IP: 192.0.2.10
```

For multiple devices, set `BRSCAN5_DEVICES` instead, for example
`Office,MFC-L2800DW,192.168.1.60;Warehouse,model,192.168.1.61`.

To use a local package, mount `./brscan5.deb:/drivers/brscan5.deb:ro` and set
`BRSCAN5_SHA256` to its checksum. For brscan4, mount the package at
`/drivers/brscan4.deb` and set `BRSCAN4_SHA256`. Any missing package
dependencies still come from Debian.

### Remote SANE

For a scanner shared by a remote `saned` server, set the host under
`environment`. Separate multiple IPv4 addresses or hostnames with colons.
Each server must allow connections from the container.
[SANE network backend](https://manpages.debian.org/bookworm/libsane-common/sane-net.5.en.html)

```yaml
environment:
  SANE_NET_HOSTS: scan-host.local
```

### Custom driver installation

Mount a trusted shell script with `./install-driver.sh:/init.sh:ro`
and set `SCAPE_INIT_SCRIPT` to `/init.sh`. Startup runs the script after
any selected startup installers. Set `SCAPE_DRIVERS` to a space-separated
list if you need more than one optional driver.

Installation needs a writable container filesystem and runs as container root.
The entrypoint then launches scape as `node`. If you run with a non-root
`--user` override, omit the startup installs and hook. A restart of the same
container reuses installed packages, while replacing it runs setup again.
Custom scripts run on each start and should be safe to repeat.

### Check startup and discovery

Check the service status and startup logs first. Then run discovery as the
same user as the app.

```sh
docker compose ps
docker compose logs scape
docker compose exec -u node scape scanimage -L
```

The health check confirms that the HTTP server responds at `/health`. To verify scanner
access, select the device in the browser and capture a page.

To supply devices explicitly, set `SCAPE_SANE_DEVICES` to a JSON list
such as `[{"id":"airscan:e0:Office scanner","label":"Office scanner"}]`. Use
the full SANE device ID and verify it with
`docker compose exec -u node scape scanimage -d '<device-id>' --help`.

## Scanner profiles

> [!NOTE]
> A source is the scanner's flatbed or feeder, as reported by its driver.
> Use a profile to set defaults or limit the scan area for a particular
> scanner or source. [Set the scan area](user-guide.md#set-the-scan-area)

Set `SCAPE_PREVIEW_DPI` to change the preview target from 100 dpi. The app uses a supported resolution and caps it at the selected scan resolution.

Set `SCAPE_SCANNER_PROFILES` to a JSON array with optional exact `scannerId` and `sourceId` selectors. Omit a selector to apply the profile more broadly. Option keys are those reported by the capabilities endpoint. Matching profiles use the tightest maximum dimensions in millimeters, and later matching entries override earlier option defaults. Dimensions never exceed the driver’s own limits.

```json
[
  { "scannerId": "airscan:e0:Office scanner", "defaults": { "--resolution": "150" } },
  { "scannerId": "airscan:e0:Office scanner", "sourceId": "ADF Duplex", "maxWidth": 200, "maxHeight": 280, "defaults": { "--resolution": "600" } }
]
```

## Feeder sensors and timeouts

> [!NOTE]
> **Scan feed** waits for each new sheet before starting another capture.
> It needs a feeder with a paper sensor and a compatible sensor script.
> scape includes a script for the `brother5` backend. The Brother DS-940DW
> is the only model tested with this feature so far. Other backends can use a
> custom script. [Use continuous feed](user-guide.md#continuous-feed)

Set `SCAPE_FEED_DISCONNECT_TIMEOUT_SECONDS` to change the 300-second timeout for browser progress requests.

To clean up disconnected Scan feeds, set `SCAPE_ABANDONED_FEED_RETENTION_SECONDS=86400` for a 24-hour grace period, or set a different duration in seconds. Leave it unset or set it to `0` to keep pages indefinitely. Only feeds that end after losing their browser connection are eligible. The deadline is stored on disk and persists across server restarts. Reopening the workbench, viewing or exporting its pages during the grace period, or saving them as a scan project preserves the originals. If you reopen a workbench after its pages were cleaned up, the app removes the expired pages and records a message in the Activity log.

During capture, the app stops a feed after two minutes without progress from SANE. While waiting for paper, the included `brother5` sensor script reports that it is responsive. The server stops the feed if it misses those reports for 30 seconds. The `brscan5` startup installer adds Python for the sensor script.

To supply sensor scripts, set `SCAPE_SENSOR_DIR` to a directory of trusted executables. Each script is named after the SANE backend, such as `brother5` for `brother5:net1;dev0`. scape passes the full device ID as the only argument. The script waits for paper without starting capture, sleeps between checks, and exits with status 0 once it detects paper. Other exit statuses report a sensor error. scape terminates the script when the job is cancelled and starts the next capture only after the script closes its device connection.

To opt into the sensor timeout, write a line containing `scape:heartbeat` to stdout and flush it before opening the device and after each successful paper check. The timer starts with the first heartbeat.

## OCR and export defaults

> [!NOTE]
> OCR recognizes text in scanned pages. **Searchable PDF** adds a text
> layer to a PDF, and **OCR text** exports the recognized text as a
> plain text file. [Export a document](user-guide.md#export-a-document)

OCR needs Tesseract and the selected language pack. The Docker image includes English. To install extra packs in the Docker image, pass a space-separated list of Debian package suffixes, for example `--build-arg SCAPE_OCR_LANGUAGES="deu fra chi-sim"`. Set `SCAPE_OCR_LANGUAGE` at runtime to an installed Tesseract language code such as `deu` or `chi_sim`. Use `docker compose exec -u node scape tesseract --list-langs` to list installed codes. [Build a local container image](development.md#build-a-local-container-image)

Set `SCAPE_EXPORT_DEFAULTS` to a JSON object in the service environment.

```yaml
environment:
  SCAPE_EXPORT_DEFAULTS: '{"imageFormat":"jpeg","paper":"letter","jpegQuality":"high","searchable":false,"compact":false}'
```

New workflows start with PDF. `imageFormat` sets the preferred image format,
which the editor tries first when a processing step needs image input. The
other keys set the initial export options and supply API defaults for omitted
options. Send `jpegQuality: null` to request Automatic quality for a specific
export.

## Processing administration

> [!NOTE]
> A workflow combines an output format, optional processing steps, and
> one destination. Configure server-side destinations here, then select
> one under **Export destination** in the app.
> [Build a workflow](user-guide.md#processing-workflows)

Saved workflows are stored under `SCAPE_DATA_DIR/processing/workflows`.

### Save to a server folder

To enable **Save to server folder**, create a directory on the host and grant
the scape service account write access. In Compose, add its mount to the
service's existing `volumes` list and configure the corresponding container
path as an export root.

```yaml
environment:
  SCAPE_SERVER_EXPORT_ROOTS: '["/exports"]'
volumes:
  - scape-data:/app/data/jobs
  - ./exports:/exports
```

After applying the Compose changes, choose **Save to server folder** in
**Export destination**, select an **Export root**, and optionally enter an
subfolder below it. Scape creates missing subfolders when it exports a file
and verifies that the resolved destination stays inside the selected root.
The destination writes one file and packages multiple final files as a ZIP.
Each saved filename gets a unique prefix so repeat exports can coexist.

### Step definitions

Use a processor to create a custom output format and a destination to deliver the final files.
See [Writing custom steps](custom-steps.md) for complete WebP conversion and delivery examples,
installation instructions, and the JavaScript contract.

### Legacy directory and command destinations

Set `SCAPE_WORKFLOWS` to a JSON object keyed by workflow ID. Each entry has a label and either a writable absolute directory or an absolute executable and argument array. Use the complete argument `{file}` for the generated export file. The temporary file exists until the command exits. Mount writable destinations into the container and grant the runtime user access. In a processing pipeline, these appear under **Export destination** with IDs of the form `legacy:<workflow-id>`. Each receives a single file, with multiple final files packaged as a ZIP.

```json
{
  "archive": { "kind": "directory", "label": "Archive", "directory": "/exports" },
  "process": { "kind": "command", "label": "Process scan", "executable": "/usr/local/bin/process-scan", "args": ["{file}"] }
}
```
