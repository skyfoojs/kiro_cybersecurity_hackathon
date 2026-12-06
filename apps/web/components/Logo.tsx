/** QRSper mark from the Figma file: four scanner corners around an eye with a star pupil. */
export function EyeMark({ size = 34 }: { size?: number }) {
  const corner = { stroke: '#91442F', strokeWidth: 2.65625, strokeLinecap: 'square', strokeLinejoin: 'round' } as const;
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 34 34" fill="none">
      <path transform="translate(1.59 1.59)" d="M1.328 7.703V1.328H7.703" {...corner} />
      <path transform="translate(23.38 1.59)" d="M1.328 1.328H7.703V7.703" {...corner} />
      <path transform="translate(1.59 23.38)" d="M1.328 1.328V7.703H7.703" {...corner} />
      <path transform="translate(23.38 23.38)" d="M1.328 7.703H7.703V1.328" {...corner} />
      <path
        transform="translate(3.99 8.97)"
        d="M1.0625 8.03516C7.4375 -1.26172 18.5938 -1.26172 24.9688 8.03516C18.5938 17.332 7.4375 17.332 1.0625 8.03516Z"
        stroke="#141413"
        strokeWidth="2.125"
        strokeLinejoin="round"
      />
      <path
        transform="translate(11.42 11.42)"
        fillRule="evenodd"
        fill="#141413"
        d="M11.1562 5.57812C11.1562 7.05754 10.5686 8.47635 9.52246 9.52246C8.47635 10.5686 7.05754 11.1562 5.57812 11.1562C4.09871 11.1562 2.6799 10.5686 1.63379 9.52246C0.587693 8.47635 0 7.05754 0 5.57812C0 4.09871 0.587693 2.6799 1.63379 1.63379C2.6799 0.587693 4.09871 0 5.57812 0C7.05754 0 8.47635 0.587693 9.52246 1.63379C10.5686 2.6799 11.1562 4.09871 11.1562 5.57812ZM5.57812 1.85938L6.77344 4.38281L9.29688 5.57812L6.77344 6.77344L5.57812 9.29688L4.38281 6.77344L1.85938 5.57812L4.38281 4.38281L5.57812 1.85938Z"
      />
    </svg>
  );
}

export function Logo() {
  return (
    <div className="flex items-center justify-center gap-[9px]">
      <EyeMark />
      <span className="font-heading text-[26px] leading-[30px] tracking-[-0.03em] text-ink">QRSper</span>
    </div>
  );
}
