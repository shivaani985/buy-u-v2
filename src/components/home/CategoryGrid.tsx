import Link from "next/link";
import {
  BookOpen,
  Box,
  Dumbbell,
  Lamp,
  Laptop,
  Shirt,
  Utensils,
} from "lucide-react";
import type { CatalogDataSource, Category } from "@/types/marketplace";

interface CategoryGridProps {
  categories: Category[];
  source: CatalogDataSource;
  useDemo?: boolean;
}

interface HomeCategorySlot {
  label: string;
  fallbackSlug: string;
  matchSlugs: string[];
  matchName: RegExp;
  Icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

const HOME_CATEGORY_SLOTS: HomeCategorySlot[] = [
  {
    label: "Books & Study Notes",
    fallbackSlug: "textbooks",
    matchSlugs: ["textbooks", "books", "books-study-notes"],
    matchName: /book|study|textbook/i,
    Icon: BookOpen,
  },
  {
    label: "Electronics & Gadgets",
    fallbackSlug: "electronics",
    matchSlugs: ["electronics", "electronics-gadgets"],
    matchName: /electronic|gadget|tech/i,
    Icon: Laptop,
  },
  {
    label: "Fashion & Apparel",
    fallbackSlug: "fashion",
    matchSlugs: ["fashion", "fashion-apparel"],
    matchName: /fashion|apparel|cloth/i,
    Icon: Shirt,
  },
  {
    label: "Campus Food & Snacks",
    fallbackSlug: "food",
    matchSlugs: ["food", "campus-food", "food-snacks"],
    matchName: /food|snack|drink|meal/i,
    Icon: Utensils,
  },
  {
    label: "Hostel & Room Essentials",
    fallbackSlug: "room-living",
    matchSlugs: ["room-living", "hostel", "hostel-room"],
    matchName: /hostel|room|living|dorm/i,
    Icon: Lamp,
  },
  {
    label: "Sports & Hobbies",
    fallbackSlug: "sports",
    matchSlugs: ["sports", "sports-hobbies", "hobbies"],
    matchName: /sport|hobb|fitness|game/i,
    Icon: Dumbbell,
  },
  {
    label: "Other Things",
    fallbackSlug: "other-goods",
    matchSlugs: ["other-goods", "other", "others", "general"],
    matchName: /other/i,
    Icon: Box,
  },
];

function resolveCategorySlug(
  slot: HomeCategorySlot,
  categories: Category[]
): string {
  const productCategories = categories.filter((c) => c.kind !== "service");
  const bySlug = productCategories.find((c) =>
    slot.matchSlugs.includes(c.slug.toLowerCase())
  );
  if (bySlug) return bySlug.slug;

  const byName = productCategories.find((c) => slot.matchName.test(c.name));
  if (byName) return byName.slug;

  return slot.fallbackSlug;
}

// UI: HOME CATEGORY GRID — Browse-by-category strip on the signed-in homepage
export function CategoryGrid({
  categories,
  useDemo = false,
}: CategoryGridProps) {
  const demoParam = useDemo ? "&demo=1" : "";

  return (
    <section
      aria-labelledby="explore-categories-heading"
      className="pt-6 pb-3 sm:pt-7 sm:pb-4"
    >
      <h2
        id="explore-categories-heading"
        className="text-[18px] font-bold tracking-[-0.02em] text-[#14121A] sm:text-[20px]"
      >
        Explore Categories
      </h2>

      <div
        role="list"
        className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3 lg:grid-cols-7"
      >
        {HOME_CATEGORY_SLOTS.map((slot) => {
          const slug = resolveCategorySlug(slot, categories);
          const href = `/marketplace?category=${encodeURIComponent(slug)}${demoParam}`;
          const Icon = slot.Icon;

          return (
            <Link
              key={slot.label}
              role="listitem"
              href={href}
              className="bu-press group flex flex-col items-center justify-center gap-2 rounded-[18px] border border-[#ECEAF2] bg-white px-3 py-4 text-center shadow-[0_2px_8px_rgba(20,18,26,0.03)] transition-[transform,border-color,box-shadow] duration-150 ease-out hover:-translate-y-0.5 hover:border-[#4E2A84]/35 hover:shadow-[0_6px_18px_rgba(78,42,132,0.07)]"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F7F4FC] text-[#4E2A84] transition-colors duration-150 group-hover:bg-[#EDE5F6]">
                <Icon className="h-[19px] w-[19px]" strokeWidth={1.8} />
              </span>
              <span className="text-[12.5px] font-semibold leading-[1.3] text-[#14121A] transition-colors duration-150 group-hover:text-[#4E2A84]">
                {slot.label}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
