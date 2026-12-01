# Tenvik release and download conventions

GitHub Releases is the official distribution point for end users. Actions artifacts are build outputs for maintainers and CI, not the public download catalogue.

## Naming

Use a platform and version in every release title and downloadable asset:

- Android release: `Tenvik for Android vX.Y.Z`
- Android APK: `Tenvik-Android-vX.Y.Z.apk`
- Android App Bundle: `Tenvik-Android-vX.Y.Z.aab`
- Windows installer: `Tenvik-Windows-x64-vX.Y.Z.exe` (or the actual installer format)
- Linux AppImage: `Tenvik-Linux-x64-vX.Y.Z.AppImage`

Never publish a generic `app-release.apk`, `unknown`, or an asset without a platform label.

## Android

- APK is for direct installation on Android devices.
- AAB is for Google Play distribution and is not the ordinary direct-install package.
- Verify APK and AAB signatures before publishing.
- Publish SHA-256 checksums with the packages.
- Release notes must identify the platform, version, intended file, installation steps, and any known limitations.

## Desktop

The repository currently defines Windows NSIS and Linux AppImage build scripts. Do not advertise either as downloadable until a release workflow has built, tested, and attached the corresponding installer. macOS is not currently listed as a supported desktop release target.

## Publication

A platform release must have:
1. A versioned title and tag.
2. Clearly named assets.
3. Human-readable release notes with a file-selection guide.
4. Verified build outputs and checksums.
5. No placeholder or unexplained assets.

A GitHub Actions artifact alone does not satisfy these requirements.
