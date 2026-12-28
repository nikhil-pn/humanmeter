import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { refusal } from './gate.ts';
import type { Gate } from './gate.ts';

/**
 * The body as it arrived. Self signs its exact bytes, so a parsed body is no use: `JSON.stringify` may not give the
 * same text back.
 */
function rawBody(req: Request & { rawBody?: unknown }): string {
  if (!req.get('transfer-encoding') && !Number(req.get('content-length') ?? 0)) return '';
  for (const raw of [req.rawBody, req.body]) if (typeof raw === 'string' || Buffer.isBuffer(raw)) return raw.toString();
  throw new Error('perHuman needs the raw body. Put this before it: ' +
    'express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } })');
}

/**
 * Put this in front of an x402 seller route: a person's free uses go straight to the route, everything else goes to
 * the x402 middleware. `action` names the counter; it is not taken from the path, because Express serves
 * `/v1/thing`, `/v1/thing/` and `/V1/Thing` as one route and each spelling would get its own allowance.
 */
export function perHuman(gate: Gate, action: string, x402: RequestHandler): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      // Express also answers HEAD on a GET route, and x402 does not price it.
      if (req.method === 'HEAD') return void res.status(405).set('allow', 'GET, POST').json({ error: 'HEAD is not served' });

      const decision = await gate.decide({
        action,
        method: req.method,
        url: req.originalUrl,
        header: (name) => req.get(name),
        body: () => rawBody(req),
      });

      if (decision.kind === 'free') {
        res.setHeader('x-free-left', String(decision.left));
        res.once('finish', () => {
          if (res.statusCode >= 500) decision.giveBack().catch(() => {});
        });
        return next();
      }

      res.setHeader('x-free-terms', gate.terms);
      res.setHeader('x-free-reason', decision.reason);
      if (decision.kind === 'refuse') return void res.status(refusal(decision.reason)).json({ error: decision.reason, terms: gate.terms });
      return await x402(req, res, (err?: unknown) => {
        if (err) return next(err);
        // x402 lets a request through when its route table has no price for it. Say so instead of giving it away.
        if (decision.reason !== 'payment-attached')
          return void res.status(500).json({ error: `no x402 price is set for ${req.method} ${req.path}` });
        next();
      });
    } catch (e) {
      next(e);
    }
  };
}
