# Desktop update channel

Tenvik desktop clients use a dedicated generic update feed so Android releases in the same GitHub repository cannot be mistaken for desktop releases.

## Canonical release and update locations

- Versioned desktop downloads: GitHub releases tagged `vMAJOR.MINOR.PATCH`
- Mutable desktop update feed: `https://github.com/KyleBrian/tenvik-keyd/releases/download/desktop-latest/`
- Android packages: GitHub releases tagged `android-vMAJOR.MINOR.PATCH`

The Windows and Linux Electron clients read `latest.yml` and `latest-linux.yml` from the dedicated `desktop-latest` release. The feed also carries `latest-mac.yml` for packaging completeness, but macOS automatic updates remain disabled until Developer ID signing and notarization are configured. The client does not query GitHub's repository-wide latest-release endpoint.

## Publishing

1. Update `desktop/package.json` and `.github/desktop-release.json` to the same unused version.
2. Merge the version change to `main`; the Desktop Release workflow validates the tag and builds each platform.
3. Windows, Linux and macOS jobs upload their verified assets and channel manifests to the versioned `v*` release.
4. Only after all three platform jobs succeed, `publish-update-channel` copies the completed assets and manifests to the `desktop-latest` prerelease.

The update alias is intentionally prerelease and is not the repository's latest stable release. Do not publish Android assets or manifests to this alias.

macOS automatic updates remain disabled until Developer ID signing and notarization are configured.

The Desktop Release workflow runs from `main` after a reviewed `.github/desktop-release.json` version change. CI must pass before the merge; the release workflow then validates and builds the new version.
