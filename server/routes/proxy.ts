import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import path from 'path';
import { config } from '../config.js';

const router = Router();

const proxyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10000,
  message: { error: "Too many proxy requests from this IP" }
});

const ALLOWED_PREFIXES = [
  'https://raw.githubusercontent.com/ArknightsAssets/ArknightsGamedata/master/',
  'https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/',
  'https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData_YoStar/master/',
  'https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData_YoStar/main/',
  'https://raw.githubusercontent.com/neponum/zoot-data/main/',
  'https://raw.githubusercontent.com/fexli/ArknightsResource/main/',
  'https://raw.githubusercontent.com/Aceship/AN-EN-Tags/master/',
  'https://torappu.prts.wiki/',
  'https://prts.wiki/',
  'https://patchwiki.biligame.com/images/arknights/',
  'https://monster-siren.hypergryph.com/',
  'https://web.hycdn.cn/'
];

// Pre-parse allowed prefixes for strict hostname and normalized path matching
const PARSED_ALLOWED_PREFIXES = ALLOWED_PREFIXES.map(p => {
  const u = new URL(p);
  return {
    hostname: u.hostname,
    pathname: path.posix.normalize(u.pathname)
  };
});

router.get('/', proxyLimiter, async (req, res) => {
  const targetUrl = req.query.url as string;
  if (!targetUrl) {
    return res.status(400).json({ error: "Missing url parameter" });
  }

  // Parse and validate the target url
  // Unwrap nested weserv URLs if present
  let unwrappedTarget = targetUrl;
  while (unwrappedTarget.includes('images.weserv.nl/?url=')) {
    const match = unwrappedTarget.match(/images\.weserv\.nl\/\?url=([^&]+)/);
    if (match) {
      try {
        unwrappedTarget = decodeURIComponent(match[1]);
      } catch {
        break;
      }
    } else {
      break;
    }
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(unwrappedTarget);
  } catch {
    return res.status(400).json({ error: "Invalid target URL" });
  }

  // Security: Only allow http and https protocols
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    return res.status(400).json({ error: "Invalid target protocol: Only HTTP/HTTPS allowed" });
  }

  // Security: Block internal/loopback and cloud metadata hostnames
  const lowHostname = parsedUrl.hostname.toLowerCase();
  if (
    lowHostname === 'localhost' ||
    lowHostname === '127.0.0.1' ||
    lowHostname === '::1' ||
    lowHostname === '0.0.0.0' ||
    lowHostname === '169.254.169.254' ||
    lowHostname.startsWith('10.') ||
    lowHostname.startsWith('192.168.') ||
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(lowHostname)
  ) {
    return res.status(403).json({ error: "Forbidden: Access to private or metadata addresses is blocked" });
  }

  // Security: Optional Referer check (browsers do not send Origin header on <audio>/<img> media GET requests)
  const referer = (req.headers.referer || '').toLowerCase();
  const origin = (req.headers.origin || '').toLowerCase();
  const host = (req.headers.host || '').toLowerCase();
  
  // Normalize target pathname
  const normalizedPathname = path.posix.normalize(parsedUrl.pathname);

  // Anti-traversal check
  if (normalizedPathname.includes('..') || parsedUrl.pathname.includes('..') || unwrappedTarget.includes('..')) {
    return res.status(403).json({ error: "Forbidden: Path traversal detected" });
  }

  // SSRF Protection: Restrict parsed hostname and prefix path
  const isAllowedDomain = 
    lowHostname.endsWith('.hycdn.cn') ||
    lowHostname.endsWith('.hypergryph.com') ||
    lowHostname.endsWith('.prts.wiki') ||
    lowHostname.endsWith('.jsdelivr.net') ||
    lowHostname.endsWith('.weserv.nl') ||
    lowHostname === 'hycdn.cn' ||
    lowHostname === 'hypergryph.com' ||
    lowHostname === 'prts.wiki' ||
    lowHostname === 'fastly.jsdelivr.net' ||
    lowHostname === 'cdn.jsdelivr.net' ||
    lowHostname === 'images.weserv.nl' ||
    (lowHostname === 'raw.githubusercontent.com' && PARSED_ALLOWED_PREFIXES.some(prefix => {
      if (lowHostname !== prefix.hostname) return false;
      return normalizedPathname.startsWith(prefix.pathname);
    })) ||
    PARSED_ALLOWED_PREFIXES.some(prefix => {
      if (lowHostname !== prefix.hostname) return false;
      return normalizedPathname.startsWith(prefix.pathname);
    });

  if (!isAllowedDomain) {
    return res.status(403).json({ error: "Forbidden: Target URL is not in the allowed resource list" });
  }

  // Construct safe request URL
  const safeUrl = parsedUrl.toString();

  // CDN отдаёт 200 с HTML-заглушкой, когда срабатывает антибот: для картинки
  // или mp3 это заведомо не тот ответ, и его нужно перезапросить.
  const looksLikeHtml = (response: Response): boolean => {
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    return contentType.includes('text/html');
  };

  const withCacheBuster = (rawUrl: string, attempt: number): string => {
    const separator = rawUrl.includes('?') ? '&' : '?';
    return `${rawUrl}${separator}_cb=${Date.now()}-${attempt}`;
  };

  // Helper for robust fetching with retries and timeout
  async function fetchWithRetry(
    url: string,
    fetchOptions: any,
    retries = 2,
    timeoutMs = 8000,
    delay = 300,
    expectBinary = false
  ): Promise<Response> {
    let lastError: any;
    for (let i = 0; i < retries; i++) {
      let timeoutId: NodeJS.Timeout | null = null;
      const attemptUrl = i === 0 ? url : withCacheBuster(url, i);
      try {
        const controller = new AbortController();
        timeoutId = setTimeout(() => {
          controller.abort();
        }, timeoutMs);

        const response = await fetch(attemptUrl, {
          ...fetchOptions,
          signal: controller.signal
        });

        if (timeoutId) clearTimeout(timeoutId);

        // Антибот-заглушка вместо файла — повторяем запрос с другим URL.
        if (expectBinary && response.status === 200 && looksLikeHtml(response)) {
          throw new Error('Upstream returned an HTML challenge instead of the file');
        }

        // If ok, 206 Partial Content, or 404 (file doesn't exist, no need to retry), return the response
        if (response.ok || response.status === 404 || response.status === 206) {
          return response;
        }

        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      } catch (err: any) {
        if (timeoutId) clearTimeout(timeoutId);
        lastError = err;
        if (i < retries - 1) {
          await new Promise(resolve => setTimeout(resolve, delay));
          delay *= 2; // Exponential backoff
        }
      }
    }
    throw lastError;
  }

  try {
    const headers: Record<string, string> = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      "Accept": "*/*",
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    };

    if (req.headers.range) {
      headers["Range"] = req.headers.range as string;
    }

    if (safeUrl.includes("prts.wiki")) {
      headers["Referer"] = "https://prts.wiki/";
    }

    const isImage = safeUrl.endsWith('.png') || safeUrl.endsWith('.jpg') || safeUrl.endsWith('.jpeg') || safeUrl.endsWith('.webp') || safeUrl.includes('/background/') || safeUrl.includes('/images/') || safeUrl.includes('/characters/');
    const isAudio = /\.(mp3|wav|ogg|m4a|flac|aac)(\?.*)?$/i.test(safeUrl) || safeUrl.includes('/assets/audio/');
    // Для этих адресов HTML в ответе — всегда заглушка, а не контент.
    const expectsBinary = isImage || isAudio;
    const isGithubRaw = safeUrl.includes('raw.githubusercontent.com');
    const isTorappu = safeUrl.includes('torappu.prts.wiki');

    const convertToJsDelivr = (rawUrl: string): string | null => {
      const match = rawUrl.match(/^https:\/\/raw\.githubusercontent\.com\/([^\/]+)\/([^\/]+)\/([^\/]+)\/(.+)$/);
      if (match) {
        const [, user, repo, branch, pathStr] = match;
        return `https://fastly.jsdelivr.net/gh/${user}/${repo}@${branch}/${pathStr}`;
      }
      return null;
    };

    let response: Response;
    try {
      if (isGithubRaw) {
        const fastUrl = convertToJsDelivr(safeUrl);
        if (fastUrl) {
          try {
            response = await fetchWithRetry(fastUrl, { method: req.method, headers }, 2, 8000, 200);
          } catch {
            response = await fetchWithRetry(safeUrl, { method: req.method, headers }, 2, 8000);
          }
        } else {
          response = await fetchWithRetry(safeUrl, { method: req.method, headers }, 2, 8000);
        }
      } else {
        // Для картинок/аудио не тратим время на повторы: если пришла заглушка,
        // сразу уходим в зеркало (для изображений это weserv).
        response = await fetchWithRetry(
          safeUrl,
          { method: req.method, headers },
          expectsBinary ? 1 : 3,
          expectsBinary ? 7000 : 10000,
          300,
          expectsBinary
        );
        
        // Torappu PRTS audio and asset fallback resolution
        if (response.status === 404 && isTorappu) {
          const alternativeUrls: string[] = [];

          // 1. Lowercase target
          if (safeUrl !== safeUrl.toLowerCase()) {
            alternativeUrls.push(safeUrl.toLowerCase());
          }

          // 2. Extension swap: .mp3 <-> .wav
          if (safeUrl.endsWith('.mp3')) {
            alternativeUrls.push(safeUrl.replace(/\.mp3$/, '.wav'));
            alternativeUrls.push(safeUrl.toLowerCase().replace(/\.mp3$/, '.wav'));
          } else if (safeUrl.endsWith('.wav')) {
            alternativeUrls.push(safeUrl.replace(/\.wav$/, '.mp3'));
            alternativeUrls.push(safeUrl.toLowerCase().replace(/\.wav$/, '.mp3'));
          }

          // 3. Folder swap for JP/CN voice: voice <-> voice_cn
          if (safeUrl.includes('/assets/audio/voice/')) {
            alternativeUrls.push(safeUrl.replace('/assets/audio/voice/', '/assets/audio/voice_cn/'));
            alternativeUrls.push(safeUrl.toLowerCase().replace('/assets/audio/voice/', '/assets/audio/voice_cn/'));
            alternativeUrls.push(safeUrl.replace('/assets/audio/voice/', '/assets/audio/voice_cn/').replace(/\.mp3$/, '.wav'));
            alternativeUrls.push(safeUrl.replace('/assets/audio/voice/', '/assets/audio/voice_cn/').replace(/\.wav$/, '.mp3'));
          } else if (safeUrl.includes('/assets/audio/voice_cn/')) {
            alternativeUrls.push(safeUrl.replace('/assets/audio/voice_cn/', '/assets/audio/voice/'));
            alternativeUrls.push(safeUrl.toLowerCase().replace('/assets/audio/voice_cn/', '/assets/audio/voice/'));
            alternativeUrls.push(safeUrl.replace('/assets/audio/voice_cn/', '/assets/audio/voice/').replace(/\.mp3$/, '.wav'));
            alternativeUrls.push(safeUrl.replace('/assets/audio/voice_cn/', '/assets/audio/voice/').replace(/\.wav$/, '.mp3'));
          }

          for (const altUrl of alternativeUrls) {
            try {
              const altRes = await fetchWithRetry(altUrl, { method: req.method, headers }, 2, 6000, 150);
              if (altRes.ok) {
                response = altRes;
                break;
              }
            } catch {
              // try next
            }
          }
        }
      }
    } catch (fetchErr: any) {
      if (isTorappu && safeUrl !== safeUrl.toLowerCase()) {
        try {
          response = await fetchWithRetry(safeUrl.toLowerCase(), { method: req.method, headers }, 2, 8000, 200);
          if (response.ok) {
            // Handled
          } else {
            throw new Error("Lowercase attempt failed");
          }
        } catch {
          if (isImage || isTorappu) {
            const fallbackUrl = `https://images.weserv.nl/?url=${encodeURIComponent(safeUrl.toLowerCase())}`;
            try {
              response = await fetchWithRetry(fallbackUrl, {
                method: req.method,
                headers: {
                  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
                }
              }, 1, 6000);
            } catch {
              return res.status(404).json({ error: "Asset not found" });
            }
          } else {
            return res.status(404).json({ error: "Resource not found" });
          }
        }
      } else if (isImage || isTorappu) {
        const fallbackUrl = `https://images.weserv.nl/?url=${encodeURIComponent(safeUrl)}`;
        try {
          response = await fetchWithRetry(fallbackUrl, {
            method: req.method,
            headers: {
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
            }
          }, 1, 6000);
        } catch {
          return res.status(404).json({ error: "Asset not found" });
        }
      } else {
        return res.status(404).json({ error: "Resource not found" });
      }
    }
    
    // Forward crucial headers for audio/media streaming
    const forwardHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges'];
    // `fetch` transparently decodes compressed upstream bodies, so the upstream
    // `content-length` (the size of the compressed payload) no longer matches the
    // bytes that are streamed to the client. Forwarding it truncates the response
    // (a Brotli-encoded character.json used to arrive cut in half and failed to
    // parse), so the length is dropped for encoded bodies and the response is
    // chunked instead.
    const upstreamEncoding = response.headers.get('content-encoding');
    forwardHeaders.forEach(h => {
      if (h === 'content-length' && upstreamEncoding) return;
      const val = response.headers.get(h);
      if (val) {
        res.setHeader(h, val);
      }
    });

    const filename = req.query.filename as string;
    if (filename) {
      res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    }
    
    if (response.ok) {
      // Optimize for Vercel Edge Caching:
      if (safeUrl.endsWith('.json') || safeUrl.includes('/assets/avg/character.json')) {
        // For frequently updated or configuration JSON files, cache for a shorter period on browser (1 hr),
        // moderate on CDN (1 day), and allow generous stale-while-revalidate (1 week) for background updates.
        res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800");
      } else {
        // Immutable static assets (images, audio, etc.) can be heavily cached
        res.setHeader("Cache-Control", "public, max-age=31536000, s-maxage=31536000, stale-while-revalidate=31536000, immutable");
      }
    }

    res.status(response.status);
    
    if (req.method !== 'HEAD' && response.body) {
      // @ts-ignore
      const { Readable } = await import('stream');
      const stream = Readable.fromWeb(response.body as any);

      stream.on('error', (err: any) => {
        if (!res.headersSent) {
          res.status(500).end();
        } else {
          res.destroy();
        }
      });

      req.on('close', () => {
        try {
          stream.destroy();
        } catch {
          // ignore stream destroy error on client disconnect
        }
      });

      stream.pipe(res);
    } else {
      res.end();
    }
  } catch (error: any) {
    console.error(`Proxy error for ${targetUrl}:`, error.message);
    res.status(500).json({ error: "Internal server error during proxying", message: error.message });
  }
});

export default router;
