import { z } from "zod";

export const ocrKinds = ["CHEF_DOCUMENT", "RIDER_DOCUMENT", "MENU"] as const;
export type OcrKind = (typeof ocrKinds)[number];
const short = z.string().max(300);
/** What the server read from a photo. Fields it could not read are absent; menu items come only for MENU. */
export const ocrResultSchema = z.object({
  kind: z.enum(ocrKinds),
  fields: z.record(z.string().max(40), short),
  items: z.array(z.object({ name: z.string().min(1).max(120), nameInEnglish: z.string().max(120).nullish(), price: z.string().regex(/^\d{1,6}(\.\d{1,2})?$/).nullish(), description: short.nullish() })).max(80),
});
export type OcrResult = z.infer<typeof ocrResultSchema>;
export type OcrMenuItem = OcrResult["items"][number];

/** Sends one photo to be read. Throws an Error whose message is ready to show. */
export async function readPhoto(kind: OcrKind, photo: File): Promise<OcrResult> {
  if (!["image/jpeg", "image/png"].includes(photo.type)) throw new Error("Use a JPG or PNG photo.");
  if (photo.size > 5 * 1024 * 1024) throw new Error("This photo is larger than 5 MB. Take it again at a lower quality.");
  const form = new FormData();
  form.set("kind", kind);
  form.set("photo", photo);
  const response = await fetch("/api/ocr/read", { method: "POST", body: form });
  if (!response.ok) throw new Error(response.status === 401 ? "Your session expired. Sign in again." : response.status === 429 ? "You've read the most photos allowed for today. Type the details in, or try tomorrow."
    : response.status === 422 ? "This photo couldn't be used. Take a clear JPG or PNG photo." : "The photo couldn't be read right now. Type the details in, or try again.");
  const result = ocrResultSchema.safeParse(await response.json().catch(() => null));
  if (!result.success) throw new Error("The photo couldn't be read right now. Type the details in, or try again.");
  return result.data;
}
