'use strict';
// Fetches a public document for the page: only over https, only from public
// sites, without cookies, and not without end.
const MAX = 120 * 1024 * 1024;
const REDIRECTS = 6;

/** An https address of a public site: no address numbers, no names of this network. */
function publicAddress(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null;
  if (host.startsWith('[') || /^[\d.]+$/.test(host) || !host.includes('.') || /\.(local|localhost|internal|lan|home|arpa)$/.test(host)) return null;
  return url.href;
}

async function fetchDocument(value, fetch) {
  let address = publicAddress(value);
  for (let i = 0; address && i <= REDIRECTS; i += 1) {
    const res = await fetch(address, { credentials: 'omit', redirect: 'manual', signal: AbortSignal.timeout(180_000) });
    const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (next) {
      address = publicAddress(new URL(next, address).href);
      continue;
    }
    const type = res.headers.get('content-type') || '';
    if (res.status >= 400) return { status: res.status, type, data: new ArrayBuffer(0) };
    if (Number(res.headers.get('content-length')) > MAX) throw new Error('This file is too large to fetch (over 120 MB).');
    const parts = [];
    let size = 0;
    for await (const part of res.body) {
      size += part.length;
      if (size > MAX) throw new Error('This file is too large to fetch (over 120 MB).');
      parts.push(part);
    }
    const data = new Uint8Array(size);
    let at = 0;
    for (const part of parts) {
      data.set(part, at);
      at += part.length;
    }
    return { status: res.status, type, data: data.buffer, disposition: res.headers.get('content-disposition') || '' };
  }
  throw new Error('This address cannot be opened.');
}

module.exports = { fetchDocument, publicAddress };
