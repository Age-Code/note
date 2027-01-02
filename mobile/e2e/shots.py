#!/usr/bin/env python3
"""안드로이드 에뮬레이터에서 note 앱 주요 화면을 찍는다 (GitHub Actions android.yml이 부름).

adb + uiautomator로 글자를 찾아 누르고, 한글 입력은 ADBKeyBoard(방송으로 글자 넣는 입력기)로 넣는다.
한 단계가 실패해도 멈추지 않고 다음 화면으로 넘어간다(그때 화면 구조를 out/ui-*.xml로 남김).

사용: python3 shots.py <출력 폴더>
"""
import base64
import re
import subprocess
import sys
import time
from datetime import date, timedelta
import xml.etree.ElementTree as ET
from pathlib import Path

PKG = 'io.github.agecode.note'
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else 'shots')
OUT.mkdir(parents=True, exist_ok=True)
log_lines: list[str] = []


def log(msg: str) -> None:
    print(msg, flush=True)
    if msg.startswith('실패'):
        print(f'::warning title=에뮬레이터 확인::{msg}', flush=True)  # 검사는 초록이어도 눈에 띄게
    log_lines.append(msg)


def adb(*args: str, check: bool = False) -> str:
    r = subprocess.run(['adb', *args], capture_output=True, text=True, timeout=120)
    if check and r.returncode:
        raise RuntimeError(f'adb {args}: {r.stderr.strip()}')
    return r.stdout


def sh(cmd: str) -> str:
    return adb('shell', cmd)


def dump() -> ET.Element | None:
    for _ in range(3):
        sh('uiautomator dump /sdcard/ui.xml >/dev/null 2>&1')
        raw = adb('exec-out', 'cat /sdcard/ui.xml')
        if raw.strip().startswith('<?xml'):
            try:
                return ET.fromstring(raw)
            except ET.ParseError:
                pass
        time.sleep(1)
    return None


def bounds(n: ET.Element) -> tuple[int, int, int, int]:
    x1, y1, x2, y2 = map(int, re.findall(r'\d+', n.get('bounds', '[0,0][0,0]')))
    return x1, y1, x2, y2


def find(pattern: str, last: bool = False, cls: str | None = None) -> ET.Element | None:
    root = dump()
    if root is None:
        return None
    rx = re.compile(pattern)
    hits = []
    for n in root.iter('node'):
        if cls and cls not in n.get('class', ''):
            continue
        for attr in ('text', 'content-desc', 'hint'):
            v = n.get(attr) or ''
            if v and rx.fullmatch(v):
                hits.append(n)
                break
    hits = [h for h in hits if bounds(h)[3] > bounds(h)[1]]
    if not hits:
        return None
    return max(hits, key=lambda h: bounds(h)[1]) if last else hits[0]


def dismiss_anr() -> bool:
    # 느린 에뮬레이터에서 'Pixel Launcher isn't responding' 같은 시스템 창이 앱을 가리면 'Wait'를 누른다
    w = find(r'Wait|기다리기')
    if w is not None and find(r".*(isn't responding|응답하지 않음).*") is not None:
        x1, y1, x2, y2 = bounds(w)
        tap_xy((x1 + x2) // 2, (y1 + y2) // 2)
        return True
    return False


def wait_for(pattern: str, timeout: float = 20, last: bool = False) -> ET.Element:
    end = time.time() + timeout
    while time.time() < end:
        n = find(pattern, last=last)
        if n is not None:
            return n
        if dismiss_anr():
            end += 5
        time.sleep(1)
    raise TimeoutError(f'화면에서 못 찾음: {pattern}')


def tap_xy(x: int, y: int) -> None:
    sh(f'input tap {x} {y}')
    time.sleep(1.2)


def tap(pattern: str, timeout: float = 15, last: bool = False) -> ET.Element:
    n = wait_for(pattern, timeout, last=last)
    x1, y1, x2, y2 = bounds(n)
    tap_xy((x1 + x2) // 2, (y1 + y2) // 2)
    return n


def tab(label: str) -> None:
    # 더보기 팝업이 떠 있으면 아래 탭이 접근성 트리에서 가려지므로 먼저 닫는다
    if find('내비게이션 편집') is not None:
        back()
    # 아래 내비바: 접근성 이름이 '노트, tab, 2 of 5' 같은 꼴이거나 글자만 있다. 맨 아래 것을 고른다.
    try:
        tap(rf'{label}(, tab.*)?', last=True)
    except TimeoutError:
        tap(label, last=True)
    time.sleep(1)


def section(label: str) -> None:
    """더보기 팝업 안의 화면(작업·캘린더·일기…)으로"""
    tab('더보기')
    wait_for('내비게이션 편집', timeout=10)
    tap(label, timeout=10)
    time.sleep(1)


def type_text(s: str) -> None:
    b64 = base64.b64encode(s.encode()).decode()
    sh(f'am broadcast -a ADB_INPUT_B64 --es msg {b64} >/dev/null')
    time.sleep(0.8)


def enter() -> None:
    sh('input keyevent 66')
    time.sleep(0.6)


def back() -> None:
    sh('input keyevent 4')
    time.sleep(1.5)


def shot(name: str) -> None:
    time.sleep(1.5)
    png = subprocess.run(['adb', 'exec-out', 'screencap', '-p'], capture_output=True, timeout=60).stdout
    (OUT / f'{name}.png').write_bytes(png)
    log(f'찍음 {name}.png')


def launch(clear: bool) -> None:
    sh(f'am force-stop {PKG}')
    if clear:
        sh(f'pm clear {PKG}')
        # 알림 권한을 미리 줘서 권한 창이 화면을 가리지 않게
        sh(f'pm grant {PKG} android.permission.POST_NOTIFICATIONS')
    sh(f'monkey -p {PKG} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1')
    time.sleep(6)


def step(name: str, fn) -> None:
    try:
        fn()
    except Exception as e:  # noqa: BLE001 — 한 단계가 실패해도 계속 찍는다
        log(f'실패 {name}: {e}')
        root = dump()
        if root is not None:
            (OUT / f'ui-{name}.xml').write_text(ET.tostring(root, encoding='unicode'))
        shot(f'fail-{name}')
        why_closed(name)


def why_closed(name: str) -> None:
    """앱이 저절로 닫힌 실패인지 가린다. 오류 창은 꺼 두었으므로 종료 이유와 오류 기록을 남겨야 원인을 안다."""
    try:
        crash = sh('logcat -b crash -d -t 200').strip()
        exits = '\n'.join(sh(f'dumpsys activity exit-info {PKG}').splitlines()[:40])
        (OUT / f'exit-{name}.txt').write_text(f'== 앱 pid: {sh(f"pidof {PKG}").strip() or "없음(닫힘)"}\n== crash\n{crash}\n== exit-info\n{exits}\n')
    except Exception as e:  # noqa: BLE001 — 기록을 못 남겨도 다음 단계는 계속한다
        log(f'주의: 종료 기록을 못 남김: {e}')


def check_toolbar(when: str) -> None:
    """서식 도구줄이 화면 맨 아래 시스템 내비게이션 막대(제스처 막대·뒤로/홈 버튼)와 겹치지 않는지 본다."""
    m = re.search(r'(\d+)x(\d+)', sh('wm size').splitlines()[-1])
    height = int(m.group(2)) if m else 0
    n = wait_for('키보드 내리기', timeout=5)
    x1, y1, x2, y2 = bounds(n)
    # 내비게이션 막대 높이(px) = 화면 높이 - 앱이 실제로 받는 아래 안전 영역 시작. 대략 48dp 이하.
    nav = re.search(r'navigationBars[^\n]*?frame=\[\d+,(\d+)\]', sh('dumpsys window'))
    nav_top = int(nav.group(1)) if nav else height
    if not nav:
        log('주의: 내비게이션 막대 위치를 못 읽어 화면 끝과 견줌')
    ok = y2 <= nav_top
    log(f'{"확인" if ok else "실패"} 도구줄({when}): 아래끝 {y2}px, 내비게이션 막대 위끝 {nav_top}px, 화면 {height}px')


def write_note(title: str, lines: list[str]) -> None:
    tap('새 노트', timeout=10)
    t = wait_for('제목', timeout=15)
    x1, y1, x2, y2 = bounds(t)
    tap_xy((x1 + x2) // 2, (y1 + y2) // 2)
    type_text(title)
    # 제목 아래 본문(WebView 편집기)을 눌러 커서를 옮긴다
    tap_xy((x1 + x2) // 2, y2 + 140)
    time.sleep(1)
    for i, line in enumerate(lines):
        type_text(line)
        if i < len(lines) - 1:
            enter()


# ---------------------------------------------------------------- 시작
# 부팅 직후엔 런처가 바빠 '응답 없음' 창이 뜨기 쉬워서 조금 쉬었다 시작
for _ in range(60):
    if sh('getprop sys.boot_completed').strip() == '1':
        break
    time.sleep(2)
time.sleep(20)
sh('settings put global hide_error_dialogs 1')
sh('settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global animator_duration_scale 0')
sh('ime enable com.android.adbkeyboard/.AdbIME')
sh('ime set com.android.adbkeyboard/.AdbIME')
# 입력기가 실제로 바뀔 때까지 기다린다(안 바뀐 채 시작하면 글자가 안 들어가 뒤 단계가 다 빈 화면이 됨)
for _ in range(20):
    if 'adbkeyboard' in sh('settings get secure default_input_method'):
        break
    sh('ime set com.android.adbkeyboard/.AdbIME')
    time.sleep(1)
time.sleep(2)
sh('cmd uimode night no')


LOCAL = '로그인하지 않고 이 기기에서만 쓰기'


def s_welcome():
    # 처음 실행하면 기본 서버(note.gwang.store)의 로그인 화면이 바로 뜬다(PR 84)
    launch(clear=True)
    wait_for(LOCAL, timeout=60)
    shot('01-처음-로그인')


def s_login():
    tap('계정 만들기', timeout=10)
    shot('03-계정만들기')
    back()


def s_local():
    launch(clear=True)
    tap(LOCAL, timeout=60)
    wait_for('새 노트', timeout=20)
    shot('04-홈-처음')


def s_note1():
    write_note('주간 회의 메모', ['다음 주 출시 일정 확인', '디자인 검토는 목요일 오후 2시', '[] 발표 자료 정리', '예산표 다시 보기'])
    shot('05-노트-편집기')
    check_toolbar('키보드 위')
    back()  # 키보드만 내린다(커서는 남아 서식 도구줄이 계속 보임)
    shot('05b-노트-키보드-내림')
    check_toolbar('키보드 내림')
    back()


def s_note2():
    wait_for('새 노트', timeout=10)
    write_note('여행 준비물', ['여권, 충전기, 우산', '숙소 체크인 3시'])
    back()
    back()


def s_note3():
    wait_for('새 노트', timeout=10)
    write_note('읽을 책', ['사피엔스', '코스모스'])
    back()
    back()


def s_table():
    # 표 넣기 → 표 메뉴로 열 추가 → 손잡이를 끌어 첫 열을 넓힌다 (둘째 열의 글이 오른쪽으로 밀려야 한다)
    try:
        wait_for('새 노트', timeout=10)
        write_note('개선사항 표', [''])
        for _ in range(6):
            if find('표 넣기') is not None:
                break
            x1, y1, x2, y2 = bounds(wait_for('키보드 내리기', timeout=5))
            y = (y1 + y2) // 2
            sh(f'input swipe 800 {y} 300 {y} 400')
            time.sleep(1)
        tap('표 넣기', timeout=5)
        wait_for('표 편집.*', timeout=10)  # 표가 들어가고 커서가 첫 칸에 있다
        shot('05c0-표-넣은-직후')
        type_text('번호')
        sh('input keyevent 61')  # Tab: 다음 칸
        type_text('내용')
        tap('번호', timeout=10)
        tap('표 편집.*', timeout=10)
        shot('05c-표-메뉴')
        tap('오른쪽에 열 추가', timeout=5)
        wait_for('키보드 내리기', timeout=5)
        tap('번호', timeout=10)
        a = bounds(wait_for('번호', timeout=5))
        b = bounds(wait_for('내용', timeout=5))
        # '내용'은 새 열 때문에 두 칸 옆. 첫 열의 오른쪽 경계 = 첫 글 자리 - 칸 여백 + 열 너비
        # 칸 여백 10px의 화면 배율은 글 시작 자리(여백 18+1+10px)로 셈
        edge = a[0] - round(a[0] * 10 / 29) + (b[0] - a[0]) // 2
        y = (a[1] + a[3]) // 2
        sh(f'input swipe {edge} {y} {edge + 200} {y} 800')
        time.sleep(1)
        moved = bounds(wait_for('내용', timeout=5))[0] - b[0]
        log(f'{"확인" if moved > 100 else "실패"} 표 손잡이로 열 넓히기: {moved}px')
        shot('05d-표-크기')
    except Exception:
        shot('fail-table-그때')  # 앱을 다시 켜기 전의 화면
        raise
    finally:
        launch(clear=False)


def s_home():
    tab('홈')
    wait_for('최근 노트 모두 보기', timeout=10)
    shot('06-홈-노트있음')


def s_notes():
    tab('노트')
    shot('07-노트목록')


def s_tasks():
    section('작업')
    shot('08-작업')


def s_calendar():
    section('캘린더')
    shot('09-캘린더')


def s_notebooks():
    tab('노트북')
    shot('11-노트북')


def s_more():
    tab('더보기')
    shot('12-더보기')
    sh('input swipe 540 1700 540 500 400')
    time.sleep(1)
    shot('13-더보기-아래')


def s_search():
    tab('홈')
    tap('검색', timeout=10)
    type_text('회의')
    enter()
    sh('input keyevent 111')
    shot('14-검색')
    back()


def s_search_jump():
    # 결과를 누르면 노트가 열리고 본문의 찾은 곳에 표시된다 ('목요일'은 본문에만 있음).
    # Enter·Esc 뒤에는 포커스가 뒤로 단추로 가 글자가 안 들어가므로, 검색 화면을 새로 열고 치기만 한다
    try:
        tab('홈')
        tap('검색', timeout=10)
        type_text('목요일')
        wait_for('결과 1개', timeout=10)
        tap('(?s)주간 회의 메모.*', timeout=10)
        wait_for('1 / 1', timeout=15)
        log('확인 검색 결과에서 찾은 위치로 이동: 1 / 1')
        shot('14b-검색-찾은-위치')
        # 노트 안에서 직접 찾기: 결과가 남아 있고 다음으로 넘어가야 한다
        tap('찾기 끝내기', timeout=10)
        tap('노트 작업 메뉴', timeout=10)
        tap('찾기', timeout=10)
        tap('노트에서 찾기', timeout=10)  # 메뉴가 닫히며 포커스가 빠질 수 있어 찾기 칸을 직접 누른다
        type_text('목요일')
        wait_for('1 / 1', timeout=10)
        log('확인 노트 안에서 직접 찾기: 1 / 1')
        shot('14c-노트에서-찾기')
    finally:
        launch(clear=False)  # 실패해도 다음 단계는 홈에서 시작


def s_event():
    tab('홈')
    tap('이벤트', timeout=10)
    shot('15-새일정')
    back()
    if find('일정 이름') is not None:  # 첫 back은 키보드만 닫을 수 있음
        back()


def s_dark():
    sh('cmd uimode night yes')
    time.sleep(3)
    tab('홈')
    shot('16-홈-어둡게')
    tab('노트')
    shot('17-노트목록-어둡게')
    sh('cmd uimode night no')


GPS_PHOTO = Path(__file__).with_name('gps.jpg')  # 촬영 시각과 GPS(포항)가 든 작은 시험 사진


def s_diary_photo():
    """일기에 넣은 사진의 GPS가 앱까지 오는지 (시스템 사진 선택기는 GPS를 지우므로 문서 선택 화면이 떠야 한다)"""
    adb('push', str(GPS_PHOTO), '/sdcard/Pictures/gps.jpg', check=True)
    sh('content call --uri content://media/ --method scan_volume --arg external_primary >/dev/null')
    launch(clear=False)
    section('일기')
    tap('새 일기', timeout=10, last=True)
    wait_for(r'일기 정보|제목.*|\d{4}-\d{2}-\d{2}.*', timeout=15)
    tap_xy(540, 1300)
    type_text('영일대에서')
    tap('더 넣기.*', timeout=10)
    shot('20-더넣기-사진맨위')
    tap('사진', timeout=10)
    shot('21-사진고르기')
    tap('gps.jpg.*', timeout=20)  # 문서 선택 화면은 'gps.jpg, 2.72 kB, …'로 읽어 준다
    n = wait_for('사진에서 찾음.*', timeout=30)
    text = n.get('text') or n.get('content-desc') or ''
    log(f'{"확인" if "촬영 위치" in text else "실패"} 일기 사진 위치: {text}')
    shot('22-일기-사진에서찾음')
    tap('사진 정보 적용', timeout=10)


def s_toolbar_3button():
    """뒤로·홈·최근 버튼 3개짜리 막대(삼성 기본)에서 도구줄이 안 겹치는지"""
    sh('cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton')
    time.sleep(3)
    try:
        launch(clear=False)
        tab('노트')
        tap('읽을 책.*', timeout=10)
        time.sleep(3)
        tap_xy(540, 900)
        check_toolbar('버튼 3개, 키보드 위')
        back()
        shot('23-버튼3개-키보드-내림')
        check_toolbar('버튼 3개, 키보드 내림')
    finally:
        sh('cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural')
        time.sleep(2)


def s_memory():
    """1년 전 내일로 날짜를 바꾸고 추억 알림을 켜면, 내일 아침 9시에 알림이 오는지"""
    today = date.fromisoformat(sh('date +%Y-%m-%d').strip())
    day = today + timedelta(days=1)
    launch(clear=False)
    section('일기')
    tap(r'\d{4}년 \d+월 \d+일.*', timeout=10)
    wait_for('일기 정보|제목.*|기분', timeout=15)
    tap(r'\d{4}년 \d+월 \d+일.* \d\d:\d\d', timeout=10)
    wait_for('날짜·시각', timeout=10)
    sh('am broadcast -a ADB_CLEAR_TEXT >/dev/null')
    type_text(f'{day.year - 1}-{day:%m-%d} 10:00')
    tap('저장', timeout=10)
    launch(clear=False)
    section('일기')
    tap('일기 메뉴', timeout=10)
    tap('몇 년 전 오늘 알림 받기', timeout=10)
    time.sleep(4)
    adb('root')
    adb('wait-for-device')
    sh('settings put global auto_time 0')
    shown = lambda: '1년 전 오늘' in sh('dumpsys notification --noredact')  # noqa: E731
    for where in ('앱을 연 채', '홈으로 나간 채'):
        sh(f'date {day:%m%d}0858{day.year}.00')
        launch(clear=False)  # 강제 종료가 앞 알림을 지우고, 앱이 켜지며 9시 알림을 다시 예약한다
        time.sleep(5)
        if where == '홈으로 나간 채':
            sh('input keyevent 3')
        early = shown()
        sh('logcat -c')
        sh(f'date {day:%m%d}0859{day.year}.50')
        for _ in range(6):
            time.sleep(10)
            if shown():
                break
        ok = not early and shown()
        log(f'{"확인" if ok else "실패"} 추억 알림, {where} ({sh("date").strip()})')
        if not ok:
            log(sh(f'dumpsys alarm | grep -A6 {PKG} | head -30'))
            log(sh("logcat -d | grep -iE 'expo-notif|NotificationService|AndroidRuntime|ReactNativeJS|" + PKG + "' | tail -60"))
    sh('cmd statusbar expand-notifications')
    shot('24-추억-알림')
    sh('cmd statusbar collapse')
    launch(clear=False)
    wait_for('1년 전 오늘.*', timeout=20)
    shot('25-홈-오늘의추억')


def s_diary_export():
    launch(clear=False)
    section('일기')
    tap('사진(, tab.*)?', timeout=10)
    shot('26-일기-사진모아보기')
    tap('일기 메뉴', timeout=10)
    tap('공유·내보내기.*', timeout=10)
    wait_for('넣을 일기', timeout=15)
    shot('27-일기-공유내보내기')
    for kind, ext in (('Word', 'docx'), ('PDF', 'pdf')):
        tap(kind, timeout=10)
        # 에뮬레이터는 PDF 변환이 느리다: 파일이 생길 때까지 최대 90초 기다려, 느린 것과 멈춘 것을 가린다
        cache = f'/data/data/{PKG}/cache'
        hit, began = [], time.time()
        while not hit and time.time() - began < 90:
            time.sleep(3)
            hit = [x.strip() for x in sh(f'su 0 ls {cache}').splitlines() if x.strip().endswith(f'.{ext}')]
        took = round(time.time() - began)
        time.sleep(3)
        shot(f'28-{kind}-공유시트')
        log(f'{"확인" if hit else "실패"} {kind} 파일: {hit[0] if hit else "없음"} ({took}초)')
        if hit:
            data = subprocess.run(['adb', 'exec-out', f"su 0 cat '{cache}/{hit[0]}'"], capture_output=True, timeout=60).stdout
            (OUT / f'export.{ext}').write_bytes(data)
        back()


for name, fn in [
    ('welcome', s_welcome), ('login', s_login), ('local', s_local),
    ('note1', s_note1), ('note2', s_note2), ('note3', s_note3), ('table', s_table),
    ('home', s_home), ('notes', s_notes), ('tasks', s_tasks), ('calendar', s_calendar),
    ('notebooks', s_notebooks), ('more', s_more), ('search', s_search), ('search_jump', s_search_jump), ('event', s_event), ('dark', s_dark),
    ('diary_photo', s_diary_photo), ('toolbar_3button', s_toolbar_3button), ('memory', s_memory), ('diary_export', s_diary_export),
]:
    log(f'== {name}')
    step(name, fn)

(OUT / 'log.txt').write_text('\n'.join(log_lines) + '\n')
