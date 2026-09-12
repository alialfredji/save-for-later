import http from 'node:http';

const listenPort = Number(process.env.WEB_PROXY_PORT || 8188);
const expoPort = Number(process.env.EXPO_WEB_PORT || 8189);
const apiPort = Number(process.env.API_PORT || 3188);
const apiToken = process.env.API_TOKEN;

if (!apiToken) throw new Error('API_TOKEN is required');

http
  .createServer((request, response) => {
    if (
      ![`127.0.0.1:${listenPort}`, `localhost:${listenPort}`].includes(
        request.headers.host,
      )
    ) {
      response.writeHead(403).end();
      return;
    }

    const isApiRequest = request.url?.startsWith('/v1/');
    const upstreamPort = isApiRequest ? apiPort : expoPort;
    const upstreamHost = isApiRequest ? '127.0.0.1' : 'localhost';
    const headers = {
      ...request.headers,
      host: `${upstreamHost}:${upstreamPort}`,
      ...(isApiRequest ? { authorization: `Bearer ${apiToken}` } : {}),
    };
    const upstream = http.request(
      {
        hostname: upstreamHost,
        port: upstreamPort,
        path: request.url,
        method: request.method,
        headers,
      },
      (result) => {
        response.writeHead(result.statusCode || 502, result.headers);
        result.pipe(response);
      },
    );
    upstream.on('error', () => response.writeHead(502).end());
    request.pipe(upstream);
  })
  .listen(listenPort, '127.0.0.1', () => {
    process.stdout.write(`Local web proxy ready on port ${listenPort}\n`);
  });
