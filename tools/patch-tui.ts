// tui 0.4.1 / scriptc 0.5.2: the transport's recursive internal JSON type
// overflows the compiler stack. Erase only that type; retain runtime checks.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const path = resolve('node_modules/tui/scriptc/agent/serve.ts');
const original = 'type Json = string | number | boolean | null | Json[] | { [key: string]: Json }';
const replacement = 'type Json = any // SPLICE: avoid scriptc recursive-type stack overflow';
const source = readFileSync(path, 'utf8');
if (source.includes(original)) writeFileSync(path, source.replace(original, replacement));
else if (!source.includes(replacement)) throw new Error('tui source changed; review compatibility patch');
