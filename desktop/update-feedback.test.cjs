const assert = require("node:assert/strict");
const test = require("node:test");

const { friendlyUpdateError, getUpdateView } = require("./update-feedback.cjs");

test("missing latest.yml metadata gets release-channel guidance", () => {
  const message = friendlyUpdateError(
    new Error("Cannot download https://github.com/example/repo/releases/download/desktop-latest/latest.yml: 404"),
    "fallback",
  );
  assert.match(message, /dedicated desktop update feed was not found/i);
  assert.match(message, /desktop-latest/i);
});

test("authorization errors take precedence over metadata URL text", () => {
  const message = friendlyUpdateError(
    new Error("Request to https://github.com/example/repo/releases/download/desktop-latest/latest.yml failed: 403 Forbidden"),
    "fallback",
  );
  assert.match(message, /GitHub refused access/i);
  assert.doesNotMatch(message, /repository-wide latest release/i);
});

test("network errors take precedence over metadata URL text", () => {
  const message = friendlyUpdateError(
    new Error("GET https://github.com/example/repo/releases/download/desktop-latest/latest.yml failed: ENOTFOUND"),
    "fallback",
  );
  assert.match(message, /could not reach GitHub/i);
});

test("an unrelated metadata mention is not classified as a missing file", () => {
  const message = friendlyUpdateError(
    new Error("Unexpected response while parsing latest.yml"),
    "fallback",
  );
  assert.equal(message, "Unexpected response while parsing latest.yml");
});

test("checking state shows the spinner and hides download/install controls", () => {
  assert.deepEqual(getUpdateView({ status: "checking" }), {
    checking: true,
    downloading: false,
    complete: false,
    showCheckButton: false,
    checkButtonLabel: "Check for updates",
    showDownloadButton: false,
    showInstallButton: false,
    warning: false,
    percent: 0,
  });
});

test("downloading state clamps and rounds progress", () => {
  const view = getUpdateView({ status: "downloading", percent: 47.6 });
  assert.equal(view.downloading, true);
  assert.equal(view.percent, 48);
  assert.equal(view.showCheckButton, false);
  assert.equal(view.showDownloadButton, false);
  assert.equal(view.showInstallButton, false);
});

test("downloaded state shows completion and the explicit install action", () => {
  const view = getUpdateView({ status: "downloaded", percent: 100 });
  assert.equal(view.complete, true);
  assert.equal(view.showInstallButton, true);
  assert.equal(view.showDownloadButton, false);
  assert.equal(view.warning, true);
});

test("error state exposes a retry action", () => {
  const view = getUpdateView({ status: "error" });
  assert.equal(view.showCheckButton, true);
  assert.equal(view.checkButtonLabel, "Try again");
});
