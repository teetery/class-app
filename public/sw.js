// Pitt Accounting Class: service worker.
//
// Chrome and Edge only offer to install a site as an app if it has a service worker.
// This one deliberately does nothing else: it never stores pages or answers, because a
// live class must always show the current question and a student's latest saved answer.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

// Present so browsers treat the site as installable. Every request still goes to the network.
self.addEventListener('fetch', () => {})
