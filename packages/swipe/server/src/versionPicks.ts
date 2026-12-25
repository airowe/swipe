// Which of the versions on screen a request names. A bare number counts only
// where it cannot be a quantity: "like 2 but darker" is a pick, "2 columns" is not.

const WORDS = ['one', 'two', 'three', 'four'];
const ORDINALS: Readonly<Record<string, number>> = {
  first: 1,
  '1st': 1,
  second: 2,
  '2nd': 2,
  third: 3,
  '3rd': 3,
  fourth: 4,
  '4th': 4,
};

const NOT_A_MEASURE = String.raw`(?![\w%-]|[.:]\d)`;
const DIGITS = String.raw`\d+${NOT_A_MEASURE}`;
const MORE_NUMBERS = String.raw`(?:\s*(?:,\s*(?:and\s+|or\s+)?|&\s*|\+\s*|\s(?:and|or)\s+)#?${DIGITS})*`;

const LABELLED = new RegExp(
  String.raw`(?:\b(?:versions?|options?|variants?|number|v)\s*#?|#)(\d+|${WORDS.join('|')})${NOT_A_MEASURE}(${MORE_NUMBERS})`,
  'gi',
);
const ORDINAL = new RegExp(
  String.raw`\b(${Object.keys(ORDINALS).join('|')})\s+(?:one|version|option|variant)\b`,
  'gi',
);
const BARE = new RegExp(String.raw`(?<![\w#.:-])${DIGITS}${MORE_NUMBERS}`, 'g');

const PICKING_WORD =
  /(?:^|\b(?:like|use|pick|choose|take|keep|want|prefer|love|try|do|make|mix|combine|merge|between|from|than|(?:go|start) with|back to|(?:based|build) on|(?:mix|combine|merge) #?\d+ with))\s*$/i;
const END_OF_PICK =
  /^\s*(?:$|[.,!?;:)](?:\s|$)|(?:but|and|or|with|without|instead|please|again|except|though|plus|is|was|looks|as|because|since|best|then)\b)/i;
const COMPARATIVE = /^\s+(?:(?:more|less)\s+\w*[^\Ws]|(\w+er))(?=\s*(?:$|[.,!?;]|(?:and|but|please|with|than)\b))/i;
const NOUNS_IN_ER = new Set([
  'banner', 'border', 'container', 'corner', 'divider', 'drawer', 'footer', 'header', 'layer', 'number', 'picker',
  'slider', 'spinner',
]);

function endsPick(rest: string): boolean {
  if (END_OF_PICK.test(rest)) return true;
  const comparative = COMPARATIVE.exec(rest);
  return comparative !== null && !NOUNS_IN_ER.has((comparative[1] ?? '').toLowerCase());
}

function numbersIn(text: string): number[] {
  return Array.from(text.matchAll(/\d+/g), ([digits]) => Number.parseInt(digits, 10));
}

function labelledPicks(text: string): number[] {
  return Array.from(text.matchAll(LABELLED)).flatMap((match) => {
    const [all, first, others] = match;
    const word = WORDS.indexOf(first.toLowerCase());
    const number = word === -1 ? Number.parseInt(first, 10) : word + 1;
    return endsPick(text.slice(match.index + all.length)) ? [number, ...numbersIn(others)] : [number];
  });
}

function ordinalPicks(text: string): number[] {
  return Array.from(text.matchAll(ORDINAL), ([, ordinal]) => ORDINALS[ordinal.toLowerCase()]);
}

function barePicks(text: string): number[] {
  return Array.from(text.matchAll(BARE)).flatMap((match) => {
    const picked = PICKING_WORD.test(text.slice(0, match.index)) && endsPick(text.slice(match.index + match[0].length));
    return picked ? numbersIn(match[0]) : [];
  });
}

export function pickedVersions(complaint: string, count: number): number[] {
  const picks = new Set([...labelledPicks(complaint), ...ordinalPicks(complaint), ...barePicks(complaint)]);
  return Array.from(picks)
    .filter((number) => number >= 1 && number <= count)
    .sort((a, b) => a - b);
}
