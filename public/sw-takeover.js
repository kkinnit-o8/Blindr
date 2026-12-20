// One-time hand-over from the first version of Blindr. Its pages expect a new service
// worker to take control straight away (they reload themselves when it does), so the
// first worker of this generation does exactly that. Every later update waits for the
// "Update" button instead, so the app never reloads in the middle of a session.
const MARKER = 'blindr-update-prompt';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .has(MARKER)
      .then((seen) => (seen ? undefined : caches.open(MARKER).then(() => self.skipWaiting())))
      .catch(() => undefined),
  );
});
