import { readFileSync, writeFileSync } from 'node:fs';
import { createProject, validateProject } from './schema.ts';
import { createHistory } from './state.ts';
const args = process.argv.slice(2);
if (args.includes('--help') || !args.length) {
  console.log('SPLICE — local-first video editor\nUsage: splice [project.splice.json | media.mp4] [--agent] [--export out.mp4]\nCore baseline: --new <path> creates a project; --check <path> validates one.');
} else if (args[0] === '--new') {
  if (!args[1]) throw new Error('Missing project path');
  writeFileSync(args[1], JSON.stringify(createHistory(createProject()).project, null, 2) + '\n', { flag: 'wx' });
} else if (args[0] === '--check') {
  if (!args[1]) throw new Error('Missing project path');
  const project = validateProject(JSON.parse(readFileSync(args[1], 'utf8')));
  console.log(`${project.name}: valid version ${project.version}`);
} else { console.error('Studio UI is not implemented in this core baseline. Run --help.'); process.exitCode = 1; }
