// FIXOKU R57: Deterministic gross-price allocation, integer kurus only.
// Largest-remainder method keeps the sum exactly equal to the package price.
export function allocatePackageGross(priceMinor, weights) {
  if (!Number.isSafeInteger(priceMinor) || priceMinor < 0) throw new Error("PACKAGE_PRICE_INVALID");
  if (!Array.isArray(weights) || weights.length === 0 || weights.some(w => !Number.isSafeInteger(w) || w < 0)) throw new Error("PACKAGE_COMPONENT_WEIGHTS_INVALID");
  const positiveTotal = weights.reduce((total, w) => total + BigInt(w), 0n);
  const effective = positiveTotal === 0n ? weights.map(() => 1n) : weights.map(w => BigInt(w));
  const total = effective.reduce((n, w) => n + w, 0n);
  const target = BigInt(priceMinor);
  const shares = effective.map(w => (target * w) / total);
  let left = target - shares.reduce((n, w) => n + w, 0n);
  const ranked = effective.map((w, i) => ({i, rem: (target * w) % total})).sort((a,b) => a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1);
  for (const {i} of ranked) { if (left === 0n) break; shares[i] += 1n; left -= 1n; }
  const result = shares.map(w => Number(w));
  if (result.some(w => !Number.isSafeInteger(w)) || result.reduce((a,b) => a + b, 0) !== priceMinor) throw new Error("PACKAGE_ALLOCATION_OVERFLOW");
  return result;
}


// R412: preserve approved package gross without exceeding line list gross.
export function allocatePackageGrossCapped(priceMinor, weights, caps) {
  const initial = allocatePackageGross(priceMinor, weights);

  if (!Array.isArray(caps) ||
      caps.length !== weights.length ||
      caps.some(c => !Number.isSafeInteger(c) || c < 0)) {
    throw new Error("PACKAGE_COMPONENT_CAPS_INVALID");
  }

  if (caps.reduce((sum,c)=>sum+BigInt(c),0n) < BigInt(priceMinor)) {
    throw new Error("PACKAGE_PRICE_EXCEEDS_COMPONENT_LIST_TOTAL");
  }

  if (initial.every((v,i)=>v<=caps[i])) return initial;

  const result = caps.map(()=>0);
  let remaining = priceMinor;

  let active = caps.map((_,i)=>i).filter(i=>caps[i]>0);

  while (remaining > 0) {
    if (!active.length) {
      throw new Error("PACKAGE_ALLOCATION_CAPACITY_EXHAUSTED");
    }

    const shares = allocatePackageGross(
      remaining,
      active.map(i=>weights[i])
    );

    const exceeded = active.filter(
      (i,j)=>shares[j]>caps[i]
    );

    if (!exceeded.length) {
      active.forEach((i,j)=>{result[i]=shares[j]});
      remaining=0;
      break;
    }

    for (const i of exceeded) {
      result[i]=caps[i];
      remaining-=caps[i];
    }

    active=active.filter(i=>!exceeded.includes(i));
  }

  if (result.some((v,i)=>
        !Number.isSafeInteger(v)||v<0||v>caps[i]
      ) ||
      result.reduce((a,b)=>a+b,0)!==priceMinor) {
    throw new Error("PACKAGE_ALLOCATION_CAP_INVARIANT_FAILED");
  }

  return result;
}
