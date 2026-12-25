import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';

const bundle = new URL('../../build/userscript/nogon.user.js', import.meta.url);
const save = 'Save this page to Nogon';
const configure = 'Configure Nogon';
const toggleAutomaticCapture = 'Toggle automatic capture';

function tab(
  script,
  {
    answers = [],
    storage = new Map(),
    status = 201,
    rules = () => ({ status: 200, responseText: '{"allow":[],"skip":[]}' }),
    confirm = () => true,
    url = 'https://example.com/article?tracking=1#heading',
    hidden = false,
  } = {},
) {
  const commands = new Map();
  const requests = [];
  const messages = [];
  const location = new URL(url);
  const visibilityListeners = new Set();
  let pageReads = 0;
  const document = {
    baseURI: location.href,
    contentType: 'text/html',
    hidden,
    title: 'Article',
    body: {
      get innerText() {
        pageReads++;
        return 'An example article.';
      },
    },
    documentElement: {
      get innerHTML() {
        pageReads++;
        return '<body>An example article.</body>';
      },
    },
    querySelector: (selector) =>
      selector.includes('canonical') ? { getAttribute: () => '/article' } : null,
    querySelectorAll: () => [],
    addEventListener: (name, callback) => {
      if (name === 'visibilitychange') visibilityListeners.add(callback);
    },
    removeEventListener: (name, callback) => {
      if (name === 'visibilitychange') visibilityListeners.delete(callback);
    },
  };

  vm.runInNewContext(script, {
    URL,
    window: { location },
    document,
    confirm,
    prompt: () => {
      assert.ok(answers.length, 'unexpected setup prompt');
      return answers.shift();
    },
    alert: (message) => messages.push(message),
    GM_getValue: (key) => storage.get(key),
    GM_setValue: (key, value) => storage.set(key, value),
    GM_registerMenuCommand: (label, callback) => commands.set(label, callback),
    GM: {
      xmlHttpRequest: async (request) => {
        requests.push(structuredClone(request));
        if (request.method === 'GET') return rules();
        return { status };
      },
    },
  });

  return {
    requests,
    messages,
    get pageReads() {
      return pageReads;
    },
    show() {
      document.hidden = false;
      visibilityListeners.forEach((callback) => callback());
    },
    async choose(label) {
      assert.ok(commands.has(label), `missing menu command: ${label}`);
      await commands.get(label)();
    },
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

async function configureServer(script, baseURL = 'https://nogon.example/search') {
  const storage = new Map();
  const setupTab = tab(script, { storage, answers: [baseURL, 'token'] });
  await setupTab.choose(configure);
  assert.deepEqual(setupTab.requests, []);
  return storage;
}

test('a configured userscript checks Nogon rules and captures pages automatically by default', async () => {
  const script = await readFile(bundle, 'utf8');
  const storage = await configureServer(script);
  const automaticTab = tab(script, { storage });
  await settle();
  assert.deepEqual(
    automaticTab.requests.map(({ method, url }) => [method, url]),
    [
      ['GET', 'https://nogon.example/search/api/rules'],
      ['POST', 'https://nogon.example/search/api/add'],
    ],
  );
  assert.equal(automaticTab.requests[0].headers.Authorization, 'Bearer token');
  assert.equal(JSON.parse(automaticTab.requests[1].data).url, 'https://example.com/article');

  await automaticTab.choose(toggleAutomaticCapture);
  const subsequentTab = tab(script, { storage });
  await settle();
  assert.deepEqual(subsequentTab.requests, []);
});

test('a saved connection without a capture preference uses the new default', async () => {
  const script = await readFile(bundle, 'utf8');
  const storage = new Map([
    ['nogonConnection', { baseURL: 'https://nogon.example/', token: 'saved-token' }],
  ]);
  const currentTab = tab(script, { storage });
  await settle();

  assert.deepEqual(
    currentTab.requests.map(({ method }) => method),
    ['GET', 'POST'],
  );
});

test('changing the Nogon server preserves an explicit choice to turn off automatic capture', async () => {
  const script = await readFile(bundle, 'utf8');
  const storage = await configureServer(script);
  const setupTab = tab(script, { storage, hidden: true, answers: ['https://other.example', ''] });
  await setupTab.choose(toggleAutomaticCapture);
  await setupTab.choose(configure);

  const nextTab = tab(script, { storage });
  await settle();
  assert.deepEqual(nextTab.requests, []);
  await nextTab.choose(save);
  assert.equal(nextTab.requests[0].url, 'https://other.example/api/add');
});

test('automatic capture waits until a background tab is first shown', async () => {
  const script = await readFile(bundle, 'utf8');
  const storage = await configureServer(script);
  const backgroundTab = tab(script, { storage, hidden: true });
  await settle();
  assert.deepEqual(backgroundTab.requests, []);

  backgroundTab.show();
  await settle();
  backgroundTab.show();
  assert.deepEqual(
    backgroundTab.requests.map(({ method }) => method),
    ['GET', 'POST'],
  );
});

for (const [description, status, responseText] of [
  ['Nogon rules skip the visited URL', 200, '{"allow":[],"skip":["tracking="]}'],
  ['Nogon rules skip the canonical URL', 200, '{"allow":[],"skip":["/article$"]}'],
  ['the allow list excludes the canonical URL', 200, '{"allow":["tracking="],"skip":[]}'],
  ['a Go rule cannot be compiled in JavaScript', 200, '{"allow":[],"skip":["\\\\Aprivate"]}'],
  ['Nogon rejects the rules request', 403, 'Forbidden'],
  ['the rules response is incomplete', 200, '{"allow":[]}'],
]) {
  test(`automatic capture withholds page content when ${description}`, async () => {
    const script = await readFile(bundle, 'utf8');
    const storage = await configureServer(script);
    const currentTab = tab(script, { storage, rules: () => ({ status, responseText }) });
    await settle();

    assert.deepEqual(
      currentTab.requests.map(({ method }) => method),
      ['GET'],
    );
    assert.equal(currentTab.requests[0].data, undefined);
    assert.equal(currentTab.pageReads, 0);
    assert.deepEqual(currentTab.messages, []);
  });
}

test('disabling automatic capture in another tab stops a pending submission', async () => {
  const script = await readFile(bundle, 'utf8');
  const storage = await configureServer(script);
  const pending = Promise.withResolvers();
  const currentTab = tab(script, { storage, rules: () => pending.promise });
  await settle();
  const controlTab = tab(script, { storage, hidden: true });
  await controlTab.choose(toggleAutomaticCapture);
  pending.resolve({ status: 200, responseText: '{"allow":[],"skip":[]}' });
  await settle();

  assert.deepEqual(
    currentTab.requests.map(({ method }) => method),
    ['GET'],
  );
});

test('automatic capture leaves the Nogon interface alone when using a loopback alias', async () => {
  const script = await readFile(bundle, 'utf8');
  const storage = await configureServer(script, 'http://localhost:4433/nogon/');
  const currentTab = tab(script, { storage, url: 'http://127.0.0.1:4433/nogon/?q=research' });
  await settle();
  assert.deepEqual(currentTab.requests, []);
});

test('the installed script saves the rendered page on request and remembers the connection', async () => {
  const script = await readFile(bundle, 'utf8');
  assert.match(script, /^\/\/ ==UserScript==\n/);
  assert.match(script, /^\/\/ @version\s+\d+\.\d+\.\d+$/m);
  const storage = new Map();
  const firstTab = tab(script, {
    answers: ['  https://nogon.example/search  ', '  example-token  '],
    storage,
  });
  assert.deepEqual(firstTab.requests, []);
  await firstTab.choose(save);
  assert.equal(firstTab.requests.length, 1);
  const [request] = firstTab.requests;
  assert.equal(request.url, 'https://nogon.example/search/api/add');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers['Content-Type'], 'application/json');
  assert.equal(request.headers.Authorization, 'Bearer example-token');
  assert.equal(request.anonymous, true);
  assert.equal(request.redirect, 'error');
  assert.deepEqual(JSON.parse(request.data), {
    url: 'https://example.com/article',
    title: 'Article',
    text: 'An example article.',
    html: '<body>An example article.</body>',
  });
  assert.match(firstTab.messages.at(-1), /saved/i);

  await firstTab.choose(toggleAutomaticCapture);
  const nextTab = tab(script, { storage });
  assert.deepEqual(nextTab.requests, []);
  await nextTab.choose(save);
  assert.equal(nextTab.requests[0].url, request.url);
  assert.equal(nextTab.requests[0].headers.Authorization, request.headers.Authorization);
});

test('a tokenless local server can decline a page under its indexing rules', async () => {
  const script = await readFile(bundle, 'utf8');
  const currentTab = tab(script, { answers: ['http://127.0.0.1:4433', ''], status: 406 });

  await currentTab.choose(save);

  const [request] = currentTab.requests;
  assert.equal(request.url, 'http://127.0.0.1:4433/api/add');
  assert.equal(request.headers.Authorization, undefined);
  assert.deepEqual(currentTab.messages, ['Nogon skipped this page under its indexing rules.']);
});

test('cancelling a server change keeps the saved connection and its token together', async () => {
  const script = await readFile(bundle, 'utf8');
  const currentTab = tab(script, {
    answers: ['https://nogon.example', 'first-token', 'https://other.example', null],
  });

  await currentTab.choose(configure);
  await currentTab.choose(configure);
  assert.deepEqual(currentTab.requests, []);
  await currentTab.choose(save);

  const [request] = currentTab.requests;
  assert.equal(request.url, 'https://nogon.example/api/add');
  assert.equal(request.headers.Authorization, 'Bearer first-token');
});

test('an address with embedded credentials is rejected before making a request', async () => {
  const script = await readFile(bundle, 'utf8');
  const currentTab = tab(script, { answers: ['https://user:password@nogon.example'] });

  await currentTab.choose(save);

  assert.deepEqual(currentTab.requests, []);
  assert.match(currentTab.messages.at(-1), /address without credentials/i);
});
