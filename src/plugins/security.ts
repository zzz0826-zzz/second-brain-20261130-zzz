import fp from 'fastify-plugin';
import type { Config } from '../config';

export const securityPlugin = fp<{ config: Config }>(async (app, opts) => {
  if (!opts.config.FORCE_HTTPS) return;
  app.addHook('onRequest', async (req, reply) => {
    const forwarded = req.headers['x-forwarded-proto'];
    const proto = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    if (req.protocol === 'https' || proto === 'https') return;
    const host = req.headers.host ?? 'localhost';
    await reply.redirect(`https://${host}${req.url}`, 301);
  });
}, { name: 'wb-security' });
