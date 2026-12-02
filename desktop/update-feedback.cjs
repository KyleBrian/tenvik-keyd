function friendlyUpdateError(error, fallback) {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const message = raw.toLowerCase();

  // Classify authorization and transport failures before looking at the
  // requested metadata filename. A 403 URL often contains latest.yml too.
  if (
    message.includes("401") ||
    message.includes("403") ||
    message.includes("authentication token") ||
    message.includes("not authorized") ||
    message.includes("access denied")
  ) {
    return "GitHub refused access to the desktop update files. Confirm the desktop release is public and includes its updater metadata.";
  }

  if (/enotfound|econnreset|etimedout|network|internet|fetch failed/.test(message)) {
    return "Tenvik could not reach GitHub. Check your connection and try again.";
  }

  const isMetadataFile = /latest(?:-linux)?\.yml/.test(message);
  const isMissingFile =
    /\b404\b|not found|no such file|does not exist|could not find/.test(message);

  if (isMetadataFile && isMissingFile) {
    return "The stable desktop update metadata was not found. Check that a Windows or Linux desktop release—not an Android release—is marked as the latest GitHub release, then try again.";
  }

  return raw.trim().slice(0, 500) || fallback;
}

function getUpdateView(state = {}) {
  const status = typeof state.status === "string" ? state.status : "idle";
  const rawPercent = Number(state.percent);
  const percent = Number.isFinite(rawPercent)
    ? Math.round(Math.max(0, Math.min(100, rawPercent)))
    : 0;

  return {
    checking: status === "checking",
    downloading: status === "downloading",
    complete: status === "downloaded",
    showCheckButton: ["idle", "current", "error"].includes(status),
    checkButtonLabel: status === "error" ? "Try again" : "Check for updates",
    showDownloadButton: status === "available",
    showInstallButton: status === "downloaded",
    warning: ["available", "downloaded", "error"].includes(status),
    percent,
  };
}

module.exports = { friendlyUpdateError, getUpdateView };
