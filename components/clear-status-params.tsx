"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";

export function ClearStatusParams() {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (searchParams.has("sent") || searchParams.has("error")) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("sent");
      params.delete("error");
      const query = params.toString();
      router.replace(`${window.location.pathname}${query ? `?${query}` : ""}`, {
        scroll: false,
      });
    }
  }, [router, searchParams]);

  return null;
}