// The page has no server: it reads Celo from the visitor's browser, with the same census code as the repo.
import { BaseError, ContractFunctionRevertedError, createPublicClient, http, isAddress, parseAbi, stringToHex, toFunctionSelector } from 'viem';
import { celo } from 'viem/chains';
import { census } from '../scripts/census.ts';

const METER = '0x9a9148d05c35A49d467C17638b4FA3aeeC217CCf';
const GUESTBOOK = '0xBFD5Cb68894381f453E90c7215ffbfbbcE2ab1c7';
const abi = parseAbi([
  'function left(address app, address agent, bytes32 action, uint32 limit, uint40 period) view returns (uint32)',
  'function personOf(address agent) view returns (uint256)',
  'error NotHumanBacked()',
  'error StaleProof()',
  'error NotFromSelf()',
]);
const client = createPublicClient({ chain: celo, transport: http('https://forno.celo.org') });
const $ = <T extends Element>(q: string) => document.querySelector<T>(q)!;

// ---- the simulation
const FREE = 3;
const TICKS = 27;
const used = [0, 0, 0];
const dial = $<SVGElement>('#dial');
dial.innerHTML = Array.from({ length: TICKS }, (_, i) => {
  const a = ((i / TICKS) * 360 - 90) * (Math.PI / 180);
  const at = (r: number) => `${(120 + r * Math.cos(a)).toFixed(1)}`;
  const up = (r: number) => `${(120 + r * Math.sin(a)).toFixed(1)}`;
  return `<line x1="${at(92)}" y1="${up(92)}" x2="${at(112)}" y2="${up(112)}"/>`;
}).join('');
const perPerson = () => $<HTMLInputElement>('input[name=mode]:checked').value === 'person';
const total = () => used.reduce((a, b) => a + b, 0);
function draw(note: string) {
  const most = perPerson() ? FREE : FREE * used.length;
  dial.querySelectorAll('line').forEach((l, i) => l.classList.toggle('on', i < (total() / most) * TICKS));
  $('#given').textContent = String(total());
  $('#given-label').textContent = total() === 1 ? 'free answer given' : 'free answers given';
  $('#sim-note').textContent = note;
}
document.querySelectorAll<HTMLInputElement>('input[name=mode]').forEach((r) =>
  r.addEventListener('change', () => {
    used.fill(0);
    draw(perPerson() ? 'The three agents share three free uses.' : 'Each agent gets three free uses, so this person can take nine.');
  }));
document.querySelectorAll<HTMLButtonElement>('[data-agent]').forEach((b) =>
  b.addEventListener('click', () => {
    const i = Number(b.dataset.agent);
    const name = `Agent ${'ABC'[i]}`;
    const spent = perPerson() ? total() : used[i]!;
    if (spent >= FREE)
      return draw(perPerson() ? `${name} has to pay: this person has used all three.` : `${name} has to pay, but another agent may still be free.`);
    used[i]! += 1;
    draw(`${name} got a free answer. ${FREE - spent - 1} left for ${perPerson() ? 'this person' : name}.`);
  }));
draw($('#sim-note').textContent!);

// ---- the census
const recount = $<HTMLButtonElement>('#recount');
recount.addEventListener('click', async () => {
  recount.disabled = true;
  recount.textContent = 'Counting…';
  try {
    const c = await census();
    $('#n-agents').textContent = String(c.agents);
    $('#n-people').textContent = String(c.people);
    $('#n-refused').textContent = String(c.refusedByOneAgentLimit);
    $('#count-when').textContent = `Counted just now by your browser, at block ${c.block}.`;
    recount.textContent = 'Count again';
  } catch {
    recount.textContent = "Couldn't reach Celo. Try again";
  }
  recount.disabled = false;
});

// ---- the proof: receipts stay for ever; the reason needs a node that still has the state of that block
const ACCEPTED = '0xb81ed4cfcd02bebfc81d100837abb8032848e26576ee2ffbbd62afca68c790e2';
const REFUSED = '0xc9b1d3410bf218a87c65007c1db15b4be7fbfd51c0441b9cb3623567e82dacc1';
const replay = $<HTMLButtonElement>('#replay');
replay.addEventListener('click', async () => {
  replay.disabled = true;
  const out = $('#replay-out');
  out.textContent = 'Reading…';
  try {
    const [yes, no, tx] = await Promise.all([
      client.getTransactionReceipt({ hash: ACCEPTED }), client.getTransactionReceipt({ hash: REFUSED }), client.getTransaction({ hash: REFUSED })]);
    const reason = await client
      .call({ account: tx.from, to: tx.to!, data: tx.input, blockNumber: tx.blockNumber! })
      .then(() => '', (e) => {
        const raw = e instanceof BaseError ? (e.walk((x) => typeof (x as { data?: unknown }).data === 'string') as { data?: string } | null)?.data : '';
        return raw?.startsWith(toFunctionSelector('LimitReached(uint256)')) ? ' (LimitReached)' : '';
      });
    out.textContent = `Agent 211: ${yes.status}, block ${yes.blockNumber}. Agent 212: ${no.status}${reason}, block ${no.blockNumber}.`;
  } catch {
    out.textContent = "Couldn't reach Celo. Try again in a moment.";
  }
  replay.disabled = false;
});

// ---- check an agent
const why: Record<string, string> = {
  NotHumanBacked: "No: this address isn't a Self agent with a person behind it, so HumanMeter refuses it.",
  StaleProof: "No: this agent's proof has expired. Its owner has to verify again.",
  NotFromSelf: "No: this agent's proof wasn't issued by Self.",
};
let before: { agent: string; person: bigint } | undefined;
async function check(agent: `0x${string}`) {
  const item = document.createElement('li');
  const line = (text: string, cls = '') => {
    const p = document.createElement('p');
    p.textContent = text;
    p.className = cls;
    item.append(p);
  };
  try {
    const person = await client.readContract({ address: METER, abi, functionName: 'personOf', args: [agent] });
    const left = await client.readContract({
      address: METER, abi, functionName: 'left',
      args: [GUESTBOOK, agent, stringToHex('guestbook', { size: 32 }), 1, 86400],
    });
    line(left > 0 ? 'Yes, it may sign today.' : 'No: the person behind this agent has already signed today.', left > 0 ? '' : 'bad');
    if (before && before.agent !== agent)
      line(before.person === person ? `Same person as the agent you checked before${left > 0 ? ', so they share this one note: once either signs, the other is refused' : ''}.` : 'A different person from the agent you checked before.');
    before = { agent, person };
  } catch (e) {
    const revert = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : undefined;
    const name = revert instanceof ContractFunctionRevertedError ? revert.data?.errorName : undefined;
    line((name && why[name]) ?? "Couldn't read Celo just now. Try again in a moment.", 'bad');
  }
  line(agent, 'who');
  $('#results').prepend(item);
}
const form = $<HTMLFormElement>('#check-form');
const input = $<HTMLInputElement>('#address');
const submit = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
input.addEventListener('input', () => input.setCustomValidity(''));
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const value = input.value.trim();
  if (!isAddress(value, { strict: false })) {
    input.setCustomValidity('Enter an address: 0x followed by 40 letters and digits.');
    return void input.reportValidity();
  }
  submit.disabled = true;
  submit.textContent = 'Checking…';
  await check(value.toLowerCase() as `0x${string}`); // any casing: a wrong checksum is not a wrong agent
  submit.disabled = false;
  submit.textContent = 'Check';
});
document.querySelectorAll<HTMLButtonElement>('[data-try]').forEach((b) =>
  b.addEventListener('click', () => { input.value = b.dataset.try!; form.requestSubmit(); }));
