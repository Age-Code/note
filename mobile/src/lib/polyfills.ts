/** 웹 앱 공용 로직(../src/core)이 쓰는 브라우저 API 중 React Native(Hermes)에 없을 수 있는 것을 채운다. */
import * as Crypto from 'expo-crypto';

const g = globalThis as any;

if (!g.crypto) g.crypto = {};
if (typeof g.crypto.randomUUID !== 'function') g.crypto.randomUUID = () => Crypto.randomUUID();
if (typeof g.crypto.getRandomValues !== 'function') g.crypto.getRandomValues = (a: Uint8Array) => Crypto.getRandomValues(a);

if (typeof g.structuredClone !== 'function') g.structuredClone = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

if (typeof AbortSignal !== 'undefined' && typeof (AbortSignal as any).timeout !== 'function') {
  (AbortSignal as any).timeout = (ms: number) => {
    const c = new AbortController();
    setTimeout(() => c.abort(), ms);
    return c.signal;
  };
}
