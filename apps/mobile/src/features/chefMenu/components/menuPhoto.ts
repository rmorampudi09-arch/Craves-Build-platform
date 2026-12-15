import {readPhoto} from '../../../core/media/readPhoto';

/** What the dish form is filled with; every field is text the chef can still change. */
export type MenuPhotoDish = {itemName: string; price: string; description: string};

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** Keeps only dishes with a name; a price that is not a plain amount is left empty for the chef to type. */
export function dishesFromReading(body: unknown): MenuPhotoDish[] {
  const items = (body as {items?: unknown} | null)?.items;
  return (Array.isArray(items) ? items : [])
    .map(item => {
      const price = text(item?.price, 12);
      return {
        itemName: text(item?.nameInEnglish, 120) || text(item?.name, 120),
        price: /^\d{1,6}(\.\d{1,2})?$/.test(price) ? price : '',
        description: text(item?.description, 500),
      };
    })
    .filter(dish => dish.itemName.length > 0);
}

/** The dishes read from a menu photo the chef picks; null when the chef cancelled. Throws when it could not be read. */
export async function readMenuPhoto(): Promise<MenuPhotoDish[] | null> {
  const body = await readPhoto('MENU');
  return body === null ? null : dishesFromReading(body);
}
