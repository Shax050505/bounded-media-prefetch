import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {createMediaPrefetch} from 'bounded-media-prefetch';

const requests=[];
const server=createServer((req,res)=>{
  requests.push(req.url);
  // Deterministic opaque test bytes, NOT a recording or playable audio.
  const bytes=Uint8Array.from([1,2,3,4]);
  res.writeHead(200,{'content-type':'application/octet-stream','content-length':bytes.length});
  res.end(bytes);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const urls=['first','second','third'].map(s=>base+'/'+s);
const queue=createMediaPrefetch({concurrency:2,maxItemBytes:16,maxBytes:32});
try{
  // First clip normally starts directly in the media element. Prefetch only future clips.
  await fetch(urls[0]);
  queue.warm(urls.slice(1));
  for(const url of urls.slice(1)){
    const prepared=await queue.get(url);
    assert.ok(prepared);
    assert.deepEqual(new Uint8Array(await (await fetch(prepared)).arrayBuffer()),Uint8Array.from([1,2,3,4]));
  }
  assert.equal(queue.stats().cachedBytes,8);
  assert.deepEqual(requests.sort(),['/first','/second','/third']);
  console.log('PASS: three local requests; two prepared object URLs; no duplicate download');
}finally{
  queue.close();
  await new Promise(resolve=>server.close(resolve));
}
assert.equal(queue.stats().cachedBytes,0);
console.log('PASS: session closed and cached URLs released');
