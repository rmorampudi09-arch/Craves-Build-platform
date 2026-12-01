import {z} from 'zod';
import {AppApiError} from '../../../core/http/apiError';
import {httpClient} from '../../../core/http/httpClient';

/** Payment for a plan request does not exist on the server yet. */
export const CUSTOM_PLAN_PAYMENT_AVAILABLE = false;

const BASE = '/api/v1/subscriptions/plan-requests';

const instant = z.string().refine(value => !Number.isNaN(Date.parse(value)));
const moneyValue = z.union([z.string(), z.number()]).transform(value => String(value));
const nullable = <T extends z.ZodTypeAny>(schema: T) =>
  schema.nullable().optional().transform(value => value ?? null);

const planRequestStatus = z.enum([
  'WAITING',
  'READY_TO_PAY',
  'STARTED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED',
]);
const planRequestCloseReason = z.enum([
  'CHEF_REJECTED',
  'CUSTOMER_CANCELLED',
  'CUSTOMER_TIMEOUT',
  'PAYMENT_TIMEOUT',
]);
const planMealStatus = z.enum([
  'WAITING_CHEF',
  'ACCEPTED',
  'SUGGESTED',
  'SWAP_ASKED',
  'REJECTED',
]);
const planSuggestionKind = z.enum(['DISH', 'SLOT', 'DISH_AND_SLOT', 'SWAP']);
const planSuggestionStatus = z.enum(['WAITING_CUSTOMER', 'WAITING_OTHER_CHEF']);
const planLength = z.enum(['WEEKLY', 'FORTNIGHTLY', 'MONTHLY']);
const planSlot = z.enum(['BREAKFAST', 'LUNCH', 'DINNER']);

export type PlanRequestStatus = z.infer<typeof planRequestStatus>;
export type PlanRequestCloseReason = z.infer<typeof planRequestCloseReason>;
export type PlanMealStatus = z.infer<typeof planMealStatus>;
export type PlanSuggestionKind = z.infer<typeof planSuggestionKind>;
export type PlanSuggestionStatus = z.infer<typeof planSuggestionStatus>;
export type PlanLength = z.infer<typeof planLength>;
export type PlanSlot = z.infer<typeof planSlot>;

const configSchema = z.object({
  enabled: z.boolean(),
  chefAnswerHours: z.number(),
  customerAnswerHours: z.number(),
  payHours: z.number(),
});
export type CustomPlanConfig = z.infer<typeof configSchema>;

export const eligibleChefSchema = z.object({
  chefIdentityId: z.string().min(1),
  kitchenId: z.string().min(1),
  kitchenName: z.string(),
  distanceMeters: z.number(),
  full: z.boolean(),
  blockedMenuItemIds: z.array(z.string()),
});
export type EligibleChef = z.infer<typeof eligibleChefSchema>;

export const planRequestSuggestionSchema = z.object({
  id: z.string().min(1),
  kind: planSuggestionKind,
  menuItemId: nullable(z.string()),
  itemName: nullable(z.string()),
  unitPrice: nullable(moneyValue),
  isoDayOfWeek: nullable(z.number()),
  mealSlotCode: nullable(planSlot),
  swapWithMealId: nullable(z.string()),
  note: nullable(z.string()),
  status: planSuggestionStatus,
});
export type PlanRequestSuggestion = z.infer<typeof planRequestSuggestionSchema>;

export const planRequestMealSchema = z.object({
  id: z.string().min(1),
  isoDayOfWeek: z.number(),
  mealSlotCode: planSlot,
  chefIdentityId: z.string().min(1),
  kitchenId: z.string().min(1),
  kitchenName: z.string(),
  menuItemId: z.string().min(1),
  itemName: z.string(),
  quantity: z.number(),
  unitPrice: moneyValue,
  status: planMealStatus,
  answerBy: nullable(instant),
  replacementUsed: z.boolean(),
  suggestion: nullable(planRequestSuggestionSchema),
});
export type PlanRequestMeal = z.infer<typeof planRequestMealSchema>;

const planRequestSchema = z.object({
  id: z.string().min(1),
  status: planRequestStatus,
  closeReason: nullable(planRequestCloseReason),
  billingPeriod: planLength,
  weeks: z.number(),
  deliveryAddressId: z.string().min(1),
  payBy: nullable(instant),
  weeklyPrice: moneyValue,
  totalPrice: moneyValue,
  currency: z.string(),
  createdAt: instant,
  meals: z.array(planRequestMealSchema),
});
export type PlanRequest = z.infer<typeof planRequestSchema>;

function parseOne<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new AppApiError(
      'CUSTOM_PLAN_INVALID_RESPONSE',
      'Your plan request could not be read. Please refresh and try again.',
    );
  }
  return parsed.data;
}

// A row that does not parse (e.g. a newer status) is dropped, never the whole list.
function parseMany<T>(schema: z.ZodType<T>, value: unknown): T[] {
  if (!Array.isArray(value)) {
    return parseOne(z.array(schema), value);
  }
  return value.flatMap(row => {
    const parsed = schema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

const path = (...parts: string[]) =>
  [BASE, ...parts.map(part => encodeURIComponent(part))].join('/');

export interface CreatePlanRequestInput {
  deliveryAddressId: string;
  billingPeriod: PlanLength;
  meals: {
    isoDayOfWeek: number;
    mealSlotCode: PlanSlot;
    chefIdentityId: string;
    menuItemId: string;
    quantity: number;
  }[];
}

export const customPlanApi = {
  async getConfig(signal?: AbortSignal): Promise<CustomPlanConfig> {
    try {
      const response = await httpClient.get<unknown>(`${BASE}/config`, {
        signal,
        dedupeKey: 'custom-plans:config',
      });
      return parseOne(configSchema, response);
    } catch (error) {
      if (error instanceof AppApiError && error.status === 404) {
        return {enabled: false, chefAnswerHours: 24, customerAnswerHours: 24, payHours: 24};
      }
      throw error;
    }
  },

  async listEligibleChefs(
    query: {addressId: string; isoDayOfWeek: number; mealSlotCode: PlanSlot},
    signal?: AbortSignal,
  ): Promise<EligibleChef[]> {
    const response = await httpClient.get<unknown>(`${BASE}/eligible-chefs`, {
      signal,
      params: {
        addressId: query.addressId,
        isoDayOfWeek: query.isoDayOfWeek,
        mealSlotCode: query.mealSlotCode,
      },
    });
    return parseMany(eligibleChefSchema, response);
  },

  async create(input: CreatePlanRequestInput, idempotencyKey: string): Promise<PlanRequest> {
    if (!idempotencyKey.trim()) {
      throw new AppApiError(
        'CUSTOM_PLAN_IDEMPOTENCY_REQUIRED',
        'Please retry sending your plan request.',
      );
    }
    const response = await httpClient.post<unknown>(BASE, input, {
      headers: {'Idempotency-Key': idempotencyKey},
    });
    return parseOne(planRequestSchema, response);
  },

  async listMine(signal?: AbortSignal): Promise<PlanRequest[]> {
    const response = await httpClient.get<unknown>(`${BASE}/mine`, {
      signal,
      dedupeKey: 'custom-plans:mine',
    });
    return parseMany(planRequestSchema, response);
  },

  async get(requestId: string, signal?: AbortSignal): Promise<PlanRequest> {
    const response = await httpClient.get<unknown>(path(requestId), {signal});
    return parseOne(planRequestSchema, response);
  },

  async cancel(requestId: string): Promise<PlanRequest> {
    const response = await httpClient.post<unknown>(path(requestId, 'cancel'));
    return parseOne(planRequestSchema, response);
  },

  async answerSuggestion(
    requestId: string,
    mealId: string,
    answer: 'ACCEPT' | 'DECLINE',
  ): Promise<PlanRequest> {
    const response = await httpClient.post<unknown>(
      path(requestId, 'meals', mealId, 'suggestion', 'answer'),
      {answer},
    );
    return parseOne(planRequestSchema, response);
  },

  async replaceChef(
    requestId: string,
    mealId: string,
    body: {chefIdentityId: string; menuItemId: string; quantity: number},
  ): Promise<PlanRequest> {
    const response = await httpClient.post<unknown>(
      path(requestId, 'meals', mealId, 'replace'),
      body,
    );
    return parseOne(planRequestSchema, response);
  },
};
