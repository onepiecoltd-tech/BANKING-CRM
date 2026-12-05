// Shared by the worker and top-frame content scripts.
const mstSources = (() => {
  const taxPattern = /^(?:\d{10}(?:-\d{3})?|\d{12})$/;
  function safeURL(raw) {
    try {
      const u = new URL(raw);
      return u.protocol === 'https:' && !u.port && !u.username && !u.password ? u : null;
    } catch { return null; }
  }
  function isSearch(raw) {
    const url = safeURL(raw);
    return !!url && ['coccoc.com', 'www.coccoc.com'].includes(url.hostname) && /^\/search\/?$/.test(url.pathname);
  }
  function isRegistry(raw) {
    const url = safeURL(raw);
    return !!url && ['masothue.com', 'www.masothue.com'].includes(url.hostname);
  }
  function profileURL(raw, code) {
    if (!isRegistry(raw) || !taxPattern.test(code)) return null;
    const url = new URL(raw);
    const match = /^\/(\d{10}(?:-\d{3})?|\d{12})-[a-z0-9][a-z0-9-]*\/?$/i.exec(url.pathname);
    return match?.[1] === code ? url.origin + url.pathname : null;
  }
  const query = code => code + ' masothue';
  function searchURL(code) {
    const url = new URL('https://coccoc.com/search');
    url.searchParams.set('query', query(code));
    return url.href;
  }
  function isRequestedSearch(raw, code) {
    if (!isSearch(raw)) return false;
    const u = new URL(raw);
    return [u.searchParams, new URLSearchParams(u.hash.slice(1))].some(p => p.get('query') === query(code));
  }
  return { taxPattern, isSearch, isRegistry, profileURL, searchURL, isRequestedSearch };
})();
