import type { ReactNode, SVGProps } from 'react';

/** Icon nét 24×24 cùng phong cách lucide cho các môn lucide không có. */
function icon(paths: ReactNode) {
  return function SportGlyph(props: SVGProps<SVGSVGElement>) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        role="img"
        {...props}
      >
        {paths}
      </svg>
    );
  };
}

export const SoccerBall = icon(
  <>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 7l4.76 3.45-1.82 5.6H9.06l-1.82-5.6Z" />
    <path d="M12 7V2M16.76 10.45l4.75-1.54M14.94 16.05l2.94 4.04M9.06 16.05l-2.94 4.04M7.24 10.45 2.49 8.91" />
  </>,
);

export const Basketball = icon(
  <>
    <circle cx="12" cy="12" r="10" />
    <path d="M12 2v20M2 12h20" />
    <path d="M4.93 4.93c2.6 2.6 2.6 11.54 0 14.14M19.07 4.93c-2.6 2.6-2.6 11.54 0 14.14" />
  </>,
);

export const TennisBall = icon(
  <>
    <circle cx="12" cy="12" r="10" />
    <path d="M5.2 4.7c3.9 3.4 3.9 11.2 0 14.6M18.8 4.7c-3.9 3.4-3.9 11.2 0 14.6" />
  </>,
);

export const Baseball = icon(
  <>
    <circle cx="12" cy="12" r="10" />
    <path d="M5.6 4.3c2.9 3.2 2.9 12.2 0 15.4M18.4 4.3c-2.9 3.2-2.9 12.2 0 15.4" />
    <path d="M6.2 8h1.8M6.9 12h1.8M6.2 16h1.8M16 8h1.8M15.3 12h1.8M16 16h1.8" />
  </>,
);

export const AmericanFootball = icon(
  <>
    <path d="M3.5 20.5c-1.5-5 .5-11 4-14.5s9.5-5.5 14.5-4c1.5 5-.5 11-4 14.5s-9.5 5.5-14.5 4Z" />
    <path d="m9 15 6-6M10.3 12.3l1.4 1.4M11.3 11.3l1.4 1.4M12.3 10.3l1.4 1.4" />
  </>,
);

export const IceHockey = icon(
  <>
    <path d="m4 2 8.6 15.5a2 2 0 0 0 1.75 1H21" />
    <ellipse cx="6" cy="18" rx="3.5" ry="1.5" />
    <path d="M2.5 18v1.5c0 .83 1.57 1.5 3.5 1.5s3.5-.67 3.5-1.5V18" />
  </>,
);

export const BoxingGlove = icon(
  <>
    <path d="M7 21v-3.2A4 4 0 0 1 4 14V9a5 5 0 0 1 5-5h4a6 6 0 0 1 6 6v4a4 4 0 0 1-3 3.8V21Z" />
    <path d="M7 18h9M9 8h3a2 2 0 0 1 0 4H8" />
  </>,
);

export const TableTennis = icon(
  <>
    <circle cx="9.5" cy="9.5" r="7" />
    <path d="M4.55 14.45 14.45 4.55" />
    <path d="m13.4 16.6 3.2-3.2 4.8 4.8a2.26 2.26 0 0 1-3.2 3.2Z" />
    <circle cx="20" cy="4.5" r="1.8" />
  </>,
);

export const Cricket = icon(
  <>
    <path d="M14.5 3.5 20.5 9.5 10 20a2.1 2.1 0 0 1-3 0L4 17a2.1 2.1 0 0 1 0-3Z" />
    <path d="m17.5 6.5 3.5-3.5" />
    <circle cx="5" cy="5" r="2" />
  </>,
);
