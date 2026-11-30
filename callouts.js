// CS2 map callouts and team slang, shared by the UI (glossary) and the model worker
// (speech-model hints, translation protection, AI-translator glossary).
// Each entry: [English, Russian community term, Ukrainian community term].

export const MAPS = {
  Mirage: [
    ["A site", "плент А", "плент А"], ["B site", "плент Б", "плент Б"], ["mid", "мид", "мід"],
    ["connector", "коннектор", "конектор"], ["jungle", "джунгли", "джунглі"], ["palace", "палас", "палас"],
    ["ramp", "рампа", "рампа"], ["apartments", "апсы", "апси"], ["short", "шорт", "шорт"],
    ["window", "окно", "вікно"], ["market", "маркет", "маркет"], ["kitchen", "кухня", "кухня"],
    ["underpass", "андерпасс", "андерпас"], ["stairs", "лестница", "сходи"], ["firebox", "файрбокс", "файрбокс"],
    ["ticket booth", "будка", "будка"], ["van", "фургон", "фургон"], ["bench", "скамейка", "лавка"],
  ],
  Inferno: [
    ["banana", "банан", "банан"], ["apartments", "апсы", "апси"], ["pit", "яма", "яма"],
    ["library", "библиотека", "бібліотека"], ["arch", "арка", "арка"], ["coffins", "гробы", "труни"],
    ["construction", "стройка", "будова"], ["graveyard", "кладбище", "цвинтар"], ["balcony", "балкон", "балкон"],
    ["boiler", "бойлер", "бойлер"], ["truck", "грузовик", "вантажівка"], ["car", "машина", "машина"],
    ["dark", "тёмка", "темка"], ["fountain", "фонтан", "фонтан"],
  ],
  Dust2: [
    ["long", "лонг", "лонг"], ["short", "шорт", "шорт"], ["catwalk", "кэт", "кет"],
    ["tunnels", "туннели", "тунелі"], ["upper tunnels", "верхние туннели", "верхні тунелі"],
    ["lower tunnels", "нижние туннели", "нижні тунелі"], ["mid doors", "мид доры", "мід двері"],
    ["xbox", "иксбокс", "іксбокс"], ["goose", "гусь", "гусак"], ["car", "машина", "машина"],
    ["pit", "яма", "яма"], ["blue", "синий", "синій"], ["window", "окно", "вікно"],
    ["double doors", "двойные двери", "подвійні двері"], ["platform", "платформа", "платформа"],
  ],
  Nuke: [
    ["outside", "улица", "вулиця"], ["ramp", "рампа", "рампа"], ["heaven", "хевен", "хевен"],
    ["hell", "хелл", "хел"], ["vents", "вентиляция", "вентиляція"], ["secret", "секрет", "секрет"],
    ["lobby", "лобби", "лобі"], ["silo", "силос", "силос"], ["hut", "хата", "хата"], ["squeaky", "скрипучая", "скрипуча"],
  ],
  Ancient: [
    ["donut", "пончик", "пончик"], ["cave", "пещера", "печера"], ["temple", "храм", "храм"],
    ["elbow", "локоть", "лікоть"], ["main", "мейн", "мейн"], ["ramp", "рампа", "рампа"],
  ],
  Anubis: [
    ["canal", "канал", "канал"], ["bridge", "мост", "міст"], ["connector", "коннектор", "конектор"],
    ["palace", "палас", "палас"], ["water", "вода", "вода"], ["walkway", "проход", "прохід"],
  ],
};

// General CS2 words. Kept in the team's own words in both directions.
export const SLANG = [
  ["rush", "раш", "раш"], ["rotate", "ротейт", "ротейт"], ["eco", "эко", "еко"],
  ["force buy", "форс", "форс"], ["save", "сейв", "сейв"], ["flash", "флешка", "флешка"],
  ["smoke", "смок", "смок"], ["molly", "молотов", "молотов"], ["nade", "граната", "граната"],
  ["AWP", "авп", "авп"], ["defuse", "дефьюз", "дефʼюз"], ["plant", "плент", "плент"],
  ["CT", "КТ", "КТ"], ["T spawn", "респ Т", "респ Т"], ["lurk", "лурк", "лурк"],
  ["entry", "энтри", "ентрі"], ["trade", "трейд", "трейд"], ["retake", "ретейк", "ретейк"],
  ["one HP", "одна хп", "одна хп"], ["lit", "лоу", "лоу"], ["stack", "стак", "стак"],
];

// Short hint sentences for Whisper, in the language it should expect. Keep them short:
// a long prompt makes Whisper repeat it on silence.
export const ASR_HINT = {
  en: "Rush B, long A, short, mid, banana, apps, connector, jungle, CT, smoke, flash, molly, AWP, defuse, eco, rotate.",
  ru: "Раш Б, лонг, шорт, мид, банан, апсы, плент, КТ, смок, флешка, молотов, авп, дефьюз, эко, ротейт.",
  uk: "Раш Б, лонг, шорт, мід, банан, апси, плент, КТ, смок, флешка, молотов, авп, дефʼюз, еко, ротейт.",
};

const uniq = (list) => {
  const seen = new Set();
  return list.filter(([en]) => (seen.has(en.toLowerCase()) ? false : seen.add(en.toLowerCase())));
};
export const ALL_TERMS = uniq([...Object.values(MAPS).flat(), ...SLANG]);

// The basic translator (Opus-MT) never learned gamer slang, and it falls apart when words of another
// alphabet are mixed in. So: before RU/UK→EN, slang becomes plain Russian/Ukrainian it does know;
// after EN→RU/UK, its word-for-word guesses are swapped for the words the team actually uses.
const L = "\\p{L}*";
const PLAIN = [ // [slang (regex source, matched at word start), plain ru, plain uk]
  ["смок" + L, "дымовую гранату", "димову гранату"],
  ["флеш(?:к" + L + ")?", "светошумовую гранату", "світлошумову гранату"],
  ["молотов" + L, "коктейль Молотова", "коктейль Молотова"],
  ["(?:авп|awp)", "AWP", "AWP"],
  ["лонг" + L, "длинный проход", "довгий прохід"],
  ["шорт" + L, "короткий проход", "короткий прохід"],
  ["мид(?:е|а|у)?", "центр", "центр"],
  ["мід(?:і|а|у)?", "центр", "центр"],
  ["плент" + L, "точку", "точку"],
  ["апс(?:ы|ах|ам|и)?", "квартиры", "квартири"],
  ["деф(?:ь|ʼ)?юз" + L, "разминировать", "розмінувати"],
  ["(?:тим(?:м)?ейт|тімейт)" + L, "союзник", "союзник"],
  ["лоу", "почти мёртв", "майже мертвий"],
  ["эко|еко", "экономим", "економимо"],
  ["ротейт" + L, "переходим", "переходимо"],
];
const FIX = [ // [English word in the source, regex of the translator's literal guess, ru, uk]
  [/\b(apartments?|apps)\b/i, "квартир" + L, "апсы", "апси"],
  [/\brotat\w*/i, "(?:поворачива|вращ|поверн|поверта|оберта|ротир)" + L, "ротейт", "ротейт"],
  [/\bconnector\b/i, "(?:соединител|з['ʼ]?єднувач|разъ[её]м)" + L, "коннектор", "конектор"],
  [/\bsmoke\b/i, "(?:дымов" + L + "|дым" + L + "|димов" + L + "|дим" + L + ")", "смок", "смок"],
  [/\bflash\w*/i, "(?:вспышк|спалах)" + L, "флешка", "флешка"],
  [/\brush\w*/i, "(?:тороп|спеш|поспіша)" + L, "рашат", "рашать"],
  [/\bAWP\b/i, "(?:АРД|АВП|АВР|АВ)", "AWP", "AWP"],
  [/\bmid\b/i, "(?:посередине|посередині|середин" + L + ")", "мид", "мід"],
];
const edge = (s) => new RegExp(`(^|[^\\p{L}\\p{N}])(?:${s})(?=$|[^\\p{L}\\p{N}])`, "giu");

export function plainSlang(text, src) {
  if (src === "en") return text;
  let out = text;
  for (const [re, ru, uk] of PLAIN) out = out.replace(edge(re), (m, pre) => pre + (src === "uk" ? uk : ru));
  return out;
}
const FIX_EN = [ // RU/UK slang in the source → what the translator made of it in English
  [/(авп|awp)/i, "(?:AP|A\\.U\\.|AVP|ARD|ARP)", "AWP"],
  [/лонг/i, "long[- ](?:passage|range|aisle)", "long"],
  [/шорт/i, "short (?:passage|aisle)", "short"],
  [/(^|[^\\p{L}])(мид|мід)/iu, "(?:the )?(?:center|centre|middle)", "mid"],
  [/плент/i, "(?:point|plant)", "site"],
];
export function fixTerms(source, out, dst) {
  if (dst === "en") {
    for (const [has, re, en] of FIX_EN) if (has.test(source)) out = out.replace(new RegExp(`\\b${re}\\b`, "gi"), en);
    return out;
  }
  for (const [has, re, ru, uk] of FIX) if (has.test(source)) out = out.replace(edge(re), (m, pre) => pre + (dst === "uk" ? uk : ru));
  return out;
}

export function glossaryFor(lang) {
  const i = lang === "uk" ? 2 : 1;
  return ALL_TERMS.map((t) => `${t[0]} = ${t[i]}`).join("; ");
}

// Whisper's usual mishearings of callouts in English.
export function fixHeard(text, lang) {
  if (lang !== "en") return text;
  return text.replace(/\b(?:be|bee)[- ]site\b/gi, "B site").replace(/\bay[- ]site\b/gi, "A site").replace(/\b(?:a|the) wp\b/gi, "AWP");
}
