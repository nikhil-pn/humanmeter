// Deploys HumanMeter(registry) and Guestbook(meter) to Celo mainnet.
//
//   cd contracts && forge build
//   node script/deploy.mjs                                    dry run: checks and prints the plan, reads no key
//   KEY_FILE=/path/to/key.env node script/deploy.mjs --yes    really deploys
//
// Writes the addresses to contracts/deployment.json. The key file has a line AGENT_PRIVATE_KEY=0x... ; KEY_NAME changes that name. Gas is paid in USDC (FEE_IN=celo for CELO).
import { encodeAbiParameters, parseAbi } from 'viem';
import { REGISTRY, YES, artifact, checkChain, deployment, feeCurrency, pub, record, run, wallet } from './common.mjs';

run(async () => {
  await checkChain();
  if (!(await pub.getCode({ address: REGISTRY }))) throw new Error('the registry has no code');
  const provider = await pub.readContract({ address: REGISTRY, abi: parseAbi(['function selfProofProvider() view returns (address)']),
    functionName: 'selfProofProvider' });
  console.log(`Plan for Celo mainnet\n  HumanMeter(registry = ${REGISTRY})\n  Guestbook(meter)\n  Self's proof provider: ${provider}`);
  if (!YES) return console.log('\nDry run. Set KEY_FILE and add --yes to deploy.');

  const w = await wallet(process.env.KEY_FILE, process.env.KEY_NAME ?? 'AGENT_PRIVATE_KEY');
  const deploy = async (name, arg) => {
    const { abi, bytecode } = artifact(name);
    const hash = await w.deployContract({ abi, bytecode: bytecode.object, args: [arg], feeCurrency });
    console.log(`  ${name}: ${hash}`);
    const receipt = await pub.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`${name} was not deployed`);
    const args = encodeAbiParameters([{ type: 'address' }], [arg]);
    console.log(`    at ${receipt.contractAddress}, block ${receipt.blockNumber}, gas ${receipt.gasUsed}
    forge verify-contract ${receipt.contractAddress} src/${name}.sol:${name} --chain 42220 --compiler-version 0.8.28 --constructor-args ${args} --watch --verifier sourcify`);
    record({ [name]: receipt.contractAddress, [`${name}Tx`]: hash });
    return receipt.contractAddress;
  };
  // Run again after a failure: what is already on the chain is kept.
  const done = deployment();
  const meter = done.HumanMeter ?? (await deploy('HumanMeter', REGISTRY));
  if (!done.Guestbook) await deploy('Guestbook', meter);
});
