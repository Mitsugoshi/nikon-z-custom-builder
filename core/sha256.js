// SPDX-License-Identifier: MIT
// SHA-256 as hex. Uses the browser's own code; pages opened from a file may not have it, so there is a plain version too.

export async function sha256(data) {
  if (!globalThis.crypto?.subtle) return plain(data);
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(sum, b => b.toString(16).padStart(2, '0')).join('');
}

const primes = [];
for (let n = 2; primes.length < 64; n++) if (primes.every(p => n % p)) primes.push(n);
const part = (n, root) => { const x = n ** (1 / root); return ((x - Math.floor(x)) * 2 ** 32) | 0; };
const K = primes.map(p => part(p, 3));

export function plain(data) {
  const H = primes.slice(0, 8).map(p => part(p, 2)), w = new Int32Array(64);
  const full = data.length - data.length % 64, end = new Uint8Array(data.length % 64 < 56 ? 64 : 128);
  end.set(data.subarray(full));
  end[data.length - full] = 0x80;
  const tail = new DataView(end.buffer);
  tail.setUint32(end.length - 8, Math.floor(data.length / 2 ** 29));
  tail.setUint32(end.length - 4, (data.length * 8) >>> 0);
  const ror = (x, n) => (x >>> n) | (x << (32 - n));
  const run = (view, size) => {
    for (let at = 0; at < size; at += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getInt32(at + i * 4);
      for (let i = 16; i < 64; i++) {
        const a = w[i - 15], b = w[i - 2];
        w[i] = w[i - 16] + (ror(a, 7) ^ ror(a, 18) ^ (a >>> 3)) + w[i - 7] + (ror(b, 17) ^ ror(b, 19) ^ (b >>> 10));
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t = (h + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
        const u = ((ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + u) | 0;
      }
      [a, b, c, d, e, f, g, h].forEach((x, i) => { H[i] = (H[i] + x) | 0; });
    }
  };
  run(new DataView(data.buffer, data.byteOffset, data.length), full);
  run(tail, end.length);
  return H.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}
