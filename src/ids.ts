// Makes the ID of a recording. Same rule as the cloud, so a synced recording keeps its ID.
import { customAlphabet } from "nanoid";
import slugify from "slugify";

const suffix = customAlphabet("abcdefghijklmnopqrstuvwxyz0123456789", 4);
const long = customAlphabet("abcdefghijklmnopqrstuvwxyz0123456789", 20);

/** `<prefix>_<readable slug>_<4 random>`, for example `avd_meeting-dec-23_x7k2`. */
export function makeId(prefix: string, readable: string): string {
  const slug = slugify(readable, { lower: true, strict: true, trim: true }).slice(0, 40);
  return slug ? `${prefix}_${slug}_${suffix()}` : `${prefix}_${long()}`;
}
