/**
 * 화면 아래쪽 막대(서식 툴바·입력줄)가 휴대폰 시스템 버튼·키보드와 겹치지 않게 하는 도우미.
 *
 * 안드로이드는 이제 앱이 화면 끝까지(edge-to-edge) 그려서, 아래 내비게이션 막대(뒤로·홈 버튼이나
 * 제스처 막대) 영역까지 앱 화면이 내려갑니다. 그래서 키보드를 내리면 아래 막대가 시스템 버튼 밑에
 * 깔려 눌리지 않았습니다. 키보드가 떠 있을 때는 키보드가 그 영역을 덮으므로 여백이 필요 없고,
 * 키보드가 없을 때만 아래 안전 영역(insets.bottom)만큼 띄웁니다.
 */
import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** 키보드가 떠 있는지 */
export function useKeyboardShown(): boolean {
  const [shown, setShown] = useState(() => Keyboard.isVisible?.() ?? false);
  useEffect(() => {
    // iOS는 Will 이벤트가 있어 키보드와 함께 움직이고, 안드로이드는 Did 이벤트만 옵니다.
    const show = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hide = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const a = Keyboard.addListener(show, () => setShown(true));
    const b = Keyboard.addListener(hide, () => setShown(false));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);
  return shown;
}

/** 화면 맨 아래 막대가 띄워야 할 여백: 키보드가 떠 있으면 0, 아니면 시스템 버튼 높이 */
export function useBottomGap(): number {
  const insets = useSafeAreaInsets();
  const kb = useKeyboardShown();
  return kb ? 0 : insets.bottom;
}

/**
 * KeyboardAvoidingView behavior. 안드로이드도 edge-to-edge라 창이 키보드만큼 줄지 않으므로
 * 'padding'으로 키보드와 겹친 만큼만 띄웁니다(창이 줄어드는 기기에서는 겹침이 0이라 그대로).
 */
export const KAV_BEHAVIOR = 'padding' as const;
