---
name: workbench-screenshots
description: Capture scanservts product screenshots in light and dark mode and combine the same workbench state into a diagonal split image. Use for README, release, or demo screenshots.
---

# Workbench screenshots

Start a local demo instance from the repository root. Use the fake scanner with a separate data directory for repeatable captures.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm build
SCANSERVTS_SCANNER=fake SCANSERVTS_HOST=127.0.0.1 PORT=3010 \
  SCANSERVTS_DATA_DIR=test-results/screenshot-data pnpm dev:api
```

In another terminal, generate the desktop set. Pass `--device phone` for the phone layout, `--url` for another local port, or `--out` for a different output directory.

```sh
node .agents/skills/workbench-screenshots/scripts/capture.mjs
```

The helper renders the original README screenshot's fictional [Document intake sample](assets/document-intake-sample.html), imports it alongside two demo scans, and opens it in the page editor. It writes `light.png`, `dark.png`, and `split.png` under `test-results/workbench-screenshots/desktop/` or `phone/`. The composite keeps both captures at the same scale, with light on the left and dark on the right.

Inspect the composite at its intended display size. Check that the diagonal reads clearly and the primary controls and document preview remain legible. Use one of the individual theme captures if the seam makes the main subject hard to read.
