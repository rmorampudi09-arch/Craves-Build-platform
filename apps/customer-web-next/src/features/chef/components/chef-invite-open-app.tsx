"use client";

import { useState } from "react";
import { outlineButton } from "@/shared/ui/buttons/pill-buttons";
import { CHEF_REFERRAL_TERMS_VERSION, CHEF_REFERRAL_TERMS_VERSION_LABEL } from "../lib/chef-referral-terms";

/** The app link carries the signed invite and the terms the person accepted here; it stays off until they tick. */
export function ChefInviteOpenApp({ code, token }: { code: string; token: string }) {
  const [accepted, setAccepted] = useState(false);
  const href = `craves://r/${code}?t=${encodeURIComponent(token)}&terms=${encodeURIComponent(CHEF_REFERRAL_TERMS_VERSION)}`;
  return (
    <div className="mt-6 grid gap-4">
      <label className="flex items-start gap-3 text-[0.9375rem] leading-6 text-[#1A1A1A]">
        <input
          type="checkbox"
          checked={accepted}
          onChange={(event) => setAccepted(event.target.checked)}
          className="mt-1 size-5 shrink-0 accent-[#C92716]"
        />
        <span>
          I accept the chef referral terms ({CHEF_REFERRAL_TERMS_VERSION_LABEL}).
        </span>
      </label>
      {accepted ? (
        <a href={href} className={outlineButton}>
          Open the Craves app
        </a>
      ) : (
        <span aria-disabled="true" className={`${outlineButton} cursor-not-allowed opacity-60`}>
          Open the Craves app
        </span>
      )}
    </div>
  );
}
