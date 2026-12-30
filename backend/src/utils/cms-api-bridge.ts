import type { FastifyReply, FastifyRequest, RouteOptions } from "fastify";

const targets = new Set([
  "GET /api/admin/posts", "GET /api/admin/posts/:id", "POST /api/admin/posts",
  "PUT /api/admin/posts/:id", "DELETE /api/admin/posts/:id",
  "GET /api/categories", "GET /api/tags",
  "POST /api/admin/categories", "PUT /api/admin/categories/:id",
  "POST /api/admin/tags", "PUT /api/admin/tags/:id"
]);

export function makeCmsApiBridge() {
  const operations = new Map<string, RouteOptions["handler"]>();
  return {
    capture(options: RouteOptions) {
      const methods = Array.isArray(options.method) ? options.method : [options.method];
      for (const method of methods) {
        const name = method + " " + options.url;
        if (targets.has(name)) operations.set(name, options.handler);
      }
    },
    async run(name: string, req: FastifyRequest, reply: FastifyReply) {
      const handler = operations.get(name);
      if (!handler) throw new Error("CMS operation is not registered");
      return handler.call(reply.server, req, reply);
    }
  };
}

export type CmsApiBridge = ReturnType<typeof makeCmsApiBridge>;

export const cmsApiPostContext = new WeakMap<FastifyRequest, {
  tagIds?: number[];
  expectedRevision?: string;
  clearPublication?: boolean;
  normalizeContent?: boolean;
}>();
