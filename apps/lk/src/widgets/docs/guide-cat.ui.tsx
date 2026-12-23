export function GuideCatAvatar({ className = "size-10" }: { className?: string }) {
  return (
    <svg role="img" aria-label="Котик" viewBox="0 0 64 64" className={`${className} shrink-0 drop-shadow-sm`}>
      <path d="M13 25 15 9l13 10h8L49 9l2 16c4 4 6 9 6 15 0 12-10 19-25 19S7 52 7 40c0-6 2-11 6-15Z" fill="#fff" />
      <path d="M17 25 18 14l9 8M47 25l-1-11-9 8" fill="#f7c9bd" stroke="#d5e5ff" strokeWidth="2" strokeLinejoin="round" />
      <path d="M20 37h.5M43.5 37h.5" stroke="#1e3a8a" strokeWidth="4" strokeLinecap="round" />
      <path d="M29 42q3 3 6 0M31 40h2" fill="none" stroke="#1e3a8a" strokeWidth="2" strokeLinecap="round" />
      <path d="m18 13 14-7 14 7-14 7-14-7Z" fill="#f6cf63" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
      <path d="M43 15v7" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function GuideCatDialog({ children }: { children: string }) {
  return (
    <div className="flex items-center gap-2">
      <GuideCatAvatar />
      <p className="m-0 rounded-2xl rounded-bl-md bg-blue-50 px-3 py-2 text-sm leading-relaxed text-slate-700">{children}</p>
    </div>
  );
}
