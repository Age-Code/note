import SparkMD5 from 'spark-md5';

/** 36자 소문자 16진 8-4-4-4-12 (명세 ① Guid) */
export function newGuid(): string {
  return crypto.randomUUID().toLowerCase();
}

export function md5Hex(text: string): string {
  return SparkMD5.hash(text);
}
