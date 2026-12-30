# Changelog

## v0.0.1

First public release of scanservts, a browser-based document scanning workbench.

- Scan with SANE or try the built-in demo scanner without hardware. Preview a scan area, capture a flatbed page or a feeder batch, and scan continuously with a supported paper sensor.
- Import PDFs and images, reorder pages, and apply rotation, crop, perspective correction, and image filters. Save a workbench as a project and reopen it later.
- Export PDF, PNG, JPEG, or TIFF. Create searchable PDFs or extract text with Tesseract. Save a reusable processing workflow for repeat exports and bookmark scanner settings or write the URL to an NFC tag.
- Browse saved exports and projects from desktop and phone, including an integrated PDF.js viewer. The interface offers English and German. Install the web app from a supported browser when served over HTTPS or localhost.

Start the demo on Docker with a named volume:

```sh
docker run --rm -p 127.0.0.1:3010:3000 \
  -e SCANSERVTS_SCANNER=fake \
  -v scanservts-data:/app/data/jobs ghcr.io/poessl/scanservts:v0.0.1
```

Open [http://127.0.0.1:3010](http://127.0.0.1:3010). The image supports Linux AMD64 and ARM64. Optional Brother drivers install at startup on AMD64 and are subject to Brother's terms. Physical scanner compatibility depends on the driver, device, and network. The app has no general user authentication. Use it on localhost or behind access controls on a trusted network.
