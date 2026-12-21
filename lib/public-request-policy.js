'use strict';

// Welke /api-verzoeken een anonieme bezoeker mag doen.
// Alles anders onder /api/ is beheer en hoort 401 te blijven op de server,
// en mag door de pagina niet worden aangeroepen zonder admin-sessie.
var PUBLIC_REQUESTS = [
  { method: 'GET', path: '/api/posts' },
  { method: 'HEAD', path: '/api/posts' },
  { method: 'GET', path: '/api/categories' },
  { method: 'HEAD', path: '/api/categories' },
  { method: 'POST', path: '/api/leads' },
  { method: 'POST', path: '/api/lead/notify' },
  { method: 'POST', path: '/api/newsletter' },
  { method: 'POST', path: '/api/chat/message' },
  { method: 'POST', path: '/api/whk-advies' },
  { method: 'POST', path: '/api/whk-advies-pdf' }
];

function pathname(url) {
  var raw = String(url || '');
  try {
    if (raw.indexOf('http://') === 0 || raw.indexOf('https://') === 0) {
      return new URL(raw).pathname;
    }
  } catch (e) { /* relatief pad hieronder */ }
  var q = raw.indexOf('?');
  return q === -1 ? raw : raw.slice(0, q);
}

function isPublicApiRequest(method, url) {
  var path = pathname(url);
  var m = String(method || 'GET').toUpperCase();
  for (var i = 0; i < PUBLIC_REQUESTS.length; i++) {
    if (PUBLIC_REQUESTS[i].method === m && PUBLIC_REQUESTS[i].path === path) return true;
  }
  return false;
}

function isAdminApiRequest(method, url) {
  var path = pathname(url);
  if (path.indexOf('/api/') !== 0) return false;
  return !isPublicApiRequest(method, url);
}

module.exports = {
  PUBLIC_REQUESTS: PUBLIC_REQUESTS,
  pathname: pathname,
  isPublicApiRequest: isPublicApiRequest,
  isAdminApiRequest: isAdminApiRequest
};
