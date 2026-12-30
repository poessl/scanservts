# Development

- Use Node.js 24 and the pnpm version pinned in `package.json`. Install with `pnpm install --frozen-lockfile`.
- Run `pnpm dev:api` and `pnpm dev` in separate terminals. The API defaults to port 3000 with the fake scanner, and the development UI runs on port 5173. Keep fake and SANE scanners on the same scan, edit, and export paths.
- Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, and `pnpm build` before submitting work. Playwright uses the fake scanner with desktop Chromium and phone-sized WebKit. Install its browsers with `pnpm exec playwright install chromium webkit`.
- Keep the React, Tailwind, and Lucide UI consistent with [the design notes](DESIGN.md). Check desktop and phone layouts in the running app when changing controls. See [the hardware notes](PARITY.md) for physical-device coverage.
- Open pull requests against `main`. Use a Conventional Commit title for the squash commit, such as `fix: retain pages when a feed stops` or `docs: explain scan profiles`.

## Release checklist

1. Start from current `main` with tags fetched. The first release notes are the curated `v0.0.1` entry. For a later release, run `git cliff --unreleased --tag vX.Y.Z`, review the draft, and add the finalized version entry to `CHANGELOG.md`. Preserve the existing entries.
2. Open a release-notes PR to `main` with a Conventional Commit title such as `chore(release): prepare vX.Y.Z`. Wait for required checks, squash merge, then wait for CI on the exact resulting `main` commit.
3. Create an annotated tag on that verified commit and push it. The release workflow checks commit ancestry and CI, tests the AMD64 and ARM64 images, and publishes GHCR and the GitHub Release with its matching source archive.
4. Compare the versioned and `latest` digests. Pull the published version anonymously and check health, fake scan and PDF export with `node scripts/smoke-container.mjs`. Verify image notices, revision and source URL against the attached archive.
5. On failure, use the workflow logs and rerun the failed job if its verified image artifact is available. If a change needs another commit, release a new version after CI. Keep existing tags and published assets immutable.
