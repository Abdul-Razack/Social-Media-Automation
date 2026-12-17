import type { FastifyRequest } from "fastify";

/** Removes query strings and reset tokens, which would work for anyone reading the logs. */
export function safeUrl(url: string) {
  const path = url.split("?", 1)[0]!;
  return path.replace(/(\/reset-password\/)[^/]+/, "$1[hidden]");
}

/** Logs the method, address and status. Never bodies, cookies or tokens. */
export const loggerOptions = {
  level: "info",
  serializers: {
    req: (request: FastifyRequest) => ({
      method: request.method,
      url: safeUrl(request.url),
      remoteAddress: request.ip,
    }),
  },
};
