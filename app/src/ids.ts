// The app's identity - the same in capacitor.config.json (appId) and on the
// site's client page (tools/site/app/index.html: HA reads the app's link
// there before it hands a sign-in to it). Fixed for good once the app is in
// the stores.

/** the app's id (Android package / iOS bundle id) */
export const APP_ID = "com.roomtiles.app";
/** where HA sends the sign-in back: a link only this app opens */
export const APP_LINK = `${APP_ID}://auth-callback`;
/** who the app is to HA (OAuth client id: a web page naming APP_LINK) */
export const CLIENT_ID = "https://rustyk0-byte.github.io/room-tiles/app/";
