export const config = {
  runtime: 'edge',
};

const MAX_BYTES = 300 * 1024 * 1024; // 300 MB
const MAX_REDIRECTS = 3;
const REQUEST_TIMEOUT_MS = 30_000;

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const EXACT_ALLOWED_ORIGINS = new Set([
  'https://nihongonotorii.org',
  'https://www.nihongonotorii.org',
]);

const ALLOWED_CONTENT_TYPES = new Set([
  'application/zip',
  'application/x-cbz',
  'application/vnd.comicbook+zip',
  'application/octet-stream',
  'application/json',
  'text/plain',
]);

function getAllowedOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) {
    return { valid: true, origin: null };
  }

  if (EXACT_ALLOWED_ORIGINS.has(origin)) {
    return { valid: true, origin };
  }

  const localMatch = /^http:\/\/(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(origin);
  if (localMatch) {
    const port = Number(localMatch[2]);
    if (port >= 1 && port <= 65535) {
      return { valid: true, origin };
    }
  }

  return { valid: false, origin: null };
}

function buildBaseHeaders(allowedOrigin) {
  const headers = new Headers();
  headers.set('Vary', 'Origin');
  headers.set('X-Content-Type-Options', 'nosniff');
  if (allowedOrigin) {
    headers.set('Access-Control-Allow-Origin', allowedOrigin);
    headers.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type, Accept, Range');
  }
  return headers;
}

function jsonError(message, status, allowedOrigin, extraHeaders = {}) {
  const headers = buildBaseHeaders(allowedOrigin);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  for (const [key, value] of Object.entries(extraHeaders)) {
    headers.set(key, value);
  }
  return new Response(JSON.stringify({ error: message }), { status, headers });
}

function parseAllowedHosts() {
  const raw = typeof process !== 'undefined' ? process.env?.ALLOWED_PROXY_HOSTS : '';
  if (!raw || typeof raw !== 'string') {
    return [];
  }
  return raw
    .split(',')
    .map((entry) => entry.trim().toLowerCase().replace(/\.$/, ''))
    .filter(Boolean);
}

function isHostInAllowlist(hostname, allowedHosts) {
  if (allowedHosts.length === 0) {
    return false;
  }

  if (allowedHosts.length === 1 && allowedHosts[0] === '*') {
    return true;
  }

  const normalizedHost = hostname.toLowerCase().replace(/\.$/, '');
  for (const pattern of allowedHosts) {
    if (pattern.startsWith('*.')) {
      const baseDomain = pattern.slice(2);
      if (baseDomain && !baseDomain.includes('*') && normalizedHost.endsWith(`.${baseDomain}`)) {
        return true;
      }
    } else if (normalizedHost === pattern) {
      return true;
    }
  }
  return false;
}

function isPrivateIPv4(octets) {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a >= 224) return true; // Multicast / broadcast
  return false;
}

function parseIPv4(host) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  if (octets.some((n) => n < 0 || n > 255)) return null;
  return octets;
}

function isInternalOrPrivateHost(rawHostname) {
  const host = rawHostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');

  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  const ipv4 = parseIPv4(host);
  if (ipv4) {
    return isPrivateIPv4(ipv4);
  }

  // IPv6 literal
  if (host.includes(':')) {
    if (host === '::1' || host === '::') {
      return true;
    }

    // IPv4-mapped IPv6 (normalizado por URL a ::ffff:xxxx:yyyy o en formato ::ffff:a.b.c.d)
    if (host.startsWith('::ffff:')) {
      const tail = host.slice(7);
      const mappedIpv4 = parseIPv4(tail);
      if (mappedIpv4) {
        return isPrivateIPv4(mappedIpv4);
      }
      const hexPair = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
      if (hexPair) {
        const hi = parseInt(hexPair[1], 16);
        const lo = parseInt(hexPair[2], 16);
        return isPrivateIPv4([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff]);
      }
      return true;
    }

    const firstSegment = host.split(':')[0];
    if (firstSegment) {
      const val = parseInt(firstSegment, 16);
      if (!Number.isNaN(val)) {
        // fc00::/7 (Unique Local) o fe80::/10 (Link-Local) o ff00::/8 (Multicast)
        if ((val & 0xfe00) === 0xfc00 || (val & 0xffc0) === 0xfe80 || (val & 0xff00) === 0xff00) {
          return true;
        }
      }
    }
  }

  return false;
}

function validateTargetUrl(urlObj, allowedHosts) {
  if (!['http:', 'https:'].includes(urlObj.protocol)) {
    return { ok: false, status: 400, message: 'Protocolo no permitido.' };
  }

  if (urlObj.username || urlObj.password) {
    return { ok: false, status: 400, message: 'No se permiten credenciales en la URL.' };
  }

  if (urlObj.port !== '' && urlObj.port !== '80' && urlObj.port !== '443') {
    return { ok: false, status: 403, message: 'Puerto no permitido.' };
  }

  if (isInternalOrPrivateHost(urlObj.hostname)) {
    return { ok: false, status: 403, message: 'Destino interno o privado no permitido.' };
  }

  if (!isHostInAllowlist(urlObj.hostname, allowedHosts)) {
    return { ok: false, status: 403, message: 'Host no permitido por la política del proxy.' };
  }

  return { ok: true };
}

function isAllowedContentType(rawContentType) {
  if (!rawContentType) return false;
  const mimeType = rawContentType.split(';')[0].trim().toLowerCase();
  if (mimeType === 'image/svg+xml') {
    return false;
  }
  if (ALLOWED_CONTENT_TYPES.has(mimeType)) {
    return true;
  }
  return mimeType.startsWith('image/');
}

function createSizeLimitedStream(body) {
  let totalBytes = 0;
  const limiter = new TransformStream({
    transform(chunk, controller) {
      totalBytes += chunk.byteLength;
      if (totalBytes > MAX_BYTES) {
        controller.error(new Error('Límite de tamaño excedido'));
        return;
      }
      controller.enqueue(chunk);
    },
  });
  return body.pipeThrough(limiter);
}

export default async function handler(request) {
  const originCheck = getAllowedOrigin(request);
  if (!originCheck.valid) {
    return jsonError('Origen no permitido.', 403, null);
  }
  const allowedOrigin = originCheck.origin;

  if (!ALLOWED_METHODS.has(request.method)) {
    return jsonError('Método HTTP no permitido.', 405, allowedOrigin, {
      Allow: 'GET, HEAD, OPTIONS',
    });
  }

  if (request.method === 'OPTIONS') {
    const headers = buildBaseHeaders(allowedOrigin);
    headers.set('Access-Control-Max-Age', '86400');
    return new Response(null, { status: 204, headers });
  }

  const { searchParams } = new URL(request.url);
  const targetUrlParam = searchParams.get('url');
  if (!targetUrlParam) {
    return jsonError('Falta el parámetro "url".', 400, allowedOrigin);
  }

  let currentUrl;
  try {
    currentUrl = new URL(targetUrlParam);
  } catch {
    return jsonError('URL inválida.', 400, allowedOrigin);
  }

  const allowedHosts = parseAllowedHosts();
  if (allowedHosts.length === 0) {
    return jsonError('Host no permitido por la política del proxy.', 403, allowedOrigin);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    let currentMethod = request.method;
    let originResponse = null;

    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      const check = validateTargetUrl(currentUrl, allowedHosts);
      if (!check.ok) {
        return jsonError(check.message, check.status, allowedOrigin);
      }

      originResponse = await fetch(currentUrl.href, {
        method: currentMethod,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Accept: request.headers.get('accept') || '*/*',
        },
        redirect: 'manual',
        signal: controller.signal,
      });

      if (REDIRECT_STATUSES.has(originResponse.status)) {
        await originResponse.body?.cancel();

        if (redirects === MAX_REDIRECTS) {
          return jsonError('Demasiadas redirecciones en el servidor remoto.', 502, allowedOrigin);
        }

        const location = originResponse.headers.get('location');
        if (!location) {
          return jsonError('Redirección inválida del servidor remoto.', 502, allowedOrigin);
        }

        try {
          currentUrl = new URL(location, currentUrl.href);
        } catch {
          return jsonError('URL de redirección inválida.', 502, allowedOrigin);
        }

        if (originResponse.status === 303 && currentMethod !== 'HEAD') {
          currentMethod = 'GET';
        }
        continue;
      }

      break;
    }

    clearTimeout(timeoutId);

    const contentType = originResponse.headers.get('content-type');
    if (!isAllowedContentType(contentType)) {
      await originResponse.body?.cancel();
      return jsonError('Tipo de contenido no permitido.', 415, allowedOrigin);
    }

    const contentLengthHeader = originResponse.headers.get('content-length');
    if (contentLengthHeader !== null) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_BYTES) {
        await originResponse.body?.cancel();
        return jsonError('El archivo supera el límite máximo de 300 MB.', 413, allowedOrigin);
      }
    }

    const responseHeaders = buildBaseHeaders(allowedOrigin);
    responseHeaders.set('Content-Security-Policy', "default-src 'none'; sandbox");
    if (contentType) responseHeaders.set('Content-Type', contentType);
    const hasContentEncoding = originResponse.headers.has('content-encoding');
    if (contentLengthHeader && !hasContentEncoding) {
      responseHeaders.set('Content-Length', contentLengthHeader);
    }

    const contentDisposition = originResponse.headers.get('content-disposition');
    if (contentDisposition) responseHeaders.set('Content-Disposition', contentDisposition);

    const responseBody =
      currentMethod === 'HEAD' || !originResponse.body
        ? null
        : createSizeLimitedStream(originResponse.body);

    return new Response(responseBody, {
      status: originResponse.status,
      statusText: originResponse.statusText,
      headers: responseHeaders,
    });
  } catch (err) {
    clearTimeout(timeoutId);
    if (err && err.name === 'AbortError') {
      return jsonError('Tiempo de espera agotado al contactar el servidor remoto.', 504, allowedOrigin);
    }
    return jsonError('Error al contactar el servidor remoto.', 502, allowedOrigin);
  }
}
