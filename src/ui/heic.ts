/** HEIC(아이폰 사진) → JPEG. 브라우저가 직접 그릴 수 있으면(사파리) 캔버스로, 아니면 heic2any(따로 내려받는 조각)로 */
export async function heicToJpeg(data: ArrayBuffer): Promise<ArrayBuffer | null> {
  const blob = new Blob([data], { type: 'image/heic' });
  try {
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext('2d')!.drawImage(bmp, 0, 0);
    const out = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.9));
    if (out) return out.arrayBuffer();
  } catch {
    /* 이 브라우저는 HEIC를 못 읽음 → 변환기 */
  }
  try {
    const heic2any = (await import('heic2any')).default;
    const out = await heic2any({ blob, toType: 'image/jpeg', quality: 0.9 });
    return (Array.isArray(out) ? out[0] : out).arrayBuffer();
  } catch {
    return null;
  }
}
