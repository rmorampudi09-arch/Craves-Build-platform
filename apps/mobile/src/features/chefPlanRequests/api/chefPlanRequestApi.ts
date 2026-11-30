import {z} from 'zod';
import {AppApiError} from '../../../core/http/apiError';
import {httpClient} from '../../../core/http/httpClient';
import {planRequestMealSchema, type PlanSlot} from '../../customPlans/api/customPlanApi';

const BASE = '/api/v1/chef/plan-requests';

const instant = z.string().refine(value => !Number.isNaN(Date.parse(value)));
const moneyValue = z.union([z.string(), z.number()]).transform(value => String(value));
const nullable = <T extends z.ZodTypeAny>(schema: T) =>
  schema.nullable().optional().transform(value => value ?? null);

const bucketSchema = z.enum(['TO_ANSWER', 'WAITING_OTHERS', 'CLOSED']);
const weekSlotStateSchema = z.enum(['FREE', 'YOURS', 'CURRENT', 'SWAPPABLE', 'TAKEN']);

export type ChefRequestBucket = z.infer<typeof bucketSchema>;
export type WeekSlotState = z.infer<typeof weekSlotStateSchema>;

const swapQuestionSchema = z.object({
  suggestionId: z.string().min(1),
  mealId: z.string().min(1),
  fromIsoDayOfWeek: z.number(),
  fromMealSlotCode: z.enum(['BREAKFAST', 'LUNCH', 'DINNER']),
  toIsoDayOfWeek: z.number(),
  toMealSlotCode: z.enum(['BREAKFAST', 'LUNCH', 'DINNER']),
  answerBy: nullable(instant),
});
export type ChefSwapQuestion = z.infer<typeof swapQuestionSchema>;

const chefPlanRequestSchema = z.object({
  requestId: z.string().min(1),
  bucket: bucketSchema,
  status: z.enum(['WAITING', 'READY_TO_PAY', 'STARTED', 'REJECTED', 'CANCELLED', 'EXPIRED']),
  customerFirstName: z.string(),
  customerArea: nullable(z.string()),
  billingPeriod: z.enum(['WEEKLY', 'FORTNIGHTLY', 'MONTHLY']),
  weeks: z.number(),
  weeklyAmount: moneyValue,
  totalAmount: moneyValue,
  answerBy: nullable(instant),
  meals: z.array(planRequestMealSchema),
  swapQuestions: z.array(swapQuestionSchema),
});
export type ChefPlanRequest = z.infer<typeof chefPlanRequestSchema>;

const weekSlotSchema = z.object({
  isoDayOfWeek: z.number(),
  mealSlotCode: z.enum(['BREAKFAST', 'LUNCH', 'DINNER']),
  state: weekSlotStateSchema,
});
export type WeekSlot = z.infer<typeof weekSlotSchema>;

function parseOne<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new AppApiError(
      'CHEF_PLAN_REQUEST_INVALID_RESPONSE',
      'This plan request could not be read. Please refresh and try again.',
    );
  }
  return parsed.data;
}

// A row that does not parse (e.g. a newer bucket) is dropped, never the whole list.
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

export interface ChefSuggestionInput {
  menuItemId?: string;
  isoDayOfWeek?: number;
  mealSlotCode?: PlanSlot;
  note?: string;
}

export const chefPlanRequestApi = {
  async list(signal?: AbortSignal): Promise<ChefPlanRequest[]> {
    const response = await httpClient.get<unknown>(BASE, {
      signal,
      dedupeKey: 'chef-plan-requests:list',
    });
    return parseMany(chefPlanRequestSchema, response);
  },

  async get(requestId: string, signal?: AbortSignal): Promise<ChefPlanRequest> {
    const response = await httpClient.get<unknown>(path(requestId), {signal});
    return parseOne(chefPlanRequestSchema, response);
  },

  async accept(requestId: string, mealId: string): Promise<ChefPlanRequest> {
    const response = await httpClient.post<unknown>(path(requestId, 'meals', mealId, 'accept'));
    return parseOne(chefPlanRequestSchema, response);
  },

  async reject(requestId: string, mealId: string): Promise<ChefPlanRequest> {
    const response = await httpClient.post<unknown>(path(requestId, 'meals', mealId, 'reject'));
    return parseOne(chefPlanRequestSchema, response);
  },

  async week(requestId: string, mealId: string, signal?: AbortSignal): Promise<WeekSlot[]> {
    const response = await httpClient.get<unknown>(path(requestId, 'meals', mealId, 'week'), {
      signal,
    });
    return parseMany(weekSlotSchema, response);
  },

  async suggest(
    requestId: string,
    mealId: string,
    input: ChefSuggestionInput,
  ): Promise<ChefPlanRequest> {
    const note = input.note?.trim();
    const body = {
      ...(input.menuItemId ? {menuItemId: input.menuItemId} : {}),
      ...(input.isoDayOfWeek !== undefined ? {isoDayOfWeek: input.isoDayOfWeek} : {}),
      ...(input.mealSlotCode ? {mealSlotCode: input.mealSlotCode} : {}),
      ...(note ? {note} : {}),
    };
    const response = await httpClient.post<unknown>(
      path(requestId, 'meals', mealId, 'suggest'),
      body,
    );
    return parseOne(chefPlanRequestSchema, response);
  },

  async answerSwap(
    requestId: string,
    suggestionId: string,
    answer: 'YES' | 'NO',
  ): Promise<ChefPlanRequest> {
    const response = await httpClient.post<unknown>(
      path(requestId, 'swaps', suggestionId, 'answer'),
      {answer},
    );
    return parseOne(chefPlanRequestSchema, response);
  },
};
