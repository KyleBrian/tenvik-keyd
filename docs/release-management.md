# Tenvik release and download conventions

GitHub Releases is the official distribution point for end users. Actions artifacts are temporary CI outputs for maintainers, not public downloads.

## Independent version tracks

Android and desktop releases have independent version sequences:

- Android tags: `android-vX.Y.Z`, built by `.github/workflows/android-release.yml`.
- Desktop tags: `vX.Y.Z`, built by `.github/workflows/desktop-release.yml`.
- Desktop's `desktop/package.json` and `.github/desktop-release.json` versions must match.
- The shared numeric version does not imply that Android and desktop releases are the same build.

Do not use GitHub's repository-wide **Latest** badge as the source of truth for desktop updates. Android and desktop releases share one repository and can be published in either order.

## Published assets

| Platform | Official asset | Notes |
|---|---|---|
| Android | `Tenvik-Android-vX.Y.Z.apk` | Direct installation on Android devices. |
| Android | `Tenvik-Android-vX.Y.Z.aab` | Google Play distribution; not the normal direct-install package. |
| Windows | `Tenvik-Windows-x64-vX.Y.Z.exe` | NSIS installer. Authenticode signing is conditional on the signing secrets. |
| Linux | `Tenvik-Linux-x64-vX.Y.Z.AppImage` | AppImage distribution. |
| macOS | `Tenvik-macOS-universal-vX.Y.Z.dmg` and `.zip` | Universal Intel and Apple Silicon builds. Currently unsigned and not notarized. |

Every platform release must include a SHA-256 manifest. Windows and Linux desktop releases also include their electron-updater metadata; macOS metadata is published for completeness, but macOS automatic updates remain disabled until Developer ID signing and notarization are configured.

## Desktop update channel

The Electron client uses a dedicated generic feed:

`https://github.com/KyleBrian/tenvik-keyd/releases/download/desktop-latest/`

That prerelease alias must contain `latest.yml`, `latest-linux.yml`, and `latest-mac.yml`, plus the matching versioned packages, blockmaps where applicable, and checksums. The client must not use the repository-wide latest release because that may be an Android-only release.

The desktop workflow creates or replaces `desktop-latest` only after the Windows, Linux, and macOS release jobs have all succeeded. A versioned desktop release existing by itself does not prove that the updater feed was published. Verify the alias and its assets after every release.

## Android release requirements

- Require an explicit `MAJOR.MINOR.PATCH` version and a new `android-vX.Y.Z` tag.
- Build both APK and AAB from a commit already reachable from `main`.
- Verify both package signatures before publication.
- Publish platform-labelled files and `SHA256SUMS.txt`.
- Release notes must explain which file to install and the known limitations.

Android updates are delivered as new APK/AAB releases. The desktop auto-updater does not update Android applications.

## Desktop publication procedure

1. Set the same new version in `desktop/package.json` and `.github/desktop-release.json`.
2. Merge the reviewed manifest change to `main`, or manually dispatch the workflow from `main` with an explicit version.
3. The workflow validates the version and refuses to overwrite an existing `vX.Y.Z` tag.
4. Windows, Linux, and macOS jobs build and smoke-test their packages, then publish clearly named assets and checksums to the versioned release.
5. The final job copies the completed desktop assets and update manifests into the `desktop-latest` prerelease.
6. Verify the versioned release and the updater alias separately. Confirm that no Android assets were copied into the desktop feed.
7. Test installation on each operating system. Test a real upgrade from the previous installed version before claiming auto-update is production-validated.

## Signing and platform limitations

- Windows installers are Authenticode-signed only when the certificate secrets are configured. Otherwise Windows may show an unknown-publisher or SmartScreen warning.
- macOS packages are currently unsigned and not notarized. Gatekeeper may warn or block first launch. macOS automatic updates are disabled until signing and notarization are configured.
- A successful build or offline-screen smoke test does not prove that a real in-place upgrade works.

## Publication acceptance

A release is complete only when it has:

1. A platform-specific tag and versioned release title.
2. The expected platform assets with clear filenames.
3. Human-readable installation notes and known limitations.
4. Verified package signatures where required and SHA-256 checksums.
5. The correct updater metadata and, for desktop, a verified `desktop-latest` feed.
6. Successful build and install smoke tests for each published platform.

A workflow artifact alone is not a public release. A versioned desktop release without its updater alias is not a complete desktop update publication.
