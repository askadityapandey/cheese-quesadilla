import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateProject } from './schema.ts';
import { createHistory } from './state.ts';
import type { History } from './state.ts';
import type { Session } from './session.ts';
interface Draft { base: string; savedAt: string; playheadMs: number; history: History }
// Drafts stay in the OS-temp project cache. Restoring never writes the project file.
export class Recovery {
  pending: Draft | null = null;
  constructor(session: Session) {
    try {
      const draft = JSON.parse(readFileSync(this.path(session), 'utf8')) as Draft;
      if (draft.base !== session.savedJson) return;
      validateProject(draft.history.project);
      for (const p of [...draft.history.past, ...draft.history.future]) validateProject(p);
      if (draft.history.agentBaseline) validateProject(draft.history.agentBaseline);
      this.pending = draft;
    } catch {}
  }
  path(s: Session): string { return join(s.engine.cacheDir, 'desktop-draft.json'); }
  checkpoint(s: Session): void {
    if (!s.dirty) { if (!this.pending) this.discard(s); return; }
    mkdirSync(s.engine.cacheDir, { recursive: true });
    const draft: Draft = { base: s.savedJson, savedAt: new Date().toISOString(), playheadMs: s.playheadMs, history: s.history };
    writeFileSync(this.path(s) + '.tmp', JSON.stringify(draft)); renameSync(this.path(s) + '.tmp', this.path(s));
  }
  restore(s: Session): void {
    if (!this.pending) throw new Error('No recovery draft is available');
    if (s.dirty) throw new Error('Save your current edits before restoring a draft');
    s.history = { ...createHistory(this.pending.history.project), ...this.pending.history };
    s.dirty = s.contentJson !== s.savedJson; s.seek(this.pending.playheadMs); s.selectedClipId = s.project.clips[0]?.id || '';
    this.pending = null;
  }
  discard(s: Session): void { if (existsSync(this.path(s))) rmSync(this.path(s)); this.pending = null; }
}
