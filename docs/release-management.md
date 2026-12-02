# Tenvik release and download conventions

GitHub Releases is the official distribution point for end users. Actions artifacts are build outputs for maintainers and CI, not the public download catalogue.

## Independent version tracks

Android and desktop versions are intentionally independent:

- Android tags use `android-vX.Y.Z` and are handled by `.github/workflows/android-release.yml`.
- Desktop tags use `vX.Y.Z` and are handled by `.github/workflows/desktop-release.yml`.
- Desktop release tags must match `desktop/package.json` exactly.
- Never reuse an Android tag for desktop publication. The desktop updater is configured for the stable GitHub Releases channel with a `v` tag prefix.

This separation prevents the desktop updater from treating Android-only releases as desktop updates.

## Naming

Use a platform and version in every release title and downloadable asset:

- Android release: `Tenvik for Android vX.Y.Z`
- Android APK: `Tenvik-Android-vX.Y.Z.apk`
- Android App Bundle: `Tenvik-Android-vX.Y.Z.aab`
- Windows installer: `Tenvik-Windows-x64-vX.Y.Z.exe`
- Linux AppImage: `Tenvik-Linux-x64-vX.Y.Z.AppImage`

Never publish a generic `app-release.apk`, `unknown`, or an asset without a platform label.

## Android

- APK is for direct installation on Android devices.
- AAB is for Google Play distribution and is not the ordinary direct-install package.
- Verify APK and AAB signatures before publishing.
- Publish SHA-256 checksums with the packages.
- Release notes must identify the platform, version, intended file, installation steps, and known limitations.
- Android updates are distributed as a new APK/AAB release; the desktop auto-updater does not update Android applications.

## Windows and Linux desktop

- Windows uses an NSIS installer. Linux uses an AppImage.
- The release workflow builds and smoke-tests each platform before attaching its assets.
- The Windows installer is Authenticode-signed only when both signing secrets are configured. Without a certificate, it is intentionally unsigned and Windows SmartScreen may show an unknown-publisher warning.
- Each platform publishes a SHA-256 manifest alongside its installer and updater metadata. Keep filenames relative in the manifest so users can verify downloads in the same directory (for example, `sha256sum -c SHA256SUMS-Linux.txt`).
- The app checks GitHub Releases for updates at startup. The GitHub provider uses the stable `latest` channel and `v` tag prefix.
- Windows updater metadata includes `latest.yml` and blockmaps. Linux updater metadata includes `latest-linux.yml`.
- A successful package build or offline-screen smoke test does not by itself prove that a real update from a previous installed version works. That must be verified separately before calling auto-update production-validated.
- macOS is not currently a supported desktop release target.

## Publication procedure

1. Update `desktop/package.json` and `.github/desktop-release.json` to the same MAJOR.MINOR.PATCH version.
2. Merge the reviewed release-manifest change to `main`; that reviewed change triggers the desktop release workflow. A maintainer can also use the workflow's manual version input.
3. A dedicated validation job checks that the matching `vX.Y.Z` tag does not already exist and publishes the resolved version to both platform jobs. Windows builds and publishes first, creating the release tag.
4. The Linux job runs after the Windows job and attaches its assets and checksum manifest to the same release. If Windows fails, Linux may still publish a clearly documented Linux-only release.
5. Verify the Windows installer, Linux AppImage, updater metadata, checksums, and release notes on GitHub Releases.
6. Test installation on each supported operating system. Test a real update from the previous version before claiming auto-update is verified.

Never reuse an existing desktop release tag or publish from an unreviewed branch.

## Publication acceptance

A platform release must have:
1. A versioned title and platform-specific tag.
2. Clearly named assets.
3. Human-readable release notes with a file-selection and installation guide.
4. Verified build outputs and SHA-256 checksums.
5. Required updater metadata for the platform.
6. No placeholder or unexplained assets.

A GitHub Actions artifact alone does not satisfy these requirements.
