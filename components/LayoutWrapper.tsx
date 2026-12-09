"use client";

import { usePathname } from "next/navigation";
import BottomNav from "./BottomNav";

export default function LayoutWrapper({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isAuthPage = pathname === "/login";

  return (
    <>
      <div
        className={
          isAuthPage
            ? ""
            : "pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0"
        }
      >
        {children}
      </div>

      {!isAuthPage && <BottomNav />}
    </>
  );
}
