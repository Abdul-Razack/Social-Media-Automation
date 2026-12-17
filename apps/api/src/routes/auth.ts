import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance } from "fastify";
import type { Auth } from "../auth.ts";

/** Passes /api/auth/* to Better Auth: signup, login, logout and password reset. */
export function authRoutes(app: FastifyInstance, options: { auth: Auth; appUrl: string }) {
  app.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    async handler(request, reply) {
      const headers = fromNodeHeaders(request.headers);
      // Use the address Fastify worked out, not one the visitor could make up.
      headers.set("x-forwarded-for", request.ip);
      headers.delete("content-length");

      const response = await options.auth.handler(
        new Request(new URL(request.url, options.appUrl), {
          method: request.method,
          headers,
          body: request.body ? JSON.stringify(request.body) : undefined,
        }),
      );

      reply.status(response.status);
      response.headers.forEach((value, key) => {
        if (key !== "set-cookie") reply.header(key, value);
      });
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) reply.header("set-cookie", cookies);
      return reply.send(response.body ? await response.text() : null);
    },
  });
}
