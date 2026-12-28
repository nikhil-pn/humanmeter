import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Gate } from './gate.ts';

/**
 * Put this in front of an x402 seller route: a person's free uses go straight to the route, everything else goes to
 * the x402 middleware. `action` names the counter; it is not taken from the path, because Express serves
 * `/v1/thing`, `/v1/thing/` and `/V1/Thing` as one route and each spelling would get its own allowance.
 */
export function perHuman(gate: Gate, action: string, x402: RequestHandler): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      // Express also answers HEAD on a GET route, and x402 does not price it.
      if (req.method !== 'GET') return void res.status(405).set('allow', 'GET').json({ error: 'GET only' });

      const decision = await gate.decide({
        action,
        method: req.method,
        url: req.originalUrl,
        header: (name) => req.get(name),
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
