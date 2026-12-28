// Child process for stores.test.ts: takes from one shared count as fast as it can and prints how many it got.
import { SqliteStore } from '../src/stores/sqlite.ts';
const [path, startAt] = process.argv.slice(2);
const store = new SqliteStore(path!);
while (Date.now() < Number(startAt)); // both processes begin together
let got = 0;
for (let i = 0; i < 2500; i++) if ((await store.take('shared', 3000, 9e9)) !== null) got++;
console.log(got);
