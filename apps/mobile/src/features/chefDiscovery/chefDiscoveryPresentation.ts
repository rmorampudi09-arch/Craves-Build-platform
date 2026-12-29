import type {NearbyKitchen, NearbyKitchenPage} from './api/nearbyChefDiscoveryApi';
import type {NearbyDish} from '../home/api/homeFeedApi';
import {formatDishPrice} from '../home/homePresentation';

export interface KitchenDishSummary {
  imageUrls: string[];
  preparationTimeLabel: string | null;
  startingPriceLabel: string;
}

export function formatPreparationTime(dishes: readonly NearbyDish[]): string | null {
  const times = dishes
    .map(dish => dish.preparationTimeMinutes)
    .filter((value): value is number => typeof value === 'number');

  if (times.length === 0) return null;
  const minimum = Math.min(...times);
  const maximum = Math.max(...times);
  return minimum === maximum
    ? `${minimum} min`
    : `${minimum}–${maximum} min`;
}

/** Photos, prep time and cheapest price per kitchen, from the nearby dish feed. */
export function summarizeKitchenDishes(
  dishes: readonly NearbyDish[],
): Map<string, KitchenDishSummary> {
  const dishesByKitchen = new Map<string, NearbyDish[]>();
  for (const dish of dishes) {
    const current = dishesByKitchen.get(dish.kitchenId) ?? [];
    current.push(dish);
    dishesByKitchen.set(dish.kitchenId, current);
  }

  const summaries = new Map<string, KitchenDishSummary>();
  dishesByKitchen.forEach((kitchenDishes, kitchenId) => {
    const cheapestDish = kitchenDishes.reduce((cheapest, dish) =>
      dish.price < cheapest.price ? dish : cheapest,
    );
    summaries.set(kitchenId, {
      imageUrls: Array.from(
        new Set(
          kitchenDishes
            .map(dish => dish.primaryImageUrl?.trim() || null)
            .filter((url): url is string => Boolean(url)),
        ),
      ),
      preparationTimeLabel: formatPreparationTime(kitchenDishes),
      startingPriceLabel: formatDishPrice(cheapestDish.price, cheapestDish.currency),
    });
  });
  return summaries;
}

export function flattenNearbyKitchenPages(
  pages: NearbyKitchenPage[] | undefined,
): NearbyKitchen[] {
  if (!pages) {
    return [];
  }

  const byId = new Map<string, NearbyKitchen>();
  for (const page of pages) {
    for (const kitchen of page.kitchens) {
      byId.set(kitchen.id, kitchen);
    }
  }
  return liveKitchensFirst([...byId.values()]);
}

/** The words for a kitchen that takes no orders now, the same on every screen. */
export const KITCHEN_OFFLINE_LABEL = 'Not available right now';

/** An older server does not say; its list holds only open kitchens. */
export function isKitchenLive(kitchen: Pick<NearbyKitchen, 'availableNow'>): boolean {
  return kitchen.availableNow !== false;
}

// The server sorts each page this way; pages read at different times can still disagree.
function liveKitchensFirst(kitchens: NearbyKitchen[]): NearbyKitchen[] {
  return [...kitchens.filter(isKitchenLive), ...kitchens.filter(kitchen => !isKitchenLive(kitchen))];
}

export interface HomeKitchenCardModel {
  kitchenId: string;
  kitchenName: string;
  biography: string;
  chefPhotoUrl: string | null;
  imageUrl: string | null;
  live: boolean;
  preparationTimeLabel: string | null;
  startingPriceLabel: string | null;
}

/** Home's one kitchen list: live kitchens first, then the offline ones. `dishes` are the nearby dishes that match the filters. */
export function buildHomeKitchenCards(
  kitchens: readonly NearbyKitchen[],
  dishes: readonly NearbyDish[],
  {orderByDishes = false, onlyWithDishes = false}: {orderByDishes?: boolean; onlyWithDishes?: boolean} = {},
): HomeKitchenCardModel[] {
  const summaries = summarizeKitchenDishes(dishes);
  // The summaries keep the order in which each kitchen first appears in the dish list.
  const dishRank = new Map([...summaries.keys()].map((kitchenId, index) => [kitchenId, index]));
  const rank = (kitchen: NearbyKitchen) => dishRank.get(kitchen.id) ?? dishRank.size;
  const wanted = kitchens.filter(kitchen => !onlyWithDishes || summaries.has(kitchen.id));
  const ordered = orderByDishes ? wanted.sort((left, right) => rank(left) - rank(right)) : wanted;

  return liveKitchensFirst(ordered).map(kitchen => {
    const live = isKitchenLive(kitchen);
    const summary = summaries.get(kitchen.id);
    return {
      kitchenId: kitchen.id,
      kitchenName: kitchen.kitchenName.trim() || kitchen.displayName?.trim() || kitchen.kitchenName,
      biography: kitchen.description?.trim() || 'Home-cooked meals prepared with care.',
      chefPhotoUrl: kitchen.chefPhotoUrl ?? null,
      imageUrl:
        kitchenCardImageUrls(kitchen.kitchenPhotoUrls, [...(summary?.imageUrls ?? []), ...(kitchen.dishPhotoUrls ?? [])])[0] ?? null,
      live,
      preparationTimeLabel: live ? summary?.preparationTimeLabel ?? null : null,
      startingPriceLabel: live && summary ? `Starts from ${summary.startingPriceLabel}` : null,
    };
  });
}

export function filterLoadedNearbyKitchens(
  kitchens: NearbyKitchen[],
  searchQuery: string,
): NearbyKitchen[] {
  const normalized = searchQuery.trim().toLocaleLowerCase();
  if (!normalized) {
    return kitchens;
  }

  return kitchens.filter(kitchen =>
    [
      kitchen.kitchenName,
      kitchen.description,
      kitchen.areaName,
      kitchen.city,
      kitchen.state,
    ]
      .filter((value): value is string => Boolean(value))
      .some(value => value.toLocaleLowerCase().includes(normalized)),
  );
}

export function formatKitchenDistance(distanceMeters: number): string {
  if (distanceMeters < 1_000) {
    return `${distanceMeters} m away`;
  }

  const kilometers = distanceMeters / 1_000;
  const precision = kilometers < 10 ? 1 : 0;
  return `${kilometers.toFixed(precision)} km away`;
}

export function formatKitchenLocation(kitchen: NearbyKitchen): string {
  return [kitchen.areaName, kitchen.city, kitchen.state].filter(Boolean).join(', ');
}

export function getKitchenInitials(kitchen: Pick<NearbyKitchen, 'kitchenName'>): string {
  const name = kitchen.kitchenName.trim();
  const parts = name.split(/\s+/).filter(Boolean);

  if (parts.length === 0) {
    return 'C';
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

/** Kitchen card images: the chef's https kitchen photos first, then dish photos, each once. */
export function kitchenCardImageUrls(
  kitchenPhotoUrls: readonly string[] | null | undefined,
  dishPhotoUrls: readonly string[],
): string[] {
  const kitchenPhotos = (kitchenPhotoUrls ?? []).map(url => url.trim()).filter(url => /^https:\/\//i.test(url));
  return [...new Set([...kitchenPhotos, ...dishPhotoUrls])];
}
