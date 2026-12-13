import { pasteFlowNodes } from '@/editor/commands/flowchart';
import { isFlowchart } from '@/editor/model/flowchart';
import { collectBoundaries, collectSummaries, findTopicInSheet, walkSheet } from '@/editor/model/traverse';
import type { Boundary, Relationship, Sheet, Summary, Topic } from '@/editor/model/types';
import { checked } from './editorInteraction';

type Snapshot = { topics:Topic[]; summaries:Summary[]; boundaries:Boundary[]; relationships:Relationship[] };

function visit(topics: Topic[], fn: (topic: Topic) => void) {
  for (const topic of topics) {
    fn(topic);
    visit(topic.children.attached,fn);
    visit(topic.children.detached,fn);
  }
}

// Session memory only. Never put notes or embedded files on the system clipboard.
// The Wmind format is JSON: also works in Hermes builds without structuredClone.
export function copyBranches(sheet: Sheet, ids: string[]) {
  const topics: Topic[] = [];
  const selected = new Set(ids);
  const found = new Set<string>();
  walkSheet(sheet,(topic,ctx) => {
    if (!selected.has(topic.id)) return;
    found.add(topic.id);
    if (!ctx.path.slice(0,-1).some(id => selected.has(id))) topics.push(topic);
  });
  if (!selected.size || selected.size !== found.size) return;
  const copied = new Set<string>();
  visit(topics,t => copied.add(t.id));
  const contained = (item: Summary | Boundary) => item.range.length && item.range.every(id => copied.has(id));
  const summaries = collectSummaries(sheet).filter(contained);
  const boundaries = collectBoundaries(sheet).filter(contained);
  summaries.forEach(s => copied.add(s.id));
  const relationships = sheet.relationships.filter(r => copied.has(r.end1Id) && copied.has(r.end2Id));
  return JSON.stringify({ topics, summaries, boundaries, relationships });
}

export function pasteBranches(parentId: string, snapshot: string) {
  return checked({
    type:'topic.paste', label:'粘贴分支',
    apply(draft,ctx) {
      const sheet = draft.sheets.find(s => s.id === ctx.sheetId);
      const target = sheet && findTopicInSheet(sheet,parentId);
      if (!sheet || !target) return;
      const copy: Snapshot = JSON.parse(snapshot);
      const ids = new Map<string,string>();
      const topics = new Map<string,Topic>();
      visit(copy.topics,topic => {
        ids.set(topic.id,ctx.nextId());
        topics.set(topic.id,topic);
      });
      for (const item of [...copy.summaries,...copy.boundaries,...copy.relationships]) ids.set(item.id,ctx.nextId());
      const fresh = (id: string) => ids.get(id) ?? id;
      visit(copy.topics,topic => {
        topic.id = fresh(topic.id);
        delete topic.position;
        if (topic.href.startsWith('xmind:#')) topic.href = 'xmind:#' + fresh(topic.href.slice(7));
        topic.boundaries = [];
        topic.summaries = [];
      });
      for (const item of copy.boundaries) sheet.boundaries.push({ ...item, id:fresh(item.id), range:item.range.map(fresh) });
      for (const item of copy.summaries) {
        const parent = topics.get(item.topicId) ?? target.topic;
        const summary = { ...item, id:fresh(item.id), topicId:parent.id, range:item.range.map(fresh) };
        sheet.summaries.push(summary);
        parent.summaries.push({...summary,range:[...summary.range]});
      }
      for (const line of copy.relationships) sheet.relationships.push({ ...line, id:fresh(line.id), end1Id:fresh(line.end1Id), end2Id:fresh(line.end2Id) });
      if (isFlowchart(sheet)) return pasteFlowNodes(sheet,ctx,target.topic,copy.topics);
      target.topic.collapsed = false;
      target.topic.children.attached.push(...copy.topics);
      return { select:copy.topics.map(topic => topic.id) };
    }
  });
}
