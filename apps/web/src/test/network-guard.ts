/**
 * Unit tests give the same result whatever is listening on this machine: nothing they do reaches the network.
 *
 * jsdom's address is http://localhost:3000, the port the API uses in development, and the app calls the API by
 * relative path. A call a test did not mock used to go there for real. With the port free it was refused, which
 * most pages tolerate; with an API running it was answered, and a signed-in call that got a 401 would try to
 * refresh the session and then leave for /login (src/api/client.ts).
 *
 * So the ways out of jsdom are closed here: XMLHttpRequest (what axios uses), fetch and WebSocket. jsdom loads no
 * scripts, styles, images or frames unless it is asked to. A request that reaches one of the three was not mocked:
 * it is refused with an error that names it, and the test that sent it fails.
 */

const refused: string[] = [];

/** The requests refused since the last call, oldest first. Clears the list. */
export function takeUnmockedRequests(): string[] {
  return refused.splice(0);
}

function refuse(request: string): Error {
  refused.push(request);
  return new Error(`Unmocked request: ${request}. Unit tests cannot reach the network; mock the API call that sends it.`);
}

export function blockNetwork(): void {
  // Assigned, not stubbed: `vi.restoreAllMocks()` and `vi.unstubAllGlobals()` in a test cannot bring the real ones back.
  // XMLHttpRequest and WebSocket are checked for because a file that asks for the node environment has neither.
  if (typeof XMLHttpRequest !== 'undefined') {
    class BlockedXMLHttpRequest extends XMLHttpRequest {
      override open(method: string, url: string | URL): never {
        throw refuse(`${method.toUpperCase()} ${url}`);
      }
    }
    Object.assign(globalThis, { XMLHttpRequest: BlockedXMLHttpRequest });
  }
  if (typeof WebSocket !== 'undefined') {
    const BlockedWebSocket = new Proxy(WebSocket, {
      construct(_target, [url]): never {
        throw refuse(`WebSocket ${url}`);
      },
    });
    Object.assign(globalThis, { WebSocket: BlockedWebSocket });
  }
  const blockedFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<never> => {
    const request = input instanceof Request ? input : null;
    return Promise.reject(refuse(`${(init?.method ?? request?.method ?? 'GET').toUpperCase()} ${request?.url ?? input}`));
  };
  Object.assign(globalThis, { fetch: blockedFetch });
}

// Kept from before any test runs: a test may switch to fake timers and leave them on.
const realSetTimeout = globalThis.setTimeout;

/** For the shared `afterEach`: fails the test that sent a request nothing answered. */
export async function failOnUnmockedRequests(): Promise<void> {
  // A call started as the test ended is still inside axios's promise chain. One turn of the event loop lets it
  // arrive, so it counts against this test and not the next one.
  await new Promise((resolve) => realSetTimeout(resolve, 0));
  const requests = [...new Set(takeUnmockedRequests())];
  if (requests.length === 0) return;
  throw new Error(
    `${requests.length === 1 ? 'A request was' : `${requests.length} requests were`} not mocked:\n` +
      requests.map((request) => `  ${request}\n`).join('') +
      'Unit tests cannot reach the network. Mock the call behind each one: vi.mock the hook that sends it, ' +
      "or vi.mock('@/api/client') for a test of the client itself.",
  );
}
