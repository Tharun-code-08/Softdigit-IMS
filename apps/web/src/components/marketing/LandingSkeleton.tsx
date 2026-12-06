import { cn } from '@/lib/cn';
import { BRAND } from '@/lib/brand';

/** One grey placeholder shape. */
function Bone({ className }: { className?: string }) {
  return <div className={cn('rounded-full bg-[#173e73]/[0.08]', className)} />;
}

/**
 * What the landing page shows while its code is still downloading: the same header, hero and
 * dashboard picture, drawn as soft shapes, so the page settles in place instead of jumping.
 * It is kept small and loaded with the app, so it can show before anything else arrives.
 */
export function LandingSkeleton() {
  return (
    <div className="min-h-screen bg-white" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading {BRAND.companyName}…</span>
      <div className="motion-safe:animate-pulse" aria-hidden>
        {/* Header: the real logo, and shapes for the links and the button. */}
        <div className="border-b border-slate-200/70 bg-white">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
            <img src="/LandingPageLogo.svg" alt="" width={160} height={40} className="h-8 w-auto" />
            <div className="flex items-center gap-6">
              <div className="hidden items-center gap-6 md:flex">
                <Bone className="h-3 w-16" />
                <Bone className="h-3 w-10" />
                <Bone className="h-3 w-14" />
                <Bone className="h-3 w-10" />
              </div>
              <Bone className="hidden h-3 w-12 sm:block" />
              <Bone className="h-9 w-24 bg-[#173e73]/20" />
            </div>
          </div>
        </div>

        {/* Hero: the tinted band, the two-line headline, the text, the buttons. */}
        <div className="relative">
          <div className="absolute inset-x-0 top-0 h-[78%] bg-[#eef3fa] sm:h-[72%]" />
          <div className="relative mx-auto max-w-6xl px-4 pb-10 pt-16 sm:px-6 sm:pt-24">
            <div className="flex flex-col items-center">
              <Bone className="h-10 w-[85%] max-w-[40rem] rounded-2xl sm:h-16" />
              <Bone className="mt-4 h-10 w-[60%] max-w-[28rem] rounded-2xl bg-[#173e73]/[0.12] sm:h-16" />
              <Bone className="mt-8 h-4 w-[80%] max-w-[36rem]" />
              <Bone className="mt-3 h-4 w-[55%] max-w-[24rem]" />
              <div className="mt-9 flex gap-3">
                <Bone className="h-12 w-36 bg-[#173e73]/20" />
                <Bone className="h-12 w-36 bg-white ring-1 ring-slate-200" />
              </div>
              <div className="mt-6 flex gap-6">
                <Bone className="h-3 w-24" />
                <Bone className="h-3 w-24" />
                <Bone className="hidden h-3 w-24 sm:block" />
              </div>
            </div>

            {/* The dashboard picture. */}
            <div className="mx-auto mt-14 max-w-5xl overflow-hidden rounded-2xl bg-white shadow-[0_40px_80px_-40px_rgba(15,23,42,0.35)] ring-1 ring-slate-200 sm:mt-16">
              <div className="flex items-center gap-1.5 border-b border-slate-100 px-4 py-3">
                <span className="h-2.5 w-2.5 rounded-full bg-slate-200" />
                <span className="h-2.5 w-2.5 rounded-full bg-slate-200" />
                <span className="h-2.5 w-2.5 rounded-full bg-slate-200" />
                <Bone className="mx-auto h-4 w-48" />
              </div>
              <div className="flex">
                <div className="hidden w-44 shrink-0 space-y-4 border-r border-slate-100 p-5 sm:block">
                  <Bone className="h-6 w-28 rounded-lg" />
                  {['w-24', 'w-28', 'w-16', 'w-24', 'w-20', 'w-[4.5rem]'].map((w) => (
                    <Bone key={w} className={cn('h-3', w)} />
                  ))}
                </div>
                <div className="flex-1 space-y-5 bg-slate-50/60 p-5 sm:p-7">
                  <Bone className="h-5 w-48" />
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="space-y-3 rounded-xl bg-white p-4 ring-1 ring-slate-100">
                        <Bone className="h-3 w-16" />
                        <Bone className="h-6 w-20 rounded-lg" />
                      </div>
                    ))}
                  </div>
                  <div className="h-40 rounded-xl bg-white ring-1 ring-slate-100 sm:h-48" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
