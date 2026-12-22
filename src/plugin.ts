import type { AuthObject, ClerkClient, ClerkOptions } from '@clerk/backend';
import {
  type AuthenticateRequestOptions,
  type AuthOptions,
  type GetAuthFnNoRequest,
  type RequestState,
} from '@clerk/backend/internal';
import { getAuthObjectForAcceptedToken } from '@clerk/backend/internal';
import { Elysia } from 'elysia';
import { clerkClient } from './clerkClient';
import * as constants from './constants';
import { patchRequest } from './utils';

export type ElysiaClerkOptions = Omit<AuthenticateRequestOptions, 'acceptsToken'>;

type ElysiaClerkContext = {
  auth: GetAuthFnNoRequest;
  clerk: ClerkClient;
  __internal_clerkRequestState: RequestState<any>;
};

type IsElysia1 = 'resolve' extends keyof Elysia ? true : false;
type ByElysiaVersion<V1, V2> = IsElysia1 extends true ? V1 : V2;
type ClerkContextKey = ByElysiaVersion<'resolve', 'derive'>;

type ClerkSingleton = Omit<Elysia['~Singleton'], 'decorator'> & {
  decorator: { clerk: ClerkClient };
};

type ClerkEphemeral = Omit<Elysia['~Ephemeral'], ClerkContextKey | 'response'> &
  Record<ClerkContextKey, ElysiaClerkContext> & {
    response: { 200: Response };
  };

export type ElysiaClerkPlugin = Elysia<
  '',
  ByElysiaVersion<ClerkSingleton, 'local'>,
  ByElysiaVersion<Elysia['~Definitions'], ClerkSingleton>,
  ByElysiaVersion<Elysia['~Metadata'], Elysia['~Definitions']>,
  ByElysiaVersion<{}, Elysia['~Metadata']>,
  ByElysiaVersion<ClerkEphemeral, {}>,
  ByElysiaVersion<Elysia['~Volatile'], ClerkEphemeral>
>;

function resolveClerkOptions(options?: ElysiaClerkOptions): ClerkOptions {
  return {
    secretKey: options?.secretKey ?? constants.SECRET_KEY,
    publishableKey: options?.publishableKey ?? constants.PUBLISHABLE_KEY,
    apiUrl: options?.apiUrl ?? constants.API_URL,
    apiVersion: options?.apiVersion ?? constants.API_VERSION,
    jwtKey: options?.jwtKey ?? constants.JWT_KEY,
    audience: options?.audience,
    proxyUrl: options?.proxyUrl,
    domain: options?.domain,
    isSatellite: options?.isSatellite,
    sdkMetadata: constants.SDK_METADATA,
    machineSecretKey: options?.machineSecretKey ?? constants.MACHINE_SECRET_KEY,
    telemetry: {
      disabled: constants.TELEMETRY_DISABLED,
      debug: constants.TELEMETRY_DEBUG,
    },
  };
}

function collectSetCookies(headers: Headers): string[] {
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie();
  }
  const cookies: string[] = [];
  headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') {
      cookies.push(value);
    }
  });
  return cookies;
}

function appendSetCookies(
  target: Record<string, string | number | string[] | undefined>,
  incoming: string[],
): void {
  if (incoming.length === 0) {
    return;
  }
  const existing = target['set-cookie'];
  const merged = [
    ...(Array.isArray(existing) ? existing : existing !== undefined ? [String(existing)] : []),
    ...incoming,
  ];
  target['set-cookie'] = merged.length === 1 ? merged[0] : merged;
}

function buildRedirectHeaders(
  existingHeaders: Record<string, string | number | string[] | undefined>,
  clerkHeaders: Headers,
  setCookies: string[],
): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(existingHeaders)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else if (key.toLowerCase() === 'set-cookie') {
      headers.append(key, String(value));
    } else {
      headers.set(key, String(value));
    }
  }
  clerkHeaders.forEach((value, key) => {
    if (key.toLowerCase() !== 'set-cookie') {
      headers.set(key, value);
    }
  });
  for (const cookie of setCookies) {
    headers.append('set-cookie', cookie);
  }
  return headers;
}

export function clerkPlugin(options?: ElysiaClerkOptions): ElysiaClerkPlugin {
  const resolvedClerkOptions = resolveClerkOptions(options);
  const resolvedClerkClient = clerkClient(resolvedClerkOptions);

  const resolveAuth = async ({ request }: { request: Request }): Promise<ElysiaClerkContext> => {
    const requestState = await resolvedClerkClient.authenticateRequest(patchRequest(request), {
      ...options,
      ...resolvedClerkOptions,
      acceptsToken: 'any',
    });

    // Cast needed: TypeScript cannot verify a single function implementation
    // against GetAuthFnNoRequest's multiple overloads. Runtime correctness is
    // ensured by getAuthObjectForAcceptedToken narrowing based on acceptsToken.
    const auth = ((authOptions?: AuthOptions) => {
      const authObject = requestState.toAuth({
        treatPendingAsSignedOut: authOptions?.treatPendingAsSignedOut,
      });
      return getAuthObjectForAcceptedToken({
        authObject: authObject as AuthObject,
        acceptsToken: authOptions?.acceptsToken,
      });
    }) as GetAuthFnNoRequest;

    return {
      auth,
      clerk: resolvedClerkClient,
      __internal_clerkRequestState: requestState,
    };
  };

  const handleClerkHeaders = ({
    __internal_clerkRequestState,
    set,
  }: {
    __internal_clerkRequestState: RequestState<any>;
    set: { headers: Record<string, string | number | string[] | undefined> };
  }) => {
    const setCookies = collectSetCookies(__internal_clerkRequestState.headers);
    const locationHeader = __internal_clerkRequestState.headers.get('location');

    if (locationHeader) {
      const headers = buildRedirectHeaders(
        set.headers,
        __internal_clerkRequestState.headers,
        setCookies,
      );
      return new Response(null, { status: 307, headers });
    }

    __internal_clerkRequestState.headers.forEach((value, key) => {
      if (key.toLowerCase() !== 'set-cookie') {
        set.headers[key] = value;
      }
    });
    appendSetCookies(set.headers, setCookies);

    if (__internal_clerkRequestState.status === 'handshake') {
      throw new Error('Clerk: Unexpected handshake without redirect');
    }
  };

  const base = new Elysia({
    name: 'elysia-clerk',
    seed: {
      ...options,
      secretKey: resolvedClerkOptions.secretKey,
      publishableKey: resolvedClerkOptions.publishableKey,
    },
  }).decorate('clerk', resolvedClerkClient);

  const isV1 = 'resolve' in Elysia.prototype;
  const plugin = isV1
    ? (base as any).resolve(resolveAuth).onBeforeHandle(handleClerkHeaders).as('scoped')
    : base
        .derive(resolveAuth)
        .onBeforeHandle(handleClerkHeaders as any)
        .as('plugin');

  return plugin as unknown as ElysiaClerkPlugin;
}
