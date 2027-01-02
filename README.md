# scape

Scan from SANE-compatible devices, crop and arrange pages, and process and export documents with reusable workflows, all from your browser. scape is an AI-assisted rewrite of scanservjs.

<p>
  <img src="docs/scan-workbench.png" width="73%" alt="Desktop workbench with scan controls, page thumbnails, and the page editor">
  <img src="docs/scan-workbench-mobile.png" width="25%" alt="Phone workbench with stacked scan controls and page editor">
</p>

- Scan from a flatbed or duplex feeder, or import PDFs and images.\
[Scan or import](docs/user-guide.md#scan-or-import)
- Use continuous feed with a supported paper sensor. Tested so far only on the Brother DS-940DW.\
[Continuous feed](docs/user-guide.md#continuous-feed)
- Crop, straighten, filter, and reorder pages. Save a project to pick up later.\
[Edit pages](docs/user-guide.md#edit-pages) · [Save a project](docs/user-guide.md#library-and-workbench)
- Export PDF, PNG, JPEG, TIFF, or OCR text. Make searchable PDFs with OCR.\
[Export formats](docs/user-guide.md#export-a-document)
- Download exports, keep them in the library, or save them to a server folder.\
[Export destinations](docs/user-guide.md#export-a-document) · [Server folder setup](docs/configuration.md#save-to-a-server-folder)
- Reuse export workflows and add your own formats or destinations.\
[Processing workflows](docs/user-guide.md#processing-workflows) · [Custom JavaScript steps](docs/custom-steps.md)
- Bookmark scan settings or start a scan with an NFC tag.\
[Deep links and NFC tags](docs/user-guide.md#deep-links-and-nfc-tags)
- Use scape on your phone or desktop, in English or German.\
[App installation and preferences](docs/user-guide.md#install-the-web-app-and-set-preferences)

[Quick start](#quick-start) · [Documentation](#documentation) · [Development and releases](#development-and-releases)

## About

> [!WARNING]
> scape was developed with AI coding tools up to the point where i don't even look at the code anymore. It is is provided as is without any warranty.

The project was inspired by Sam Strachan and the contributors to
[scanservjs](https://github.com/sbs20/scanservjs) and Markus Gutschke’s
[community fork](https://github.com/gutschke/scanservjs).

> [!CAUTION]
> Verify compatibility and output on your equipment before
> relying on it for important documents.
> If you don't trust AI generated code interacting with your physical appliances (you shouldn't), maybe the projects this was inspired from are a better fit.

The project is licensed under [GNU GPL v3 only](LICENSE).
[Third-party software and notices](THIRD-PARTY.md)

> [!NOTE]
> If you like the project, leave a GitHub star so I can call funding my slow obsolescence at the hands of lake-emptying LLMs a strategy.

## Quick start

Save this as `compose.yaml` on a host with Docker and Compose. Uncomment the
settings for your scanner. The image supports Linux AMD64 and ARM64, and the
named volume keeps scans, projects, saved files, workflows, and custom steps.

```yaml
services:
  scape:
    image: ghcr.io/poessl/scape:latest
    restart: unless-stopped
    ports:
      - "127.0.0.1:3010:3000"
    volumes:
      - scape-data:/app/data/jobs
      # Uncomment with SCAPE_SERVER_EXPORT_ROOTS to mount a writable export folder.
      # - ./exports:/exports

    # Brother brscan4 and brscan5 require AMD64.
    # platform: linux/amd64

    environment:
      SCAPE_SCANNER: sane          # Use fake to try without a scanner.
      # Use airscan for eSCL/WSD, hplip for HP hpaio, or brscan4/brscan5 for Brother.
      # SCAPE_DRIVERS: airscan
      # SANE_NET_HOSTS: scan-host.local # Hostname or IP of a remote saned server.

      # For brscan5, replace the model and IP. For brscan4, use BRSCAN4_MODEL and BRSCAN4_IP.
      # BRSCAN5_MODEL: MFC-L2800DW
      # BRSCAN5_IP: 192.0.2.10

      # Allow Save to server folder to write to these mounted container paths.
      # SCAPE_SERVER_EXPORT_ROOTS: '["/exports"]'

      # Set a strong secret in .env to enable browser editing of steps.
      # Enter it under Processing → Steps → Admin token.
      # SCAPE_PROCESSING_ADMIN_TOKEN: "${SCAPE_PROCESSING_ADMIN_TOKEN:?Set the processing admin token}"

    # Linux USB. Find the bus and device numbers with lsusb and replace them on both sides.
    # devices:
    #   - /dev/bus/usb/001/002:/dev/bus/usb/001/002

volumes:
  scape-data:
```

> [!CAUTION]
> The example binds to the Docker host's loopback address. scape has no
> general login, so anyone who can reach the app can operate the scanner and
> view saved documents. For remote access, use an authenticated HTTPS reverse
> proxy on a trusted network.

Run this from the directory containing `compose.yaml`.

```sh
docker compose up -d
```

Open [http://127.0.0.1:3010/](http://127.0.0.1:3010/) on the Docker host. In
**Scan**, capture or import a page, then open **Export** and download a PDF.

Upgrading an existing installation? See [Upgrade from scanservts](docs/configuration.md#upgrade-from-scanservts).

## Documentation

- **Connect a scanner or troubleshoot discovery.** Find driver setup, scanner profiles, OCR languages, and server export settings. [Configuration](docs/configuration.md) · [Startup and discovery checks](docs/configuration.md#check-startup-and-discovery)
- **Scan, edit, and export.** Save a project, build reusable workflows, or set up continuous feed and NFC tags. [User guide](docs/user-guide.md)
- **Add a format or destination.** Install a custom processor or export destination on your server. [Writing custom steps](docs/custom-steps.md)

## Development and releases

- [Changelog](CHANGELOG.md) and [releases with corresponding source](https://github.com/poessl/scape/releases)
- [Local development and release instructions](docs/development.md)
