/** 휴대폰 편집기용 대신 쓰는 것: PDF 위에 그리기는 웹·데스크톱에서만 (pdfjs가 무거워서) */
export async function pdfSketch(): Promise<never> {
  throw new Error('PDF 위에 그리기는 웹·데스크톱 앱에서 할 수 있습니다.');
}
