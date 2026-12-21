export type ParsedVersion = { major: number; minor: number; patch: number };

export function parseVersion(value: string): ParsedVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(value.trim());
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

function compareVersions(a: ParsedVersion, b: ParsedVersion): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

type Comparator = (version: ParsedVersion) => boolean;

function parseComparator(token: string): Comparator | null {
  const raw = token.trim();
  if (raw === '' || raw === '*' || raw === 'x' || raw === 'X' || raw === 'latest') return () => true;
  if (/^(file:|git\+|github:|gitlab:|bitbucket:|https?:|workspace:|link:|portal:)/i.test(raw)) return null;
  let spec = raw;
  if (spec.startsWith('npm:')) {
    const at = spec.lastIndexOf('@');
    if (at <= 'npm:'.length - 1) return () => true;
    spec = spec.slice(at + 1);
  }
  const wildcard = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?\.(?:x|X|\*)$/.exec(spec);
  if (wildcard) {
    const major = Number(wildcard[1]);
    const minor = wildcard[2] !== undefined ? Number(wildcard[2]) : null;
    return (version) =>
      version.major === major && (minor === null || version.minor === minor);
  }
  if (/^\d+$/.test(spec)) {
    const major = Number(spec);
    return (version) => version.major === major;
  }
  if (/^\d+\.\d+$/.test(spec)) {
    const [major, minor] = spec.split('.').map(Number);
    return (version) => version.major === major && version.minor === minor;
  }
  const operator = /^(\^|~|>=|<=|>|<|=)?\s*(.+)$/.exec(spec);
  if (!operator) return null;
  const base = parseVersion(operator[2]);
  if (!base) return null;
  switch (operator[1] ?? '') {
    case '^':
      if (base.major > 0) {
        return (version) => version.major === base.major && compareVersions(version, base) >= 0;
      }
      if (base.minor > 0) {
        return (version) =>
          version.major === 0 && version.minor === base.minor && compareVersions(version, base) >= 0;
      }
      return (version) => compareVersions(version, base) === 0;
    case '~':
      return (version) =>
        version.major === base.major &&
        version.minor === base.minor &&
        compareVersions(version, base) >= 0;
    case '>=':
      return (version) => compareVersions(version, base) >= 0;
    case '>':
      return (version) => compareVersions(version, base) > 0;
    case '<=':
      return (version) => compareVersions(version, base) <= 0;
    case '<':
      return (version) => compareVersions(version, base) < 0;
    default:
      return (version) => compareVersions(version, base) === 0;
  }
}

export function satisfiesVersion(installed: string, range: string): boolean | null {
  const version = parseVersion(installed);
  if (!version) return null;
  const alternatives = range.split('||').map((part) => part.trim());
  if (alternatives.some((part) => part === '')) return null;
  const groups: Comparator[][] = [];
  for (const alternative of alternatives) {
    const tokens = alternative.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return null;
    const comparators: Comparator[] = [];
    for (const token of tokens) {
      const comparator = parseComparator(token);
      if (!comparator) return null;
      comparators.push(comparator);
    }
    groups.push(comparators);
  }
  return groups.some((comparators) => comparators.every((comparator) => comparator(version)));
}
