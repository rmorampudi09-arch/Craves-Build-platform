import {z} from 'zod';
import {getRuntimeConfig} from '../../../core/config/runtimeConfig';
import {httpClient} from '../../../core/http/httpClient';

const bannerSchema = z.object({
  id: z.uuid(),
  label: z.string().trim().min(1).max(160),
  imagePath: z.string(),
  published: z.literal(true),
  sortOrder: z.number().int().min(0).max(999),
});
const feedSchema = z.object({banners: z.array(bannerSchema).max(20)});

export interface HomeBanner {
  id: string;
  label: string;
  imageUrl: string;
}

export function parseHomeBanners(data: unknown, apiOrigin: string): HomeBanner[] {
  const {banners} = feedSchema.parse(data);
  const seen = new Set<string>();
  return banners.map(banner => {
    const expectedPath = `/api/v1/catalog/banners/${banner.id}/image`;
    if (banner.imagePath !== expectedPath || seen.has(banner.id)) {
      throw new Error('Invalid home banner image reference.');
    }
    seen.add(banner.id);
    return {
      id: banner.id,
      label: banner.label,
      imageUrl: `${apiOrigin}${expectedPath}`,
    };
  });
}

export const homeBannerApi = {
  async list(signal?: AbortSignal): Promise<HomeBanner[]> {
    // The server keeps website and app banners apart; without `platform` it sends the website's.
    const origin = getRuntimeConfig().apiBaseUrl;
    const app = parseHomeBanners(await httpClient.get<unknown>('/api/v1/catalog/banners', {params: {platform: 'APP'}, signal}), origin);
    // Until app banners are uploaded in Admin, Home shows the website's, as it did before 1.36.26.
    return app.length ? app : parseHomeBanners(await httpClient.get<unknown>('/api/v1/catalog/banners', {signal}), origin);
  },
};
