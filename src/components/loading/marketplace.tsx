import { Bone, Chips, Fields, Heading, ListingCards, SkeletonRegion, skeletonPanel } from "./Skeleton";
import discoveryStyles from "@/components/home/discovery-banners.module.css";

const marketplaceFrame = "mx-auto w-full max-w-[1440px] space-y-4 px-4 pt-5 pb-14 sm:px-5 lg:px-6";
const homeGrid = "grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-4 xl:grid-cols-6";

export function HomeContentLoading() {
  return (
    <SkeletonRegion label="campus categories and listings" className="space-y-5 pt-4">
      <Heading />
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3 lg:grid-cols-7">
        {Array.from({ length: 7 }, (_, index) => (
          <div key={index} className={skeletonPanel + " space-y-2"}>
            <Bone accent className="size-9 rounded-xl" />
            <Bone className="h-4 w-4/5" />
          </div>
        ))}
      </div>
      <Heading />
      <ListingCards className={homeGrid} />
      <div className={discoveryStyles.grid}>
        {[0, 1].map((index) => (
          <div key={index} className={discoveryStyles.card + " flex flex-col justify-center space-y-3 border px-4 lg:px-7"}>
            <div className="flex items-start gap-3">
              <Bone accent className="size-10 shrink-0 rounded-2xl" />
              <div className="min-w-0 space-y-2">
                <Bone className="h-6 w-28" />
                <Bone className="h-4 w-32" />
              </div>
            </div>
            <Bone className="h-11 w-44 rounded-full lg:ml-[54px]" />
          </div>
        ))}
      </div>
    </SkeletonRegion>
  );
}

export function MarketplaceLoading() {
  return (
    <SkeletonRegion label="Marketplace" className={marketplaceFrame}>
      <div className="max-w-[460px] space-y-2 pb-2">
        <Bone accent className="h-3 w-44" />
        <Bone className="h-10 w-60 sm:h-12" />
        <Bone className="h-4 w-full" />
        <Bone className="h-4 w-3/4" />
      </div>
      <Chips count={5} />
      <div className="grid items-start gap-5 lg:grid-cols-[234px_minmax(0,1fr)]">
        <div className={skeletonPanel + " hidden space-y-4 lg:block"}>
          <Bone className="h-5 w-20" />
          <Fields count={4} />
        </div>
        <div className="min-w-0 space-y-4">
          <div className="flex gap-2">
            <Bone className="h-10 flex-1 rounded-full" />
            <Bone className="h-10 w-20 rounded-xl sm:w-28" />
          </div>
          <ListingCards count={10} className="bu-marketplace-grid" />
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function ListingLoading() {
  return (
    <SkeletonRegion label="listing details" className="mx-auto max-w-[1180px] space-y-5 px-4 py-5 sm:px-6 lg:px-8">
      <Bone className="h-4 w-48" />
      <div className="grid gap-6 lg:grid-cols-12 lg:gap-8">
        <div className="min-w-0 space-y-3 lg:col-span-6">
          <Bone className="aspect-[4/3] w-full rounded-2xl sm:aspect-square sm:max-h-[420px]" />
          <div className="flex gap-2">
            {Array.from({ length: 4 }, (_, index) => <Bone key={index} className="size-14 rounded-xl" />)}
          </div>
          <div className={skeletonPanel + " space-y-3"}>
            <Bone className="h-5 w-32" />
            <Bone className="h-4 w-full" />
            <Bone className="h-4 w-4/5" />
          </div>
        </div>
        <div className={skeletonPanel + " space-y-4 lg:col-span-6"}>
          <Heading />
          <Bone accent className="h-8 w-28" />
          <div className="flex items-center gap-3"><Bone className="size-10 rounded-full" /><Bone className="h-4 w-40" /></div>
          <Fields count={2} />
          <Bone className="h-11 rounded-xl" />
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function FreeItemsLoading() {
  return (
    <SkeletonRegion label="Free Items" className="mx-auto max-w-[1320px] space-y-5 px-4 py-6 sm:px-6 lg:px-10">
      <div className={skeletonPanel + " grid min-h-64 content-center gap-3 rounded-3xl lg:min-h-[380px]"}>
        <Bone accent className="h-3 w-36" />
        <Bone className="h-10 w-56" />
        <Bone className="h-4 w-52" />
        <Bone className="h-11 w-full max-w-[520px] rounded-full" />
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-12 lg:gap-7">
        <div className="min-w-0 space-y-4 lg:col-span-8">
          <Chips count={2} />
          <Bone className="h-16 rounded-xl" />
          <ListingCards count={4} imageClass="aspect-[4/3]" className="grid gap-4 sm:grid-cols-2" />
        </div>
        <div className={skeletonPanel + " hidden space-y-3 lg:col-span-4 lg:block"}>
          <Heading />
          <Fields count={2} />
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function FavouritesLoading() {
  return (
    <SkeletonRegion label="favourites" className="mx-auto max-w-[1280px] space-y-4 px-4 py-8 sm:px-6 lg:px-8">
      <Heading />
      <ListingCards className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" />
    </SkeletonRegion>
  );
}

export function ServicesLoading() {
  return (
    <SkeletonRegion label="campus services" className="mx-auto max-w-[1200px] space-y-6 px-4 py-6 sm:px-6 lg:px-10">
      <Heading />
      <div className={skeletonPanel + " space-y-3"}>
        <Bone className="h-10 w-full max-w-md rounded-xl" />
        <Chips />
      </div>
      <ListingCards className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" />
    </SkeletonRegion>
  );
}
