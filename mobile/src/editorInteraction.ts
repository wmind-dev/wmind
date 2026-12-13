import { endpointRect, type RelationshipAnnotation } from '@/editor/layout/annotations';
import { topicContentGeometry } from '@/editor/layout/topic-content';
import { measureText } from '@/editor/layout/measure';
import type { Point, Rect } from '@/editor/layout/types';
import { resolveDrop, type DropCandidate } from '@/editor/interaction/drop-target';
import { detachTopicsCommand, moveFloatingTopicsCommand, moveTopicsCommand } from '@/editor/commands/topic';
import type { AnnotationKind } from '@/editor/commands/annotation';
import type { EditorCommand } from '@/editor/commands/types';
import { findTopicInSheet } from '@/editor/model/traverse';
import type { Sheet } from '@/editor/model/types';
import { checkDocument, maxBytes } from './documents';
import { hit, type Scene, type Size, type Viewport } from './geometry';

export type AnnotationTarget = { kind: AnnotationKind; id: string };
export type Tap = { kind:'topic'|'summary'|'todo'|'entry'|'image'|'expand'; id: string } | AnnotationTarget;
export const center = (box: Rect) => ({ x:box.x + box.width/2, y:box.y + box.height/2 });

export function viewportOnResize(view: Viewport, prev: Size, next: Size): Viewport {
  return { x:view.x + (next.width-prev.width)/2, y:view.y + (next.height-prev.height)/2, zoom:view.zoom };
}

function contains(box: Rect, p: Point, margin = 0) {
  return p.x >= box.x-margin && p.x <= box.x+box.width+margin && p.y >= box.y-margin && p.y <= box.y+box.height+margin;
}
function distance(a: Point, b: Point, p: Point) {
  const dx=b.x-a.x, dy=b.y-a.y;
  const t = Math.max(0,Math.min(1, ((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy || 1)));
  return Math.hypot(p.x-a.x-dx*t,p.y-a.y-dy*t);
}

function onLine(r: RelationshipAnnotation, p: Point, margin: number) {
  if (!contains(r.bounds,p,margin)) return false;
  if (r.title && Math.abs(r.label.y - 10 - p.y) < margin+8) {
    const { width } = measureText(r.title,{family:'sans',size:12,weight:400,italic:false},Infinity);
    if (Math.abs(p.x-r.label.x) < width/2+margin) return true;
  }
  const start = r.from, end = r.to;
  if (r.lineStyle === 'straight') return distance(start,end,p) <= margin;
  if (r.lineStyle === 'elbow') {
    const c = r.controls[0];
    const points = r.path.split(' L ').length === 4
      ? [start,{x:c.x,y:start.y},{x:c.x,y:end.y},end]
      : [start,{x:c.x,y:start.y},c,{x:end.x,y:c.y},end];
    return points.slice(1).some((b,i) => distance(points[i],b,p) <= margin);
  }
  // Shared automatic quadratic curves already expose equivalent cubic handles.
  let prev = start;
  for (let i=1; i<=32; i++) {
    const t=i/32, u=1-t;
    const part = (key:'x'|'y') => u*u*u*start[key] + 3*u*u*t*r.controls[0][key] + 3*u*t*t*r.controls[1][key] + t*t*t*end[key];
    const next = {x:part('x'), y:part('y')};
    if (distance(prev,next,p) <= margin) return true;
    prev = next;
  }
  return false;
}

export function touchAt(scene: Scene, p: Point, zoom: number): Tap | null {
  const { layout, annotations } = scene;
  const margin = Math.min(15, 9/zoom);
  for (const item of annotations.summaries) if (contains(item.rect,p,margin/2)) return { kind:'summary',id:item.id };
  const id = hit(layout,p,zoom);
  if (id) {
    const box = layout.boxes.get(id)!;
    const size = layout.sizes.get(id)!;
    const g = topicContentGeometry(box,layout.styles.get(id)!,size.lines,size.image,size.markers,size.details);
    if (g.todoRect && contains(g.todoRect,p,3)) return { kind:'todo',id };
    if (g.entryRect && contains(g.entryRect,p,3)) return { kind:'entry',id };
    if (size.image && contains({x:g.imageX,y:g.imageY,width:size.image.width,height:size.image.height},p)) return { kind:'image',id };
    if (contains(box,p)) return { kind:'topic',id };
  }
  for (const box of layout.boxes.values()) if (box.hiddenChildren &&
    Math.hypot(p.x-box.x-(box.side === 'left' ? -10 : box.width+10),p.y-box.y-box.height/2) <= 12)
      return {kind:'expand',id:box.id};
  for (const item of annotations.relationships) if (onLine(item,p,margin+item.width/2)) return {kind:'relationship',id:item.id};
  for (const item of annotations.boundaries) {
    if (contains(item.rect,p,margin) && !contains(item.rect,p,-margin)) return {kind:'boundary',id:item.id};
  }
  return id ? {kind:'topic',id} : null;
}

export function selectionBox(scene: Scene,id: string) {
  return endpointRect(scene.layout,scene.annotations.summaries,id);
}

export type Drag = { anchor: string; point: Point; delta: Point; zoom: number };
export function dropTarget(scene: Scene, sheet: Sheet, ids: string[], d: Drag): DropCandidate | null {
  if (!ids.length || !ids.includes(d.anchor) || ids.includes(sheet.rootTopic.id)) return null;
  const items = ids.map(id => findTopicInSheet(sheet,id));
  if (items.some(item => !item || item.isFloating && item.parent)) return null;
  const target = resolveDrop(scene.layout.boxes,sheet,ids,d.point,{anchorId:d.anchor,zoom:d.zoom});
  if (!target?.valid || target.noop) return null;
  if (target.mode === 'detach' && items.some(item => item!.isFloating)) return null;
  return target;
}

export function dropCommand(scene: Scene, sheet: Sheet, ids: string[], d: Drag) {
  const target = dropTarget(scene,sheet,ids,d);
  if (!target) return;
  if (target.parentId) return checked(moveTopicsCommand(ids,target.parentId,target.index ?? undefined));
  const origin = center(scene.layout.boxes.get(sheet.rootTopic.id)!);
  function position(id: string) {
    const b = center(scene.layout.boxes.get(id)!);
    return { x:b.x + d.delta.x - origin.x, y:b.y + d.delta.y - origin.y };
  }
  if (target.mode === 'reposition') return moveFloatingTopicsCommand(ids.map(id => ({id, position:position(id)})));
  if (target.mode === 'detach') {
    const ordered = [d.anchor, ...ids.filter(id => id !== d.anchor)];
    return detachTopicsCommand(ordered, position(d.anchor));
  }
}

// Dragging or pasting a subtree can exceed depth before the SQLite write. Reject inside Immer.
export function checked(command: EditorCommand): EditorCommand {
  return { ...command, apply(draft,ctx) {
    const result = command.apply(draft,ctx);
    try {
      checkDocument(draft);
      if (new TextEncoder().encode(JSON.stringify(draft)).length > maxBytes) throw Error('size');
    } catch { throw Error('size'); }
    return result;
  } };
}
