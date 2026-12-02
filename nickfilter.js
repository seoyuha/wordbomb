// 별명 검사: 읽기 어려운 별명, 욕설·비속어, 성적인 말, 혐오 표현을 막음
// 교사 화면에서 반마다 금지어를 더 넣을 수 있음 (checkNick 의 extra)

// 글자 사이에 숫자·기호·띄어쓰기를 끼워 넣어도 걸리도록 비교 전에 모두 빼고 검사함
const BAD_KO = [
  // 욕설·비속어
  '씨발', '시발', '씨바', '시바', '씨빨', '시빨', '씨팔', '시팔', '씨벌', '시벌', '쓰발', '쒸발', '씹', '십새', '십쌔', '썅', '쌍년', '쌍놈',
  '병신', '븅신', '빙신', '병쉰', '지랄', '좆', '좃', '존나', '졸라', '존니', '개새', '개색', '개세', '개쉐', '개쌔', '개같', '개년', '개놈', '개소리',
  '새끼', '쌔끼', '새키', '색기', '섀끼', '미친', '미췬', '미쳤', '또라이', '돌아이', '닥쳐', '닥치', '꺼져', '엿먹', '염병', '육시', '뒤져', '뒈져', '죽어',
  '니미', '느금', '니애미', '니엄', '느그', '애미', '애비', '엠창', '앰창', '등신', '찐따', '병맛', '호로자식', '후레자식', '싸가지', '싹아지', '상놈', '잡놈', '썩을',
  '꼴통', '멍청이', '바보', '머저리', '찌질', '빡대가리', '대가리', '돌대가리', '쓰레기',
  // 혐오·놀림 표현
  '장애인', '애자', '틀딱', '급식충', '맘충', '한남', '한녀', '김치녀', '된장녀', '흑형', '깜둥', '짱깨', '쪽발', '레즈비', '느개비',
  // 성적인 말
  '섹스', '쎅스', '섹시', '쎅시', '야동', '자위', '딸딸', '보지', '자지', '꼬추', '고자', '젖', '성기', '성교', '강간', '성폭', '몸캠', '변태', '야한',
  '오르가', '정액', '콘돔', '포르노', '음란', '알몸', '나체', '팬티', '브라자', '가슴', '응꼬', '똥꼬', '똥구멍', '꼴리', '발기', '사정해', '임신',
  '불알', '부랄', '꼭지', '애무', '키스해', '뽀뽀해', '야사'
];
// 낱자(자음만)로 된 욕 - 낱자는 아예 못 쓰지만 안내용으로 남겨 둠
const BAD_JAMO = ['ㅅㅂ', 'ㅆㅂ', 'ㅂㅅ', 'ㅈㄹ', 'ㅈㄴ', 'ㅁㅊ', 'ㅅㄲ', 'ㄲㅈ', 'ㄷㅊ', 'ㅗ'];
// 영어: 이 글자가 들어가면 막음
const BAD_EN_SUB = ['fuck', 'fuk', 'fck', 'fxck', 'phuck', 'shit', 'sht', 'bitch', 'btch', 'biatch', 'asshole', 'dick', 'cock', 'pussy', 'porn', 'sex', 'nude',
  'naked', 'boob', 'tits', 'penis', 'vagina', 'bastard', 'slut', 'whore', 'nigg', 'cunt', 'horny', 'milf', 'dildo', 'rape', 'damn',
  'stupid', 'idiot', 'dumb', 'loser', 'ssibal', 'sibal', 'shibal', 'byungsin', 'gaesaekki', 'jonna', 'tlqkf', 'qudtls', 'wlfkf', 'rotoRl'.toLowerCase(), 'whssk', 'alcls'];
// 영어: 이 낱말 그대로일 때만 막음 (class, pass 처럼 안에 들어간 건 괜찮게)
const BAD_EN_WORD = ['ass', 'wtf', 'stfu', 'gtfo', 'omfg', 'pee', 'poo', 'butt', 'hell', 'sexy', 'xx', 'xxx', 'kkk', 'hoe', 'die', 'kill', 'killer', 'cum', 'anal', 'jot'];

const LEET = { '0': 'o', '1': 'i', '!': 'i', '3': 'e', '4': 'a', '@': 'a', '5': 's', '$': 's', '7': 't', '8': 'b', '9': 'g' };

function normKo(s) { return s.replace(/[^가-힣ㄱ-ㅎㅏ-ㅣ]/g, ''); }
function normEn(s) { return s.toLowerCase().replace(/[0-9!@$]/g, c => LEET[c] || '').replace(/[^a-z]/g, ''); }

// 결과: { ok:true, nick } 또는 { ok:false, msg }
function checkNick(raw, extra) {
  if (typeof raw !== 'string') return { ok: false, msg: '별명을 써 주세요.' };
  const nick = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  const len = [...nick].length;
  if (len < 2 || len > 8) return { ok: false, msg: '별명은 2~8글자로 써 주세요.' };
  // 읽기 쉬운 글자만
  if (/[ㄱ-ㅎㅏ-ㅣ]/.test(nick)) return { ok: false, msg: 'ㅋ, ㅎ처럼 낱자는 쓸 수 없어요. 완성된 글자로 써 주세요.' };
  if (!/^[가-힣a-zA-Z0-9 ]+$/.test(nick)) return { ok: false, msg: '한글, 영어, 숫자만 쓸 수 있어요. (기호·이모티콘 X)' };
  const hangul = (nick.match(/[가-힣]/g) || []).length, latin = (nick.match(/[a-zA-Z]/g) || []).length;
  if (hangul === 0 && latin < 2) return { ok: false, msg: '글자가 들어간 별명으로 써 주세요. (숫자만 X)' };
  if ((nick.match(/[0-9]/g) || []).length > 3) return { ok: false, msg: '숫자는 3개까지만 쓸 수 있어요.' };
  if (/(.)\1\1/.test(nick.replace(/ /g, ''))) return { ok: false, msg: '같은 글자를 3번 넘게 이어 쓰지 말아 주세요.' };
  if (/[bcdfghjklmnpqrstvwxz]{4,}/i.test(nick)) return { ok: false, msg: '읽을 수 있는 별명으로 써 주세요.' };
  if (latin >= 3 && hangul === 0 && !/[aeiouy]/i.test(nick)) return { ok: false, msg: '읽을 수 있는 별명으로 써 주세요.' };
  if (/^로봇/.test(nick) || /선생님|관리자|admin|teacher/i.test(nick)) return { ok: false, msg: '다른 별명을 써 주세요.' };
  // 욕설·비속어·성적인 말
  const ko = normKo(nick), en = normEn(nick);
  const words = nick.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const extraList = (extra || []).map(w => String(w).trim().toLowerCase()).filter(Boolean);
  const hit = BAD_KO.some(w => ko.includes(w)) || BAD_JAMO.some(w => ko.includes(w))
    || BAD_EN_SUB.some(w => en.includes(w)) || words.some(w => BAD_EN_WORD.includes(w)) || BAD_EN_WORD.includes(en)
    || extraList.some(w => ko.includes(normKo(w) || '\u0000') || (normEn(w) && en.includes(normEn(w))));
  if (hit) return { ok: false, msg: '친구들이 보기 좋은 바르고 고운 별명으로 바꿔 주세요.' };
  return { ok: true, nick };
}

module.exports = { checkNick };
