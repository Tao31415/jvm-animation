// Load the same frame scripts, in the same order, as the offline application.
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const tags = Array.from(readFileSync(join(root, 'index.html'), 'utf8')
  .matchAll(/<script\s+src="(js\/[^"]+)"[^>]*><\/script>/g), m => m[1]);
export function loadFrames() {
  globalThis.window = globalThis;
  let dom = 0;
  for (const rel of tags) {
    const script = new Script(readFileSync(join(root, rel), 'utf8'), { filename: rel });
    if (/^js\/(player\.js|ui-)/.test(rel)) dom++;
    else script.runInThisContext();
  }
  const JVM = globalThis.JVM;
  JVM.assignNos();
  return { JVM, dom };
}
