import type { SVGProps } from 'react';

const paths = {
  cloudDone:
    'M5.5 18.5a4.5 4.5 0 0 1-.8-8.93A7 7 0 0 1 18.5 9a4.8 4.8 0 0 1 .1 9.5zM8.5 12.8l2.4 2.4 4.8-5',
  cloudOff:
    'M3 3l18 18M5.5 18.5a4.5 4.5 0 0 1-.8-8.93L6 7m-.5 11.5h11.9M9 5a7 7 0 0 1 9.5 4 4.8 4.8 0 0 1 2.6 8',
  book: 'M12 6C9 4 5 3.5 2 4.5v15c3-1 7-.5 10 1.5 3-2 7-2.5 10-1.5v-15C19 3.5 15 4 12 6v15',
  home: 'M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm11 0h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM4 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1Zm11 0h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1Z',
  library: 'M3 4h4v16H3zm7 0h3v16h-3zm5.5 1 3.4-.8 3.4 15-3.4.8zM3 8h4m3 8h3',
  clock: 'M12 6.5V12l3.5 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  history: 'M3 4v5h5M3.3 8.8a9.5 9.5 0 1 1-.4 5.7M12 6.5V12l3.5 2',
  chart: 'M3 12h4v8H3zm7-8h4v16h-4zm7 4h4v12h-4z',
  award: 'M19 9a7 7 0 1 1-14 0 7 7 0 0 1 14 0M8 15l-1 7 5-3 5 3-1-7M9.5 9l1.7 1.6L15 7',
  shield: 'm12 2 9 4v6c0 5-4 8-9 10-5-2-9-5-9-10V6l9-4m-4 10 3 3 5-6',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0',
  moon: 'M21 13A9.5 9.5 0 0 1 11 3a9.5 9.5 0 1 0 10 10Z',
  phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm3 17h2',
  account: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1Z',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M2 12h20M12 2c5 5 5 15 0 20-5-5-5-15 0-20',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  extension: 'M4 4h5a3 3 0 0 1 6 0h5v5a3 3 0 0 1 0 6v5h-5a3 3 0 0 0-6 0H4v-5a3 3 0 0 0 0-6z',
  external: 'M14 3h7v7m0-7L10 14M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5',
  chevron: 'm9 5 7 7-7 7',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zm6 4v3',
  check: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M7.5 12l3.1 3 6-6',
  text: 'M4 19 10 5l6 14M6 14h8m3-3c3-1 5-.5 5 2.5V19m0-4c-8-1-6.5 7 0 3',
  more: 'M5 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm7 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm7 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v6m0-10v.5',
};
export type IconName = keyof typeof paths;

export function Icon({ name, ...props }: SVGProps<SVGSVGElement> & { name: IconName }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d={paths[name]} />
    </svg>
  );
}
