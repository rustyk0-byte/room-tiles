// The app's page in a plain browser (build-app.mjs): HA's login page in the
// same tab, the sign-in in the browser's storage. Tried from HA's own /local/.

import { browserTokens, signIn } from "../host/ha-direct";
import { HA_ID, haKey, startApp } from "./app";

declare const APP_ICONS: Record<string, string>; // "mdi:close" -> its SVG path
declare const APP_DEMO: string; // the demo beside the page ("": none - build-app.mjs --demo)

// (each Home Assistant's sign-in under its own key - the first one's: the plain key)
const tokens = (server: string) => browserTokens(haKey("room-tiles:ha-auth", server || HA_ID));
void startApp(
  {
    tokens,
    // (the page goes to HA's login page: this doesn't come back - returning() does)
    login: (hassUrl, tokens) => signIn(tokens, hassUrl),
    async returning(tokens) {
      if (!new URLSearchParams(location.search).has("auth_callback")) return null;
      const auth = await signIn(tokens); // (HA's code in the address)
      history.replaceState(null, "", location.pathname);
      return auth;
    },
    openExternal: (url) => window.open(url, "_blank", "noopener"),
    demo: APP_DEMO || undefined,
  },
  APP_ICONS,
);
