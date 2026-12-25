import { extractPageData, extractPageState } from '../modules/extract';

type Connection = { baseURL: string; token: string };

declare function GM_getValue(key: string): Connection | undefined;
declare function GM_setValue(key: string, value: Connection): void;
declare function GM_registerMenuCommand(label: string, callback: () => void): void;
declare const GM: {
  xmlHttpRequest(options: {
    url: string;
    method: 'POST';
    headers: Record<string, string>;
    data: string;
    anonymous: true;
    redirect: 'error';
    timeout: number;
  }): Promise<{ status: number }>;
};

const connectionKey = 'nogonConnection';
const supportedContentTypes = new Set(['text/html', 'application/xhtml+xml', 'text/plain']);

function configureConnection(): Connection | undefined {
  const previous = GM_getValue(connectionKey);
  const enteredURL = prompt('Nogon server address, including any path prefix', previous?.baseURL);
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
  const connection = { baseURL: base.href, token: token.trim() };
  GM_setValue(connectionKey, connection);
  return connection;
}

async function savePage() {
  if (!supportedContentTypes.has(document.contentType)) {
    alert('Nogon can save HTML and plain text pages from this menu.');
    return;
  }

  const connection = GM_getValue(connectionKey) ?? configureConnection();
  if (!connection) return;

  const url = new URL('api/add', connection.baseURL).href;
  const page = extractPageData(extractPageState());
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (connection.token) headers.Authorization = `Bearer ${connection.token}`;

  try {
    const response = await GM.xmlHttpRequest({
      url,
      method: 'POST',
      headers,
      data: JSON.stringify({ url: page.url, title: page.title, text: page.text, html: page.html }),
      anonymous: true,
      redirect: 'error',
      timeout: 30_000,
    });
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

GM_registerMenuCommand('Save this page to Nogon', savePage);
GM_registerMenuCommand('Configure Nogon', configureConnection);
