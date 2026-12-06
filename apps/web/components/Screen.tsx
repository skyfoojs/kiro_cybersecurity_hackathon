import type { ReactNode } from 'react';

/** One app screen: scrolling body plus an optional thumb-reach action area at the bottom. */
export function Screen({ children, actions, center }: { children: ReactNode; actions?: ReactNode; center?: boolean }) {
  return (
    <div className="flex h-full flex-col">
      <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 pt-14 ${center ? 'flex flex-col' : ''}`}>
        {center ? <div className="my-auto">{children}</div> : children}
      </div>
      {actions && (
        <div className="shrink-0 space-y-2 border-t border-line bg-cream px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3">
          {actions}
        </div>
      )}
    </div>
  );
}

const BASE = 'flex min-h-[54px] w-full items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition';

export function PrimaryButton({ children, onClick, submit }: { children: ReactNode; onClick?: () => void; submit?: boolean }) {
  return (
    <button type={submit ? 'submit' : 'button'} onClick={onClick} className={`${BASE} bg-accent text-ink hover:bg-accent-dark`}>
      {children}
    </button>
  );
}

export function SecondaryButton({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`${BASE} border border-line bg-card text-ink hover:bg-white`}>
      {children}
    </button>
  );
}
