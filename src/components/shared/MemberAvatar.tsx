"use client";

import { memberInitials } from "@/lib/member-avatar";

export function MemberAvatar({ name, src, className = "" }: {
  name: string;
  src?: string | null;
  className?: string;
}) {
  return (
    <span aria-hidden="true" className={`relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-[#EDE5F6] font-bold text-[#4E2A84] ${className}`}>
      {memberInitials(name)}
      {src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={src} src={src} alt="" className="absolute inset-0 h-full w-full object-cover"
          onError={(event) => { event.currentTarget.hidden = true; }} />
      )}
    </span>
  );
}
