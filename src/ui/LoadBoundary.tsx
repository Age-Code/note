import { Component, Suspense, type ReactNode } from 'react';

/**
 * 따로 받는 화면 묶음(React.lazy)을 감싼다: 받는 동안은 fallback, 받기에 실패하면(오프라인에서 처음 여는 화면,
 * 새 배포로 옛 파일이 사라진 열린 탭) 앱 전체가 하얗게 멈추지 않고 이 자리에만 안내와 '다시 시도'를 보인다.
 * React.lazy는 실패한 받기를 기억하므로 다시 시도는 새로고침이다. reset 값이 바뀌면(다른 화면으로 이동) 안내를 지운다.
 */
export class LoadBoundary extends Component<{ fallback: ReactNode; reset?: unknown; message?: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(err: unknown) {
    console.warn('화면을 불러오지 못했습니다', err);
  }

  componentDidUpdate(prev: { reset?: unknown }) {
    if (this.state.failed && prev.reset !== this.props.reset) this.setState({ failed: false });
  }

  render() {
    if (this.state.failed) {
      // 자리 안(fallback 있음)이면 그 칸 가운데, 창·패널처럼 자리가 없는 것은 화면 아래에 띄운다
      const inline = this.props.fallback != null;
      return (
        <div role="alert" className={inline ? 'flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center' : 'fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-4 rounded-lg bg-surface px-4 py-2.5 shadow-pop'}>
          <span className="text-[13px] text-ink-2">{this.props.message ?? (navigator.onLine ? '화면을 불러오지 못했습니다.' : '오프라인이라 이 화면을 아직 불러오지 못했습니다.')}</span>
          <button className="rounded-full border border-line px-4 py-1.5 text-[13px] text-ink hover:bg-surface" onClick={() => location.reload()}>
            {navigator.onLine ? '다시 시도' : '연결되면 다시 시도'}
          </button>
        </div>
      );
    }
    return <Suspense fallback={this.props.fallback}>{this.props.children}</Suspense>;
  }
}
