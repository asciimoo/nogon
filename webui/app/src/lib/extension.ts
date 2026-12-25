export type ExtensionBrowser = 'firefox' | 'chrome' | 'safari';

export const extensionLinks: Record<
  ExtensionBrowser,
  { browserName: string; label: string; href: string }
> = {
  firefox: {
    browserName: 'Firefox',
    label: 'Firefox extension',
    href: 'https://addons.mozilla.org/en-US/firefox/addon/nogon/',
  },
  chrome: {
    browserName: 'Chrome / Edge',
    label: 'Chrome extension',
    href: 'https://chromewebstore.google.com/detail/nogon/cciilamhchpmbdnniabclekddabkifhb',
  },
  safari: {
    browserName: 'Safari',
    label: 'Install for Safari',
    href: 'https://nogon.eu/docs/browser-extension#safari',
  },
};

export function detectExtensionBrowser(userAgent: string): ExtensionBrowser | null {
  if (/firefox\//i.test(userAgent)) return 'firefox';
  if (/chrome\/|chromium\//i.test(userAgent)) return 'chrome';
  if (/\bVersion\/\S+ (?:Mobile\/\S+ )?Safari\//.test(userAgent)) return 'safari';
  return null;
}
