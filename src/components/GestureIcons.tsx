import React from 'react';
import type { GestureMode } from '../types/studio';

interface GestureIconProps {
  mode: Exclude<GestureMode, 'none'>;
  active?: boolean;
  className?: string;
}

/**
 * Minimal luxury line-art hand pose icons tuned for the alabaster & brass palette.
 */
export const GestureHandIcon: React.FC<GestureIconProps> = ({
  mode,
  active = false,
  className = 'w-7 h-7',
}) => {
  const stroke = active ? '#FFFFFF' : '#D6BACB';
  const fill = active ? 'rgba(236, 72, 153, 0.34)' : 'transparent';
  const tipFill = active ? '#F472B6' : '#A98A9E';

  return (
    <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
      {mode === 'select' && (
        <>
          <rect
            x="11"
            y="19"
            width="17"
            height="14"
            rx="6"
            fill={fill}
            stroke={stroke}
            strokeWidth="1.7"
          />
          <path
            d="M15 20V8.5C15 6.84 16.34 5.5 18 5.5C19.66 5.5 21 6.84 21 8.5V20"
            fill={fill}
            stroke={stroke}
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <circle cx="18" cy="8.5" r="2.1" fill={tipFill} />
          <path
            d="M21 19.5V16.5C21 15.1 22.1 14 23.5 14C24.9 14 26 15.1 26 16.5V19.5"
            stroke={stroke}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M26 20V18C26 16.9 26.9 16 28 16C29.1 16 30 16.9 30 18V24C30 29 26 33 21 33"
            stroke={stroke}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M11 23C9 23 8 24.5 8 26C8 27.5 9.5 28.5 11.5 28.5"
            stroke={stroke}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </>
      )}

      {mode === 'draw' && (
        <>
          <rect
            x="11"
            y="20"
            width="17"
            height="13.5"
            rx="6"
            fill={fill}
            stroke={stroke}
            strokeWidth="1.7"
          />
          <path
            d="M14.5 21L12.5 8.8C12.2 7.2 13.3 5.7 14.9 5.5C16.5 5.2 18 6.3 18.2 7.9L20 20"
            fill={fill}
            stroke={stroke}
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <circle cx="15.3" cy="8.2" r="2" fill={tipFill} />
          <path
            d="M20 20L22.2 7.8C22.5 6.2 24 5.2 25.6 5.5C27.2 5.8 28.2 7.3 27.9 8.9L25.5 21"
            fill={fill}
            stroke={stroke}
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <circle cx="25" cy="8.2" r="2" fill={tipFill} />
          <path
            d="M25.5 21C27.5 21 29 22.5 29 24.5V26.5C29 30 25.5 33.5 21 33.5"
            stroke={stroke}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M11 23.5C9.2 23.5 8.2 24.8 8.2 26.2C8.2 27.8 9.6 29 11.4 29"
            stroke={stroke}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </>
      )}

      {mode === 'erase' && (
        <>
          <rect
            x="9.5"
            y="14"
            width="21"
            height="19"
            rx="7"
            fill={fill}
            stroke={stroke}
            strokeWidth="1.7"
          />
          <path d="M14.8 14V21.5" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" />
          <path d="M20 14V21.5" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" />
          <path d="M25.2 14V21.5" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" />
          <path
            d="M11 23.5H23.5C25.2 23.5 26.5 24.8 26.5 26.5C26.5 28.2 25.2 29.5 23.5 29.5H15"
            stroke={tipFill}
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </>
      )}

      {mode === 'pause' && (
        <>
          <path
            d="M12 22V11.5C12 10.1 13.1 9 14.5 9C15.9 9 17 10.1 17 11.5V18"
            stroke={stroke}
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M17 18V8C17 6.6 18.1 5.5 19.5 5.5C20.9 5.5 22 6.6 22 8V18"
            stroke={stroke}
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M22 18V9.5C22 8.1 23.1 7 24.5 7C25.9 7 27 8.1 27 9.5V19"
            stroke={stroke}
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path
            d="M27 19V13C27 11.6 28.1 10.5 29.5 10.5C30.9 10.5 32 11.6 32 13V23C32 29 27.5 34 21 34C15.5 34 11 30 10 24.5L7.5 18.5C6.9 17.1 7.6 15.6 9 15C10.2 14.5 11.6 15 12.2 16.2L13.5 19"
            fill={fill}
            stroke={stroke}
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
};
