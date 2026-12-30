/**
 * DarsVoice v2.5 — Same-Origin Cloudflare Pages Function API Proxy.
 *
 * Routes `/api/*` on `darsvoice.pages.dev` (and `darsvoice-staging.pages.dev`)
 * directly to the bound Cloudflare Worker via Service Binding (`env.API_WORKER`).
 *
 * Security & correctness invariants:
 *   - Eliminates cross-origin Fetch requests so session cookies stay host-only,
 *     `HttpOnly; Secure; SameSite=Lax; Path=/` (no `Domain=`, no `SameSite=None`).
 *   - Hides the underlying `*.workers.dev` origin from browser-facing API calls.
 *   - Preserves all HTTP methods, paths, query strings, bodies, request Cookie,
 *     Origin, CSRF, idempotency, BYOK, and CF-Connecting-IP headers.
 *   - Uses `redirect: 'manual'` so OAuth 302 redirects pass through unmodified.
 *   - Explicitly preserves MULTIPLE `Set-Cookie` headers via `getSetCookie()`.
 */

export async function onRequest(context) {
  const { request, env } = context;

  if (!env || !env.API_WORKER || typeof env.API_WORKER.fetch !== 'function') {
    return new Response(
      JSON.stringify({
        code: 'SERVICE_BINDING_MISSING',
        error: 'Pages API_WORKER service binding is not configured.',
      }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      }
    );
  }

  const incomingUrl = new URL(request.url);
  const forwardHeaders = new Headers(request.headers);
  // Strip hop-by-hop host override and mark request as arriving through Pages binding.
  forwardHeaders.delete('host');
  forwardHeaders.set('x-darsvoice-proxy', 'pages-service-binding');
  if (!forwardHeaders.get('x-forwarded-host')) {
    forwardHeaders.set('x-forwarded-host', incomingUrl.host);
  }
  if (!forwardHeaders.get('x-forwarded-proto')) {
    forwardHeaders.set('x-forwarded-proto', incomingUrl.protocol.replace(':', ''));
  }

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  const upstreamReq = new Request(incomingUrl.toString(), {
    method: request.method,
    headers: forwardHeaders,
    body: hasBody ? request.body : undefined,
    redirect: 'manual',
    ...(hasBody ? { duplex: 'half' } : {}),
  });

  const upstreamRes = await env.API_WORKER.fetch(upstreamReq);
  const outHeaders = new Headers();

  // Copy all non-Set-Cookie headers first.
  upstreamRes.headers.forEach((value, key) => {
    const low = key.toLowerCase();
    if (low === 'set-cookie') return;
    // Never leak an underlying *.workers.dev origin in CORS/Link headers.
    if (low === 'access-control-allow-origin' && value.includes('.workers.dev')) return;
    outHeaders.append(key, value);
  });

  // Explicitly preserve multiple Set-Cookie headers intact.
  const setCookies = typeof upstreamRes.headers.getSetCookie === 'function'
    ? upstreamRes.headers.getSetCookie()
    : [];
  if (setCookies.length > 0) {
    for (const cookie of setCookies) {
      outHeaders.append('Set-Cookie', cookie);
    }
  } else {
    const singleCookie = upstreamRes.headers.get('set-cookie');
    if (singleCookie) {
      outHeaders.append('Set-Cookie', singleCookie);
    }
  }

  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: outHeaders,
  });
}
