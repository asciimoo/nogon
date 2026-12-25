export interface IndexingRules {
  allow: (RegExp | null)[];
  skip: (RegExp | null)[];
}

export function compilePatterns(patterns: string[]): (RegExp | null)[] {
  return patterns.map((pattern) => {
    try {
      let flags = 'u';
      if (pattern.startsWith('(?i)')) {
        pattern = pattern.slice(4);
        flags = 'ui';
      }
      return new RegExp(pattern, flags);
    } catch {
      // Some Go patterns cannot be evaluated in JavaScript.
      return null;
    }
  });
}

export function isURLSkipped(url: string, rules: IndexingRules): boolean {
  return (
    (rules.allow.length > 0 && !rules.allow.some((re) => re === null || re.test(url))) ||
    rules.skip.some((re) => re?.test(url))
  );
}

export function isPageSkipped(url: string, sourceURL: string, rules: IndexingRules): boolean {
  return isURLSkipped(url, rules) || isURLSkipped(sourceURL.split('#', 1)[0], rules);
}
