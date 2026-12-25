// Simple load test. Run the server first, then:  npm run loadtest -- http://localhost:5000/api/ready 100 15
//   args: url, connections (default 50), seconds (default 10)
// Only test YOUR OWN server. Numbers on a laptop are NOT production numbers.
import autocannon from "autocannon";

const [url = "http://localhost:5000/api/ready", c = "50", d = "10"] = process.argv.slice(2);
const r = await autocannon({ url, connections: Number(c), duration: Number(d) });
console.log(`\n${url}\n  requests/sec (avg): ${r.requests.average}\n  latency p50/p99: ${r.latency.p50} / ${r.latency.p99} ms\n  errors: ${r.errors}  non-2xx: ${r.non2xx}`);