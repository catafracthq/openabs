import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.doasfrancisco.openabs",
  appName: "openabs",
  webDir: "dist/web",
  server: {
    url: "http://openabs.tailde211f.ts.net:4100",
    cleartext: true,
  },
  ios: {
    contentInset: "never",
  },
};

export default config;
