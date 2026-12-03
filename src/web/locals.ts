// @fastify/view creates `reply.locals` at runtime (merged into every view's data)
// but does not declare it in its types.
declare module 'fastify' {
  interface FastifyReply {
    locals: Record<string, unknown>;
  }
}

export {};
