/** How T3 Code's web gives a chat a window of its own. Not in a browser, nor in the first versions of our app. */
export const popoutBridge =
  typeof window === "undefined" ? undefined : (window.desktopBridge ?? window.maloka?.popouts);
