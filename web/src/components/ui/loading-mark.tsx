import { useId, type SVGProps } from 'react';
import { cn } from '@/lib/utils';
import { RIBBONS } from '@/lib/loading-ribbons';

/** 装饰性加载标志；加载状态的可访问文字由调用方提供。 */
export function LoadingMark({ size = 'default', tone = 'default', width = 72, height = 50, className, ...props }: SVGProps<SVGSVGElement> & {
  size?: 'default' | 'small' | 'inline';
  tone?: 'default' | 'soft';
}) {
  const id = useId();
  const clip = `${id}-clip`;
  const left = `${id}-left`;
  const right = `${id}-right`;
  const front = `${id}-front`;
  const shine = `${id}-shine`;

  return (
    <svg {...props} className={cn('wmind-loading-mark', size !== 'default' && `wmind-loading-mark--${size}`, tone === 'soft' && 'wmind-loading-mark--soft', className)} width={width} height={height} viewBox="180 314 888 606" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id={clip}>
          {RIBBONS.map((d) => <path key={d} d={d} />)}
        </clipPath>
        <linearGradient id={left} x1="240" y1="400" x2="440" y2="720" gradientUnits="userSpaceOnUse">
          <stop stopColor="var(--loading-mark-edge)" />
          <stop offset="1" stopColor="var(--loading-mark-fold)" />
        </linearGradient>
        <linearGradient id={right} x1="1000" y1="360" x2="850" y2="810" gradientUnits="userSpaceOnUse">
          <stop stopColor="var(--loading-mark-edge)" />
          <stop offset="1" stopColor="var(--loading-mark-fold)" />
        </linearGradient>
        <linearGradient id={front} x1="650" y1="500" x2="790" y2="870" gradientUnits="userSpaceOnUse">
          <stop stopColor="var(--loading-mark-fold)" />
          <stop offset="0.7" stopColor="var(--loading-mark-face)" />
        </linearGradient>
        <linearGradient id={shine}>
          <stop stopColor="#fff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0.85" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={RIBBONS[0]} fill={`url(#${left})`} />
      <path d={RIBBONS[1]} fill={`url(#${right})`} />
      <path d={RIBBONS[2]} fill={`url(#${front})`} />
      <path d={RIBBONS[3]} fill="var(--loading-mark-face)" />
      <g clipPath={`url(#${clip})`}>
        <g className="wmind-loading-mark__shine">
          <rect x="-110" width="240" height="1254" transform="skewX(-16)" fill={`url(#${shine})`} />
        </g>
      </g>
    </svg>
  );
}
