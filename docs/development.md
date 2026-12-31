# Development and releases

[Back to the README](../README.md)

## Run from a checkout

Use Node.js 24 and the pnpm version pinned in `package.json`. Install
ImageMagick, Poppler, and Tesseract with English data locally. On a system
with ImageMagick 6, make `convert` available as `magick` on your `PATH`.

```sh
pnpm install --frozen-lockfile
```

Run `SCANSERVTS_SCANNER=fake pnpm dev:api` in one terminal and `pnpm dev`
in another. Open the UI at [http://localhost:5173/](http://localhost:5173/).
The API listens on port 3000 by default. The demo flatbed captures one
page and the duplex source can capture a batch. The API serves its OpenAPI
document at `/openapi.json`.

## Run checks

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

## Review the production build

To serve the production UI locally, run
`SCANSERVTS_SCANNER=fake SCANSERVTS_HOST=127.0.0.1 PORT=3010 SCANSERVTS_DATA_DIR=./data/review pnpm dev:api`
after `pnpm build`, then open [the local app](http://127.0.0.1:3010/).

## Build a local container image

To test a change from your checkout, build the image and set the Compose service’s `image` to `scanservts:release-local`.

```sh
docker build -t scanservts:release-local .
```

## Submit a change

Open PRs against `main`. Use a Conventional Commit PR title such as
`fix: preserve edited page order` because GitHub uses the title when
squash merging. CI runs application checks and reports dependency vulnerabilities and licenses.

## Releasing

Prepare the version, changelog, and screenshots in a single release PR.
Successful push CI on the merge commit starts automatic tagging and
publication. Then verify the published image and source archive.

### Prepare the version and changelog

In a clean checkout of up-to-date `main`, choose the next `vX.Y.Z` tag. Set
the top-level `version` in every project `package.json` to `X.Y.Z` (omit the
`v` prefix). Add the field to the root `package.json` if it is still missing.

The first release used [curated v0.0.1 notes](../CHANGELOG.md). For every
follow-up tag, regenerate the changelog draft from Conventional Commits since
the last release tag.

```sh
version=v0.0.2
git fetch origin main --tags
git cliff --unreleased --tag "$version"
```

Review the draft for user-visible changes and known limitations. Insert one
finalized section headed `## vX.Y.Z` under the `CHANGELOG.md` title and
preserve earlier sections. Run `node scripts/release-notes.mjs "$version"`
locally to check the entry.

### Regenerate the documentation screenshots

From the repository root, install the pinned dependencies and Chromium, build
the release candidate, and start the built UI on a local fake-scanner server.
The capture uses its own data directory. Finish any Playwright test runs
before capturing, since the test runner clears `test-results/`.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm build
SCANSERVTS_SCANNER=fake SCANSERVTS_HOST=127.0.0.1 PORT=3010 \
  SCANSERVTS_DATA_DIR=test-results/screenshot-data pnpm dev:api
```

Once the server is ready at `http://127.0.0.1:3010/`, run these commands
**in order** from the repository root in another terminal. Both captures use
the same demo scanner.

```sh
node .agents/skills/workbench-screenshots/scripts/capture.mjs
node .agents/skills/workbench-screenshots/scripts/capture.mjs --device phone
```

The [Workbench Screenshots skill](../.agents/skills/workbench-screenshots/SKILL.md)
imports the fictional **Document intake sample** and captures the same
workbench state in both themes. Open the two generated `split.png` files listed
below. Check that the sample, thumbnails, and primary controls are readable
at the intended desktop and phone display sizes and that the diagonal cleanly
shows both themes. After both captures pass review, replace the documentation
images using their existing filenames.

```sh
cp test-results/workbench-screenshots/desktop/split.png docs/scan-workbench.png
cp test-results/workbench-screenshots/phone/split.png docs/scan-workbench-mobile.png
```

Check the desktop image in the [README](../README.md) and the phone image
linked from the [user guide](user-guide.md). Stop the demo server when finished.

### Merge the release candidate

Open a release preparation PR to `main` with the version changes, changelog
entry, and refreshed screenshots. Use a title such as
`chore(release): prepare v0.0.2`. Once the required PR checks pass, squash
merge it when you are ready to release.

The **Tag release** workflow runs after push CI passes on `main`. It checks
that the verified commit increases the package version and has a changelog
entry for that version. It then pushes an annotated tag on that exact commit.
The tag starts the **Release** workflow. Regular commits with no version
bump do not create tags.

Automatic tagging uses the repository-specific release GitHub App. The
`release-tagging` environment is limited to `main` and supplies
`RELEASE_APP_CLIENT_ID` and `RELEASE_APP_PRIVATE_KEY`. The app can bypass
the **Release tag creation** ruleset, while tag updates and deletions
remain blocked.

### Verify the release artifacts

The workflow validates the tag and changelog, builds and tests both Linux
architectures, and publishes the versioned image, the applicable `latest`
alias, and a GitHub Release. The version-specific corresponding-source
archive includes the exact application revision, component sources, and
build and installation files. Download it from the
[GitHub Releases page](https://github.com/poessl/scanservts/releases). See
[third-party software](../THIRD-PARTY.md) for what ships in the image.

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
requires a new commit, repeat release preparation for a new tag, including
the manifest version bumps and a fresh changelog entry. Keep published
release tags and artifacts immutable.
