import React, {useEffect, useSyncExternalStore} from 'react';
import {useAdvancedFeature} from '../../core/advanced/advancedFeatures';
import {apiClient} from '../../core/http/apiClient';
import {toAppApiError} from '../../core/http/apiError';
import {publicApiClient} from '../../core/http/transport';

const BASE = '/api/v1/advanced';
const RADIUS_METERS = 10_000;
const TYPING_MS = 350;
/** One or two letters say too little for a search by meaning. */
const QUERY_MIN = 3;
export const QUERY_MAX = 200;
export const MESSAGE_MAX = 500;
const MESSAGES_MAX = 10;
const CHAT_MAX = 3000;

export interface FoundDish {
  menuItemId: string;
  kitchenId: string;
  itemName: string;
  kitchenName: string;
  foodType: string | null;
  imageUrl: string | null;
  pricePaise: number;
  distanceMeters: number | null;
}
export interface SearchAnswer {
  /** What the server understood, such as "no onion garlic". */
  lookingFor: string[];
  dishes: FoundDish[];
}
export interface ChatMessage {
  role: 'USER' | 'ASSISTANT';
  text: string;
}
export interface Place {
  latitude: number;
  longitude: number;
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function parseDish(value: unknown): FoundDish[] {
  const raw = record(value);
  const menuItemId = text(raw?.menuItemId);
  const itemName = text(raw?.itemName);
  if (!raw || !menuItemId || !itemName || typeof raw.pricePaise !== 'number' || !(raw.pricePaise > 0)) {
    return [];
  }
  return [
    {
      menuItemId,
      itemName,
      pricePaise: raw.pricePaise,
      kitchenId: text(raw.kitchenId),
      kitchenName: text(raw.kitchenName),
      foodType: text(raw.foodType) || null,
      imageUrl: text(raw.imageUrl).startsWith('https://') ? text(raw.imageUrl) : null,
      distanceMeters: typeof raw.distanceMeters === 'number' && raw.distanceMeters >= 0 ? raw.distanceMeters : null,
    },
  ];
}

export function parseSearchAnswer(value: unknown): SearchAnswer {
  const raw = record(value);
  if (!raw || !Array.isArray(raw.dishes)) {
    throw new Error('SMART_SEARCH_INVALID_RESPONSE');
  }
  const phrases = record(raw.plan)?.matchedPhrases;
  return {
    lookingFor: Array.isArray(phrases) ? [...new Set(phrases.map(text).filter(Boolean))] : [],
    dishes: raw.dishes.flatMap(parseDish),
  };
}

/** The newest messages the server takes: at most ten, 3,000 letters together, starting with the customer. */
export function messagesToSend(messages: readonly ChatMessage[]): ChatMessage[] {
  const kept: ChatMessage[] = [];
  let length = 0;
  for (const message of [...messages].reverse()) {
    const words = message.text.slice(0, MESSAGE_MAX);
    length += words.length;
    if (kept.length === MESSAGES_MAX || length > CHAT_MAX) {
      break;
    }
    kept.unshift({role: message.role, text: words});
  }
  while (kept[0]?.role === 'ASSISTANT') {
    kept.shift();
  }
  return kept;
}

export const smartSearchApi = {
  async dishes(query: string, {latitude, longitude}: Place, signal?: AbortSignal): Promise<SearchAnswer> {
    const params = {q: query.slice(0, QUERY_MAX), latitude, longitude, radiusMeters: RADIUS_METERS};
    return parseSearchAnswer((await publicApiClient.get<unknown>(`${BASE}/semantic-search/dishes`, {params, signal})).data);
  },
  async ask(messages: readonly ChatMessage[], {latitude, longitude}: Place): Promise<{reply: string; dishes: FoundDish[]}> {
    const {data} = await apiClient.post<unknown>(`${BASE}/ai-search/dishes`, {
      messages: messagesToSend(messages),
      latitude,
      longitude,
      radiusMeters: RADIUS_METERS,
    });
    const {dishes} = parseSearchAnswer(data);
    return {
      dishes,
      reply:
        text(record(data)?.reply) ||
        (dishes.length ? 'Here are some dishes near you.' : 'I couldn’t find a dish like that near you. Try other words.'),
    };
  },
};

/** Dishes by meaning for what is typed; null while typing, on any failure and when nothing was found: the normal search shows then. */
export function useSmartSearch(query: string, place: Place | null): SearchAnswer | null {
  const on = useAdvancedFeature('semantic-search');
  const [answer, setAnswer] = React.useState<{key: string; found: SearchAnswer} | null>(null);
  const {latitude, longitude} = place ?? {};
  const wanted = on && latitude !== undefined && longitude !== undefined && query.length >= QUERY_MIN;
  const key = wanted ? `${query}|${latitude}|${longitude}` : null;
  useEffect(() => {
    if (!key || latitude === undefined || longitude === undefined) {
      return undefined;
    }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      smartSearchApi.dishes(query, {latitude, longitude}, abort.signal).then(
        found => abort.signal.aborted || setAnswer({key, found}),
        () => undefined,
      );
    }, TYPING_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [key, latitude, longitude, query]);
  return answer && answer.key === key && answer.found.dishes.length ? answer.found : null;
}

// The feature list cannot tell that the AI provider is not set up; only the first question can (503 AI_SEARCH_NOT_CONFIGURED).
let notSetUp = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function resetAskCravesForTests(): void {
  notSetUp = false;
}

/** True while Ask Craves can be offered. */
export function useAskCravesOn(): boolean {
  const on = useAdvancedFeature('ai-search');
  return useSyncExternalStore(subscribe, () => !notSetUp) && on;
}

/** What to tell the customer; also hides every way into Ask Craves when it turns out not to be set up. */
export function askCravesProblem(cause: unknown): string {
  const error = toAppApiError(cause);
  if (error.code === 'AI_SEARCH_NOT_CONFIGURED') {
    notSetUp = true;
    listeners.forEach(listener => listener());
    return 'Ask Craves is not ready yet. Please use search for now.';
  }
  return error.code === 'AI_SEARCH_RATE_LIMITED' || error.status === 429
    ? 'That’s a lot of messages. Wait a minute, then try again.'
    : error.message;
}
