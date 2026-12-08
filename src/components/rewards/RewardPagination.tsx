import Link from "next/link";
import { REWARDS_PAGE_SIZE } from "@/lib/rewards";
import styles from "./rewards.module.css";

export function RewardPagination({ keyName, offsets, more, path, section, label }: {
  keyName: string;
  offsets: Record<string, number>;
  more: boolean;
  path: string;
  section: string;
  label: string;
}) {
  const offset = offsets[keyName] ?? 0;
  function href(next: number) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...offsets, [keyName]: next })) {
      if (value) query.set(key, String(value));
    }
    return path + (query.size ? "?" + query : "") + "#" + section;
  }
  if (!offset && !more) return null;
  return (
    <nav aria-label={label + " pages"} className="mt-4 flex flex-wrap items-center gap-2">
      {offset > 0 && <Link href={href(offset - REWARDS_PAGE_SIZE)} className={styles.secondary} aria-label={"Previous " + label + " page"}>Previous</Link>}
      <span className="px-2 text-sm text-ink-secondary">Page {1 + offset / REWARDS_PAGE_SIZE}</span>
      {more && offset < 120000 && <Link href={href(offset + REWARDS_PAGE_SIZE)} className={styles.secondary} aria-label={"Next " + label + " page"}>Next</Link>}
    </nav>
  );
}
