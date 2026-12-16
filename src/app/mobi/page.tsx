'use client';

import { MobiProspeccOverlay } from '@/components/mobi/MobiProspeccOverlay';

export default function MobiLandingPage() {
  return (
    <div className="relative w-screen h-[100dvh] overflow-hidden bg-white">
      <iframe
        src="/mobi/landing.html"
        title="Mobi Vitality"
        className="w-full h-full border-0"
      />
      <MobiProspeccOverlay />
    </div>
  );
}
