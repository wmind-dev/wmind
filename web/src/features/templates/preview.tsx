import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingState } from '@/components/ui/loading-state';
import { layoutMindmap } from '@/editor/layout/mindmap';
import { MindMapViewer } from '@/editor/viewer/mind-map-viewer';
import { useFontsReady } from '@/features/editor/use-fonts-ready';
import { buildTemplateDocument, type BuiltinTemplate } from './builtin';

interface PreviewProps {
  def: BuiltinTemplate;
  expanded?: boolean;
  actualSize?: boolean;
}

/** 首次进入视口才创建预览，滚动和搜索时不要重新测量已显示的卡片。 */
export const TemplatePreview = memo(function TemplatePreview({ def, expanded, actualSize }: PreviewProps) {
  const { i18n } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(expanded || typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    const host = ref.current;
    if (!host || visible) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) setVisible(true);
    }, { rootMargin: '120px' });
    observer.observe(host);
    return () => observer.disconnect();
  }, [visible]);

  return (
    <div ref={ref} aria-hidden={!expanded} className={expanded ? 'h-[min(62vh,calc(90vh-11rem))] rounded-xl bg-muted/40' : 'h-36'}>
      {visible && (
        <PreviewCanvas key={i18n.resolvedLanguage} def={def} actualSize={actualSize} />
      )}
    </div>
  );
});

function PreviewCanvas({ def, actualSize }: PreviewProps) {
  const { t } = useTranslation();
  const doc = useMemo(() => buildTemplateDocument(def, t), [def, t]);
  const sheet = doc.sheets[0]!;
  const fonts = useFontsReady(doc);
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = frame.current!;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // 必须等待当前模板的真实文案所需的字体分片，不能只等第一张图的字体。
  const layout = useMemo(() => fonts.ready ? layoutMindmap({ sheet, theme: doc.theme }) : null,
    [fonts.ready, sheet, doc.theme]);
  if (!layout || !size.width || !size.height) {
    return <div ref={frame} className="grid size-full place-items-center"><LoadingState small tone="soft" /></div>;
  }

  const bounds = layout.bounds;
  const width = actualSize ? Math.max(size.width, Math.ceil(bounds.width)) : size.width;
  const height = actualSize ? Math.max(size.height, Math.ceil(bounds.height)) : size.height;
  const zoom = Math.min(width / bounds.width, height / bounds.height, 1);
  const viewport = {
    x: (width - bounds.width * zoom) / 2 - bounds.x * zoom,
    y: (height - bounds.height * zoom) / 2 - bounds.y * zoom,
    zoom,
  };

  return (
    <div ref={frame} className="size-full overflow-auto rounded-xl">
      <div className="pointer-events-none" style={{ width, height }}>
        <MindMapViewer sheet={sheet} theme={doc.theme} layout={layout} readOnly viewport={viewport} ariaLabel={doc.title} />
      </div>
    </div>
  );
}
