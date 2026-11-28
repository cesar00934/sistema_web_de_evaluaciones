import { readFile } from "node:fs/promises";
import path from "node:path";

const fonts = new Map<string, Promise<Buffer>>();

export function pdfFontBytes(name: string) {
  let pending = fonts.get(name);
  if (!pending) {
    pending = readFile(path.join(process.cwd(), "public/fonts", name)).catch(
      (error) => {
        fonts.delete(name);
        throw error;
      },
    );
    fonts.set(name, pending);
  }
  return pending;
}
