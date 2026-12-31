import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMediaPrefetch} from 'bounded-media-prefetch';

const url = n => 'https://example.invalid/clip-' + n;
function fixture({sizes={}, failures={}, delay=4, type='audio/wav', declared=true}={}) {
  const calls=[], revoked=[], blobs=new Map();
  let active=0, peak=0, next=0;
  let fetcher=async (key, options)=>{
    calls.push({key,options}); active++;peak=Math.max(peak,active);
    try {
      await new Promise((resolve,reject)=>{
        const id=setTimeout(resolve,delay);
        options.signal.addEventListener('abort',()=>{clearTimeout(id);reject(new DOMException('Aborted','AbortError'));},{once:true});
      });
      if(failures[key]==='cors') throw new TypeError('mock network failure');
      if(failures[key]==='404')return new Response('not found',{status:404});
      const size=sizes[key]??3;
      return new Response(new Uint8Array(size), {headers:{'content-type':type,...(declared?{'content-length':String(size)}:{})}});
    } finally {active--}
  };
  const objectURLs={createObjectURL(blob){const id='blob:fixture-'+(++next);blobs.set(id,blob);return id;},revokeObjectURL(id){revoked.push(id);blobs.delete(id);}};
  return {calls,revoked,blobs,fetcher,objectURLs,peak:()=>peak};
}
const eventually = async predicate => {
  for(let i=0;i<100;i++){if(predicate())return;await new Promise(r=>setTimeout(r,5));}
  assert.fail('condition did not become true');
};
function queue(f, options={}) {return createMediaPrefetch({fetcher:f.fetcher,objectURLs:f.objectURLs,maxBytes:24,maxItemBytes:6,concurrency:2,...options});}

test('nearest-first bounded concurrency and deduplication',async()=>{
  const f=fixture({delay:15}), q=queue(f);
  q.warm([url(1),url(2),url(1),url(3)]);
  assert.deepEqual(f.calls.map(x=>x.key),[url(1),url(2)]);
  const [a,b]=await Promise.all([q.get(url(1)),q.get(url(1))]);
  assert.equal(a,b);assert.equal(q.peek(url(1)),a);
  await eventually(()=>q.stats().active===0);
  assert.deepEqual(f.calls.map(x=>x.key),[url(1),url(2),url(3)]);
  assert.equal(f.peak(),2);
  assert.equal(q.stats().cachedBytes,9);
  q.close();assert.equal(f.blobs.size,0);
});
test('byte reservation and sliding window refill',async()=>{
  const f=fixture({sizes:{[url(1)]:6,[url(2)]:6,[url(3)]:6}}), q=queue(f,{maxBytes:12});
  q.warm([url(1),url(2),url(3)]);
  await eventually(()=>q.stats().active===0);
  assert.equal(q.stats().cachedBytes,12);assert.equal(f.calls.length,2);
  q.warm([url(3)],{retain:[url(2)]});
  const old=q.peek(url(2));assert.ok(old);
  assert.ok(await q.get(url(3)));
  assert.equal(q.peek(url(2)),old);assert.equal(q.stats().cachedBytes,12);
  assert.equal(f.revoked.length,1);q.close();
});
test('eviction cancels pending and does not exceed concurrent limit',async()=>{
  const f=fixture({delay:20}),q=queue(f);
  q.warm([url(1),url(2)]);const old=q.get(url(1));
  q.warm([url(3),url(4)]);
  assert.equal(await old,null);await eventually(()=>q.stats().active===0);
  assert.equal(f.peak(),2);assert.equal(q.peek(url(1)),null);assert.ok(q.peek(url(3)));
  assert.equal(f.calls[0].options.signal.aborted,true);
  q.close();
});
test('close while loading, close idempotency, no work after close',async()=>{
  const f=fixture({delay:30}),q=queue(f);
  q.warm([url(1)]);const p=q.get(url(1));q.close();q.close();q.warm([url(2)]);
  assert.equal(await p,null);assert.equal(f.calls.length,1);
  assert.equal(q.stats().active,0);assert.equal(q.stats().closed,true);
});
test('size overflow declared and streaming reject, no blob created',async()=>{
  for (const declared of [true,false]){
    const f=fixture({sizes:{[url(1)]:7},declared}),q=queue(f);
    q.warm([url(1)]);assert.equal(await q.get(url(1)),null);assert.equal(f.blobs.size,0);q.close();
  }
});
test('transport failure disables speculation, leaves original URL fallback to caller',async()=>{
  const f=fixture({failures:{[url(1)]:'cors'}}),q=queue(f);
  q.warm([url(1),url(2),url(3)]);assert.equal(await q.get(url(1)),null);
  await eventually(()=>q.stats().active===0);assert.equal(q.stats().disabled,true);assert.equal(f.calls.length,2);
  q.warm([url(4)]);assert.equal(await q.get(url(4)),null);assert.equal(f.calls.length,2);q.close();
});
test('HTTP failure and non-audio types are not cached',async()=>{
  for(const opts of [{failures:{[url(1)]:'404'}},{type:'text/html'},{type:''}]){
    const f=fixture(opts),q=queue(f);
    q.warm([url(1)]);assert.equal(await q.get(url(1)),null);assert.equal(q.stats().disabled,false);q.close();
  }
});
test('timeout aborts and returns null',async()=>{
  const f=fixture({delay:100}),q=queue(f,{timeoutMs:8});
  q.warm([url(1)]);assert.equal(await q.get(url(1)),null);
  assert.equal(f.calls[0].options.signal.aborted,true);
  assert.equal(q.stats().active,0);q.close();
});
test('native fetch privacy options and redirect policy',async()=>{
  const f=fixture(),q=queue(f);q.warm([url(1)]);await q.get(url(1));
  assert.deepEqual({...f.calls[0].options,signal:undefined},{signal:undefined,mode:'cors',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error'});q.close();
});
test('validate inputs, cap lookahead, no unqueued network request',async()=>{
  const f=fixture(),q=queue(f,{lookahead:2});
  assert.throws(()=>queue(f,{maxItemBytes:25}),RangeError);
  for(const bad of ['file:///tmp/x','https://user:pass@example.invalid/x','https://example.invalid/x#abc','relative'])assert.throws(()=>q.warm([bad]),TypeError);
  assert.equal(await q.get(url(1)),null);
  q.warm([url(1),url(2),url(3)]);await eventually(()=>q.stats().active===0);
  assert.equal(f.calls.length,2);assert.equal(await q.get(url(3)),null);q.close();
});
test('retain alone does not fetch; failed entries do not repeat until evicted',async()=>{
  const f=fixture({failures:{[url(1)]:'404'}}),q=queue(f);
  q.warm([],{retain:[url(1)]});assert.equal(f.calls.length,0);
  q.warm([url(1)]);await q.get(url(1));q.warm([url(1)]);assert.equal(f.calls.length,1);
  q.warm([]);q.warm([url(1)]);await q.get(url(1));assert.equal(f.calls.length,2);q.close();
});
test('an aborted late response cannot reinsert stale data',async()=>{
  const f=fixture(),q=queue(f,{fetcher:async()=>{await new Promise(r=>setTimeout(r,15));return new Response(new Uint8Array(4),{headers:{'content-type':'audio/wav'}});}});
  q.warm([url(1)]);const old=q.get(url(1));q.warm([]);q.warm([url(1)]);
  assert.equal(await old,null);assert.ok(await q.get(url(1)));
  assert.equal(q.stats().cachedBytes,4);q.close();assert.equal(f.blobs.size,0);
});
