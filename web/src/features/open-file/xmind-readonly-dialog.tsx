import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { produce } from 'immer';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { ImageLightbox } from '@/components/ui/image-lightbox';
import { LoadingState } from '@/components/ui/loading-state';
import { Select } from '@/components/ui/select';
import { parseDocument } from '@/editor/model/validate';
import type { WmindDocument } from '@/editor/model/types';
import { findTopicInSheet } from '@/editor/model/traverse';
import { layoutMindmap } from '@/editor/layout/mindmap';
import type { LayoutResult } from '@/editor/layout/types';
import { layoutAnnotations, unionRect } from '@/editor/layout/annotations';
import { MindMapViewer } from '@/editor/viewer/mind-map-viewer';
import { READ_ONLY_PLUGINS } from '@/editor/viewer/plugins';
import { MAX_ZOOM, MIN_ZOOM, zoomedViewport } from '@/editor/viewer/plugins/pan-zoom';
import { CanvasScrollbars } from '@/features/editor/canvas-scrollbars';
import { centeredViewport } from '@/features/editor/canvas-navigation';
import { ToolbarButton } from '@/features/editor/toolbar-button';
import { useCanvasViewport } from '@/features/editor/use-canvas-viewport';
import { useFontsReady } from '@/features/editor/use-fonts-ready';

const PENDING_LAYOUT: LayoutResult = {
  boxes: new Map(),
  edges: [],
  sizes: new Map(),
  styles: new Map(),
  bounds: { x: 0, y: 0, width: 1, height: 1 },
};

// dialog 本身不可 requestFullscreen；外层全屏的黑色遮罩又会盖住 dialog。
// 因此在内部阅读区请求，并让下拉与大图一起留在该顶层内。
// 不支持或拒绝系统全屏的 WebView 仍可在当前应用窗口内展开阅读。
function usePreviewDialog(open: boolean) {
  const host = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  const requested = useRef(false);

  const exit = () => {
    requested.current = false;
    setExpanded(false);
    if (host.current && document.fullscreenElement === host.current) void document.exitFullscreen().catch(() => {});
  };
  const enter = async () => {
    const target = host.current;
    setExpanded(true);
    if (!target?.requestFullscreen || document.fullscreenElement || !document.fullscreenEnabled) return;
    requested.current = true;
    try {
      await target.requestFullscreen();
      // 请求完成前可能已经退出，不能让上一个文件接管后一个文件的窗口。
      if (!requested.current && document.fullscreenElement === target) await document.exitFullscreen();
    } catch {
      requested.current = false;
    }
  };

  useLayoutEffect(() => {
    const node = dialog.current;
    const target = host.current;
    if (!open || !node || !target) return;
    node.showModal();
    const syncFullscreen = () => {
      if (requested.current && document.fullscreenElement !== target) {
        requested.current = false;
        setExpanded(false);
      }
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      requested.current = false;
      if (document.fullscreenElement === target) void document.exitFullscreen().catch(() => {});
      node.close();
    };
  }, [open]);

  return { host, dialog, expanded, enter, exit };
}

export function XmindReadonlyDialog({
  open,
  title,
  document,
  onClose,
  onConvert,
  description,
}: {
  open: boolean;
  title: string;
  document: WmindDocument;
  onClose: () => void;
  onConvert?: () => void;
  description?: string;
}) {
  const { t } = useTranslation();
  const { host, dialog, expanded, enter, exit } = usePreviewDialog(open);
  const titleId = useId();
  const descriptionId = useId();
  const [viewDocument, setViewDocument] = useState(() => parseDocument(document).document);
  const [sheetId, setSheetId] = useState(() => viewDocument.viewState?.activeSheetId ?? viewDocument.sheets[0]!.id);
  const sheet = viewDocument.sheets.find((item) => item.id === sheetId) ?? viewDocument.sheets[0]!;
  const fonts = useFontsReady(viewDocument);
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);
  const closeLightbox = useCallback(() => setLightbox(null), []);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const layout = useMemo(
    () => fonts.ready ? layoutMindmap({ sheet, theme: viewDocument.theme }) : PENDING_LAYOUT,
    [fonts.generation, fonts.ready, sheet, viewDocument.theme],
  );
  const bounds = useMemo(() => {
    const annotations = layoutAnnotations(sheet, layout, sheet.themeOverride ?? viewDocument.theme);
    return unionRect([layout.bounds, ...(annotations.bounds ? [annotations.bounds] : [])], 16)!;
  }, [layout, sheet, viewDocument.theme]);
  const { viewport, setViewport, fit } = useCanvasViewport({
    canvasRef,
    sheetId: sheet.id,
    bounds,
    ready: open && fonts.ready,
    surfaceKey: expanded ? 'fullscreen' : 'window',
  });
  const zoom = (factor: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (rect) setViewport((current) => zoomedViewport(current, factor, { x: rect.width / 2, y: rect.height / 2 }));
  };
  const toggleCollapse = (id: string) => setViewDocument((current) => produce(current, (draft) => {
    const target = draft.sheets.find((item) => item.id === sheet.id);
    const found = target && findTopicInSheet(target, id);
    if (found && (found.topic.children.attached.length || found.topic.children.detached.length)) found.topic.collapsed = !found.topic.collapsed;
  }));

  const fullscreenLabel = expanded ? t('desktop.openFile.exitFullscreen') : t('desktop.openFile.enterFullscreen');

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      className={cn(
        'm-auto max-h-none max-w-none overflow-hidden bg-card p-0 text-card-foreground backdrop:bg-black/40 backdrop:backdrop-blur-sm',
        expanded ? 'h-dvh w-screen' : 'h-[min(90dvh,50rem)] w-[min(94vw,64rem)] rounded-2xl border border-border shadow-xl',
      )}
      onCancel={(event) => {
        event.preventDefault();
        if (lightbox) closeLightbox();
        else if (expanded) exit();
        else onClose();
      }}
      onClick={(event) => {
        if (!expanded && !lightbox && event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        if (event.defaultPrevented || lightbox || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
        if ((event.target as Element).closest('[role="listbox"], input, textarea')) return;
        if (event.key === '+' || event.key === '=') zoom(1.2);
        else if (event.key === '-') zoom(1 / 1.2);
        else if (event.key === '0') fit();
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <div ref={host} data-overlay-root="" className="size-full bg-card text-card-foreground">
        <div className="flex size-full flex-col" inert={Boolean(lightbox)}>
          <header
            className="flex shrink-0 items-center gap-2 border-b border-border/70 px-3 py-2 sm:gap-3 sm:px-4"
            style={expanded ? {
              paddingLeft: 'max(12px, var(--mygo-titlebar-inset-left, 0px))',
              paddingRight: 'max(12px, var(--mygo-titlebar-inset-right, 0px))',
            } : undefined}
          >
            <div className="min-w-0 flex-1">
              <h2 id={titleId} title={title} className="truncate text-sm font-semibold">{title}</h2>
              <p id={descriptionId} className={expanded ? 'sr-only' : 'truncate text-xs text-muted-foreground'}>{description ?? t('desktop.openFile.viewDescription')}</p>
            </div>
            <Button variant="outline" size="sm" className="shrink-0 gap-1.5 px-2" title={fullscreenLabel} onClick={expanded ? exit : enter}>
              <Icon name={expanded ? 'minimize' : 'maximize'} className="size-4" />
              <span className={expanded ? 'max-[480px]:sr-only' : undefined}>{fullscreenLabel}</span>
            </Button>
            <Button variant="ghost" size="icon" className="size-9 shrink-0" aria-label={t('common.close')} onClick={onClose}>
              <Icon name="x" className="size-4" />
            </Button>
          </header>
          <div ref={canvasRef} className="relative min-h-0 flex-1 bg-background">
            {fonts.ready ? (
              <div id="open-file-canvas-surface" className="size-full">
                <MindMapViewer
                  sheet={sheet}
                  theme={viewDocument.theme}
                  plugins={READ_ONLY_PLUGINS}
                  layout={layout}
                  viewport={viewport}
                  onViewportChange={setViewport}
                  onToggleCollapse={toggleCollapse}
                  onPreviewImage={(image) => setLightbox({ src: image.src, title: image.title })}
                  readOnly
                  dragToPan
                  ariaLabel={title}
                  className="size-full cursor-grab"
                />
                <CanvasScrollbars canvasRef={canvasRef} bounds={bounds} viewport={viewport} onChange={setViewport} surfaceId="open-file-canvas-surface" />
              </div>
            ) : <LoadingState className="size-full" />}
          </div>
          <footer className="flex shrink-0 flex-wrap items-center justify-center gap-2 border-t border-border/70 p-2 sm:px-4">
            {viewDocument.sheets.length > 1 ? (
              <Select aria-label={t('editor.sheets.label')} value={sheet.id} onChange={setSheetId}
                className="mr-auto w-40 min-w-0 max-sm:w-24" size="sm"
                options={viewDocument.sheets.map((item) => ({ value: item.id, label: item.title }))} />
            ) : null}
            <div className="flex items-center gap-1 max-sm:order-first max-sm:w-full max-sm:justify-center">
              <ToolbarButton variant="ghost" size="icon" className="size-8" aria-label={t('editor.zoomOut')} disabled={!fonts.ready || viewport.zoom <= MIN_ZOOM} onClick={() => zoom(1 / 1.2)}><Icon name="zoom-out" className="size-4" /></ToolbarButton>
              <Select aria-label={t('editor.zoomPresets')} size="sm" menuMinWidth={112} value={Number((viewport.zoom * 100).toFixed(6))}
                options={[50, 75, 100, 125, 150, 200].map((percent) => ({ value: percent, label: `${percent}%` }))}
                disabled={!fonts.ready} onChange={(percent) => zoom(percent / 100 / viewport.zoom)}
                renderTrigger={(props) => (
                  <button {...props} className="inline-flex h-8 items-center gap-1 rounded px-1.5 text-xs tabular-nums outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
                    <span>{Math.round(viewport.zoom * 100)}%</span>
                    <Icon name="chevron-up" className="size-3" />
                  </button>
                )} />
              <ToolbarButton variant="ghost" size="icon" className="size-8" aria-label={t('editor.zoomIn')} disabled={!fonts.ready || viewport.zoom >= MAX_ZOOM} onClick={() => zoom(1.2)}><Icon name="zoom-in" className="size-4" /></ToolbarButton>
              <ToolbarButton variant="ghost" size="icon" className="size-8" aria-label={t('editor.fit')} disabled={!fonts.ready} onClick={fit}><Icon name="maximize" className="size-4" /></ToolbarButton>
              <ToolbarButton variant="ghost" size="icon" className="size-8" aria-label={t('editor.centerTopic')} disabled={!fonts.ready} onClick={() => {
                const rect = canvasRef.current?.getBoundingClientRect();
                const root = layout.boxes.get(sheet.rootTopic.id);
                if (rect && root) setViewport((current) => centeredViewport(current, root, rect));
              }}><Icon name="locate" className="size-4" /></ToolbarButton>
            </div>
            {!expanded && onConvert ? (
              <Button onClick={onConvert} size="sm" className="ml-auto">
                <Icon name="file-plus" className="size-4" />{t('desktop.openFile.convert')}
              </Button>
            ) : null}
          </footer>
        </div>
        {lightbox ? <ImageLightbox portalTarget={host.current} src={lightbox.src} alt={lightbox.title} onClose={closeLightbox} /> : null}
      </div>
    </dialog>
  );
}
