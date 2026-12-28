import 'dotenv/config';
import { ethers } from 'ethers';

const rpcUrl = process.env.DOTONE_RPC_URL || 'https://rpc.dotone.online';
const provider = new ethers.JsonRpcProvider(rpcUrl, 505, { staticNetwork: true });

const network = await provider.getNetwork();
if (network.chainId !== 505n) {
  throw new Error(`Wrong chain ID: expected 505, received ${network.chainId}`);
}
const [blockNumber, gasPrice] = await Promise.all([
  provider.getBlockNumber(),
  provider.getFeeData()
]);
console.log(`RPC reachable: ${rpcUrl}`);
console.log(`Chain ID: ${network.chainId}`);
console.log(`Latest block: ${blockNumber}`);
console.log(`Gas price: ${gasPrice.gasPrice ?? 'unavailable'}`);

for (const [name, address] of [
  ['NFT_CONTRACT', process.env.NFT_CONTRACT],
  ['MARKET_CONTRACT', process.env.MARKET_CONTRACT]
]) {
  if (!address || !ethers.isAddress(address) || address === ethers.ZeroAddress) {
    console.log(`${name}: not configured (deployment required)`);
    continue;
  }
  const code = await provider.getCode(address);
  if (code === '0x') throw new Error(`${name} has no contract code at ${address}`);
  console.log(`${name}: deployed contract code found at ${address}`);
}
console.log('Read-only smoke check completed. No transaction was sent.');
