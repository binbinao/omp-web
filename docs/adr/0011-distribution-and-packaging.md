# Distribution and desktop packaging as Omp Web

Omp Web is distributed as a prebuilt npm package (`@binbinao/omp-web`) for zero-clone `npx` execution and as self-contained desktop archives (`Omp Web.app` on macOS, `Omp Web` on Windows) on GitHub Releases. Neither distribution bundles the `omp` CLI binary.

## Context

Previously, running Omp Web required cloning the repository, installing dependencies, and starting the Next.js development server. Upstream `packaging/` scripts also still produced `Omp Web` artifacts (`Omp Web.app`, `Omp-Web-macos-<arch>.zip`, `Omp-Web-windows-x64.zip`), and no automated release workflow published either npm packages or desktop archives.

For beginners, cloning a source repository is the main barrier to trying Omp Web. At the same time, `omp` updates independently, manages its own authentication and configuration, and is already checked at startup by `/api/omp/status` (`OmpMissingNotice`).

## Decision

1. **Prebuilt npm package (`npx @binbinao/omp-web`)**: Publish `@binbinao/omp-web` with its built `.next` directory, `bin/`, and `public/` assets so users with Node.js >= 22.19.0 can start Omp Web in one command without cloning the repo.
2. **Desktop bundles (`Omp Web`)**: Rename all macOS and Windows packaging scripts, launchers, zip artifacts (`Omp-Web-macos-arm64.zip`, `Omp-Web-macos-x64.zip`, `Omp-Web-windows-x64.zip`), and in-app updater asset names from `Omp Web` to `Omp Web`. Build macOS (`arm64` and `x64`, ad-hoc signed) and Windows (`x64`, unsigned zip) with bundled Node.js on `v*` tag releases.
3. **External `omp` CLI**: Do not bundle or silently auto-install `omp` inside the npm package or desktop bundles; rely on `OmpMissingNotice` and onboarding docs to guide installation.
4. **Release automation**: Trigger npm publishing (when `NPM_TOKEN` is configured) and GitHub Release asset uploads from a `v*` tag workflow in `.github/workflows/`.

## Consequences

- Beginners can run `npx @binbinao/omp-web` or download a desktop zip without Node.js setup (desktop) or git cloning (`npx`).
- Unsigned desktop builds require documented first-launch bypass instructions (macOS right-click Open / Windows "More info → Run anyway") until code signing certificates are added.
- Releasing a new version requires `next build --webpack` to succeed cleanly in CI before `npm pack` and desktop packaging run.
