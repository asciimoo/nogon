import { extractPageData, extractPageState, getPageURL, type PageData } from '../modules/extract';
import { compilePatterns, isPageSkipped } from '../modules/rules';

type Connection = { baseURL: string; token: string; automaticCapture?: boolean };

declare function GM_getValue(key: string): Connection | undefined;
declare function GM_setValue(key: string, value: Connection): void;
declare function GM_registerMenuCommand(label: string, callback: () => void): void;
declare const GM: {
  xmlHttpRequest(options: {
    url: string;
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    data?: string;
    anonymous: true;
    redirect: 'error';
    timeout: number;
    nocache: boolean;
  }): Promise<{ status: number; responseText: string }>;
};

const connectionKey = 'nogonConnection';
const supportedContentTypes = new Set(['text/html', 'application/xhtml+xml', 'text/plain']);

function getAutomaticConnection(): Connection | undefined {
  const connection = GM_getValue(connectionKey);
  return connection?.automaticCapture === false ? undefined : connection;
}

function configureConnection(): Connection | undefined {
  const previous = GM_getValue(connectionKey);
  const enteredURL = prompt(
    previous
      ? 'Nogon server address, including any path prefix'
      : 'Enter your Nogon server address, including any path prefix. Nogon will automatically save pages you open after setup.',
    previous?.baseURL,
  );
  if (enteredURL === null) return;

  let base: URL;
  try {
    base = new URL(enteredURL.trim());
    if (
      (base.protocol !== 'https:' && base.protocol !== 'http:') ||
      base.username ||
      base.password ||
      base.search ||
      base.hash
    ) {
      throw new Error('Invalid Nogon server address');
    }
  } catch {
    alert(
      'Enter an HTTP or HTTPS Nogon server address without credentials, a query, or a fragment.',
    );
    return;
  }

  const token = prompt('Nogon access token. Leave this blank if your server has no token.');
  if (token === null) return;

  if (!base.pathname.endsWith('/')) base.pathname += '/';
  const connection = {
    baseURL: base.href,
    token: token.trim(),
    automaticCapture: GM_getValue(connectionKey)?.automaticCapture ?? true,
  };
  GM_setValue(connectionKey, connection);
  return connection;
}

function request(connection: Connection, endpoint: 'api/add' | 'api/rules', data?: string) {
  const headers: Record<string, string> = {};
  if (connection.token) headers.Authorization = `Bearer ${connection.token}`;
  if (data !== undefined) headers['Content-Type'] = 'application/json';

  return GM.xmlHttpRequest({
    url: new URL(endpoint, connection.baseURL).href,
    method: data === undefined ? 'GET' : 'POST',
    headers,
    data,
    anonymous: true,
    redirect: 'error',
    timeout: 30_000,
    nocache: data === undefined,
  });
}

function submitPage(connection: Connection, { url, title, text, html }: PageData) {
  return request(connection, 'api/add', JSON.stringify({ url, title, text, html }));
}

async function savePage() {
  if (!supportedContentTypes.has(document.contentType)) {
    alert('Nogon can save HTML and plain text pages from this menu.');
    return;
  }

  const connection = GM_getValue(connectionKey) ?? configureConnection();
  if (!connection) return;

  try {
    const response = await submitPage(connection, extractPageData(extractPageState()));
    if (response.status === 201) {
      alert('Page saved to Nogon.');
    } else if (response.status === 406) {
      alert('Nogon skipped this page under its indexing rules.');
    } else {
      alert(`Nogon could not save the page (HTTP ${response.status}).`);
    }
  } catch {
    alert(
      'Could not reach Nogon. Check the server address and allow the connection in Tampermonkey.',
    );
  }
}

function toggleAutomaticCapture() {
  const connection = GM_getValue(connectionKey);
  if (!connection) {
    alert('Choose Configure Nogon to set your server first.');
    return;
  }

  const enabled = connection.automaticCapture === false;
  if (
    enabled &&
    !confirm(`Send pages you open to ${connection.baseURL}, including pages behind a login?`)
  ) {
    return;
  }
  GM_setValue(connectionKey, { ...connection, automaticCapture: enabled });
  alert(
    enabled
      ? 'Automatic capture is on for pages you load from now on.'
      : 'Automatic capture is off.',
  );
}

function isPatternList(patterns: unknown): patterns is string[] {
  return Array.isArray(patterns) && patterns.every((pattern) => typeof pattern === 'string');
}

async function captureAutomatically() {
  const connection = getAutomaticConnection();
  if (!connection || document.hidden) return;
  const visitedURL = window.location.href.split('#', 1)[0];
  const canonicalURL = getPageURL();
  const serverOrigin = originForCapture(connection.baseURL);
  if ([visitedURL, canonicalURL].some((url) => originForCapture(url) === serverOrigin)) return;

  try {
    const response = await request(connection, 'api/rules');
    if (response.status !== 200) return;
    const rules = JSON.parse(response.responseText);
    if (!isPatternList(rules?.allow) || !isPatternList(rules?.skip)) return;

    const allow = compilePatterns(rules.allow);
    const skip = compilePatterns(rules.skip);
    if (allow.includes(null) || skip.includes(null)) return;
    if (isPageSkipped(canonicalURL, visitedURL, { allow, skip })) return;

    const current = getAutomaticConnection();
    if (
      !current ||
      current.baseURL !== connection.baseURL ||
      current.token !== connection.token ||
      document.hidden ||
      window.location.href.split('#', 1)[0] !== visitedURL ||
      getPageURL() !== canonicalURL
    ) {
      return;
    }
    await submitPage(connection, extractPageData(extractPageState()));
  } catch {
    // Leave the page unsaved if the rule check or request fails.
  }
}

function originForCapture(rawURL: string) {
  const url = new URL(rawURL);
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  return url.origin;
}

function startAutomaticCapture() {
  if (!getAutomaticConnection() || !supportedContentTypes.has(document.contentType)) {
    return;
  }
  if (!document.hidden) {
    void captureAutomatically();
    return;
  }

  function onVisibilityChange() {
    if (document.hidden) return;
    document.removeEventListener('visibilitychange', onVisibilityChange);
    void captureAutomatically();
  }
  document.addEventListener('visibilitychange', onVisibilityChange);
}

GM_registerMenuCommand('Save this page to Nogon', savePage);
GM_registerMenuCommand('Configure Nogon', configureConnection);
GM_registerMenuCommand('Toggle automatic capture', toggleAutomaticCapture);
startAutomaticCapture();
