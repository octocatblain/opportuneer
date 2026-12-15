"use client";

import { useRouter } from "next/navigation";
import type { AnchorHTMLAttributes, MouseEvent } from "react";

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { href: string; replace?: boolean; prefetch?: boolean };

/**
 * Drop-in replacement for next/link built on next/navigation: a plain anchor (so open-in-new-tab, copy link and
 * no-JS still work) whose normal left-click is handled by router.push / router.replace.
 */
export default function Link({ href, replace, prefetch: _prefetch, onClick, target, children, ...rest }: Props) {
  const router = useRouter();
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (target && target !== "_self")) return;
    if (!href.startsWith("/") || href.startsWith("//")) return; // external, hash-only or mailto: let the browser handle it
    e.preventDefault();
    if (replace) router.replace(href);
    else router.push(href);
  };
  return (
    <a href={href} target={target} onClick={handle} {...rest}>
      {children}
    </a>
  );
}
