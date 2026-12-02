const retryButton = document.getElementById("retry");

retryButton?.addEventListener("click", () => {
  // Reload the browser's original navigation URL. When the service worker
  // serves offline.html for /email-change?token=..., this preserves the
  // one-time token and all other query parameters.
  window.location.reload();
});
