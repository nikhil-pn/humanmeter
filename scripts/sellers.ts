// Who sells over x402 on Celo, and does any of them mention Self Agent ID? No keys needed, pays nothing.
//
//   node scripts/sellers.ts
//
// Reads Celo's public x402 feed, then opens each host's front page and one of its paid addresses.
const FEED = 'https://api.x402.celo.org/discovery/resources';
const MENTIONS_SELF = /self[\s_-]?agent|self\.xyz|selfxyz|self-verified|self[\s_-]?protocol/i;

interface Item { resource: string; description?: string; accepts: { network: string; payTo: string }[] }

const items: Item[] = [];
for (let offset = 0; ; offset += 100) {
  const page = (await (await fetch(`${FEED}?limit=100&offset=${offset}`)).json()) as { items: Item[] };
  items.push(...page.items);
  if (page.items.length < 100) break;
}

async function open(url: string): Promise<{ status: number | string; text: string }> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    return { status: res.status, text: [...res.headers].flat().join(' ') + atobSafe(res.headers.get('payment-required')) + (await res.text()) };
  } catch {
    return { status: 'no answer', text: '' };
  }
}
function atobSafe(v: string | null): string {
  try { return v ? atob(v) : ''; } catch { return ''; }
}

const hosts = Map.groupBy(items, (i) => new URL(i.resource).host);
const wallets = new Set(items.flatMap((i) => i.accepts.map((a) => a.payTo.toLowerCase())));
console.log(`${new Date().toISOString().slice(0, 16)}Z: ${items.length} paid addresses, ${hosts.size} hosts, ${wallets.size} payout wallets\n`);
console.log('| Host | Paid addresses | Front page | Paid address | Mentions Self |\n|---|---|---|---|---|');
for (const [host, list] of hosts) {
  const [front, paid] = await Promise.all([open(new URL('/', list[0]!.resource).href), open(list[0]!.resource)]);
  const said = MENTIONS_SELF.test(front.text + paid.text + list.map((i) => i.description).join(' '));
  console.log(`| ${host} | ${list.length} | ${front.status} | ${paid.status} | ${said ? 'yes' : 'no'} |`);
}
