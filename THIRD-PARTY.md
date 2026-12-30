# Third-party software in the container

scanservts is licensed under [GNU GPL v3 only](LICENSE). It runs independent
Debian command-line tools as subprocesses. Those tools and their libraries
retain their own copyright and license terms.

The project takes inspiration from scanservjs by Sam Strachan and contributors
and Markus Gutschke's community fork.
[Upstream scanservjs](https://github.com/sbs20/scanservjs),
[Gutschke's fork](https://github.com/gutschke/scanservjs).

The release's corresponding-source asset is linked on its GitHub Release page
and in the image metadata. Use the asset for the version shown on the image.
It contains the scanservts source from the image revision, build and
installation files, and the matching component source for the distributed
Linux images.

## Debian packages

The runtime starts from the Debian Bookworm slim variant of the
[official Node.js image](https://hub.docker.com/_/node).
The image preserves Debian's per-package notices in `/usr/share/doc/*/copyright`
and its shared license texts in `/usr/share/common-licenses`.

| Component | Purpose | Debian source package |
| --- | --- | --- |
| SANE utilities and scanner backends | Scanner discovery and capture | `sane-backends` |
| ImageMagick | Raster transforms and image encoding | `imagemagick` |
| Poppler | PDF metadata and rendering | `poppler` |
| Tesseract | Optical character recognition | `tesseract` |
| English and orientation data | Recognition models used by Tesseract | `tesseract-lang` |
| Operating system, image codecs, fonts and other supporting libraries | Base layers and direct or transitive runtime dependencies | Exact package inventory from the image |

The per-platform package inventory maps each installed binary package and
version to its Debian source package and version. This includes packages
inherited from the base image. Use `dpkg-query` to check an image's inventory.

```sh
docker run --rm --entrypoint dpkg-query IMAGE -W \
  -f='${binary:Package}\t${Version}\t${source:Package}\t${source:Version}\n'
```

Debian source packages in the release asset include the `.dsc`, upstream
archive, and any Debian patches or packaging archive. The
[Debian Snapshot archive](https://snapshot.debian.org/) also indexes
historical source by package and version. An installed binary package's
version may differ from its source version, for example after a binary-only
rebuild.

The shipped images contain the startup scripts and source for the
`brother5` sensor helper. AirScan, HPLIP, the proprietary Brother packages, and
extra OCR languages are installed or included only when requested. A resulting
custom image can carry additional component licenses and source obligations.

## Node.js and package tools

The official Node.js base distributes Node.js and its embedded libraries,
including V8, ICU and OpenSSL. Its combined notices are installed as
`/usr/local/LICENSE`. The Node.js distribution publishes the source tarball
and digests for each Node version. Node's source bundle includes the
distribution inputs for the bundled npm and Corepack, whose notices are under
`/usr/local/lib/node_modules`. The official image recipe and entrypoint are
published in the docker-node repository.
[Node.js distribution](https://nodejs.org/dist/),
[docker-node](https://github.com/nodejs/docker-node).

The base image also carries Yarn Classic under `/opt/yarn-v*`, including
its license. Corepack obtains the pinned pnpm version recorded in
`package.json` when building the app. These package tools are separate from
the server and browser application.
[Yarn Classic source](https://github.com/yarnpkg/yarn),
[pnpm source](https://github.com/pnpm/pnpm).

## JavaScript and CSS

The production server and browser code use packages and versions locked in
`pnpm-lock.yaml`. Use the locked versions and integrity checks to identify
the exact npm registry tarballs. Package-level license and notice files retain
the original license terms, including transitive dependencies.

| Components | Where used | Main license terms |
| --- | --- | --- |
| React, React DOM and Scheduler, dnd-kit, Cropper.js, JSON Forms, i18next and react-i18next | Browser UI | MIT |
| Lucide icons and Feather-derived icons | Browser UI | ISC and MIT |
| Tailwind CSS | Built stylesheet, including Tailwind's base styles | MIT |
| Rspack bootstrap | Browser module loader | MIT |
| Hono, Hono adapters, Zod, JSON Forms and AJV | HTTP server, processing and validation | MIT, with separate notices for transitive packages |
| fflate and YAML | Import, export and processing definitions | MIT and ISC |
| PDF.js | Browser PDF viewer and worker | Apache-2.0 plus separate notices for components below |
| pdf-lib and its dependencies | PDF import and export | MIT, Apache-2.0 portions, and separate terms for font data |

The minified browser assets also have generated license sidecars where the
bundler extracts license headers. The full component texts accompany the
image. The TypeScript compiler can appear in the production package tree as
an optional peer for i18next. It is separate compiler tooling and carries its
own Apache-2.0 license and notice.

## PDF viewer and server PDF library

The PDF.js viewer bundles Mozilla's Apache-2.0 JavaScript and CSS. Its
worker, supporting files, and their packaged notices are available under
`/static/pdfjs/`. The upstream release source contains the viewer and worker
sources, build code, separately served asset files, licensing notices and
instructions for the WebAssembly components.
[PDF.js 6.5.438 source](https://github.com/mozilla/pdf.js/tree/0a4153349dc473ba950fc17941c5ca7eda43c1de).

| PDF.js component | Terms and source |
| --- | --- |
| Adobe CMaps | BSD-3-Clause notice in `cmaps/LICENSE`. PDF.js ships binary CMaps and supplies its binary CMap tools in `external/cmapscompress`. Adobe publishes editable CMap resources. |
| Foxit stand-in fonts | BSD-style terms in `standard_fonts/LICENSE_FOXIT`. Copyright 2014 PDFium Authors and original code copyright 2014 Foxit Software Inc. The PDF.js source records the extraction from PDFium. |
| Liberation Sans 1.07.4 | Separate unmodified TrueType fonts under GPL v2 with the Liberation font exception. Their license is `standard_fonts/LICENSE_LIBERATION`. The source asset adds the corresponding FontForge `.sfd` files and Makefile from the upstream 1.07.4 tarball. |
| Compact ICC profile | CC0-1.0 terms in `iccs/LICENSE`. The exact source revision of the profile is recorded in PDF.js `external/iccs/README.md`. |
| OpenJPEG and JBIG2 decoders | The OpenJPEG core and wrapper use BSD-2-Clause terms. The JBIG2 PDFium core and Mozilla's wrapper carry BSD-style and Apache-2.0 terms respectively. The `wasm` directory includes the packaged licenses for the decoders, their wrappers and their JavaScript fallbacks. |
| qcms color management and QuickJS sandbox | MIT terms for component and wrapper in `wasm`. Additional notices cover the Rust and wasm-bindgen runtime used by qcms and the WebAssembly toolchain code. |
| Brotli JavaScript fallback | MIT terms. Its notice accompanies the image in `legal/PDFJS-LICENSE-BROTLI.txt`. |

The [component source manifest](legal/component-sources.tsv) pins the extra PDF
component archives by URL and SHA-256. It includes the Mozilla decoder wrappers
and their core inputs, the Brotli JavaScript decoder's project, and the
editable Liberation font sources.
[Adobe CMap resources](https://github.com/adobe-type-tools/cmap-resources).

The pdf-lib package contains its MIT license and author notices. Seven of its
stream implementation files contain ports from Mozilla's PDF.js under
Apache-2.0, including an XPDF implementation credited to Glyph & Cog, LLC.
The `@pdf-lib/standard-fonts` package contains generated Adobe Core 14 AFM
metrics and encoding maps. The supplementary notices include the unmodified
Adobe terms, original AFM copyright notices and the encoding notices.
[pdf-lib 1.17.1 source](https://github.com/Hopding/pdf-lib/tree/4beebbef7a261ed0be089bb1d63a5b6e28cc488a),
[standard-fonts 1.0.0 source](https://github.com/Hopding/standard-fonts/tree/41a6440267de5456042c7bcbac5ec65065e2ef69),
[pdf-lib notices](legal/PDF-LIB-NOTICE.md).
