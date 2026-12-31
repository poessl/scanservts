# Development

- Use Node.js 24 and the pnpm version pinned in `package.json`. Install with `pnpm install --frozen-lockfile`.
- Run `pnpm dev:api` and `pnpm dev` in separate terminals. The API defaults to port 3000 with the fake scanner, and the development UI runs on port 5173. Keep fake and SANE scanners on the same scan, edit, and export paths.
- Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, and `pnpm build` before submitting work. Playwright uses the fake scanner with desktop Chromium and phone-sized WebKit. Install its browsers with `pnpm exec playwright install chromium webkit`.
- Keep the React, Tailwind, and Lucide UI consistent with [the design notes](DESIGN.md). Check desktop and phone layouts in the running app when changing controls. See [the hardware notes](PARITY.md) for physical-device coverage.
- Open pull requests against `main`. Use a Conventional Commit title for the squash commit, such as `fix: retain pages when a feed stops` or `docs: explain scan profiles`.

## Development skills

- [Ponytail](.agents/skills/ponytail/SKILL.md) helps keep implementation and dependency choices simple.
- [CodeGraph](.agents/skills/codegraph/SKILL.md) helps trace existing entry points, callers, and tests.
- [Impeccable](.agents/skills/impeccable/SKILL.md) supports UI design and visual review on desktop and phone.
- [Workbench screenshots](.agents/skills/workbench-screenshots/SKILL.md) captures light, dark, and diagonal split screenshots from the running app.

## Release checklist

1. **Prepare the version and notes.** Start from current `main` with tags fetched. Set `version` to `X.Y.Z` in every project `package.json`, adding the field where needed. For a follow-up release, run `git cliff --unreleased --tag vX.Y.Z` and add a reviewed `## vX.Y.Z` entry to `CHANGELOG.md`. Preserve earlier entries and validate the new one with `node scripts/release-notes.mjs vX.Y.Z`.
2. **Regenerate the documentation screenshots.** Build and run the release candidate with the fake scanner. Run the Workbench Screenshots helper once with its desktop default and again with `--device phone`, using the [capture commands](docs/development.md#regenerate-the-documentation-screenshots). Review the diagonal light/dark images with the fictional intake document. Copy the desktop and phone `split.png` files to `docs/scan-workbench.png` and `docs/scan-workbench-mobile.png`, respectively.
3. **Merge the release candidate.** Open a release preparation PR to `main` with the manifest, changelog, and screenshot updates. Use a title such as `chore(release): prepare vX.Y.Z`. After the required PR checks pass, squash merge when ready to release. Successful push CI on the merged version bump triggers **Tag release**, which creates an annotated tag on that exact commit and starts the release workflow.
4. **Verify publication.** The release workflow tests the AMD64 and ARM64 images and publishes the GHCR image and GitHub Release with its source archive. Compare the versioned and `latest` digests, pull the versioned image anonymously, and check health, fake scan, and PDF export with `node scripts/smoke-container.mjs`. Verify the image notices, revision, and source URL against the attached archive.
5. **Recover from a failure.** Use the workflow logs and rerun the failed job if its verified image artifact is available. If the fix requires a new commit, repeat release preparation for a new version and tag. Keep existing tags and published assets immutable.

See [Releasing](docs/development.md#releasing) for the full procedure.
