/** :키워드 로 넣는 이모지 (자주 쓰는 것만, 한국어·영어 이름) */
export const EMOJI: [string, string][] = [
  ['😀', 'smile grin 웃음 미소 행복'], ['😂', 'joy laugh tears 웃김 눈물'], ['🙂', 'slight smile 미소'], ['😉', 'wink 윙크'],
  ['😍', 'heart eyes love 사랑 반함'], ['😘', 'kiss 뽀뽀'], ['😎', 'cool sunglasses 멋짐 선글라스'], ['🤔', 'thinking 생각 고민'],
  ['😅', 'sweat smile 땀 머쓱'], ['😭', 'sob cry 울음 슬픔'], ['😢', 'cry sad 슬픔 눈물'], ['😡', 'angry rage 화남'],
  ['😱', 'scream shock 놀람 충격'], ['😴', 'sleep 잠 졸림'], ['🤒', 'sick 아픔 감기'], ['🥳', 'party celebrate 축하 파티'],
  ['🙏', 'pray thanks please 감사 부탁 기도'], ['👍', 'thumbs up like ok 좋아요 최고'], ['👎', 'thumbs down 싫어요'], ['👏', 'clap 박수'],
  ['🙌', 'raised hands hooray 만세'], ['💪', 'muscle strong 힘 근육 운동'], ['👋', 'wave hello bye 안녕 인사'], ['🤝', 'handshake deal 악수 협력'],
  ['👀', 'eyes look 보기 눈'], ['🧠', 'brain idea 뇌 생각'], ['❤️', 'heart love red 하트 사랑'], ['🧡', 'orange heart 주황 하트'],
  ['💛', 'yellow heart 노랑 하트'], ['💚', 'green heart 초록 하트'], ['💙', 'blue heart 파랑 하트'], ['💜', 'purple heart 보라 하트'],
  ['🖤', 'black heart 검정 하트'], ['💔', 'broken heart 상처'], ['✨', 'sparkles 반짝 새로움'], ['⭐', 'star 별 중요'],
  ['🌟', 'glowing star 빛나는 별'], ['🔥', 'fire hot 불 인기 급함'], ['💯', 'hundred perfect 백점 완벽'], ['✅', 'check done 완료 확인'],
  ['☑️', 'checkbox 체크'], ['❌', 'x cross no 아님 취소'], ['⚠️', 'warning caution 경고 주의'], ['❗', 'exclamation important 느낌표 중요'],
  ['❓', 'question 물음표 질문'], ['💡', 'bulb idea tip 아이디어 팁 전구'], ['📌', 'pin pushpin 고정 핀'], ['📍', 'location pin 위치 장소'],
  ['📎', 'paperclip attach 클립 첨부'], ['🔗', 'link 링크 연결'], ['🔒', 'lock secure 잠금 보안'], ['🔑', 'key 열쇠 비밀번호'],
  ['🔔', 'bell notification 알림 종'], ['⏰', 'alarm clock 알람 시계'], ['⏳', 'hourglass wait 대기 모래시계'], ['📅', 'calendar date 달력 일정 날짜'],
  ['🗓️', 'calendar spiral 일정표'], ['📝', 'memo note write 메모 노트 쓰기'], ['📒', 'notebook 공책 노트북'], ['📚', 'books study 책 공부'],
  ['📖', 'book read 책 읽기'], ['📄', 'page document 문서'], ['📁', 'folder 폴더'], ['🗂️', 'index dividers 정리 분류'],
  ['📊', 'chart bar 차트 통계'], ['📈', 'chart up growth 증가 성장'], ['📉', 'chart down 감소'], ['💼', 'briefcase work 업무 회사'],
  ['💰', 'money bag 돈'], ['💳', 'credit card 카드 결제'], ['🧾', 'receipt 영수증'], ['🛒', 'cart shopping 장보기 쇼핑'],
  ['🎁', 'gift present 선물'], ['🎉', 'tada party 축하 파티'], ['🎂', 'cake birthday 생일 케이크'], ['🏆', 'trophy win 우승 트로피'],
  ['🎯', 'target goal 목표 과녁'], ['🚀', 'rocket launch 출시 시작 로켓'], ['⚙️', 'gear settings 설정 톱니'], ['🛠️', 'tools fix 도구 수리'],
  ['🐛', 'bug 버그 벌레'], ['💻', 'laptop computer 노트북 컴퓨터'], ['📱', 'phone mobile 휴대폰'], ['🖨️', 'printer 프린터 인쇄'],
  ['✉️', 'envelope mail email 메일 편지'], ['📧', 'email 이메일'], ['📞', 'phone call 전화'], ['💬', 'speech chat comment 말 대화 댓글'],
  ['🗣️', 'speaking 발표 말하기'], ['🎤', 'microphone record 마이크 녹음'], ['🎧', 'headphones music 음악 헤드폰'], ['📷', 'camera photo 카메라 사진'],
  ['🎬', 'movie film 영화'], ['🎮', 'game 게임'], ['⚽', 'soccer football 축구'], ['🏃', 'run 달리기 운동'],
  ['🧘', 'yoga meditate 요가 명상'], ['🍎', 'apple 사과'], ['🍕', 'pizza 피자'], ['🍜', 'noodles ramen 라면 국수'],
  ['🍚', 'rice 밥'], ['☕', 'coffee 커피 카페'], ['🍺', 'beer 맥주'], ['🍷', 'wine 와인'],
  ['🏠', 'home house 집'], ['🏢', 'office building 회사 건물'], ['🏫', 'school 학교'], ['🏥', 'hospital 병원'],
  ['✈️', 'airplane travel flight 비행기 여행'], ['🚗', 'car 차 자동차'], ['🚌', 'bus 버스'], ['🚆', 'train 기차'],
  ['🧳', 'luggage trip 여행 가방'], ['🗺️', 'map 지도'], ['🌏', 'earth world 지구 세계'], ['☀️', 'sun sunny 해 맑음'],
  ['🌧️', 'rain 비'], ['❄️', 'snow 눈 겨울'], ['🌈', 'rainbow 무지개'], ['🌙', 'moon night 달 밤'],
  ['🌸', 'blossom flower 벚꽃 꽃 봄'], ['🌱', 'seedling grow 새싹 시작'], ['🍀', 'clover luck 행운 클로버'], ['🐶', 'dog 강아지 개'],
  ['🐱', 'cat 고양이'], ['🐘', 'elephant 코끼리'], ['👶', 'baby 아기'], ['👨‍👩‍👧', 'family 가족'],
  ['➡️', 'right arrow 오른쪽 화살표'], ['⬅️', 'left arrow 왼쪽 화살표'], ['⬆️', 'up arrow 위 화살표'], ['⬇️', 'down arrow 아래 화살표'],
  ['🔴', 'red circle 빨강'], ['🟠', 'orange circle 주황'], ['🟡', 'yellow circle 노랑'], ['🟢', 'green circle 초록'],
  ['🔵', 'blue circle 파랑'], ['🟣', 'purple circle 보라'], ['⚫', 'black circle 검정'], ['⚪', 'white circle 흰색'],
];

export function searchEmoji(q: string, max = 8): { char: string; name: string }[] {
  const s = q.trim().toLowerCase();
  if (!s) return EMOJI.slice(0, max).map(([char, name]) => ({ char, name: name.split(' ')[0] }));
  const out: { char: string; name: string; score: number }[] = [];
  for (const [char, names] of EMOJI) {
    const words = names.split(' ');
    const i = words.findIndex((w) => w.startsWith(s));
    if (i >= 0) out.push({ char, name: words[i], score: i === 0 ? 0 : 1 });
    else if (names.includes(s)) out.push({ char, name: words.find((w) => w.includes(s)) ?? words[0], score: 2 });
  }
  return out.sort((a, b) => a.score - b.score).slice(0, max).map(({ char, name }) => ({ char, name }));
}
