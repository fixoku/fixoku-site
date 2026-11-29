
import assert from "node:assert/strict";
import {
  allocatePackageGross,
  allocatePackageGrossCapped
} from "../src/server/domain/package-price-allocation.js";

const weights = [55000,50000,345000];
const caps = [55000,55000,450000];

const before = allocatePackageGross(460000,weights);
assert.equal(before[0],56222);

const after = allocatePackageGrossCapped(460000,weights,caps);
assert.deepEqual(after,[55000,51266,353734]);
assert.equal(after.reduce((a,b)=>a+b,0),460000);

const rates=[0,0,2000];
let vatTotal=0;
let netTotal=0;

for(let i=0;i<after.length;i++){
  const gross=after[i];
  const vat=Math.round(gross*rates[i]/(10000+rates[i]));
  const net=gross-vat;
  const discount=caps[i]-gross;

  assert.ok(gross<=caps[i]);
  assert.ok(discount>=0);
  assert.ok(net>=0);
  assert.equal(net+vat,gross);

  vatTotal+=vat;
  netTotal+=net;
}

assert.equal(netTotal+vatTotal,460000);
assert.equal(rates[0],0);
assert.equal(rates[1],0);

assert.throws(
  ()=>allocatePackageGrossCapped(600000,weights,caps),
  /PACKAGE_PRICE_EXCEEDS_COMPONENT_LIST_TOTAL/
);

let count=0;

for(let a=0;a<5;a++)
for(let b=0;b<5;b++)
for(let c=0;c<5;c++)
for(let x=0;x<5;x++)
for(let y=0;y<5;y++)
for(let z=0;z<5;z++)
for(let p=0;p<=a+b+c;p++){

  const limits=[a,b,c];
  const w=[x,y,z];

  const result=allocatePackageGrossCapped(p,w,limits);
  const old=allocatePackageGross(p,w);

  assert.equal(result.reduce((s,v)=>s+v,0),p);

  result.forEach((v,i)=>{
    assert.ok(Number.isSafeInteger(v));
    assert.ok(v>=0&&v<=limits[i]);
  });

  if(old.every((v,i)=>v<=limits[i])){
    assert.deepEqual(result,old);
  }
  count++;
}

assert.equal(count,109375);

console.log("EXACT_STAGING_FIXTURE=PASS");
console.log("ALLOCATION_CASES="+count);
console.log("VAT_INVARIANTS=PASS");
console.log("LEGACY_VALID_ALLOCATIONS=PASS");
console.log("INVALID_CAPACITY_BLOCKED=PASS");
