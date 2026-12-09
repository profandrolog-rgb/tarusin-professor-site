// Groups recognized lab rows by study type. The panel named by recognition wins;
// rows without one (older scans, cached results) are classified by analyte, unit and neighbours.
// No lookbehind here: this file is also bundled for the browser.

export const OTHER_LAB_GROUP = 'Прочие анализы';

const G = {
  cbc: 'Клинический анализ крови',
  bio: 'Биохимический анализ крови',
  horm: 'Гормональный профиль',
  coag: 'Коагулограмма',
  onco: 'Онкомаркеры',
  vit: 'Витамины и микроэлементы',
  inf: 'Инфекции и иммунология',
  urine: 'Общий анализ мочи',
  urineBio: 'Биохимический анализ мочи',
  orgAcids: 'Органические кислоты мочи',
  amino: 'Аминокислоты',
  fatty: 'Жирные кислоты',
  sperm: 'Спермограмма',
  spermExtra: 'Дополнительные исследования эякулята',
  prostate: 'Секрет простаты',
  stool: 'Анализ кала',
  micro: 'Посевы, мазки, ПЦР',
  markers: 'Микробные маркеры (ГХ-МС)',
} as const;

/** Display order of the known groups. */
export const LAB_GROUP_TITLES: string[] = Object.values(G);

const norm = (s: unknown) =>
  ` ${String(s ?? '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim()} `;

const PANEL_RULES: Array<[string, RegExp]> = [
  [G.spermExtra, / mar | мар тест|фрагментац| hba |активн\S* форм\S* кислород| афк |антиспермальн/],
  [G.sperm, /спермограмм|эякулят|сперм/],
  [G.prostate, /секрет\S* (предстательн|простат)|сок\S* простат/],
  [G.cbc, /клиническ\S* анализ\S* крови|общ\S* анализ\S* крови| оак |гематолог|гемограмм|лейкоцитарн| cbc |complete blood/],
  [G.orgAcids, /органическ\S* кислот/],
  [G.urineBio, /биохими\S* .*моч/],
  [G.urine, /анализ\S* мочи| оам | моча | мочи |нечипоренко|зимницк/],
  [G.coag, /коагул|гемостаз|свертыва/],
  [G.bio, /биохими|липид|печеночн|почечн\S* проб|обмен\S* железа|электролит/],
  [G.horm, /гормон|эндокрин|щитовидн|тиреоид/],
  [G.onco, /онкомаркер|опухолев/],
  [G.vit, /витамин|микроэлемент|минерал/],
  [G.stool, / кал | кала |копро|стул/],
  [G.amino, /аминокислот/],
  [G.fatty, /жирн\S* кислот|омега/],
  [G.markers, /микробн\S* маркер|осипов| гх мс |хромато масс/],
  [G.micro, /посев|бактериолог|микробиолог|мазок|мазк| пцр | pcr |флороценоз|андрофлор|фемофлор|микроскопи/],
  [G.inf, /инфекц|серолог|антител|иммунолог|иммунн|гепатит| вич /],
];

/** Known study title for a panel name from the form, or null when it is not a known study. */
export function canonicalLabPanel(panel: unknown): string | null {
  const raw = String(panel ?? '').trim();
  if (!raw) return null;
  if (LAB_GROUP_TITLES.includes(raw)) return raw;
  const n = norm(raw);
  return PANEL_RULES.find(([, re]) => re.test(n))?.[0] ?? null;
}

// File names often name the study, also in transliteration («Spermogramma_14.11.pdf»).
const DOC_RULES: Array<[string, RegExp]> = [
  [G.spermExtra, / mar | dnk | dna | ros | hba /],
  [G.sperm, /spermogram/],
];
function docHint(doc: unknown): string | null {
  const n = norm(String(doc ?? '').replace(/\.[a-z0-9]{2,5}$/i, ''));
  return DOC_RULES.find(([, re]) => re.test(n))?.[0] ?? canonicalLabPanel(n.trim());
}

/** Groups stored before panels existed: the upload placeholder or the first word of the test name. */
export function isLegacyLabGroup(group: unknown, testName: unknown): boolean {
  const g = String(group ?? '').trim();
  if (!g || g === 'Загружено') return true;
  if (LAB_GROUP_TITLES.includes(g) || g === OTHER_LAB_GROUP) return false;
  return g === String(testName ?? '').trim().split(' ')[0];
}

// Checked in this order; `weak` = usual home of the analyte, but the same name occurs in urine.
const ANALYTE_RULES: Array<{ g: string; re: RegExp; weak?: boolean }> = [
  { g: G.spermExtra, re: / mar | мар тест|фрагмент| афк | dfi | hba |гиалурон|акросом|активн\S* форм\S* кислород|антиспермальн/ },
  { g: G.prostate, re: /лецитинов|амилоидн/ },
  { g: G.sperm, re: /сперматозоид|эякулят|сперм|подвижност|прогрессивно|непрогрессивн|неподвижн|морфолог|головк|шейк|хвост|разжижен|агглютинац|агрегац|круглые клетки|жизнеспособн|крюгер|kruger|тератозооспер/ },
  { g: G.inf, re: / igg | igm | iga | ige |антител| anti |hbsag| вич | hiv |сифилис| rpr |гепатит| hcv |интерлейкин|иммуноглобулин/ },
  { g: G.onco, re: / пса | psa |простат\S* специф| афп |фетопротеин| рэа | са 19| са 125| ca 19| ca 125| he4 | nse / },
  { g: G.coag, re: /протромбин| мно | inr | ачтв | аптв |фибриноген| д димер| d димер|d dimer|тромбиновое время|антитромбин/ },
  { g: G.bio, re: /гликир|hba1c| алт | аст | alt | ast |аминотрансфераз| ггт |гамма гт|глутамилтранс|щелочная фосфатаза|холестерин| лпнп | лпвп | лпонп |триглицерид|общий белок|альбумин|мочевина|мочевая кислота|ферритин|железо|трансферрин| ожсс | лжсс |кальций|калий|натрий|хлор|фосфор|магний|амилаза|липаза| лдг |лактатдегидрогеназ| кфк |креатинкиназ|реактивн\S* белок| срб | crp |гомоцистеин|лактат|аммиак|атерогенност| скф |ревматоидн|антистрептолизин|церулоплазмин|липопротеин/ },
  { g: G.cbc, re: /гемоглобин|гематокрит|тромбоцит| соэ |нейтрофил|лимфоцит|моноцит|эозинофил|базофил| mcv | mch | mchc | rdw | mpv | pdw | pct |тромбокрит|ретикулоцит|цветовой показатель|объем эритроцит| hgb | hct | rbc | wbc | plt |палочкоядерн|сегментоядерн/ },
  { g: G.horm, re: /тестостерон|эстрадиол|пролактин| лг | фсг |лютеинизир|фолликулостимул| ттг |тиреотроп| т3 | т4 |тироксин|трийодтиронин|кортизол| дгэа |dhea| гспг | shbg |ингибин| амг |антимюллер|прогестерон|андростендион|инсулин|с пептид| igf | ифр |соматомедин|соматотроп| актг |паратгормон|альдостерон|ренин|лептин| хгч |17 он|17 oh|кальцитонин|мелатонин|адреналин|дофамин|серотонин|метанефрин/ },
  { g: G.vit, re: /витамин|25 oh|25 он|фолиев|фолат|кобаламин| b12 | в12 |цинк|селен| медь | йод / },
  { g: G.urine, re: /удельн\S* вес|относительн\S* плотност|уробилиноген|кетон|нитрит|цилиндр|прозрачност|эпителий (плоский|переходн|почечн)/ },
  { g: G.stool, re: /копро|мышечные волокна|нейтральный жир| мыла |крахмал|клетчатк|йодофильн|стеркобилин|гельминт|простейш|скрытая кровь|кальпротектин|эластаз/ },
  { g: G.micro, re: /посев|рост микрофлор| кое |staphylococcus|streptococcus|escherichia|enterococcus|klebsiella|candida|ureaplasma|mycoplasma|chlamydia|trichomonas|gardnerella|neisseria|lactobacillus|стафилококк|стрептококк|энтерококк|кишечная палочка|уреаплазм|микоплазм|хламиди|трихомон|гарднерелл|гонокок|кандид/ },
  { g: G.fatty, re: /омега|эйкозапентаен|докозагексаен|арахидонов|линолев|линоленов|олеинов|пальмитин|стеаринов|жирн\S* кислот/ },
  { g: G.amino, re: / аланин|аргинин|аспараг|глутами| глицин|гистидин|изолейцин| лейцин|лизин|метионин|фенилаланин| пролин|гидроксипролин| серин|треонин|триптофан|тирозин| валин|цитруллин|орнитин|таурин|цистеин|цистин|карнитин/ },
  { g: G.bio, re: /глюкоза|билирубин|креатинин| белок /, weak: true },
  { g: G.orgAcids, re: /кислота| ат / },
];

const AMBIGUOUS = /лейкоцит|эритроцит|эпители|слизь|бактери| цвет |объем| ph | рн |вязкост|реакция|консистенц|запах|плотност|кристалл|соли /;
const URINE_GROUPS: string[] = [G.urine, G.urineBio, G.orgAcids];

function classifyAnalyte(name: string, unit: string): { g: string; weak?: boolean } | null {
  const n = norm(name);
  const u = String(unit || '').toLowerCase();
  const rule = ANALYTE_RULES.find((r) => r.re.test(n));
  if (rule?.g === G.micro && /кл\s*\/\s*г/.test(u)) return { g: G.markers };
  if (rule) return { g: rule.g, weak: rule.weak };
  if (/лейкоцит|эритроцит/.test(n)) {
    if (/10\s*[\^*еe]?\s*(9|12)|тыс\s*\/\s*мкл|млн\s*\/\s*мкл/.test(u)) return { g: G.cbc };
    if (/млн\.?\s*\/\s*мл/.test(u)) return { g: G.sperm };
  }
  return null;
}

export interface LabGroupInput {
  /** Study name from recognition (or a stored non-legacy group). */
  panel?: string | null;
  name: string;
  unit?: string | null;
  /** Source document: neighbours are looked up inside the same document only. */
  doc?: string | null;
}

/** Group title for every row; rows must come in recognition order. */
export function assignLabGroups(rows: readonly LabGroupInput[]): string[] {
  const out: Array<string | null> = rows.map(() => null);
  const strong: boolean[] = rows.map(() => false);
  const named: boolean[] = rows.map(() => false);
  const weakDefault: Array<string | null> = rows.map(() => null);
  const docOf = (i: number) => rows[i].doc ?? '';

  rows.forEach((r, i) => {
    const panel = String(r.panel ?? '').trim();
    if (panel && panel !== OTHER_LAB_GROUP) {
      out[i] = canonicalLabPanel(panel) ?? panel;
      strong[i] = named[i] = true;
      return;
    }
    const c = classifyAnalyte(r.name, r.unit || '');
    if (c && !c.weak) { out[i] = c.g; strong[i] = true; }
    else if (c) weakDefault[i] = c.g;
  });

  // Per document: what its name says and which study its recognised rows mostly belong to.
  const docs = new Map<string, { hint: string | null; counts: Map<string, number>; total: number }>();
  rows.forEach((r, i) => {
    let d = docs.get(docOf(i));
    if (!d) docs.set(docOf(i), (d = { hint: r.doc ? docHint(r.doc) : null, counts: new Map(), total: 0 }));
    if (strong[i]) { d.counts.set(out[i] as string, (d.counts.get(out[i] as string) || 0) + 1); d.total++; }
  });
  const dominant = (doc: string) => {
    const d = docs.get(doc)!;
    if (d.hint) return d.hint;
    const top = Array.from(d.counts.entries()).sort((a, b) => b[1] - a[1])[0];
    return top && top[1] >= 3 && top[1] / d.total >= 0.7 ? top[0] : null;
  };
  // A lone analyte guessed into another study inside a document named after one study
  // (e.g. «объём» mistaken for MCV in a spermogram) follows the document.
  rows.forEach((_, i) => {
    const d = docs.get(docOf(i))!;
    if (strong[i] && !named[i] && d.hint && out[i] !== d.hint && d.counts.get(out[i] as string) === 1 && d.total >= 4) {
      out[i] = d.hint;
    }
  });

  const nearest = (i: number) => {
    let prev = -1, next = -1;
    for (let j = i - 1; j >= 0; j--) if (strong[j] && docOf(j) === docOf(i)) { prev = j; break; }
    for (let j = i + 1; j < rows.length; j++) if (strong[j] && docOf(j) === docOf(i)) { next = j; break; }
    if (prev < 0 && next < 0) return null;
    const usePrev = next < 0 || (prev >= 0 && i - prev <= next - i);
    const j = usePrev ? prev : next;
    return { g: out[j] as string, dist: Math.abs(i - j) };
  };

  return rows.map((r, i) => {
    if (strong[i]) return out[i] as string;
    const near = nearest(i);
    if (weakDefault[i]) {
      return near && near.dist <= 3 && URINE_GROUPS.includes(near.g) ? near.g : (weakDefault[i] as string);
    }
    const dom = dominant(docOf(i));
    if (dom) return dom;
    if (near && (near.dist <= 2 || AMBIGUOUS.test(norm(r.name)))) return near.g;
    if (/лейкоцит|эритроцит/.test(norm(r.name))) return G.cbc;
    return OTHER_LAB_GROUP;
  });
}

/** Sort key: known studies in their fixed order, then other named panels, then the rest. */
export function labGroupRank(title: string): number {
  if (title === OTHER_LAB_GROUP) return 1000;
  const i = LAB_GROUP_TITLES.indexOf(title);
  return i >= 0 ? i : 500;
}
