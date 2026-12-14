import { createReadStream } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { request as createProxyRequest, createServer } from "node:http";
import { request as createSecureProxyRequest } from "node:https";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const applicationRoot = dirname(fileURLToPath(import.meta.url));
const root = resolve(applicationRoot, "dist");
const canonicalRoot = await realpath(root);
const spaEntry = await realpath(resolve(root, "index.html"));
if (
  spaEntry !== canonicalRoot &&
  !spaEntry.startsWith(`${canonicalRoot}${sep}`)
) {
  throw new Error("The SPA entry point must remain inside the static root.");
}
// The platform injects PORT for each published container. Keep the exposed
// container port as a fallback for direct local container runs.
const configuredPort = process.env.PORT?.trim() || "10000";
const port = Number(configuredPort);
const persistedBackendTarget = await readFile(
  resolve(applicationRoot, "backend-proxy-target"),
  "utf8",
).catch(() => "");
const backendProxyTarget =
  process.env.BACKEND_PROXY_TARGET?.trim() || persistedBackendTarget.trim();
const backendUrl = backendProxyTarget ? new URL(backendProxyTarget) : null;

if (backendUrl && !["http:", "https:"].includes(backendUrl.protocol)) {
  throw new Error("BACKEND_PROXY_TARGET must use HTTP or HTTPS.");
}

if (!configuredPort || !Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const securityHeaders = {
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
};

const sendText = (response, status, body) => {
  response.writeHead(status, {
    ...securityHeaders,
    "Content-Length": Buffer.byteLength(body),
    "Content-Type": "text/plain; charset=utf-8",
  });
  response.end(body);
};

const isApiPath = (pathname) =>
  pathname === "/api" || pathname.startsWith("/api/");

const proxyApiRequest = (request, response, requestUrl) => {
  if (!backendUrl) {
    sendText(response, 503, "Backend application is unavailable.\n");
    request.resume();
    return;
  }

  // Some production ingress layers remove the public /api prefix before the
  // request reaches this container. Normalize both forms for Express while
  // preserving the original method, query string, headers, and body.
  const backendPath = isApiPath(requestUrl.pathname)
    ? requestUrl.pathname
    : `/api${requestUrl.pathname}`;
  const target = new URL(backendPath + requestUrl.search, backendUrl);
  const sendProxyRequest =
    backendUrl.protocol === "https:"
      ? createSecureProxyRequest
      : createProxyRequest;
  const proxyRequest = sendProxyRequest(
    target,
    {
      headers: {
        ...request.headers,
        host: backendUrl.host,
      },
      method: request.method,
    },
    (proxyResponse) => {
      response.writeHead(
        proxyResponse.statusCode ?? 502,
        proxyResponse.headers,
      );
      proxyResponse.pipe(response);
    },
  );

  proxyRequest.on("error", () => {
    if (!response.headersSent) {
      sendText(response, 502, "Backend application request failed.\n");
      return;
    }
    response.destroy();
  });
  request.pipe(proxyRequest);
};

const resolveFile = async (pathname) => {
  const decodedPath = decodeURIComponent(pathname);
  const candidate = resolve(root, `.${decodedPath}`);
  if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) return null;

  try {
    const canonicalCandidate = await realpath(candidate);
    if (
      canonicalCandidate !== canonicalRoot &&
      !canonicalCandidate.startsWith(`${canonicalRoot}${sep}`)
    ) {
      return null;
    }
    const details = await stat(canonicalCandidate);
    if (details.isFile()) return canonicalCandidate;
  } catch {
    // Client-side routes intentionally fall through to the SPA document.
  }

  return spaEntry;
};

const server = createServer(async (request, response) => {
  if (!request.url) {
    sendText(response, 400, "Invalid path.\n");
    return;
  }

  const requestUrl = new URL(request.url, "http://localhost");
  const method = request.method ?? "";
  // The platform probes /api/health for application readiness. The frontend
  // has no required backend proxy target in production, so answer this probe
  // locally instead of treating it as an unavailable API request.
  if (
    requestUrl.pathname === "/api/health" &&
    ["GET", "HEAD"].includes(method)
  ) {
    sendText(response, 200, "ok\n");
    return;
  }
  // Handle API paths first. Also proxy every non-read request as a safeguard
  // for ingress layers that strip /api before forwarding to this container.
  if (isApiPath(requestUrl.pathname) || !["GET", "HEAD"].includes(method)) {
    proxyApiRequest(request, response, requestUrl);
    return;
  }
  if (requestUrl.pathname === "/health") {
    sendText(response, 200, "ok\n");
    return;
  }

  try {
    const file = await resolveFile(requestUrl.pathname);
    if (!file) {
      sendText(response, 400, "Invalid path.\n");
      return;
    }

    const details = await stat(file);
    response.writeHead(200, {
      ...securityHeaders,
      "Cache-Control": file.endsWith("index.html")
        ? "no-cache"
        : "public, max-age=31536000, immutable",
      "Content-Length": details.size,
      "Content-Type":
        contentTypes[extname(file).toLowerCase()] ?? "application/octet-stream",
    });

    if (method === "HEAD") {
      response.end();
      return;
    }

    createReadStream(file).pipe(response);
  } catch {
    sendText(response, 500, "Static asset could not be served.\n");
  }
});

server.listen(port, "0.0.0.0");
