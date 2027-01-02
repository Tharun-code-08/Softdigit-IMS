/**
 * How a word sounds, whatever letters it is written in: "Blue", "ब्लू" and "ப்ளூ" are all PL; "kadugu" and "கடுகு" are both KTK. Only
 * the consonants, in the few groups that Tamil letters tell apart (its ப is both p and b), so it is a hint across scripts and
 * never a comparison of two words of one script.
 */
const DEVANAGARI: Record<string, string> = {};
const TAMIL: Record<string, string> = {};
const group = (map: Record<string, string>, letters: string, code: string) => [...letters].forEach((l) => (map[l] = code));
for (const [letters, code] of [['कखगघ', 'K'], ['चछजझशषस', 'S'], ['टठडढतथदध', 'T'], ['ङञणन', 'N'], ['पफबभ', 'P'], ['म', 'M'], ['र', 'R'], ['लळ', 'L'], ['व', 'V']] as const) group(DEVANAGARI, letters, code);
for (const [letters, code] of [['க', 'K'], ['சஜஷஸஶ', 'S'], ['டத', 'T'], ['ஙஞணநன', 'N'], ['ப', 'P'], ['ம', 'M'], ['ரற', 'R'], ['லளழ', 'L'], ['வ', 'V']] as const) group(TAMIL, letters, code);
const LATIN: Record<string, string> = { b: 'P', p: 'P', f: 'P', k: 'K', q: 'K', t: 'T', d: 'T', s: 'S', z: 'S', j: 'S', m: 'M', n: 'N', l: 'L', r: 'R', v: 'V', w: 'V' };

export const isIndic = (word: string): boolean => {
  const c = word.charCodeAt(0);
  return c >= 0x0900 && c <= 0x0dff;
};

/** `hard`: a "g" before e or i as in "giri", not as in "agency". */
function ofLatin(word: string, hard = false): string {
  return word.replace(/ph|[sc]h|[a-z]/g, (c, at: number) => {
    const next = word[at + c.length] ?? '';
    if (c.length === 2) return c === 'ph' ? 'P' : 'S';
    if ('aeiou'.includes(c)) return at ? '.' : 'A';
    if (c === 'g' && (hard || next === 'g' || word[at - 1] === 'g')) return 'K';
    if (c === 'c' || c === 'g') return next && 'eiy'.includes(next) ? 'S' : 'K';
    if (c === 'x') return 'KS';
    return c === 'y' ? '.' : (LATIN[c] ?? '');
  });
}

function ofIndic(word: string): string {
  let out = '';
  for (const c of word) {
    const at = c.charCodeAt(0);
    const code = DEVANAGARI[c] ?? TAMIL[c];
    if (code) out += `${code}.`;
    // A silent consonant: the vowel each one carries is not said.
    else if (c === '्' || c === '்') out = out.replace(/\.$/, '');
    // Vowels that stand on their own.
    else if ((at >= 0x0904 && at <= 0x0914) || (at >= 0x0b85 && at <= 0x0b94)) out += out ? '.' : 'A';
    else if (c === 'ं' || c === 'ँ') out += 'N';
  }
  return out;
}

// A doubled letter is one sound ("kk", "க்க"); with a vowel between them they are two.
const consonants = (raw: string) => raw.replace(/([A-Z])\1+/g, '$1').replace(/\./g, '').replace(/N(?=P)/g, 'M');

const KNOWN = new Map<string, string>();
/** The sound of a word in English, Hindi or Tamil letters; empty when it has none (a figure, another script). */
export function soundKey(whole: string): string {
  const word = whole.slice(0, 60);
  const known = KNOWN.get(word);
  if (known !== undefined) return known;
  const raw = isIndic(word) ? ofIndic(word.normalize('NFC')) : /^[a-z]+$/.test(word) ? ofLatin(word) : '';
  const key = consonants(raw);
  if (KNOWN.size > 50_000) KNOWN.clear();
  KNOWN.set(word, key);
  return key;
}

/** Whether two words of different scripts sound the same. A Tamil word may carry an ending ("ஏஜென்சீஸிடம்": at the agencies). */
export function soundsAlike(a: string, b: string): boolean {
  if (isIndic(a) === isIndic(b)) return false;
  const [indic, word] = isIndic(a) ? [soundKey(a), b] : [soundKey(b), a];
  const sounds = [soundKey(word), ...(/g[eiy]/.test(word) ? [consonants(ofLatin(word, true))] : [])];
  return sounds.some((latin) => latin.length >= 2 && (indic === latin || (latin.length >= 3 && indic.length <= latin.length + 3 && indic.startsWith(latin))));
}

/** Words that stand in every other message and name nobody: "में" sounds like Mohan and Meena, "ஆச்சு" like Asha, and "mein" like மீனா. A word that is a name as well is not one of them (मेरी is Mary too). */
const COMMON = new Set(
  [
    'में मैं मैंने मुझे मेरा मेरे हमें हम हमने हमारा हमारी हमारे आप आपका आपकी आपके आपको आपने तुम इस इसे इसका इसकी इसके इसमें इन इनका इनको इन्हें उस ' +
    'उसे उसका उसकी उसके उसको उसने उन उनका उनको उन्हें यह ये वह वो वे जो जिस जिसका कोई कुछ क्या क्यों कौन कौनसा कौनसी कब कहाँ कहां कैसे कैसा कैसी कितना ' +
    'कितने कितनी किस किसका किसको किसने किसी तक पर से का के की को ने ना न नहीं नही मत हाँ हां जी भी ही तो और या अगर लेकिन फिर सब सभी साथ बिना बाद पहले अंदर ' +
    'ऊपर नीचे यहाँ यहां वहाँ वहां अब अभी आज कल परसों दिन रात सुबह शाम हफ्ता हफ्ते महीना महीने साल तारीख जब तब है हैं हूँ था थी थे हो होगा होगी होना हुआ हुई ' +
    'हुए गया गई गए जाना जाता रहा रही रहे सकता सकते चाहिए चाहता कर करो करें करना करने करके करता करते कीजिए किया किए दे दो दें देना देने देनी दिया दिए दी ले ' +
    'लो लें लेना लेने लेनी लिया लिए ली बता बताओ बताइए बताना दिखा दिखाओ दिखाइए देख देखो भेज भेजो भेजना भेजा बना बनाओ बनाना बनाया मिल मिला मिले मिली मिलेगा ' +
    'आया आई आए आना आएगा लगा लगाओ रख रखो मंगवाओ मंगाओ मंगा मांग एक दोनों तीन चार पांच पाँच छह सात आठ नौ दस बीस तीस सौ हज़ार हजार लाख आधा पूरा कुल कम ज़्यादा ' +
    'ज्यादा बहुत बस थोड़ा सिर्फ नया नई नए पुराना पुराने बाकी बाक़ी खाली वाला वाली वाले नाम दाम भाव रेट माल सामान किराना बिल खाता उधार पैसा पैसे रुपए रुपये ' +
    'रुपया पेमेंट स्टॉक ऑर्डर बेचा बेचो बिका बिकी बिक्री खरीदा खरीद दुकान ग्राहक',
    'நான் நாங்க நாங்கள் நாம் நம்ம நீ நீங்க நீங்கள் என் என்னோட எனக்கு என்கிட்ட நமக்கு உன் உங்க உங்கள் உனக்கு உங்களுக்கு அவன் அவள் அவர் அவங்க அவங்களுக்கு ' +
    'இவர் இவங்க யார் யாரு யாருக்கு இது இதை இதுல இதில் அது அதை அதுல அதில் எது எதை இந்த அந்த எந்த இங்க இங்கே அங்க அங்கே எங்க எங்கே இப்போ இப்ப இப்போது அப்போ ' +
    'அப்ப எப்போ எப்ப எப்படி எப்படியோ ஏன் என்ன என்னது எவ்வளவு எவ்ளோ எத்தனை எல்லாம் எல்லா எல்லாமே ஏதாவது ஒரு ஒண்ணு ஒன்று ரெண்டு இரண்டு மூணு மூன்று நாலு ' +
    'நான்கு ஐந்து ஆறு ஏழு எட்டு ஒன்பது பத்து நூறு ஆயிரம் பாதி முழு மொத்தம் கொஞ்சம் ரொம்ப நிறைய அதிகம் கம்மி மட்டும் மீதி பாக்கி மிச்சம் ஆச்சு ஆகும் ' +
    'ஆகுது ஆனா ஆனால் ஆமா ஆமாம் சரி இல்ல இல்லை இல்லாம இருக்கு இருக்கா இருக்கும் இருந்தது இருந்து வேணும் வேண்டும் வேணாம் வேண்டாம் முடிஞ்சு முடியும் போச்சு ' +
    'போகும் போய் போடு போடுங்க போட்டு வந்து வந்தது வந்தாச்சு வந்துச்சு வரும் வரல வா வை வைங்க பண்ணு பண்ணுங்க பண்ணி பண்ணனும் செய் செய்து செய்யுங்க கொடு ' +
    'கொடுங்க கொடுத்து கொடுத்தாச்சு குடு குடுங்க சொல்லு சொல்லுங்க அனுப்பு அனுப்புங்க வாங்கு வாங்க வாங்கணும் வாங்கி வித்தது வித்தோம் விக்க காட்டு காட்டுங்க ' +
    'பாரு பாருங்க பார் எடு எடுத்து சேர் சேர்த்து மாத்து இன்று இன்னைக்கு இன்னிக்கு இனிமே நாளை நாளைக்கு நேற்று நேத்து நாள் நாட்கள் வாரம் மாதம் மாசம் வருஷம் ' +
    'காலை மாலை முன் முன்னாடி பின் பிறகு அப்புறம் மேல மேல் கீழ கீழே உள்ள உள்ளே வெளியே கிட்ட கிட்டே மற்றும் அல்லது கூட தான் பற்றி பேர் பெயர் விலை ரேட் பணம் ' +
    'காசு ரூபாய் கடை கடைக்கு கடையில் கடன் பில் சரக்கு ஸ்டாக் ஆர்டர் விற்பனை புது புதிய பழைய',
    'main mein mai maine mujhe mera meri mere hum hame hamara hamare aap aapka aapko tum is ise iska iski isme in inka us use uska uski uske un unka yeh ye ' +
    'woh wo jo koi kuch kya kyu kyon kaun kab kahan kaha kaise kaisa kitna kitne kitni kis kisko tak par se ka ke ki ko ne na nahi nahin mat haan han ji ' +
    'bhi hi to aur ya agar lekin phir fir sab sabhi saath sath baad pehle andar upar neeche yahan wahan ab abhi aaj kal parso din raat subah shaam ' +
    'hafta hafte mahina mahine saal jab tab hai hain hoon tha thi the ho hoga hogi hona hua hui gaya gayi gaye raha rahi rahe sakta chahiye kar karo kare ' +
    'karein karna karne karke kiya kijiye de do den dena dene diya diye lo le lena lene liya liye bata batao dikha dikhao dekh dekho bhej bhejo bhejna ' +
    'bheja bana banao mil mila mile aaya aayi aaye aana laga lagao rakh rakho mangao mangwao ek dono teen char paanch chhe saat aath nau bees ' +
    'tees sau hazaar lakh aadha poora kul kam zyada jyada bahut bas thoda sirf naya nayi naye purana baki baaki khali wala wali wale naam daam bhav maal ' +
    'saman samaan bill khata udhaar paisa paise rupaye becha bika bikri kharida naan naanga naama namma nee neenga en ennoda enakku unga ungal avan aval ' +
    'avar avanga ivar yaar yaaru idhu idha idhula adhu adha adhula edhu indha andha endha inga anga enga ippo ippa appo eppo eppa eppadi yen enna evlo ' +
    'evvalavu ethana ellam ella oru onnu rendu moonu naalu aaru ezhu ettu pathu nooru aayiram paadhi mothham motham konjam romba neraya kammi mattum ' +
    'meedhi baakki aachu achu aagum aama sari illa illai irukku iruka irukka irundhu venum vendum venam vendam mudinju pochu pogum poi podu podunga pottu ' +
    'vandhu vandhuchu vanthuchu varum vanga vaangu vaanga pannu pannunga panni sei kodu kodunga kudu kudunga sollu sollunga anuppu anuppunga vithadhu ' +
    'kaattu paaru paarunga edu eduthu serthu maathu innaiku innaikku innikki naalai naalaikku nethu naal vaaram maasam varusham kaalai maalai munnadi ' +
    'appuram mela keezha ulla kitta kitte koodave thaan per peru vilai panam kaasu kadai kadaikku kadan sarakku pudhu stock price rate order sale sales ' +
    'total item new old today this that what which who how much many left send show make need want have from with for and of on at it are was has',
  ].flatMap((words) => words.normalize('NFC').split(' ')),
);
/** Those that are also something a shop sells: naan bread, a pin, a chair (சேர்), a bar of soap (பார்), a garland, a pan, an account book, a mat, a bindi, cloth by the piece. */
const GOODS_TOO = new Set('naan நான் பின் சேர் பார் maalai மாலை kadai sari khata खाता mat pottu thaan'.normalize('NFC').split(' '));
/** `of`: what is looked for. Among goods, a word that is the name of one counts. */
export const isCommonWord = (word: string, of: 'people' | 'goods' = 'people'): boolean => COMMON.has(word) && !(of === 'goods' && GOODS_TOO.has(word));

/** How a word begins and ends in a vowel, as far as the letters say it: "a", "i", "u", "" for none, and "?" where a spelling leaves it open. */
type Vowel = 'a' | 'i' | 'u' | '' | '?';
const OPENS: Record<string, Vowel | undefined> = {};
for (const [letters, vowel] of [['अआஅஆ', 'a'], ['इईஇஈ', 'i'], ['उऊओऔஉஊஒஓஔ', 'u']] as const) for (const letter of letters) OPENS[letter] = vowel;
const ENDS: Record<string, Vowel | undefined> = {};
for (const [signs, vowel] of [['ाா', 'a'], ['िीेிீெே', 'i'], ['ुूोौுூொோௌ', 'u'], ['्்ंँ', '']] as const) for (const sign of signs) ENDS[sign] = vowel;

function latinVowels(word: string): { start: Vowel; end: Vowel } {
  const end = /([aeiou]?)([aeiouy])h?$/.exec(word);
  // "ai" and "ay" are written both ways, and an "e" at the end is often silent.
  const last: Vowel = !end ? '' : end[2] === 'e' || (end[1] && 'aeo'.includes(end[1]) && 'iy'.includes(end[2]!)) ? '?' : end[2] === 'a' ? 'a' : 'iy'.includes(end[2]!) ? 'i' : 'u';
  return { start: /^a(?![uw])/.test(word) ? 'a' : word[0] === 'u' ? 'u' : '?', end: last };
}

/** With only two sounds a name is like half the language: then its vowels at both ends, and an "h" in it, have to fit too. */
function vowelsFit(indic: string, latin: string): boolean {
  const { start, end } = latinVowels(latin);
  const opens = OPENS[indic[0]!];
  if (start !== '?' && opens && opens !== start) return false;
  // "Mohan" is heard with its h (ह, ஹ); in "John" and "Sarah" it is only written.
  const isHeard = /.[हஹ]/.test(indic);
  if (isHeard ? !/[aeiou]h/.test(latin) : /[aeiou]h[aeiou]/.test(latin)) return false;
  // "ரவியை": an ending after the name, which the name itself is without.
  const bare = indic.replace(/(?<=.)ய[\u0bbe-\u0bcd]*$/, '');
  return [indic, bare].some((word) => {
    const said = ENDS[word.at(-1)!];
    // No sign: an "a" that is said or not. "ai" (ை, ै) is written in several ways.
    if (said === undefined) return end === 'a' || end === '' || end === '?' || 'ैை'.includes(word.at(-1)!);
    if (end === '?') return true;
    // Tamil puts a vowel after a name that has none ("குமாரு", "ராமை").
    return said === end || (end === '' && word.charCodeAt(0) >= 0x0b80);
  });
}

/**
 * Whether a word of a message may be this word of a name, written in other letters. Stricter than `soundsAlike`, which compares what was
 * given as a name: in a message every word is held against every name.
 */
export function mayName(said: string, name: string, of: 'people' | 'goods' = 'people'): boolean {
  if (isCommonWord(said, of) || !soundsAlike(said, name)) return false;
  const [indic, latin] = isIndic(said) ? [said, name] : [name, said];
  return soundKey(indic).length > 2 || soundKey(latin).length > 2 || vowelsFit(indic, latin);
}
