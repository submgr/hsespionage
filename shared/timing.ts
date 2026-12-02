// Constants used by both the Nitro server and the Vue client.
// Keep this file free of server-only imports so it is safe to bundle for the browser.

// Safety fallbacks. The host screen drives these transitions when its narrator audio finishes;
// the server only steps in if the host never does (e.g. host device offline).
export const ROUND_INTRO_SAFETY_SECONDS = 120;
