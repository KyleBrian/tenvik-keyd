import type { CapacitorConfig } from "@capacitor/cli";

const appUrl = process.env.TENVIK_APP_URL ?? "https://v0-tenvikisup.vercel.app";
const parsedAppUrl = new URL(appUrl);

if (parsedAppUrl.protocol !== "https:" && parsedAppUrl.hostname !== "localhost") {
  throw new Error("TENVIK_APP_URL must use HTTPS outside localhost.");
}

const config: CapacitorConfig = {
  appId: "ke.co.tenvik.app",
  appName: "Tenvik",
  webDir: "public",
  server: {
    url: parsedAppUrl.toString(),
    cleartext: false,
    errorPath: "offline.html",
  },
};

export default config;
