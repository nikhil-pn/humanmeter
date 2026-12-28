// The proof on mainnet: two agents of one person sign the guestbook on one UTC day. The second is refused by the chain.
//
//   GUESTBOOK=0x... node script/demo.mjs                 dry run: asks the contract what would happen
//   GUESTBOOK=0x... FIRST=/path/a.env FIRST_NAME=... SECOND=/path/b.env SECOND_NAME=... node script/demo.mjs --yes
import { YES, artifact, checkChain, feeCurrency, pub, run, wallet } from './common.mjs';

const FIRST_AGENT = '0x33A80697Ac038279ca8d70F4c2Cef82672683b9F'; // Self agent 211
const SECOND_AGENT = '0x964F176C16f484C4D035b3958a20F5F648897334'; // Self agent 212, same person

run(async () => {
  await checkChain();
  const address = process.env.GUESTBOOK;
  if (!address) throw new Error('set GUESTBOOK to the contract address');
  const { abi } = artifact('Guestbook');
  const meter = await pub.readContract({ address, abi, functionName: 'meter' });
  const action = `0x${Buffer.from('guestbook').toString('hex').padEnd(64, '0')}`;
  for (const agent of [FIRST_AGENT, SECOND_AGENT]) {
    const left = await pub.readContract({ address: meter, abi: artifact('HumanMeter').abi, functionName: 'left',
      args: [address, agent, action, 1, 86400] });
    console.log(`  ${agent}: ${left} left today`);
  }
  if (!YES) return console.log('\nDry run. Add --yes to send both transactions.');

  // A fixed gas limit skips the estimate, so the refused transaction is really mined and stays on the chain as proof.
  const sign = async (w, note) => {
    const hash = await w.writeContract({ address, abi, functionName: 'sign', args: [note], gas: 300_000n, feeCurrency });
    const { status, gasUsed, blockNumber } = await pub.waitForTransactionReceipt({ hash });
    console.log(`  "${note}": ${status}, gas ${gasUsed}, block ${blockNumber}\n    https://celoscan.io/tx/${hash}`);
    return status;
  };
  const first = await wallet(process.env.FIRST, process.env.FIRST_NAME);
  const second = await wallet(process.env.SECOND, process.env.SECOND_NAME);
  if ((await sign(first, 'first agent')) !== 'success') throw new Error('the first agent should have been accepted');
  if ((await sign(second, 'second agent, same person')) !== 'reverted') throw new Error('the second agent should have been refused');
});
