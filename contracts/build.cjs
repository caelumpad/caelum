// node build.cjs : compiles the launchpad (and, for tests, Uniswap v4 PoolManager) into out/
const solc = require('solc'), fs = require('fs'), path = require('path');
const NM = path.join(__dirname, 'node_modules');
const read = (p) => fs.readFileSync(p, 'utf8');
function find(p) {
  for (const c of [path.join(__dirname, p), path.join(NM, p)]) if (fs.existsSync(c)) return { contents: read(c) };
  return { error: 'not found: ' + p };
}
function compile(files, opts) {
  const sources = {};
  for (const f of files) sources[f] = { content: find(f).contents };
  const input = { language: 'Solidity', sources, settings: { ...opts, evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } } } };
  const o = JSON.parse(solc.compile(JSON.stringify(input), { import: find }));
  let bad = false;
  for (const e of o.errors || []) { if (e.severity === 'error') bad = true; if (e.severity === 'error' || !/SPDX|pragma|shadows/.test(e.message)) console.log(e.formattedMessage.slice(0, 900)); }
  if (bad) process.exit(1);
  return { input, o };
}
const out = {};
const take = (o) => { for (const f in o.contracts) for (const c in o.contracts[f]) { const x = o.contracts[f][c]; if (x.evm.bytecode.object) out[c] = { abi: x.abi, bytecode: '0x' + x.evm.bytecode.object, size: x.evm.deployedBytecode.object.length / 2 }; } };
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
const main = compile(['src/Caelum.sol', 'test/Helpers.sol'], { viaIR: true, optimizer: { enabled: true, runs: 2000 } });
take(main.o);
// The exact input used for the launchpad, kept so the deployed code can be verified on the explorer.
const used = {};
(function walk(f) { if (used[f]) return; const content = read([path.join(__dirname, f), path.join(NM, f)].find((x) => fs.existsSync(x))).replace(/\r/g, ''); used[f] = { content }; for (const m of content.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)) walk(m[1].startsWith('.') ? path.posix.join(path.posix.dirname(f), m[1]) : m[1]); })('src/Caelum.sol');
fs.writeFileSync(path.join(__dirname, 'out', 'standard-input.json'), JSON.stringify({ ...main.input, sources: used }));
if (process.argv.includes('--v4') || !fs.existsSync(path.join(__dirname, 'out', 'v4.json'))) {
  console.log('compiling Uniswap v4 PoolManager for tests (slow)...');
  const v4 = compile(['@uniswap/v4-core/src/PoolManager.sol'], { viaIR: true, optimizer: { enabled: true, runs: 44444444 } });
  const x = v4.o.contracts['@uniswap/v4-core/src/PoolManager.sol'].PoolManager;
  fs.writeFileSync(path.join(__dirname, 'out', 'v4.json'), JSON.stringify({ abi: x.abi, bytecode: '0x' + x.evm.bytecode.object, size: x.evm.deployedBytecode.object.length / 2 }));
}
out.PoolManager = JSON.parse(read(path.join(__dirname, 'out', 'v4.json')));
fs.writeFileSync(path.join(__dirname, 'out', 'out.json'), JSON.stringify(out));
// What the owner panel needs to deploy and publish the source: exactly the same build as the tests use.
const pub = JSON.parse(read(path.join(__dirname, 'out', 'standard-input.json')));
fs.writeFileSync(path.join(__dirname, '..', 'panel', 'contracts.json'), JSON.stringify({ compiler: solc.version().replace(/\.Emscripten.*$/, ''), Caelum: { abi: out.Caelum.abi, bytecode: out.Caelum.bytecode }, CaelumHook: { abi: out.CaelumHook.abi, bytecode: out.CaelumHook.bytecode }, input: pub }));
for (const c of ['Caelum', 'CaelumToken', 'CaelumHook', 'PoolManager']) console.log(c.padEnd(12), out[c].size, 'bytes', out[c].size > 24576 ? 'TOO BIG' : 'ok');
