# Changelog

## v0.0.3

Pull this version with `docker pull ghcr.io/poessl/scape:v0.0.3`.

- Rename the app, GitHub repository, and container image to scape.
- Use `SCAPE_` for app settings and Docker build arguments. Reuse your existing data volume when upgrading.
- Scan, edit, and export through the same browser workspace and saved workflows.

## v0.0.2

Pull this version with `docker pull ghcr.io/poessl/scanservts:v0.0.2`.

### CI

- A version bump on main triggers tagging and publication after CI passes.

### Documentation

- Simplify the Docker Compose quick start with a single example covering scanner setup and browser-based step administration.
- Show desktop and phone workbench screenshots and document how to regenerate them for a release.
- Split configuration and everyday use into dedicated guides, with examples for custom output formats and export destinations.

### Fixed

- GitHub release runs no longer create deployment records.

## v0.0.1

First public release of scanservts, a browser-based document scanning workbench.

- Scan with SANE. Preview a scan area, capture a flatbed page or a feeder batch, and scan continuously with a supported paper sensor.
- Import PDFs and images, reorder pages, and apply rotation, crop, perspective correction, and image filters. Save a workbench as a project and reopen it later.
- Export PDF, PNG, JPEG, or TIFF. Create searchable PDFs or extract text with Tesseract. Save a reusable processing workflow for repeat exports and bookmark scanner settings or write the URL to an NFC tag.
- Browse saved exports and projects from desktop and phone, including an integrated PDF.js viewer. The interface offers English and German. Install the web app from a supported browser when served over HTTPS or localhost.

Run scanservts with Docker and a named volume.

```sh
docker volume create scanservts-data
docker run -d --name scanservts --restart unless-stopped \
  -p 127.0.0.1:3010:3000 \
  -v scanservts-data:/app/data/jobs ghcr.io/poessl/scanservts:v0.0.1
```

Open [http://127.0.0.1:3010](http://127.0.0.1:3010). The image supports Linux AMD64 and ARM64. See the [scanner setup guide](https://github.com/poessl/scanservts#scanner-drivers) to connect a scanner. Optional Brother drivers install at startup on AMD64 and are subject to Brother's terms. Physical scanner compatibility depends on the driver, device, and network. The app has no general user authentication. Use it on localhost or behind access controls on a trusted network.
