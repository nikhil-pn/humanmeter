import { connect } from 'node:net';
import type { RedisEval } from '../src/stores/redis.ts';

/** Just enough of the Redis protocol to run a script, so the tests need no client library. */
export async function redisEval(url: string): Promise<{ run: RedisEval; close: () => void }> {
  const { hostname, port } = new URL(url);
  const socket = connect(Number(port || 6379), hostname);
  await new Promise<void>((ok, fail) => { socket.once('connect', ok); socket.once('error', fail); });
  const waiting: { resolve: (n: number) => void; reject: (e: Error) => void }[] = [];
  let text = '';
  socket.on('data', (chunk) => {
    text += chunk;
    for (let end; (end = text.indexOf('\r\n')) >= 0; text = text.slice(end + 2)) {
      const line = text.slice(0, end);
      const next = waiting.shift()!;
      if (line[0] === ':') next.resolve(Number(line.slice(1)));
      else next.reject(new Error(line));
    }
  });
  const run: RedisEval = (script, keys, args) => new Promise((resolve, reject) => {
    waiting.push({ resolve, reject });
    const words = ['EVAL', script, String(keys.length), ...keys, ...args];
    const parts = words.map((w) => '$' + Buffer.byteLength(w) + '\r\n' + w + '\r\n');
    socket.write('*' + words.length + '\r\n' + parts.join(''));
  });
  return { run, close: () => socket.destroy() };
}
