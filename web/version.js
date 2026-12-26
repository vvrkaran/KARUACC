// THE VERSION SHOWN TO PEOPLE (owner: "some version no. in the application, so that we can ensure the latest is updated
// when a client calls for issues"): "Version 1.<build>". The build is the service worker's cache name: ALWAYS bump BOTH
// files together (sed -i "s/shell-vN/shell-vN+1/" web/sw.js web/version.js), so the number changes with every build.
export const SHELL = "shell-v380";
export const VERSION = "1." + SHELL.slice(7);
